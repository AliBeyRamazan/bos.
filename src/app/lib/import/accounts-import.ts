// A staff list (Excel, Word, CSV, a scan) read as accounts to import: the columns are found by their
// titles in the academy's words, a full name is split into surname and name, passport IDs are upper
// case, roles and courses are read as written. The server checks every row before anything is made.
import type { TableSheet } from './read-table';

export type ImportRole = 'teacher' | 'inspector' | 'admin';
export type ParsedAccount = {
  // The row's number in the file (1-based), for messages.
  line: number;
  surname: string;
  name: string;
  username: string;
  password: string;
  kafedra: string;
  title: string;
  rank: string;
  academicDegree: string;
  role: ImportRole;
  email: string;
  phone: string;
  // Whole courses an inspector looks after ("1, 2").
  courses: number[];
  // How sure a scan's reading is (0–100); absent for a digital file.
  confidence?: number;
};
export type AccountsFile = { sheet: string; rows: ParsedAccount[]; found: string[] } | { error: string };

type Column = 'fullName' | 'surname' | 'name' | 'username' | 'password' | 'kafedra' | 'title' | 'rank' | 'degree' | 'role' | 'email' | 'phone' | 'courses';

const fold = (text: string) => String(text || '')
  .toLocaleLowerCase('az')
  .replace(/[əıöüşçğ]/g, (letter) => ({ ə: 'e', ı: 'i', ö: 'o', ü: 'u', ş: 's', ç: 'c', ğ: 'g' })[letter] || letter)
  .replace(/\s+/g, ' ')
  .trim();

// Column titles, tried in this order (a "Soyadı, adı, atasının adı" column is the full name, not the surname).
const TITLES: Array<[Column, RegExp]> = [
  ['fullName', /^(s\.?\s?a\.?\s?a\.?|soyad.*\bad|ad.*soyad|tam ad|adi,? soyadi|f\.?i\.?o\.?|фио)/],
  ['surname', /^soyad/],
  ['name', /^(ad|adi|ismi?)$/],
  ['username', /(pasport|login|sexsiyyet|fin\b|istifadeci adi|^id$)/],
  ['password', /(parol|sifre)/],
  ['kafedra', /kafedra/],
  ['title', /vezife/],
  ['rank', /rutbe/],
  ['degree', /elmi/],
  ['role', /(^rol|selahiyyet)/],
  ['email', /(e-?poct|e-?mail|mail)/],
  ['phone', /(telefon|mobil)/],
  ['courses', /kurs/],
];
const LABELS: Record<Column, string> = {
  fullName: 'S.A.A', surname: 'Soyad', name: 'Ad', username: 'Pasport ID', password: 'Şifrə', kafedra: 'Kafedra', title: 'Vəzifə',
  rank: 'Rütbə', degree: 'Elmi dərəcə', role: 'Rol', email: 'E-poçt', phone: 'Telefon', courses: 'Kurs',
};

function headerOf(row: string[]) {
  const columns = new Map<Column, number>();
  row.forEach((cell, index) => {
    const text = fold(cell);
    if (!text) return;
    const match = TITLES.find(([column, pattern]) => !columns.has(column) && pattern.test(text));
    if (match) columns.set(match[0], index);
  });
  return columns;
}

export function readRole(text: string): ImportRole {
  const value = fold(text);
  if (/inspekt/.test(value)) return 'inspector';
  if (/(admin|rehber)/.test(value)) return 'admin';
  return 'teacher';
}

export function readAccountsFile(sheets: TableSheet[], confidence?: Map<string, number[]>): AccountsFile {
  for (const sheet of sheets) {
    const headerIndex = sheet.rows.slice(0, 20).findIndex((row) => {
      const columns = headerOf(row);
      return (columns.has('fullName') || (columns.has('surname') && columns.has('name'))) && columns.has('username');
    });
    if (headerIndex < 0) continue;
    const columns = headerOf(sheet.rows[headerIndex]);
    const cell = (row: string[], column: Column) => (columns.has(column) ? String(row[columns.get(column)!] ?? '').replace(/\s+/g, ' ').trim() : '');
    const rows: ParsedAccount[] = [];
    sheet.rows.forEach((row, index) => {
      if (index <= headerIndex) return;
      let surname = cell(row, 'surname');
      let name = cell(row, 'name');
      if (columns.has('fullName')) {
        // "Soyad Ad Ata adı oğlu": the first word is the surname, the second the name.
        const words = cell(row, 'fullName').split(' ').filter(Boolean);
        surname ||= words[0] || '';
        name ||= words[1] || '';
      }
      const username = cell(row, 'username').replace(/\s+/g, '').toUpperCase();
      if (!surname && !name && !username) return;
      const courses = [...new Set((cell(row, 'courses').match(/\d+/g) || []).map(Number).filter((value) => value >= 1 && value <= 6))];
      rows.push({
        line: index + 1,
        surname,
        name,
        username,
        password: cell(row, 'password'),
        kafedra: cell(row, 'kafedra'),
        title: cell(row, 'title'),
        rank: cell(row, 'rank'),
        academicDegree: cell(row, 'degree'),
        role: readRole(cell(row, 'role')),
        email: cell(row, 'email').toLowerCase(),
        phone: cell(row, 'phone'),
        courses,
        ...(confidence?.get(sheet.name)?.[index] !== undefined ? { confidence: confidence.get(sheet.name)![index] } : {}),
      });
    });
    if (rows.length === 0) continue;
    return { sheet: sheet.name, rows, found: [...columns.keys()].map((column) => LABELS[column]) };
  }
  return { error: 'Faylda hesab siyahısı tapılmadı: başlıqda ad (və ya S.A.A) və pasport ID sütunları olmalıdır.' };
}

// The kafedra the file means, among those that exist: the same name (letter case and spaces aside),
// or one that contains it ("Dillər" for "Dillər kafedrası"). Empty when there is none.
export function matchKafedra(written: string, existing: string[]) {
  const key = fold(written);
  if (!key) return '';
  if (key === 'umumi' || key === 'general') return existing.find((name) => fold(name) === 'general') || '';

  const exact = existing.find((name) => fold(name) === key);
  if (exact) return exact;
  const near = existing.filter((name) => fold(name).includes(key) || key.includes(fold(name).replace(/ kafedrasi$/, '')));
  return near.length === 1 ? near[0] : '';
}
