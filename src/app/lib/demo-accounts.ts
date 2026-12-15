// Accounts of the demo mode's sample academy (src/demo-backend/seed.ts creates them). Everyone logs in
// with a passport ID.
export const DEMO_ACCOUNTS = [
  { username: 'AZ00001', password: 'admin123', label: 'Rəhbərlik', initials: 'RƏ' },
  { username: 'AZ00006', password: 'demo1234', label: 'Müəllim', initials: 'MÜ' },
  { username: 'AZ00002', password: 'demo1234', label: '1-ci kurs inspektoru', initials: 'İ1' },
  { username: 'AZ00003', password: 'demo1234', label: '2-ci kurs inspektoru', initials: 'İ2' },
] as const;
