// Azerbaijani ordinal suffixes for numbers ("1-ci", "3-cü", "6-cı", "9-cu", "40-cı"): the suffix
// follows the vowel harmony of the number's last word. Shared with the web client.
const LAST_DIGIT_SUFFIX: Record<number, string> = { 1: 'ci', 2: 'ci', 3: 'cü', 4: 'cü', 5: 'ci', 6: 'cı', 7: 'ci', 8: 'ci', 9: 'cu' };
const TENS_SUFFIX: Record<number, string> = { 1: 'cu', 2: 'ci', 3: 'cu', 4: 'cı', 5: 'ci', 6: 'cı', 7: 'ci', 8: 'ci', 9: 'cı' };

export function ordinalSuffix(value: unknown) {
  const number = Math.abs(Math.trunc(Number(value)));
  if (!Number.isFinite(number) || number === 0) return 'cı';
  if (number % 10 !== 0) return LAST_DIGIT_SUFFIX[number % 10];
  if (number % 100 !== 0) return TENS_SUFFIX[(number / 10) % 10];
  if (number % 1000 !== 0) return 'cü';
  return 'ci';
}

// "3-cü", "10-cu"
export function ordinal(value: unknown) {
  return `${value}-${ordinalSuffix(value)}`;
}
