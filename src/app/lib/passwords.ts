// A starting password leadership hands out: ten letters and digits in two halves, without the
// characters that are mistaken for each other on paper (0/O, 1/l/I).
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';

export function generatePassword() {
  const bytes = new Uint32Array(10);
  crypto.getRandomValues(bytes);
  const letters = Array.from(bytes, (value) => ALPHABET[value % ALPHABET.length]).join('');
  return `${letters.slice(0, 5)}-${letters.slice(5)}`;
}
