// Counts as the academy writes them: thousands apart by a space ("1 906", "111 273"). The browser's
// own "az" formatting differs between machines (some lack the locale and write "1,907"), so the
// grouping is done here. Decimals keep the point the journal uses ("6.8").
export function formatCount(value: number) {
  if (!Number.isFinite(value)) return '—';
  const [whole, fraction] = String(Math.abs(value)).split('.');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  return `${value < 0 ? '−' : ''}${grouped}${fraction ? `.${fraction}` : ''}`;
}

// Keep the stored system identifier stable while showing its Azerbaijani name.
export function kafedraLabel(value: unknown) {
  const name = String(value ?? '').trim();
  return name.toLowerCase() === 'general' ? 'Ümumi' : name || '—';
}
