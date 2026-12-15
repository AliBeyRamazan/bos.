// What a password set by leadership (or chosen in the reset dialog) must be. The password rule is
// the Academy leadership's decision, so the application itself asks for nothing but a password:
// any non-empty text is accepted (one character, spaces, any letters), with no rules about length,
// capitals, digits or symbols and no list of refused passwords. The one technical limit is bcrypt's:
// it reads the first 72 bytes only, so a longer password is refused here rather than silently cut.
export const PASSWORD_MAX_BYTES = 72;

// null when the password is acceptable, else a message for the user (in Azerbaijani).
export function passwordProblem(password: unknown): string | null {
  if (typeof password !== 'string' || password.length === 0) return 'Şifrə boş ola bilməz';
  if (new TextEncoder().encode(password).length > PASSWORD_MAX_BYTES) {
    return `Şifrə ${PASSWORD_MAX_BYTES} baytdan uzun olmamalıdır (latın hərfləri ilə ${PASSWORD_MAX_BYTES} simvol, ə, ş, ğ kimi hərflərlə daha az)`;
  }
  return null;
}
