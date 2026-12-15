// A cadet's card number: "AZ" and five digits (AZ12345). Shared with the web client.

export const STUDENT_NUMBER_FORMAT = /^AZ\d{5}$/;
export const STUDENT_NUMBER_EXAMPLE = 'AZ12345';
export const STUDENT_NUMBER_HINT = 'Vəsiqə nömrəsi AZ və 5 rəqəmdən ibarət olmalıdır (məs. AZ12345)';

/** " az 12345 " -> "AZ12345": spaces and lower case are not part of the number. */
export function normalizeStudentNumber(value: unknown) {
  return String(value ?? '').replace(/\s+/g, '').toUpperCase();
}

export function isValidStudentNumber(value: unknown) {
  return STUDENT_NUMBER_FORMAT.test(normalizeStudentNumber(value));
}
