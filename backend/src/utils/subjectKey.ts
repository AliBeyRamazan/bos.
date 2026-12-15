import { memoText } from './memoText.js';

// A subject as every part of the site compares it: letter case, Unicode composition, the dot of a
// capital İ and spacing do not make another subject ("İnformatika", "İNFORMATİKA" and "informatika"
// are one). Plain lowercasing, not the Azerbaijani one, so a capital I typed for i ("CINAYƏT") still
// matches; the dot that lowercasing İ leaves behind is dropped.
export const subjectKey = memoText((value) => value.normalize('NFC').toLowerCase().replace(/̇/g, '').trim().replace(/\s+/g, ' '));
