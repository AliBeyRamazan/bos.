// "Ağıllı idxal": recognises what a file is from its content and name, so one button takes the
// academy's own files:
// - exam results as the test system exports them (Moodle "S.A.A / Username / Qrup / Bal / Qiymət",
//   a whole course with the platoon in "Taqım-20[I][Əyani]"; the subject and the midterm in the file
//   name, "MH-1-Aralıq-1-grades.xlsx") or any table with a name and a score column;
// - the midterm timetable ("aralıq yoxlamaların cədvəli": per course block, each subject's I and II
//   stage with date, time and topics).
// Nothing is saved here: the dialog shows what was read and saves it through the usual API.
import type { TableSheet } from './read-table';
import { parseScore, simplify, type ScoreParse } from './exam-import';

export type ExamFileRow = {
  line: number;
  fullName: string;
  username: string;
  course: number | null;
  team: number | null;
  scoreText: string;
  label: string;
  parsed: ScoreParse;
  // How sure the OCR is of the row (0–100); absent for files with text.
  confidence?: number;
};

export type ExamFile = {
  kind: 'exam-results';
  sheetName: string;
  rows: ExamFileRow[];
  examType: 'midterm' | 'semester';
  sequence: number;
  // The subject as the file names it ("MH-1", "XDİAK-2" or a full name), to match to the catalog.
  subjectHint: string;
  examDate: string;
  courseHint: number | null;
  // The highest score in the file: 10 for the test system's 10-point results.
  fileMax: number;
  // The scale the score column's header names ("Grade/10.00"), if it does.
  scale: number | null;
  // Read from a scan: the rows carry the OCR's confidence and need a look before saving.
  ocr?: boolean;
};

export type MidtermScheduleItem = {
  course: number;
  it: boolean;
  subject: string;
  // How it was written ("yazılı", "praktiki"), when the timetable says so.
  form: string;
  sequence: 1 | 2;
  date: string;
  time: string;
  topics: string;
};

export type MidtermScheduleFile = { kind: 'midterm-schedule'; items: MidtermScheduleItem[] };
export type SmartFile = ExamFile | MidtermScheduleFile | { kind: 'unknown'; message: string };

const ROMAN: Record<string, number> = { i: 1, ii: 2, iii: 3, iv: 4, v: 5, vi: 6 };
const NAME_HEADERS = new Set(['s a a', 'saa', 'a s a', 'ad soyad', 'soyad ad', 'ad soyad ata adi', 'soyad ad ata adi', 'soyadi adi', 'soyadi adi ata adi', 'kursant', 'kursantin adi', 'fio', 'tam ad', 'adi soyadi']);
const isNameHeader = (text: string) => NAME_HEADERS.has(text) || /^(soyad|ad soyad|s a a)\b/.test(text);
// "Bal", "Grade/10.00", "Qiymət/10,00", "Bal (10 üzərindən)": a score, with its scale when the header names it.
const SCORE_HEADER = /^(bal|ball|bali|netice|yekun bal|score|grade|qiymet)(?: (\d+)(?: \d+)?(?: uzerinden)?| (\d+) uzerinden)?$/;
const isScoreHeader = (text: string) => SCORE_HEADER.test(text) && !/^(qiymet|qiymeti)$/.test(text);
const headerScale = (text: string) => Number(text.match(SCORE_HEADER)?.[2] || text.match(SCORE_HEADER)?.[3] || 0) || null;
const isLabelHeader = (text: string) => /^(qiymet|qiymeti)$/.test(text);
const isGroupHeader = (text: string) => /^(qrup|qruplar|taqim|qrup taqim|group|groups)$/.test(text);
// A name split over columns (the test system's "Surname" and "First name").
const isSurnameHeader = (text: string) => /^(soyad|soyadi|surname|last name|familiya)$/.test(text);
const isFirstNameHeader = (text: string) => /^(ad|adi|first name|imya)$/.test(text);
const isFatherHeader = (text: string) => /^(ata adi|atasinin adi|father s name|otchestvo)$/.test(text);
// Summary lines under the test system's table.
const isSummaryLine = (text: string) => /^(overall average|umumi orta|orta|cemi|yekun)\b/.test(simplify(text));
const isUserHeader = (text: string) => /^(username|istifadeci adi|login|istifadeci)$/.test(text);

const pad = (value: number) => String(value).padStart(2, '0');
const isoOf = (year: number, month: number, day: number) =>
  year > 1900 && month >= 1 && month <= 12 && day >= 1 && day <= 31 ? `${year}-${pad(month)}-${pad(day)}` : '';

/** "2026-05-22 00:00:00", "22.05.2026", "22/05/2026" or an Excel day number → "2026-05-22". */
export function readDate(text: string) {
  const value = String(text || '').trim();
  let match = value.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (match) return isoOf(Number(match[1]), Number(match[2]), Number(match[3]));
  match = value.match(/^(\d{1,2})[./](\d{1,2})[./](\d{4})/);
  if (match) return isoOf(Number(match[3]), Number(match[2]), Number(match[1]));
  if (/^\d{5}(\.\d+)?$/.test(value)) {
    const serial = Math.floor(Number(value));
    if (serial > 30000 && serial < 60000) return new Date(Date.UTC(1899, 11, 30) + serial * 86400000).toISOString().slice(0, 10);
  }
  return '';
}

/** "Taqım-20[I][Əyani]" → platoon 20 of the 1st course; "20" → platoon 20; "2-ci kurs 5-ci taqım" too. */
export function readGroup(text: string): { course: number | null; team: number | null } {
  const value = String(text || '');
  const roman = value.match(/\[(I{1,3}|IV|V|VI)\]/i);
  const course = roman ? ROMAN[roman[1].toLowerCase()] : Number(value.match(/(\d)\s*-?\s*(?:ci|cı|cu|cü)?\s*kurs/i)?.[1]) || null;
  const team = Number(value.match(/taq[ıi]m\D{0,3}(\d{1,3})/i)?.[1] || value.match(/(\d{1,3})\s*-?\s*(?:ci|cı|cu|cü)?\s*taq[ıi]m/i)?.[1] || (/^\s*\d{1,3}\s*$/.test(value) ? value : '')) || null;
  return { course, team };
}

/** What the file name says: "XDİAK-2-Aralıq-2-grades.xlsx" → the 2nd midterm of "XDİAK-2". */
export function readFileName(fileName: string) {
  const base = fileName.replace(/\.[a-z0-9]+$/i, '');
  const midterm = base.match(/aral[ıi]q[\s_.-]*(\d)/i);
  const semester = !midterm && /semestr|imtahan|yekun|final/i.test(base);
  const subjectHint = base
    .replace(/[\s_.-]*aral[ıi]q.*$/i, '')
    .replace(/[\s_.-]*(semestr|imtahan|yekun|final).*$/i, '')
    .replace(/[\s_.-]*(grades|qiymətlər|qiymetler|nəticələr|neticeler)\s*$/i, '')
    .trim();
  return { examType: (semester ? 'semester' : 'midterm') as 'midterm' | 'semester', sequence: midterm ? Number(midterm[1]) : 1, subjectHint };
}

// Initials of a subject's words without "və", with its part number: "Mülki hüquq-1" → "mh 1",
// "Xarici dildə işgüzar və akademik kommunikasiya" → "xdiak".
function abbreviation(subject: string) {
  const clean = subject.replace(/\[[^\]]*\]/g, ' ').replace(/\([^)]*\)/g, ' ');
  const number = clean.match(/[-–]\s*(\d+)\s*$/)?.[1];
  const words = simplify(clean.replace(/[-–]\s*\d+\s*$/, '')).split(' ').filter((word) => word && word !== 've' && !/^\d+$/.test(word));
  return [words.map((word) => word[0]).join(''), number].filter(Boolean).join(' ');
}

const withoutNumber = (text: string) => text.replace(/\s\d+$/, '');
const itMark = (subject: string) => /\[\s*[İI]T\s*\]/i.test(subject);

// The word stems of a subject (4 letters, words longer than 3) and its part number, for names that
// differ in endings or spelling: "İnzibati prosessual hüquq" and "İnzibati-prossesual hüquq".
function stems(subject: string) {
  const clean = subject.replace(/\[[^\]]*\]/g, ' ').replace(/\([^)]*\)/g, ' ');
  const number = clean.match(/[-–]\s*(\d+)\s*$/)?.[1] || '';
  const words = simplify(clean.replace(/[-–]\s*\d+\s*$/, '')).split(' ').filter((word) => word.length > 3 && !/^\d+$/.test(word));
  return { stems: new Set(words.map((word) => word.slice(0, 4))), number };
}

const SIMILAR = 0.75;

/** The catalog subject a file means: by full name, by initials, then by similar words (approximate). */
export function matchSubjectDetailed(hint: string, subjects: string[], it?: boolean): { subject: string; approximate: boolean } | null {
  const key = simplify(hint.replace(/\([^)]*\)/g, ' ').replace(/[-–]\s*(\d+)\s*$/, ' $1'));
  if (!key) return null;
  const rank = (subject: string) => (it === undefined ? 0 : itMark(subject) === it ? 0 : 1);
  const pick = (found: string[]) => (found.length ? [...found].sort((left, right) => rank(left) - rank(right))[0] : null);
  const byName = (subject: string) => simplify(subject.replace(/\[[^\]]*\]/g, ' ').replace(/[-–]\s*(\d+)\s*$/, ' $1'));
  const exact =
    pick(subjects.filter((subject) => byName(subject) === key)) ||
    pick(subjects.filter((subject) => abbreviation(subject) === key || simplify(subject) === key)) ||
    pick(subjects.filter((subject) => withoutNumber(abbreviation(subject)) === withoutNumber(key) || withoutNumber(byName(subject)) === withoutNumber(key))) ||
    pick(subjects.filter((subject) => byName(subject).startsWith(key) || key.startsWith(byName(subject))));
  if (exact) return { subject: exact, approximate: false };
  const wanted = stems(hint);
  if (!wanted.stems.size) return null;
  const scored = subjects
    .map((subject) => {
      const other = stems(subject);
      if (other.number !== wanted.number) return { subject, score: 0 };
      const shared = [...wanted.stems].filter((stem) => other.stems.has(stem)).length;
      return { subject, score: shared / new Set([...wanted.stems, ...other.stems]).size };
    })
    .filter((item) => item.score >= SIMILAR);
  if (!scored.length) return null;
  const best = Math.max(...scored.map((item) => item.score));
  const top = pick(scored.filter((item) => item.score === best).map((item) => item.subject));
  // Two different subjects equally close are left to a person.
  const tied = new Set(scored.filter((item) => item.score === best).map((item) => item.subject.replace(/\s*\[[^\]]*\]/g, '')));
  return top && tied.size === 1 ? { subject: top, approximate: true } : null;
}

export function matchSubject(hint: string, subjects: string[], it?: boolean): string | null {
  return matchSubjectDetailed(hint, subjects, it)?.subject ?? null;
}

function findExamTable(sheet: TableSheet) {
  for (let row = 0; row < Math.min(sheet.rows.length, 40); row += 1) {
    const cells = sheet.rows[row].map((cell) => simplify(cell));
    const name = cells.findIndex(isNameHeader);
    const surname = cells.findIndex(isSurnameHeader);
    const first = cells.findIndex(isFirstNameHeader);
    const score = cells.findIndex(isScoreHeader);
    const label = cells.findIndex(isLabelHeader);
    if ((name < 0 && (surname < 0 || first < 0)) || (score < 0 && label < 0)) continue;
    return {
      headerRow: row,
      // The name: one column, or surname, first name and father's name put together.
      name: name >= 0 ? [name] : [surname, first, cells.findIndex(isFatherHeader)].filter((column) => column >= 0),
      score,
      scale: score >= 0 ? headerScale(cells[score]) : null,
      label,
      group: cells.findIndex(isGroupHeader),
      username: cells.findIndex(isUserHeader),
    };
  }
  return null;
}

// The header lines above the table: "İmtahan verildiyi tarix: 2026-05-22", "Fənn: ...", "Kurs: II".
function headerFields(rows: string[][], until: number) {
  const fields: { date: string; subject: string; course: number | null } = { date: '', subject: '', course: null };
  for (const row of rows.slice(0, until)) {
    const cells = row.map((cell) => cell.trim()).filter(Boolean);
    const at = cells.findIndex((cell) => /:\s*$/.test(cell) || /:\s*\S/.test(cell));
    if (at < 0) continue;
    const [label, inline] = cells[at].split(/:\s*/);
    const value = (inline || cells[at + 1] || '').trim();
    const key = simplify(label);
    if (/tarix/.test(key) && !fields.date) fields.date = readDate(value);
    else if (/^fenn/.test(key) && value) fields.subject = value;
    else if (/^kurs$/.test(key) && value) fields.course = ROMAN[simplify(value)] || Number(value) || null;
  }
  return fields;
}

function readExamFile(sheet: TableSheet, fileName: string, confidence?: number[]): ExamFile | null {
  const table = findExamTable(sheet);
  if (!table) return null;
  const fromName = readFileName(fileName);
  const fields = headerFields(sheet.rows, table.headerRow);
  const cell = (row: string[], column: number) => (column >= 0 ? String(row[column] ?? '').trim() : '');
  const rows: ExamFileRow[] = [];
  sheet.rows.forEach((row, index) => {
    if (index <= table.headerRow) return;
    const fullName = table.name.map((column) => cell(row, column)).filter(Boolean).join(' ');
    // Signature lines under the table ("Kafedra rəisi:") have no score and end with a colon.
    if (!fullName || /:\s*$/.test(fullName) || isSummaryLine(fullName)) return;
    const scoreText = cell(row, table.score);
    const label = cell(row, table.label);
    let parsed = parseScore(scoreText);
    if (parsed.kind !== 'number') {
      const fromLabel = parseScore(label);
      if (fromLabel.kind === 'absent' || (parsed.kind === 'empty' && fromLabel.kind === 'number')) parsed = fromLabel;
    }
    if (parsed.kind === 'empty' && !label && !cell(row, table.group)) return;
    const group = readGroup(cell(row, table.group));
    rows.push({ line: index + 1, fullName, username: cell(row, table.username), course: group.course, team: group.team, scoreText: scoreText || label, label, parsed, confidence: confidence?.[index] });
  });
  if (!rows.length) return null;
  const numbers = rows.map((row) => (row.parsed.kind === 'number' ? row.parsed.value : 0));
  const courses = [...new Set(rows.map((row) => row.course).filter((course): course is number => course !== null))];
  return {
    kind: 'exam-results',
    sheetName: sheet.name,
    rows,
    examType: fromName.examType,
    sequence: fromName.sequence,
    subjectHint: fields.subject || fromName.subjectHint,
    examDate: fields.date,
    courseHint: fields.course ?? (courses.length === 1 ? courses[0] : null),
    fileMax: Math.max(0, ...numbers),
    scale: table.scale,
  };
}

// "1530 - 1755" → "15:30–17:55".
const timeText = (text: string) => {
  const times = [...String(text || '').matchAll(/(\d{1,2})[:.]?(\d{2})/g)].map((match) => `${pad(Number(match[1]))}:${match[2]}`);
  return times.length >= 2 ? `${times[0]}–${times[1]}` : String(text || '').trim();
};

function readMidtermSchedule(sheets: TableSheet[]): MidtermScheduleFile | null {
  const items: MidtermScheduleItem[] = [];
  for (const sheet of sheets) {
    const header = sheet.rows.findIndex((row) => row.some((cell) => /tedris olunan fenler/.test(simplify(cell))));
    if (header < 0) continue;
    const subjectColumn = sheet.rows[header].findIndex((cell) => /tedris olunan fenler/.test(simplify(cell)));
    // The row under it names each stage's columns: Tarix, Saat, Mövzu (twice).
    const sub = sheet.rows[header + 1]?.map((cell) => simplify(cell)) || [];
    const dates = sub.map((cell, index) => (cell === 'tarix' ? index : -1)).filter((index) => index >= 0);
    if (!dates.length) continue;
    const stages = dates.slice(0, 2).map((date) => ({ date, time: sub.indexOf('saat', date), topics: sub.indexOf('movzu', date) }));
    let course = 0;
    let it = false;
    for (const row of sheet.rows.slice(header + 2)) {
      const filled = row.map((cell) => cell.trim()).filter(Boolean);
      const heading = filled.length === 1 ? filled[0].match(/\b(I{1,3}|IV|V|VI)\s*kurs\b/i) : null;
      if (heading) {
        course = ROMAN[heading[1].toLowerCase()];
        // "İnformasiya təhlükəsizliyi": the dotted İ does not fold to i in a case-insensitive pattern.
        it = /[İIi]nformasiya t[əe]hl/i.test(filled[0]);
        continue;
      }
      const raw = String(row[subjectColumn] || '').trim();
      if (!course || !raw) continue;
      const form = raw.match(/\(([^)]*)\)/)?.[1]?.trim() || '';
      const subject = raw.replace(/\([^)]*\)/g, ' ').replace(/\s*[-–]\s*(\d+)\s*$/, '-$1').replace(/\s+/g, ' ').trim();
      stages.forEach((stage, index) => {
        const date = readDate(String(row[stage.date] || ''));
        if (!date) return;
        items.push({ course, it, subject, form, sequence: (index + 1) as 1 | 2, date, time: stage.time >= 0 ? timeText(row[stage.time]) : '', topics: stage.topics >= 0 ? String(row[stage.topics] || '').trim() : '' });
      });
    }
  }
  return items.length ? { kind: 'midterm-schedule', items } : null;
}

// A scan whose header the OCR could not read: each line with a name and a score is a result (the
// score is the last number of the line, a row number before the name is not); "gəlmədi" or "qayıb"
// marks a missed exam.
function readLooseExam(sheets: TableSheet[], fileName: string, confidence: Map<string, number[]>): ExamFile | null {
  const rows: ExamFileRow[] = [];
  for (const sheet of sheets) {
    sheet.rows.forEach((row, index) => {
      const text = row.join(' ').replace(/\s+/g, ' ').trim();
      const numbers = [...text.matchAll(/(?:^|\s)(\d{1,3}(?:[.,]\d{1,2})?)(?=\s|$)/g)].map((match) => match[1]);
      const absent = /g[əe]lm[əe]di|qay[ıi]b|q\/b/i.test(text);
      const name = text.replace(/\[[^\]]*\]/g, ' ').replace(/[\d.,;:|()/\\\-–—_]+/g, ' ').replace(/\b(g[əe]lm[əe]di|qay[ıi]b|taq[ıi]m)\b/gi, ' ').replace(/\s+/g, ' ').trim();
      const words = name.split(' ').filter((word) => word.length > 1);
      if (words.length < 2 || (!numbers.length && !absent)) return;
      const scoreText = absent ? 'gəlmədi' : numbers[numbers.length - 1];
      const group = readGroup(text);
      rows.push({ line: index + 1, fullName: name, username: '', course: group.course, team: group.team, scoreText, label: '', parsed: parseScore(scoreText), confidence: confidence.get(sheet.name)?.[index] });
    });
  }
  if (!rows.length) return null;
  const fromName = readFileName(fileName);
  return {
    kind: 'exam-results',
    sheetName: sheets[0]?.name || '',
    rows,
    examType: fromName.examType,
    sequence: fromName.sequence,
    subjectHint: fromName.subjectHint,
    examDate: '',
    courseHint: null,
    fileMax: Math.max(0, ...rows.map((row) => (row.parsed.kind === 'number' ? row.parsed.value : 0))),
    scale: null,
    ocr: true,
  };
}

export function detectSmartFile(sheets: TableSheet[], fileName: string, ocrConfidence?: Map<string, number[]>): SmartFile {
  const schedule = readMidtermSchedule(sheets);
  if (schedule) return schedule;
  for (const sheet of sheets) {
    const exam = readExamFile(sheet, fileName, ocrConfidence?.get(sheet.name));
    if (exam) return ocrConfidence ? { ...exam, ocr: true } : exam;
  }
  if (ocrConfidence) {
    const loose = readLooseExam(sheets, fileName, ocrConfidence);
    if (loose) return loose;
  }
  return {
    kind: 'unknown',
    message: 'Faylda nə imtahan nəticələri (ad və bal sütunu), nə də aralıq yoxlamaların cədvəli tapıldı. Kursant siyahısı üçün «Kursant idarəetməsi»ndəki idxaldan istifadə edin.',
  };
}
