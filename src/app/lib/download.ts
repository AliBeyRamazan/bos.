import { buildXlsx, XLSX_MIME, type XlsxSheet } from '@backend/services/xlsx';

export function saveBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  // Revoking the URL right after the click can cancel the download in some browsers.
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export async function saveXlsx(sheets: XlsxSheet[], filename: string) {
  const bytes = await buildXlsx(sheets);
  saveBlob(new Blob([bytes as BlobPart], { type: XLSX_MIME }), filename);
}

const ASCII_LETTERS: Record<string, string> = { ə: 'e', ş: 's', ç: 'c', ğ: 'g', ı: 'i', ö: 'o', ü: 'u' };

// "Kərimov Anar" -> "kerimov-anar": file names without Azerbaijani letters or spaces.
export function fileSlug(text: string, fallback = 'fayl') {
  const slug = String(text || '')
    .replace(/[İI]/g, 'i')
    .toLowerCase()
    .replace(/[əşçğıöü]/g, (letter) => ASCII_LETTERS[letter])
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug || fallback;
}
