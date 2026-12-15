// Leadership reads some subjects by their full names, while the timetable, the teachers and the
// inspectors name them by abbreviation (ADİAK, XDİAK). The names are swapped where the site talks
// to the server (apiFetch): answers carry the full names to leadership's screens, and what
// leadership sends back (a filter, a saved lesson) carries the spelling the data uses, so filters
// and saves keep working. Teachers and inspectors see the data as it is.

import { onAcademySettings, subjectNameKey } from '@backend/services/academySettings';

function escapeRegExp(text: string) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// The abbreviations and their full names are the academy's (İdarəetmə → Tənzimləmələr); by default
// ADİAK and XDİAK.
let FULL_NAMES: Record<string, string> = {};
// One of the abbreviations as a word inside a JSON string, maybe with a "[İT]" mark: a whole value,
// the start of a lesson topic ("XDIAK: 20-ci mövzu") or part of a line the server wrote
// ("ADİAk · 1-ci aralıq imtahan"). Longer words that merely contain the letters do not change. The
// letter I is written İ, I or ı in the data.
let ABBREVIATION: RegExp | null = null;
let ANY_ABBREVIATION: RegExp | null = null;
onAcademySettings((settings) => {
  FULL_NAMES = Object.fromEntries(settings.subjectNames.map((item) => [subjectNameKey(item.short), item.full]));
  const words = settings.subjectNames.map((item) => [...item.short].map((char) => (/[İIıi]/.test(char) ? '[İIıi]' : escapeRegExp(char))).join(''));
  ABBREVIATION = words.length ? new RegExp(`(["\\s(·,/])(${words.join('|')})(\\s*\\[[^"\\\\\\]]*\\])?(?=["\\s:·,)/.])`, 'giu') : null;
  ANY_ABBREVIATION = words.length ? new RegExp(words.join('|'), 'iu') : null;
});

let enabled = false;
// Full name (with its mark) → the spelling the data uses, learnt from the answers.
const dataSpelling = new Map<string, string>();

export function setFullSubjectNames(on: boolean) {
  enabled = on;
}

export function fullSubjectNamesEnabled() {
  return enabled;
}

// An answer's JSON text with the abbreviations replaced by the full names.
export function withFullSubjectNames(json: string) {
  if (!enabled || !ABBREVIATION || !ANY_ABBREVIATION?.test(json)) return json;
  // The full names hold no quotes or backslashes (the settings refuse them), so they go into the
  // JSON text as they are.
  return json.replace(ABBREVIATION, (match, before: string, abbreviation: string, mark = '') => {
    const full = FULL_NAMES[subjectNameKey(abbreviation)];
    if (!full) return match;
    const display = `${full}${mark}`;
    dataSpelling.set(display, `${abbreviation}${mark}`);
    return `${before}${display}`;
  });
}

// The full names leadership saw, longest first (a name with its "[İT]" mark before the plain one).
function fullNamePattern() {
  const names = [...dataSpelling.keys()].sort((left, right) => right.length - left.length).map(escapeRegExp);
  return new RegExp(names.join('|'), 'gu');
}

// A request's JSON text with the full names put back as the data spells them.
export function withDataSubjectNames(json: string) {
  if (!enabled || !dataSpelling.size) return json;
  return json.replace(fullNamePattern(), (display) => dataSpelling.get(display) || display);
}

// A request address with the full names in its query put back as the data spells them.
export function urlWithDataSubjectNames(url: string) {
  if (!enabled || !dataSpelling.size || !url.includes('?')) return url;
  try {
    const parsed = new URL(url, window.location.origin);
    let changed = false;
    const pattern = fullNamePattern();
    // Collected first: changing the parameters while walking them would skip some.
    for (const [key, value] of [...parsed.searchParams.entries()]) {
      const spelled = value.replace(pattern, (display) => dataSpelling.get(display) || display);
      if (spelled !== value) {
        parsed.searchParams.set(key, spelled);
        changed = true;
      }
    }
    if (!changed) return url;
    return /^[a-z]+:\/\//i.test(url) ? parsed.toString() : `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return url;
  }
}
