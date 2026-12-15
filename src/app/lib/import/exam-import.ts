// Turns a results table from a file into exam scores for cadets: finds the columns (card number,
// name, score), matches every row to a cadet of the course and checks the score against the scheme.
import { hasOneDecimal, roundScore } from '@backend/services/examScoring';
import { ordinal } from '@backend/services/ordinals';

export type ImportStudent = {
  id: number;
  name: string;
  number: string;
  team: number;
  admitted: boolean;
  admissionIssues: string[];
  currentScore: number | null;
};

// Column indexes; AUTO means "search the whole row" (name) or "the last number in the row" (score).
export const AUTO = -1;
export const NONE = -2;
export type ColumnMapping = { headerRow: number; number: number; name: number; score: number };

export type ImportRow = {
  line: number;
  fileNumber: string;
  fileName: string;
  fileScore: string;
  student?: ImportStudent;
  score?: number | null;
  status: 'save' | 'same' | 'empty' | 'error';
  message?: string;
};

export type ImportAnalysis = {
  rows: ImportRow[];
  toSave: ImportRow[];
  missing: ImportStudent[];
  counts: { save: number; overwrite: number; same: number; empty: number; error: number };
};

const LETTERS: Record<string, string> = { ə: 'e', ı: 'i', ö: 'o', ü: 'u', ğ: 'g', ş: 's', ç: 'c' };
// Patronymic suffixes ("Elçin oğlu") do not tell cadets apart.
const NAME_NOISE = new Set(['oglu', 'ogl', 'qizi', 'qiz', 'kursant', 'leytenant', 'serjant']);

export function simplify(text: string) {
  return String(text || '')
    .replace(/[İI]/g, 'i')
    .toLowerCase()
    .replace(/[əıöüğşç]/g, (letter) => LETTERS[letter])
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9а-яё]+/g, ' ')
    .trim();
}

const nameTokens = (text: string) => simplify(text).split(' ').filter((token) => token.length > 1 && !NAME_NOISE.has(token) && !/^\d+$/.test(token));
const normalizeNumber = (text: string) => String(text || '').replace(/\s+/g, '').toUpperCase();

export type ScoreParse = { kind: 'empty' } | { kind: 'absent' } | { kind: 'number'; value: number } | { kind: 'text' };

// Marks of a cadet who did not sit the exam: "q/b" (qayıb), "gəlməyib", "yoxdur".
const ABSENT = /^(q ?b|qayib|gelmeyib|gelmedi|yox|yoxdur|istirak etmeyib|uzrlu|uzrsuz)$/;

// "7,5", "7.5", "7.5 bal" -> 7.5; an empty cell or a dash means no result.
export function parseScore(text: string): ScoreParse {
  const value = String(text ?? '').trim();
  if (value === '' || /^[-–—]+$/.test(value)) return { kind: 'empty' };
  const match = value.replace(',', '.').match(/^(\d+(?:\.\d+)?)(?:\s*(?:bal|b\.?))?$/i);
  if (!match) return ABSENT.test(simplify(value)) ? { kind: 'absent' } : { kind: 'text' };
  return { kind: 'number', value: Number(match[1]) };
}

export class StudentIndex {
  private byNumber = new Map<string, ImportStudent>();
  private tokens: Array<{ student: ImportStudent; tokens: string[] }>;

  constructor(students: ImportStudent[]) {
    students.forEach((student) => this.byNumber.set(normalizeNumber(student.number), student));
    this.tokens = students.map((student) => ({ student, tokens: nameTokens(student.name) }));
  }

  number(text: string) {
    return this.byNumber.get(normalizeNumber(text));
  }

  // A cadet matches when every word of their name is in the text ("Abbasov Sadiq" in
  // "Abbasov Sadiq Elçin oğlu"); with several candidates the one with the most words wins.
  name(text: string): { student?: ImportStudent; ambiguous?: ImportStudent[] } {
    const sequence = simplify(text).split(' ').filter(Boolean);
    const words = new Set(nameTokens(text));
    if (words.size === 0) return {};
    const candidates = this.tokens.filter(({ tokens }) => tokens.length > 0 && tokens.every((token) => words.has(token)));
    if (candidates.length === 0) return {};
    const best = Math.max(...candidates.map(({ tokens }) => tokens.length));
    const top = candidates.filter(({ tokens }) => tokens.length === best);
    if (top.length === 1) return { student: top[0].student };
    // "Ağayev Ülvi Kamran oğlu" is Ağayev Ülvi, not Ağayev Kamran: the word before "oğlu"/"qızı"
    // is the father's name, and a cadet's own surname and name stand next to each other.
    const patronymics = new Set(sequence.filter((_, index) => /^(oglu|ogl|qizi|qiz)$/.test(sequence[index + 1] || '')));
    const penalty = (tokens: string[]) => {
      const positions = tokens.map((token) => sequence.indexOf(token)).sort((a, b) => a - b);
      const adjacent = positions.every((position, index) => index === 0 || position === positions[index - 1] + 1);
      return (tokens.some((token) => patronymics.has(token)) ? 2 : 0) + (adjacent ? 0 : 1);
    };
    const lowest = Math.min(...top.map(({ tokens }) => penalty(tokens)));
    const preferred = top.filter(({ tokens }) => penalty(tokens) === lowest).map(({ student }) => student);
    return preferred.length === 1 ? { student: preferred[0] } : { ambiguous: preferred };
  }

  // A scan's reading can get a letter wrong ("Kərimav", "Hüseyn1i"): the one cadet each of whose
  // name words (of four letters or more) is in the text with at most one letter wrong, two in all,
  // when no other cadet comes as close. Meant for a platoon (25 cadets at most), not a whole course.
  near(text: string): ImportStudent | undefined {
    const words = nameTokens(text);
    if (words.length === 0) return undefined;
    const scored = this.tokens
      .filter(({ tokens }) => tokens.length > 0)
      .map(({ student, tokens }) => {
        let total = 0;
        for (const token of tokens) {
          const distance = Math.min(...words.map((word) => editDistance(token, word)));
          if (distance > (token.length >= 4 ? 1 : 0)) return { student, total: Infinity };
          total += distance;
        }
        return { student, total };
      })
      .filter((item) => item.total <= 2)
      .sort((a, b) => a.total - b.total);
    if (scored.length === 0 || (scored.length > 1 && scored[1].total === scored[0].total)) return undefined;
    return scored[0].student;
  }
}

// Letters to add, drop or change to turn one word into the other.
function editDistance(a: string, b: string) {
  if (Math.abs(a.length - b.length) > 2) return 3;
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    const current = [i];
    for (let j = 1; j <= b.length; j += 1) current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    previous = current;
  }
  return previous[b.length];
}

const SCORE_HEADER = /\b(bal|ball|netice|score|imtahan|yekun|qiymet|bali)\b/;
const NUMBER_HEADER = /\b(vesiqe|sexsi|nomre|kod|id|number)\b/;

export function columnCount(rows: string[][]) {
  return rows.reduce((max, row) => Math.max(max, row.length), 0);
}

/** Guesses the columns from the data itself: the column full of known card numbers, the one
 *  full of known names, and the one with scores within the exam's range. */
export function detectMapping(rows: string[][], students: ImportStudent[], maxScore: number): ColumnMapping {
  const index = new StudentIndex(students);
  const width = columnCount(rows);
  const columns = Array.from({ length: width }, (_, column) => column);
  const cell = (row: string[], column: number) => (row[column] ?? '').trim();
  const countIn = (column: number, test: (value: string) => boolean) => rows.reduce((sum, row) => sum + (test(cell(row, column)) ? 1 : 0), 0);
  const pick = (scores: number[]) => {
    const best = Math.max(0, ...scores);
    return best > 0 ? scores.indexOf(best) : NONE;
  };

  const number = pick(columns.map((column) => countIn(column, (value) => Boolean(value && index.number(value)))));
  const name = pick(columns.map((column) => (column === number ? 0 : countIn(column, (value) => Boolean(value && index.name(value).student)))));

  // Rows that belong to a cadet; the header is the last row above the first of them.
  const studentRow = (row: string[]) =>
    (number !== NONE && index.number(cell(row, number))) || (name !== NONE && index.name(cell(row, name)).student) || index.name(row.join(' ')).student;
  const firstData = rows.findIndex((row) => studentRow(row));
  const headerRow = firstData > 0
    ? (() => {
        for (let row = firstData - 1; row >= Math.max(0, firstData - 5); row -= 1) {
          if (rows[row].filter((value) => String(value || '').trim()).length >= 2) return row;
        }
        return -1;
      })()
    : -1;
  const header = headerRow >= 0 ? rows[headerRow].map((value) => simplify(value)) : [];
  const dataRows = rows.filter((row, rowIndex) => rowIndex > headerRow && studentRow(row));

  const inRange = (value: string) => {
    const parsed = parseScore(value);
    return parsed.kind === 'number' && parsed.value <= maxScore;
  };
  // A row-number column (1, 2, 3, ...) looks like scores but is not.
  const isSequence = (column: number) =>
    dataRows.length > 2 && dataRows.every((row, rowIndex) => rowIndex === 0 || Number(cell(row, column)) === Number(cell(dataRows[rowIndex - 1], column)) + 1);
  const scoreCandidates = columns.filter((column) => column !== number && column !== name && !isSequence(column));
  const byHeader = scoreCandidates.filter((column) => SCORE_HEADER.test(header[column] || '') && !NUMBER_HEADER.test(header[column] || ''));
  const rated = (byHeader.length ? byHeader : scoreCandidates).map((column) => ({
    column,
    hits: dataRows.filter((row) => inRange(cell(row, column))).length,
  }));
  const bestHits = Math.max(0, ...rated.map((item) => item.hits));
  // Of equally good columns the rightmost: the result usually comes last.
  const score = bestHits > 0 ? rated.filter((item) => item.hits === bestHits).pop()!.column : AUTO;

  // Without a column of full names (surname and name split into columns) the whole row is searched.
  return { headerRow, number, name: name !== NONE ? name : AUTO, score };
}

export function analyzeRows(
  rows: string[][],
  mapping: ColumnMapping,
  students: ImportStudent[],
  maxScore: number,
  type: 'midterm' | 'semester'
): ImportAnalysis {
  const index = new StudentIndex(students);
  const cell = (row: string[], column: number) => (column >= 0 ? (row[column] ?? '').trim() : '');
  const result: ImportRow[] = [];
  const seen = new Map<number, ImportRow>();

  rows.forEach((row, rowIndex) => {
    if (rowIndex <= mapping.headerRow) return;
    if (!row.some((value) => String(value || '').trim())) return;
    const fileNumber = cell(row, mapping.number);
    const fileName = mapping.name === AUTO ? '' : cell(row, mapping.name);
    const scoreText = mapping.score === AUTO
      ? [...row].reverse().find((value) => parseScore(value).kind === 'number' && !index.number(value)) ?? ''
      : cell(row, mapping.score);
    const base = { line: rowIndex + 1, fileNumber, fileName, fileScore: scoreText };

    let student = fileNumber ? index.number(fileNumber) : undefined;
    let message: string | undefined;
    if (!student) {
      const byName = index.name(mapping.name === AUTO ? row.join(' ') : fileName);
      student = byName.student;
      if (byName.ambiguous) message = `Ad bir neçə kursanta uyğun gəlir: ${byName.ambiguous.map((item) => `${item.name} (${ordinal(item.team)} taqım)`).join(', ')}`;
    }
    const parsed = parseScore(scoreText);

    if (!student) {
      // Titles, totals and signatures have neither a card number nor a score: not worth listing.
      if (!message && !fileNumber && parsed.kind !== 'number') return;
      result.push({
        ...base,
        status: 'error',
        message: message || (fileNumber ? `${fileNumber}: bu kursda belə vəsiqə nömrəsi yoxdur` : 'Kursant tanınmadı'),
      });
      return;
    }
    if (parsed.kind === 'empty' || parsed.kind === 'absent') {
      const message = parsed.kind === 'absent' ? `«${scoreText}» — imtahanda olmayıb, dəyişdirilməyəcək` : 'Bal yazılmayıb — dəyişdirilməyəcək';
      result.push({ ...base, student, score: null, status: 'empty', message });
      return;
    }
    if (parsed.kind === 'text') {
      result.push({ ...base, student, status: 'error', message: `«${scoreText}» bal deyil` });
      return;
    }
    // Excel keeps 7.5 as 7.4999999; anything beyond one decimal is a real error.
    const value = Math.abs(parsed.value - roundScore(parsed.value)) < 1e-6 ? roundScore(parsed.value) : parsed.value;
    if (value > maxScore) {
      result.push({ ...base, student, status: 'error', message: `Bal 0-${maxScore} arasında olmalıdır` });
      return;
    }
    if (!hasOneDecimal(value)) {
      result.push({ ...base, student, status: 'error', message: 'Bal bir onluq rəqəmlə yazılmalıdır (məs. 7.5)' });
      return;
    }
    if (type === 'semester' && !student.admitted) {
      result.push({ ...base, student, status: 'error', message: `İmtahana buraxılmayıb: ${student.admissionIssues.join('; ')}` });
      return;
    }
    const previous = seen.get(student.id);
    if (previous) {
      if (previous.score === value) return;
      previous.status = 'error';
      previous.message = `Faylda iki dəfə var (sətir ${previous.line} və ${rowIndex + 1}), ballar fərqlidir`;
      result.push({ ...base, student, status: 'error', message: previous.message });
      return;
    }
    const entry: ImportRow = { ...base, student, score: value, status: student.currentScore === value ? 'same' : 'save' };
    seen.set(student.id, entry);
    result.push(entry);
  });

  const toSave = result.filter((row) => row.status === 'save');
  const present = new Set(result.filter((row) => row.student).map((row) => row.student!.id));
  return {
    rows: result,
    toSave,
    missing: students.filter((student) => !present.has(student.id)),
    counts: {
      save: toSave.length,
      overwrite: toSave.filter((row) => row.student!.currentScore !== null).length,
      same: result.filter((row) => row.status === 'same').length,
      empty: result.filter((row) => row.status === 'empty').length,
      error: result.filter((row) => row.status === 'error').length,
    },
  };
}
