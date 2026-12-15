import { findPhraseSpans, normalizePersonName } from './teacherNames.js';
import { lessonKindFromText, normalizeLessonKind, type LessonKind } from './lessonKinds.js';
import { academySettings } from './academySettings.js';
import { validScheduleTimeRange } from './scheduleTimes.js';
import { isCalendarDay } from '../utils/calendarDay.js';

export type ParsedScheduleRow = {
  course: number;
  team: number;
  date: string;
  startTime: string;
  endTime: string;
  teacher: string;
  subject: string;
  topic?: string | null;
  room?: string | null;
  lessonKind?: LessonKind;
};

// Hard limits for untrusted DOCX input. mammoth copies w:gridSpan into colspan unchanged, so a
// 2 KB file with one huge span could otherwise block the event loop or exhaust memory.
const MAX_DOCX_HTML_LENGTH = 8 * 1024 * 1024;
const MAX_TABLE_SPAN = 64;
const MAX_TABLE_ROWS = 5000;
const MAX_TABLE_CELLS = 250_000;
const MAX_CELL_TEXT_LENGTH = 2000;

// The academy's pairs, with breaks between them; the rare 4th pair comes after lunch.
// The hours of the n-th lesson of the day, as the academy set them (İdarəetmə → Tənzimləmələr).
function lessonTimesOf(lesson: number) {
  const time = academySettings().lessonTimes[lesson - 1];
  return time ? { startTime: time.start, endTime: time.end } : null;
}

function normalizeDate(value: unknown) {
  const text = String(value || '').trim();
  const dottedMatch = text.match(/^(\d{2})\.(\d{2})\.(\d{4})$/);
  if (dottedMatch) {
    const day = `${dottedMatch[3]}-${dottedMatch[2]}-${dottedMatch[1]}`;
    return isCalendarDay(day) ? day : '';
  }
  if (/^\d{4}-\d{2}-\d{2}/.test(text) && !isCalendarDay(text.slice(0, 10))) return '';
  if (isCalendarDay(text)) return text;
  const parsed = new Date(text);
  if (Number.isNaN(parsed.getTime())) return '';
  return parsed.toISOString().slice(0, 10);
}

function normalizeTime(value: unknown) {
  const text = String(value || '').trim();
  if (/^([0-1]\d|2[0-3]):[0-5]\d$/.test(text)) return text;
  return '';
}

function parseTimeRange(value: unknown) {
  const text = String(value || '').trim();
  const match = text.match(/^([0-1]?\d:\d{2})\s*[-–—]\s*([0-1]?\d:\d{2})$/);
  if (!match) return { startTime: '', endTime: '' };
  const startTime = normalizeTime(match[1].padStart(5, '0'));
  const endTime = normalizeTime(match[2].padStart(5, '0'));
  return { startTime, endTime };
}

function normalizeHeaderKey(value: unknown) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/ə/g, 'e')
    .replace(/ı/g, 'i')
    .replace(/ö/g, 'o')
    .replace(/ü/g, 'u')
    .replace(/ğ/g, 'g')
    .replace(/ç/g, 'c')
    .replace(/ş/g, 's')
    .replace(/[^a-z0-9]/g, '');
}

function getRawValue(raw: any, aliases: string[]) {
  if (!raw || typeof raw !== 'object') return undefined;

  for (const alias of aliases) {
    if (Object.prototype.hasOwnProperty.call(raw, alias)) return raw[alias];
  }

  const normalizedAliases = new Set(aliases.map(normalizeHeaderKey));
  for (const [key, value] of Object.entries(raw)) {
    if (normalizedAliases.has(normalizeHeaderKey(key))) return value;
  }

  return undefined;
}

function normalizeRow(raw: any, courseOverride?: number | null): ParsedScheduleRow | null {
  if (!raw || typeof raw !== 'object') return null;

  const course = Number.isFinite(Number(courseOverride)) && Number(courseOverride) > 0
    ? Number(courseOverride)
    : Number(getRawValue(raw, ['course', 'kurs']));
  const team = Number(getRawValue(raw, ['team', 'taqim', 'taqım', 'qrup', 'group']));
  const date = normalizeDate(getRawValue(raw, ['date', 'tarix']));

  const byRange = parseTimeRange(getRawValue(raw, ['time', 'saat', 'vaxt']));
  const startTime =
    normalizeTime(getRawValue(raw, ['startTime', 'start', 'baslama', 'başlama', 'baslangic', 'başlanğıc'])) ||
    byRange.startTime;
  const endTime = normalizeTime(getRawValue(raw, ['endTime', 'end', 'bitis', 'bitiş', 'son'])) || byRange.endTime;

  const teacher = String(getRawValue(raw, ['teacher', 'muellim', 'müəllim', 'müellim']) || '').trim();
  const subject = String(getRawValue(raw, ['subject', 'fenn', 'fənn', 'ders', 'dərs']) || '').trim();
  const topic = String(raw.topic || raw.movzu || raw.mövzu || raw.lessonTopic || '').trim() || null;
  const room = String(getRawValue(raw, ['room', 'classroom', 'otaq', 'auditoriya', 'zal']) || '').trim() || null;
  const topicFromAliases =
    String(getRawValue(raw, ['topic', 'movzu', 'mövzu', 'dersmovzusu', 'dərsmövzusu', 'lessonTopic']) || '').trim() ||
    null;

  if (!Number.isInteger(course) || course < 1) return null;
  if (!Number.isInteger(team) || team < 1) return null;
  if (!date || !startTime || !endTime || !teacher || !subject) return null;
  if (!validScheduleTimeRange(startTime, endTime)) return null;
  const lessonKind = normalizeLessonKind(getRawValue(raw, ['lessonKind', 'kind', 'type', 'lessonType', 'dersnovu', 'dərsnövü', 'nov', 'növ']));

  return {
    course,
    team,
    date,
    startTime,
    endTime,
    teacher,
    subject,
    topic: topicFromAliases || topic,
    room,
    ...(lessonKind ? { lessonKind } : {}),
  };
}

function decodeHtmlEntities(value: string) {
  return value
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

function extractHtmlText(html: string) {
  return decodeHtmlEntities(
    html
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/p>/gi, '\n')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\u00a0/g, ' ')
  )
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

function parseSpan(attrs: string, name: 'rowspan' | 'colspan') {
  const match = attrs.match(new RegExp(`${name}\\s*=\\s*["']?(\\d+)`, 'i'));
  if (!match) return 1;
  return Math.min(MAX_TABLE_SPAN, Math.max(1, Number(match[1])));
}

function parseHtmlTable(tableHtml: string) {
  const rows = [...tableHtml.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)];
  if (rows.length > MAX_TABLE_ROWS) {
    throw new Error('Cədvəldə sətirlərin sayı icazə verilən həddi aşır');
  }
  const grid: string[][] = [];
  const occupied = new Map<string, string>();
  let cellCount = 0;

  rows.forEach((rowMatch, rowIndex) => {
    const rowHtml = rowMatch[1];
    const cells = [...rowHtml.matchAll(/<(td|th)\b([^>]*)>([\s\S]*?)<\/\1>/gi)];
    let colIndex = 0;

    while (occupied.has(`${rowIndex}:${colIndex}`)) {
      if (!grid[rowIndex]) grid[rowIndex] = [];
      grid[rowIndex][colIndex] = occupied.get(`${rowIndex}:${colIndex}`) || '';
      colIndex += 1;
    }

    for (const cell of cells) {
      while (occupied.has(`${rowIndex}:${colIndex}`)) {
        if (!grid[rowIndex]) grid[rowIndex] = [];
        grid[rowIndex][colIndex] = occupied.get(`${rowIndex}:${colIndex}`) || '';
        colIndex += 1;
      }

      const attrs = cell[2] || '';
      const text = extractHtmlText(cell[3] || '').slice(0, MAX_CELL_TEXT_LENGTH);
      const rowspan = parseSpan(attrs, 'rowspan');
      const colspan = parseSpan(attrs, 'colspan');

      cellCount += rowspan * colspan;
      if (cellCount > MAX_TABLE_CELLS) {
        throw new Error('Cədvəl çox böyükdür');
      }

      for (let rowOffset = 0; rowOffset < rowspan; rowOffset += 1) {
        for (let colOffset = 0; colOffset < colspan; colOffset += 1) {
          const targetRow = rowIndex + rowOffset;
          const targetCol = colIndex + colOffset;
          if (!grid[targetRow]) grid[targetRow] = [];
          grid[targetRow][targetCol] = text;
          if (rowOffset > 0) {
            occupied.set(`${targetRow}:${targetCol}`, text);
          }
        }
      }

      colIndex += colspan;
    }
  });

  return grid.map((row) => row.map((cell) => String(cell || '').trim()));
}

function looksLikeTeacher(text: string) {
  const normalized = text.replace(/\s+/g, ' ').trim();
  if (!normalized) return false;
  if (/\d/.test(normalized)) return false;
  if (/(kurs|taq[ıi]m|həftə|hefte|mühazirə zalı|korpus)/iu.test(normalized)) return false;
  return /^([A-ZƏÖÜĞÇŞİI][\p{L}'-]+\s+[A-ZƏÖÜĞÇŞİI]\.)(\s*(?:\/\s*)?([A-ZƏÖÜĞÇŞİI][\p{L}'-]+\s+[A-ZƏÖÜĞÇŞİI]\.))*$/u.test(normalized);
}

function extractTeacherSuffix(text: string) {
  const normalized = text.replace(/\s+/g, ' ').trim();
  const match = normalized.match(/([A-ZƏÖÜĞÇŞİI][\p{L}'-]+\s+[A-ZƏÖÜĞÇŞİI]\.(?:\s*(?:\/\s*)?[A-ZƏÖÜĞÇŞİI][\p{L}'-]+\s+[A-ZƏÖÜĞÇŞİI]\.)*)$/u);
  if (!match) {
    return { subjectPart: normalized, teacherPart: '' };
  }

  const teacherPart = match[1].trim();
  const subjectPart = normalized
    .slice(0, normalized.length - teacherPart.length)
    .trim()
    .replace(/[.\-–—\s]+$/u, '')
    .trim();

  return { subjectPart, teacherPart };
}

export type ScheduleParseOptions = {
  // Full names ("Ad Soyad") of the teacher accounts; a cell names a teacher only with an exact match.
  teacherNames?: string[];
  // Known subject names, so a two-word subject line is not mistaken for a teacher's name.
  subjectNames?: string[];
};

type NameMatcher = (line: string) => Array<{ start: number; end: number }>;

function buildNameMatcher(teacherNames: string[]): NameMatcher {
  const variants = new Set<string>();
  for (const fullName of teacherNames) {
    const words = normalizePersonName(fullName).split(' ').filter(Boolean);
    if (words.length < 2) continue;
    variants.add(words.join(' '));
    variants.add([...words.slice(1), words[0]].join(' '));
    variants.add([words[words.length - 1], ...words.slice(0, -1)].join(' '));
  }
  const phrases = [...variants];
  return (line: string) => findPhraseSpans(line, phrases).spans;
}

// Ranks and titles written before a name ("dos.", "b/m", "baş müəllim").
const TITLE_WORDS = new Set(['baş', 'müəllim', 'muellim', 'dosent', 'professor', 'polkovnik', 'polkovnik-leytenant', 'mayor', 'kapitan', 'leytenant', 'baş-leytenant']);

function isTitleOnly(text: string) {
  const tokens = text.trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return true;
  if (tokens.length > 4) return false;
  return tokens.every((token) => {
    const lower = token.toLocaleLowerCase('az');
    return /^[\p{L}]{1,8}\.$/u.test(token) || /^[\p{L}]{1,4}\/[\p{L}]{1,4}\.?$/u.test(token) || TITLE_WORDS.has(lower);
  });
}

// A line that reads like "Rauf Əliyev" or "Əliyev Rauf Məmməd": 2-3 capitalised words, no digits.
function looksLikeFullName(line: string, subjectNames: Set<string>) {
  const text = line.replace(/\s+/g, ' ').trim();
  if (!text || /\d/.test(text) || subjectNames.has(normalizePersonName(text))) return false;
  if (/(kurs|taq[ıi]m|həftə|hefte|mühazirə|muhazire|zal|korpus|seminar|məşğələ|meshgele)/iu.test(text)) return false;
  const words = text.split(' ');
  return words.length >= 2 && words.length <= 3 && words.every((word) => /^[A-ZƏÖÜĞÇŞİI][\p{Ll}'-]+$/u.test(word));
}

function normalizeDocxSubject(text: string) {
  return text
    .replace(/^(?:Müh|Muh|Sem|Təc|Tec)\s*M\d+(?:\/\d+)?\s*-?\s*/iu, '')
    .replace(/\s+/g, ' ')
    .replace(/\s*-\s*/g, '-')
    .replace(/\s*\/\s*/g, '/')
    .replace(/[.\s]+$/u, '')
    .trim();
}

function extractDocxTopic(text: string) {
  const normalized = text.replace(/\s+/g, ' ').trim();
  const match = normalized.match(/^((?:Müh|Muh|Sem|Təc|Tec)\s*M\d+(?:\/\d+)?)\s*-?\s*(.*)$/iu);
  if (!match) return { topic: '', subjectText: text };
  return {
    topic: match[1].replace(/\s+/g, ' ').trim(),
    subjectText: match[2].trim() || text,
  };
}

export function parseDocxCell(text: string, matchNames: NameMatcher, subjectNames: Set<string>) {
  const lines = text
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean);

  if (lines.length === 0) {
    return { subject: '', teacher: '', topic: '', room: null as string | null };
  }

  const roomMarkerIndex = lines.findIndex((line) => /(mühazirə zalı|muhazire zali|auditoriya|sinif|kabinet)/iu.test(line));
  let room: string | null = null;
  let contentLines = [...lines];

  if (roomMarkerIndex >= 0) {
    const roomLine = lines[roomMarkerIndex];
    const roomMatch = roomLine.match(/^(.*?)(mühazirə zalı.*|muhazire zali.*|auditoriya.*|sinif.*|kabinet.*)$/iu);
    if (roomMatch) {
      const teacherPrefix = roomMatch[1].trim();
      room = roomMatch[2].trim();
      contentLines = lines.slice(0, roomMarkerIndex);
      if (teacherPrefix) {
        contentLines.push(teacherPrefix);
      }
    } else {
      room = lines.slice(roomMarkerIndex).join(' ').replace(/\s+/g, ' ').trim();
      contentLines = lines.slice(0, roomMarkerIndex);
    }
  }

  let subject = '';
  let teacher = '';

  // 1. Teachers with an account: their exact full name, in either word order.
  const subjectLines: string[] = [];
  const teacherParts: string[] = [];
  for (const line of contentLines) {
    const spans = matchNames(line);
    if (spans.length === 0) {
      subjectLines.push(line);
      continue;
    }
    const normalizedLine = line.normalize('NFC').replace(/\s+/g, ' ');
    const before = normalizedLine.slice(0, spans[0].start).trim();
    if (before && !isTitleOnly(before)) {
      subjectLines.push(before.replace(/[.\-–—,\s]+$/u, '').trim());
      teacherParts.push(normalizedLine.slice(spans[0].start).trim());
    } else {
      teacherParts.push(normalizedLine.trim());
    }
  }

  if (teacherParts.length > 0) {
    teacher = teacherParts.join(' / ');
    subject = subjectLines.join(' ');
  } else {
    // 2. Short form "Surname I." (older schedules), then a last line that reads like a full name.
    const combined = contentLines.join(' ').replace(/\s+/g, ' ').trim();
    const { subjectPart, teacherPart } = extractTeacherSuffix(combined);
    subject = subjectPart;
    teacher = teacherPart;

    const lastLine = contentLines[contentLines.length - 1] || '';
    if (!teacher && contentLines.length >= 2 && (looksLikeTeacher(lastLine) || looksLikeFullName(lastLine, subjectNames))) {
      teacher = lastLine;
      subject = contentLines.slice(0, -1).join(' ');
    }
  }

  // "(mühazirə)", "(seminar)", "(təcrübə)" in the cell name the kind of lesson; the label is not part
  // of the subject name.
  const lessonKind = lessonKindFromText(subject);
  if (lessonKind) subject = subject.replace(/\s*\((mühazirə|muhazire|seminar|təcrübə|məşğələ|kollokvium)\)/giu, ' ').replace(/\s+/g, ' ').trim();
  const topicInfo = extractDocxTopic(subject);
  subject = normalizeDocxSubject(topicInfo.subjectText);
  teacher = teacher.replace(/\s+/g, ' ').trim();

  return { subject, teacher, topic: topicInfo.topic, room, ...(lessonKind ? { lessonKind } : {}) };
}

const MAX_DOCX_UNCOMPRESSED_BYTES = 64 * 1024 * 1024;
const MAX_DOCX_ENTRIES = 10_000;
const ZIP_EOCD_SIGNATURE = 0x06054b50;
const ZIP_CENTRAL_DIRECTORY_SIGNATURE = 0x02014b50;

// A .docx is a zip. mammoth inflates it fully in memory, so the sizes declared in the central
// directory are checked first to stop a small "zip bomb" from exhausting memory.
type ZipEntryInfo = { method: number; compressedSize: number; localHeaderOffset: number };

function assertDocxWithinLimits(bytes: Uint8Array): ZipEntryInfo[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const length = bytes.byteLength;
  const earliestEocd = Math.max(0, length - 22 - 0xffff);
  let eocdOffset = -1;
  for (let offset = length - 22; offset >= earliestEocd; offset -= 1) {
    if (view.getUint32(offset, true) === ZIP_EOCD_SIGNATURE) {
      eocdOffset = offset;
      break;
    }
  }
  if (eocdOffset === -1) {
    throw new Error('DOCX faylının quruluşu düzgün deyil');
  }

  const entryCount = view.getUint16(eocdOffset + 10, true);
  const directoryOffset = view.getUint32(eocdOffset + 16, true);
  if (entryCount > MAX_DOCX_ENTRIES || directoryOffset >= length) {
    throw new Error('Bu DOCX formatı dəstəklənmir');
  }

  let offset = directoryOffset;
  let totalUncompressed = 0;
  const entries: ZipEntryInfo[] = [];
  for (let index = 0; index < entryCount; index += 1) {
    if (offset + 46 > length || view.getUint32(offset, true) !== ZIP_CENTRAL_DIRECTORY_SIGNATURE) {
      throw new Error('DOCX faylının məzmun siyahısı zədələnib');
    }
    const uncompressedSize = view.getUint32(offset + 24, true);
    if (uncompressedSize === 0xffffffff) {
      throw new Error('ZIP64 DOCX faylları dəstəklənmir');
    }
    totalUncompressed += uncompressedSize;
    if (totalUncompressed > MAX_DOCX_UNCOMPRESSED_BYTES) {
      throw new Error('DOCX faylının açılmış məzmunu çox böyükdür');
    }
    const nameLength = view.getUint16(offset + 28, true);
    const extraLength = view.getUint16(offset + 30, true);
    const commentLength = view.getUint16(offset + 32, true);
    entries.push({
      method: view.getUint16(offset + 10, true),
      compressedSize: view.getUint32(offset + 20, true),
      localHeaderOffset: view.getUint32(offset + 42, true),
    });
    offset += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

const ZIP_LOCAL_HEADER_SIGNATURE = 0x04034b50;

// Inflates a deflate stream and stops as soon as it yields more than `budget` bytes.
async function inflatedSizeWithin(data: Uint8Array, budget: number) {
  const stream = new Blob([data.slice()]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  const reader = stream.getReader();
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return total;
      total += value.byteLength;
      if (total > budget) throw new Error('DOCX faylının açılmış məzmunu çox böyükdür');
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

// The central directory states the sizes, but a crafted archive can understate them. Every entry
// is therefore inflated once with a byte budget before mammoth is allowed to unpack the file.
async function assertDocxActualSizeWithinLimits(bytes: Uint8Array, entries: ZipEntryInfo[]) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let budget = MAX_DOCX_UNCOMPRESSED_BYTES;
  for (const entry of entries) {
    const header = entry.localHeaderOffset;
    if (header + 30 > bytes.byteLength || view.getUint32(header, true) !== ZIP_LOCAL_HEADER_SIGNATURE) {
      throw new Error('DOCX faylı zədələnib');
    }
    const start = header + 30 + view.getUint16(header + 26, true) + view.getUint16(header + 28, true);
    const end = start + entry.compressedSize;
    if (end > bytes.byteLength) throw new Error('DOCX faylı zədələnib');
    const data = bytes.subarray(start, end);
    if (entry.method === 0) budget -= data.byteLength;
    else if (entry.method === 8) budget -= await inflatedSizeWithin(data, budget);
    else throw new Error('Bu DOCX formatı dəstəklənmir');
    if (budget < 0) throw new Error('DOCX faylının açılmış məzmunu çox böyükdür');
  }
}

async function parseDocxRows(bytes: Uint8Array, courseOverride: number | null | undefined, options: ScheduleParseOptions) {
  await assertDocxActualSizeWithinLimits(bytes, assertDocxWithinLimits(bytes));
  const mammothModule = await import('mammoth');
  const mammoth = (mammothModule as any).default ?? mammothModule;
  // mammoth reads `buffer` in Node and `arrayBuffer` in its browser build (demo mode).
  const result = await mammoth.convertToHtml({ buffer: bytes, arrayBuffer: bytes });
  const matchNames = buildNameMatcher(options.teacherNames || []);
  const subjectNames = new Set((options.subjectNames || []).map(normalizePersonName).filter(Boolean));
  const html = String(result?.value || '');
  if (html.length > MAX_DOCX_HTML_LENGTH) {
    throw new Error('DOCX faylının açılmış məzmunu çox böyükdür');
  }
  const tables = [...html.matchAll(/<table\b[^>]*>[\s\S]*?<\/table>/gi)].map((match) => match[0]);
  const textWithoutTables = extractHtmlText(html.replace(/<table\b[^>]*>[\s\S]*?<\/table>/gi, ' '));

  const inferredCourseMatch =
    textWithoutTables.match(/kurs\s*(\d+)/iu) ||
    html.match(/Kurs\s+(\d+)\s+Taq[ıi]m/iu);
  const inferredCourse = inferredCourseMatch ? Number(inferredCourseMatch[1]) : NaN;
  const course = Number.isFinite(Number(courseOverride)) && Number(courseOverride) > 0
    ? Number(courseOverride)
    : inferredCourse;

  const parsedRows: ParsedScheduleRow[] = [];

  for (const tableHtml of tables) {
    const grid = parseHtmlTable(tableHtml);
    const teamHeaderRowIndex = grid.findIndex((row) => row.some((cell) => /taq[ıi]m\s+\d+/iu.test(cell)));
    if (teamHeaderRowIndex === -1) continue;

    const teamByColumn = new Map<number, number>();
    for (let col = 0; col < grid[teamHeaderRowIndex].length; col += 1) {
      const match = String(grid[teamHeaderRowIndex][col] || '').match(/taq[ıi]m\s+(\d+)/iu);
      if (match) {
        teamByColumn.set(col, Number(match[1]));
      }
    }

    const entryMap = new Map<string, ParsedScheduleRow>();
    let currentDate = '';
    let currentLesson = 0;

    for (let rowIndex = teamHeaderRowIndex + 1; rowIndex < grid.length; rowIndex += 1) {
      const row = grid[rowIndex] || [];
      const maybeDate = normalizeDate(row[0]);
      if (maybeDate) currentDate = maybeDate;

      const lessonValue = Number(String(row[1] || '').trim());
      if (Number.isFinite(lessonValue) && lessonTimesOf(lessonValue)) {
        currentLesson = lessonValue;
      }

      if (!currentDate || !currentLesson || !Number.isFinite(course) || course < 1) {
        continue;
      }

      const times = lessonTimesOf(currentLesson)!;
      for (const [columnIndex, team] of teamByColumn.entries()) {
        const cellText = String(row[columnIndex] || '').trim();
        if (!cellText) continue;

        const parsedCell = parseDocxCell(cellText, matchNames, subjectNames);
        if (!parsedCell.subject && !parsedCell.teacher && !parsedCell.room) continue;

        const key = `${currentDate}|${currentLesson}|${team}`;
        const existing = entryMap.get(key) || {
          course,
          team,
          date: currentDate,
          startTime: times.startTime,
          endTime: times.endTime,
          teacher: '',
          subject: '',
          topic: null,
          room: null,
        };

        if (parsedCell.subject) existing.subject = parsedCell.subject;
        if (parsedCell.teacher) existing.teacher = parsedCell.teacher;
        if (parsedCell.topic) existing.topic = parsedCell.topic;
        if (parsedCell.room) existing.room = parsedCell.room;
        if (parsedCell.lessonKind) existing.lessonKind = parsedCell.lessonKind;

        entryMap.set(key, existing);
      }
    }

    parsedRows.push(...[...entryMap.values()].filter((item) => item.subject && item.teacher));
  }

  return parsedRows;
}

function fileExtension(name: string) {
  const match = String(name || '').toLowerCase().match(/\.[a-z0-9]+$/);
  return match ? match[0] : '';
}

async function readRows(bytes: Uint8Array, originalName: string, courseOverride: number | null | undefined, options: ScheduleParseOptions) {
  const extension = fileExtension(originalName);

  if (extension === '.json') {
    const content = new TextDecoder('utf-8').decode(bytes);
    const parsed = JSON.parse(content.replace(/^\uFEFF/, ''));
    if (Array.isArray(parsed)) return parsed;
    if (Array.isArray(parsed?.schedule)) return parsed.schedule;
    return [];
  }

  if (extension === '.docx') {
    return parseDocxRows(bytes, courseOverride, options);
  }

  throw new Error('Cədvəli JSON və ya DOCX formatında seçin. Excel cədvəlinin birbaşa idxalı dəstəklənmir.');
}

function getRequiredFields(courseOverride?: number | null) {
  return Number.isFinite(Number(courseOverride)) && Number(courseOverride) > 0
    ? ['team', 'date', 'startTime', 'endTime', 'teacher', 'subject']
    : ['course', 'team', 'date', 'startTime', 'endTime', 'teacher', 'subject'];
}

const REQUIRED_FIELD_ALIASES: Record<string, string[]> = {
  course: ['course', 'kurs'],
  team: ['team', 'taqim', 'taqım', 'qrup', 'group'],
  date: ['date', 'tarix'],
  startTime: ['startTime', 'start', 'baslama', 'başlama', 'baslangic', 'başlanğıc', 'time', 'saat', 'vaxt'],
  endTime: ['endTime', 'end', 'bitis', 'bitiş', 'son', 'time', 'saat', 'vaxt'],
  teacher: ['teacher', 'muellim', 'müəllim', 'müellim'],
  subject: ['subject', 'fenn', 'fənn', 'ders', 'dərs'],
};

export type ScheduleUploadResult =
  | { rows: ParsedScheduleRow[]; error: null }
  | { rows: []; error: string };

// Reads and validates the file in one pass (it used to be parsed twice: validate, then parse).
export async function parseScheduleUpload(
  bytes: Uint8Array,
  originalName: string,
  courseOverride?: number | null,
  options: ScheduleParseOptions = {}
): Promise<ScheduleUploadResult> {
  let rows: any[];
  try {
    rows = await readRows(bytes, originalName, courseOverride, options);
  } catch {
    return { rows: [], error: 'Cədvəl faylını oxumaq mümkün olmadı' };
  }

  if (!Array.isArray(rows) || rows.length === 0) {
    return { rows: [], error: 'Cədvəl faylı boşdur və ya formatı yanlışdır' };
  }

  const requiredFields = getRequiredFields(courseOverride);
  const hasRequiredFields = rows.some((row: any) =>
    requiredFields.every((field) => getRawValue(row, REQUIRED_FIELD_ALIASES[field] || [field]) !== undefined)
  );
  if (!hasRequiredFields) {
    return {
      rows: [],
      error: Number.isFinite(Number(courseOverride)) && Number(courseOverride) > 0
        ? 'Cədvəldə tələb olunan sahələr yoxdur (taqım, tarix, başlama vaxtı, bitmə vaxtı, müəllim, fənn)'
        : 'Cədvəldə tələb olunan sahələr yoxdur (kurs, taqım, tarix, başlama vaxtı, bitmə vaxtı, müəllim, fənn)',
    };
  }

  const normalized = rows
    .map((row: any) => normalizeRow(row, courseOverride))
    .filter((item: ParsedScheduleRow | null): item is ParsedScheduleRow => Boolean(item));
  if (normalized.length === 0) {
    return { rows: [], error: 'Cədvəldə düzgün dərs sətri tapılmadı' };
  }

  return { rows: normalized, error: null };
}
