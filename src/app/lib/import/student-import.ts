// Turns a cadet list from a file into new cadets: finds the columns (surname, name or one full-name
// column, card number, phone, optionally course and platoon) and checks every row.
import { isValidStudentNumber, normalizeStudentNumber, STUDENT_NUMBER_HINT } from '@backend/services/studentNumber';
import { simplify } from '@/app/lib/import/exam-import';
import { ordinal } from '@backend/services/ordinals';

export const NONE = -1;
export type StudentColumns = {
  headerRow: number;
  surname: number;
  name: number;
  full: number;
  number: number;
  phone: number;
  course: number;
  team: number;
};
export type ColumnKey = Exclude<keyof StudentColumns, 'headerRow'>;

export type StudentImportRow = {
  line: number;
  surname: string;
  name: string;
  studentNumber: string;
  phone: string;
  course: number;
  team: number;
  status: 'add' | 'exists' | 'error';
  message?: string;
};

export type StudentImportAnalysis = {
  rows: StudentImportRow[];
  toAdd: StudentImportRow[];
  counts: { add: number; exists: number; error: number };
};

const HEADERS: Record<ColumnKey, RegExp> = {
  full: /^(soyadi?( ve)? adi?(( ve)? atasinin adi)?|soyad ad( ata adi)?|s a a|fio|tam adi?|kursantin soyadi.*|kursant|kursantlar)$/,
  surname: /^(soyadi?|familiya|surname|last name)$/,
  name: /^(adi?|isim|imya|name|first name)$/,
  number: /(vesiqe|sexsi nomre|nomre|kod|^id$|student number|telebe nomresi)/,
  phone: /(telefon|^tel$|mobil|phone)/,
  course: /^(kurs|kursu)$/,
  team: /^(taqim|taqimi|qrup|vzvod)$/,
};
// The patronymic ("Elçin oğlu") is not stored; it only must not be taken for the name.
const PATRONYMIC_TAIL = /^(oglu|ogl|qizi|qiz)$/;
const AZ_NUMBER = /^az\s?\d{5}$/i;
const PHONE = /^\+?[\d\s()-]{7,}$/;

const cell = (row: string[], column: number) => (column >= 0 ? String(row[column] ?? '').trim() : '');
const width = (rows: string[][]) => rows.reduce((max, row) => Math.max(max, row.length), 0);

export function detectStudentColumns(rows: string[][]): StudentColumns {
  const columns: StudentColumns = { headerRow: -1, surname: NONE, name: NONE, full: NONE, number: NONE, phone: NONE, course: NONE, team: NONE };
  // The header is the first row (of the first 15) that names at least two known columns.
  for (let index = 0; index < Math.min(rows.length, 15); index += 1) {
    const found: Partial<Record<ColumnKey, number>> = {};
    rows[index].forEach((value, column) => {
      const key = simplify(value);
      if (!key) return;
      const match = (Object.keys(HEADERS) as ColumnKey[]).find((name) => found[name] === undefined && HEADERS[name].test(key));
      if (match) found[match] = column;
    });
    if (Object.keys(found).length >= 2) {
      Object.assign(columns, found, { headerRow: index });
      break;
    }
  }
  // Without a header (or a missing column) the data tells: AZ12345 numbers, phone numbers, names.
  const data = rows.slice(columns.headerRow + 1).filter((row) => row.some((value) => String(value || '').trim()));
  const share = (column: number, test: (value: string) => boolean) =>
    data.length ? data.filter((row) => test(cell(row, column))).length / data.length : 0;
  const all = Array.from({ length: width(rows) }, (_, column) => column);
  const taken = () => new Set(Object.entries(columns).filter(([key, value]) => key !== 'headerRow' && value >= 0).map(([, value]) => value));
  if (columns.number === NONE) columns.number = all.find((column) => !taken().has(column) && share(column, (value) => AZ_NUMBER.test(value)) > 0.5) ?? NONE;
  if (columns.phone === NONE) {
    columns.phone = all.find((column) => !taken().has(column) && share(column, (value) => PHONE.test(value) && value.replace(/\D/g, '').length >= 9) > 0.5) ?? NONE;
  }
  if (columns.full === NONE && (columns.surname === NONE || columns.name === NONE)) {
    columns.full = all.find((column) => !taken().has(column) && share(column, (value) => value.split(/\s+/).filter(Boolean).length >= 2 && !/\d/.test(value)) > 0.5) ?? NONE;
  }
  return columns;
}

// "Abbasov Sadiq Elçin oğlu" -> surname Abbasov, name Sadiq.
export function splitFullName(text: string) {
  const words = text.replace(/[,.]/g, ' ').split(/\s+/).filter(Boolean);
  const tail = words.findIndex((word, index) => index >= 2 && PATRONYMIC_TAIL.test(simplify(word)));
  const own = tail >= 0 ? words.slice(0, tail - 1) : words;
  return { surname: own[0] || '', name: own.slice(1, 2).join(' ') };
}

// "0501234567", "994501234567", "+994 50 123 45 67" -> "+994 50 123 45 67".
export function normalizePhone(text: string) {
  const digits = text.replace(/\D/g, '');
  const local = digits.startsWith('994') && digits.length === 12 ? digits.slice(3) : digits.startsWith('0') && digits.length === 10 ? digits.slice(1) : null;
  if (!local) return text.trim();
  return `+994 ${local.slice(0, 2)} ${local.slice(2, 5)} ${local.slice(5, 7)} ${local.slice(7, 9)}`;
}

const capitalize = (word: string) => (word ? word.charAt(0).toLocaleUpperCase('az') + word.slice(1).toLocaleLowerCase('az') : word);
const tidyName = (text: string) => text.trim().split(/\s+/).map((part) => part.split('-').map(capitalize).join('-')).join(' ');

export function analyzeStudentRows(
  rows: string[][],
  columns: StudentColumns,
  options: { course: number; team: number; teamsByCourse: Record<number, number[]>; existingNumbers: Set<string> }
): StudentImportAnalysis {
  const result: StudentImportRow[] = [];
  const seen = new Map<string, number>();
  rows.forEach((row, index) => {
    if (index <= columns.headerRow || !row.some((value) => String(value || '').trim())) return;
    const fromFull = columns.full >= 0 ? splitFullName(cell(row, columns.full)) : { surname: '', name: '' };
    const surname = tidyName(cell(row, columns.surname) || fromFull.surname);
    const name = tidyName(cell(row, columns.name) || fromFull.name);
    const rawNumber = cell(row, columns.number);
    // Titles and signature lines below the table have neither a name pair nor a number.
    if (!rawNumber && (!surname || !name)) return;
    const studentNumber = normalizeStudentNumber(rawNumber);
    const course = columns.course >= 0 ? Number(cell(row, columns.course).replace(/\D/g, '')) || 0 : options.course;
    const team = columns.team >= 0 ? Number(cell(row, columns.team).replace(/\D/g, '')) || 0 : options.team;
    const base = { line: index + 1, surname, name, studentNumber, phone: normalizePhone(cell(row, columns.phone)), course, team };

    let message = '';
    if (!surname || !name) message = 'Soyad və ya ad yoxdur';
    else if (!studentNumber) message = 'Vəsiqə nömrəsi yoxdur';
    else if (!isValidStudentNumber(studentNumber)) message = STUDENT_NUMBER_HINT;
    else if (!course || !team) message = 'Kurs və ya taqım göstərilməyib';
    else if (!(options.teamsByCourse[course] || []).includes(team)) message = `${ordinal(course)} kursda ${ordinal(team)} taqım yoxdur`;
    else if (seen.has(studentNumber)) message = `Faylda təkrardır (sətir ${seen.get(studentNumber)})`;
    if (message) {
      result.push({ ...base, status: 'error', message });
      return;
    }
    seen.set(studentNumber, index + 1);
    if (options.existingNumbers.has(studentNumber)) {
      result.push({ ...base, status: 'exists', message: 'Bu vəsiqə nömrəsi sistemdə artıq var' });
      return;
    }
    result.push({ ...base, status: 'add' });
  });
  const toAdd = result.filter((row) => row.status === 'add');
  return {
    rows: result,
    toAdd,
    counts: {
      add: toAdd.length,
      exists: result.filter((row) => row.status === 'exists').length,
      error: result.filter((row) => row.status === 'error').length,
    },
  };
}
