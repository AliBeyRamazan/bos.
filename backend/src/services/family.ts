// A cadet's family situation, which leadership weighs as a social factor: a full or an incomplete
// family, and whether the cadet lives under a relative's guardianship (himayə), which can be so even
// with both parents alive. Only leadership and inspectors see or change it.
// Pure values without imports: the web client uses the same lists.

export const FAMILY_STATUSES = ['tam', 'ata-yoxdur', 'ana-yoxdur', 'ayri', 'valideynsiz'] as const;
export type FamilyStatus = (typeof FAMILY_STATUSES)[number];

export const FAMILY_STATUS_LABELS: Record<FamilyStatus, string> = {
  tam: 'Tam ailə',
  'ata-yoxdur': 'Natamam ailə: atası yoxdur',
  'ana-yoxdur': 'Natamam ailə: anası yoxdur',
  ayri: 'Natamam ailə: valideynlər ayrı yaşayır',
  valideynsiz: 'Valideynsiz',
};

export const GUARDIANS = ['emi', 'dayi', 'bibi', 'xala', 'nene', 'baba', 'qardas', 'baci', 'diger'] as const;
export type Guardian = (typeof GUARDIANS)[number];

// Whose care the cadet is in: "əmisinin himayəsində".
export const GUARDIAN_LABELS: Record<Guardian, string> = {
  emi: 'əmisinin', dayi: 'dayısının', bibi: 'bibisinin', xala: 'xalasının', nene: 'nənəsinin',
  baba: 'babasının', qardas: 'qardaşının', baci: 'bacısının', diger: 'qohumunun',
};

export type Family = { status?: FamilyStatus | ''; guardian?: Guardian | ''; note?: string; updatedAt?: string; updatedBy?: string };

const FAMILY_STATUS_SET: ReadonlySet<string> = new Set(FAMILY_STATUSES);
const GUARDIAN_SET: ReadonlySet<string> = new Set(GUARDIANS);

export function isFamilyStatus(value: unknown): value is FamilyStatus {
  return typeof value === 'string' && FAMILY_STATUS_SET.has(value);
}

export function isGuardian(value: unknown): value is Guardian {
  return typeof value === 'string' && GUARDIAN_SET.has(value);
}

export const LEGACY_FLAT_FAMILY_FIELDS = Object.freeze([
  'familyStatus',
  'guardian',
  'familyNote',
  'familyUpdatedAt',
  'familyUpdatedBy',
] as const);

export const SENSITIVE_CADET_FAMILY_FIELDS = Object.freeze([
  'family',
  ...LEGACY_FLAT_FAMILY_FIELDS,
] as const);

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

export function extractCanonicalFamily(record: Record<string, unknown> | null | undefined): Family | null {
  if (!record || typeof record !== 'object') return null;
  const nested = asRecord(record.family);
  const rawStatus = String(nested?.status ?? record.familyStatus ?? '').trim();
  const rawGuardian = String(nested?.guardian ?? record.guardian ?? '').trim();
  const status: FamilyStatus | '' = isFamilyStatus(rawStatus) ? rawStatus : '';
  const guardian: Guardian | '' = isGuardian(rawGuardian) ? rawGuardian : '';
  const note = String(nested?.note ?? record.familyNote ?? '').trim();
  if (!status && !guardian && !note) return null;
  const updatedAt = String(nested?.updatedAt ?? record.familyUpdatedAt ?? '').trim();
  const updatedBy = String(nested?.updatedBy ?? record.familyUpdatedBy ?? '').trim();
  return {
    status,
    guardian,
    note,
    ...(updatedAt ? { updatedAt } : {}),
    ...(updatedBy ? { updatedBy } : {}),
  };
}

export function buildCanonicalFamily(
  input: { familyStatus?: unknown; guardian?: unknown; familyNote?: unknown },
  updatedBy?: string,
  updatedAt = new Date().toISOString()
): Family | null {
  const rawStatus = String(input.familyStatus || '').trim();
  const rawGuardian = String(input.guardian || '').trim();
  const status: FamilyStatus | '' = isFamilyStatus(rawStatus) ? rawStatus : '';
  const guardian: Guardian | '' = isGuardian(rawGuardian) ? rawGuardian : '';
  const note = String(input.familyNote || '').trim().slice(0, 300);
  if (!status && !guardian && !note) return null;
  return {
    status,
    guardian,
    note,
    updatedAt,
    ...(updatedBy ? { updatedBy } : {}),
  };
}

export function clearLegacyFamilyFields(target: Record<string, unknown>): void {
  for (const field of LEGACY_FLAT_FAMILY_FIELDS) {
    delete target[field];
  }
}

export const isIncomplete = (family?: Family | null) => Boolean(family?.status && family.status !== 'tam');
export const isUnderGuardianship = (family?: Family | null) => Boolean(family?.guardian);
// Leadership's attention: an incomplete family or a guardian.
export const needsSocialAttention = (family?: Family | null) => isIncomplete(family) || isUnderGuardianship(family);

export function familyLabel(family?: Family | null) {
  return isFamilyStatus(family?.status) ? FAMILY_STATUS_LABELS[family.status] : '';
}

export function guardianLabel(family?: Family | null) {
  if (!family?.guardian) return '';
  return `${isGuardian(family.guardian) ? GUARDIAN_LABELS[family.guardian] : 'qohumunun'} himayəsində`;
}
