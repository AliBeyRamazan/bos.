// Teacher names for import and display. An unlinked lesson resolves an account by the exact first
// name and surname of the account, letter for letter (ə is not e, ı is not i). Only letter case,
// Unicode composition and spacing are ignored, and the two words may come in either order.
// Pure functions: the web client uses the same rules for its journal. Reports match the same few
// hundred names once per record, so each distinct text is worked out once (memoText).
import { memoText } from '../utils/memoText.js';

export const normalizePersonName = memoText((text) => text.normalize('NFC').replace(/\s+/g, ' ').trim().toLocaleLowerCase('az'));

export function teacherFullName(teacher: any) {
  return `${String(teacher?.name || '').trim()} ${String(teacher?.surname || '').trim()}`.replace(/\s+/g, ' ').trim();
}

// Both word orders of the account's full name; empty when the account lacks a first name or surname.
export function teacherNameKeys(teacher: any) {
  const name = normalizePersonName(teacher?.name);
  const surname = normalizePersonName(teacher?.surname);
  if (!name || !surname) return [] as string[];
  return [`${name} ${surname}`, `${surname} ${name}`];
}

// A schedule cell may name several teachers ("Rauf Əliyev / Elvin Məmmədov") and carry a rank or
// title ("dos. Rauf Əliyev"); each part has to contain a full name as whole words.
export const scheduleTeacherParts = memoText((text) => text
  .split(/[/,;\n]|\s+və\s+/u)
  .map((part) => normalizePersonName(teacherWhoTeaches(part)))
  .filter(Boolean));

// A lesson handed over to a substitute reads "Substitute (Teacher əvəzinə)": only the substitute
// teaches it. Older records wrote "Teacher (Əvəz edir Substitute)" for the same thing.
export const REPLACEMENT_NOTE = /\s*\(([^()]*?)\s+əvəzinə\)/iu;
const LEGACY_REPLACEMENT_NOTE = /^(.*?)\s*\(Əvəz edir\s+([^()]*)\)\s*$/iu;

function teacherWhoTeaches(part: string) {
  const legacy = part.match(LEGACY_REPLACEMENT_NOTE);
  if (legacy) return legacy[2];
  return part.replace(REPLACEMENT_NOTE, '');
}

// "Substitute (Teacher əvəzinə)" from either form, for display.
export function normalizeReplacementText(value: unknown) {
  return String(value ?? '')
    .split('/')
    .map((part) => {
      const legacy = part.trim().match(LEGACY_REPLACEMENT_NOTE);
      return legacy ? `${legacy[2].trim()} (${legacy[1].trim()} əvəzinə)` : part.trim();
    })
    .join(' / ');
}

function isWordChar(char: string | undefined) {
  return Boolean(char) && /[\p{L}\p{N}]/u.test(char as string);
}

function containsWholeWords(text: string, phrase: string) {
  let from = 0;
  while (from <= text.length) {
    const index = text.indexOf(phrase, from);
    if (index === -1) break;
    if (!isWordChar(text[index - 1]) && !isWordChar(text[index + phrase.length])) return true;
    from = index + 1;
  }
  return false;
}

// Lower-cases letter by letter (Azerbaijani rules), keeping a map back to the original positions.
function lowerWithIndex(text: string) {
  let lowered = '';
  const indexMap: number[] = [];
  let originalIndex = 0;
  for (const char of Array.from(text)) {
    const lowerChar = char.toLocaleLowerCase('az');
    for (let i = 0; i < lowerChar.length; i += 1) indexMap.push(originalIndex);
    lowered += lowerChar;
    originalIndex += char.length;
  }
  indexMap.push(originalIndex);
  return { lowered, indexMap };
}

// Where the given normalized phrases occur in a text as whole words (case-insensitive, exact letters).
// Positions refer to the text after NFC normalisation and whitespace collapsing, which is returned too.
export function findPhraseSpans(text: string, phrases: string[]) {
  const source = String(text ?? '').normalize('NFC').replace(/\s+/g, ' ');
  const { lowered, indexMap } = lowerWithIndex(source);
  const spans: Array<{ start: number; end: number }> = [];
  const sorted = [...new Set(phrases.filter(Boolean))].sort((left, right) => right.length - left.length);
  for (const phrase of sorted) {
    let from = 0;
    while (from <= lowered.length) {
      const index = lowered.indexOf(phrase, from);
      if (index === -1) break;
      const end = index + phrase.length;
      const overlaps = spans.some((span) => index < span.end && end > span.start);
      if (!overlaps && !isWordChar(lowered[index - 1]) && !isWordChar(lowered[end])) {
        spans.push({ start: index, end });
      }
      from = index + 1;
    }
  }
  return {
    text: source,
    spans: spans
      .sort((left, right) => left.start - right.start)
      .map((span) => ({ start: indexMap[span.start], end: indexMap[span.end] })),
  };
}

// After an account is renamed, its lessons follow it: the old full name in a schedule cell is
// replaced by the new one (in the same word order), titles and co-teachers stay as they were.
export function replaceTeacherNameInText(value: unknown, before: any, after: any) {
  const oldKeys = teacherNameKeys(before);
  const name = String(after?.name || '').trim();
  const surname = String(after?.surname || '').trim();
  if (oldKeys.length === 0 || !name || !surname) return String(value ?? '');
  const { text, spans } = findPhraseSpans(String(value ?? ''), oldKeys);
  if (spans.length === 0) return String(value ?? '');
  let result = '';
  let cursor = 0;
  for (const span of spans) {
    const original = text.slice(span.start, span.end);
    const surnameFirst = normalizePersonName(original) === oldKeys[1] && oldKeys[0] !== oldKeys[1];
    result += text.slice(cursor, span.start) + (surnameFirst ? `${surname} ${name}` : `${name} ${surname}`);
    cursor = span.end;
  }
  return result + text.slice(cursor);
}

// A timetable names a few hundred teachers in tens of thousands of rows: each cell text is matched
// against a teacher's name once and the answer remembered (working out a teacher's lessons compared
// every row's text again, for every teacher).
const matches = new Map<string, boolean>();

export function scheduleTeacherTextMatches(value: unknown, teacher: any) {
  const keys = teacherNameKeys(teacher);
  if (keys.length === 0) return false;
  const text = String(value ?? '');
  const memoKey = `${keys.join('\u0001')}\u0000${text}`;
  const known = matches.get(memoKey);
  if (known !== undefined) return known;
  const result = scheduleTeacherParts(text).some((part) => keys.some((key) => containsWholeWords(part, key)));
  if (matches.size > 100_000) matches.clear();
  matches.set(memoKey, result);
  return result;
}
