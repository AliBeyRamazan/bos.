// Reads an uploaded results file into plain tables of text cells, whatever the format:
// Excel workbooks (.xlsx and the old .xls), Word documents (.docx: their tables, then the text),
// CSV/TXT/TSV, JSON arrays and text PDFs. Without dependencies except
// pdf.js, which is loaded only when a PDF is chosen.

import { readXls } from './read-xls';
import {
  ImportLimitError,
  MAX_IMPORT_COLUMNS,
  MAX_IMPORT_FILE_BYTES,
  MAX_IMPORT_PDF_PAGES,
  MAX_IMPORT_UNPACKED_BYTES,
  SheetBuilder,
  fileTooLargeMessage,
  isEmptyCells,
  limitRows,
  tooManyColumnsMessage,
} from './limits';

export type TableSheet = { name: string; rows: string[][] };

const decoder = new TextDecoder('utf-8');

export class TableReadError extends Error {}
// A scan: a PDF of pictures, or a Word or Excel file holding only a photo of the table. The OCR reads
// it (read-any.ts): the file's pictures when it has them, and the file's own text goes along.
export class ScannedFileError extends TableReadError {
  constructor(message: string, readonly pictures?: File[], readonly sheets: TableSheet[] = []) {
    super(message);
  }
}

export async function readTableFile(file: File): Promise<TableSheet[]> {
  // Checked before the file is read into memory at all.
  if (file.size > MAX_IMPORT_FILE_BYTES) throw new TableReadError(fileTooLargeMessage());
  try {
    return await readTableBytes(file);
  } catch (error) {
    if (error instanceof ImportLimitError) throw new TableReadError(error.message);
    if (error instanceof TableReadError) throw error;
    throw new TableReadError('Faylı oxumaq mümkün olmadı. Faylın formatını və zədələnmədiyini yoxlayın.');
  }
}

async function readTableBytes(file: File): Promise<TableSheet[]> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const extension = (file.name.split('.').pop() || '').toLowerCase();
  // The signature decides over the extension: a renamed file is still read correctly.
  const isZip = bytes[0] === 0x50 && bytes[1] === 0x4b;
  const isOle = bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0;
  const isPdf = decoder.decode(bytes.subarray(0, 5)) === '%PDF-';

  if (isPdf) return readPdf(bytes);
  if (isZip) {
    const files = await unzip(bytes);
    return files.has('word/document.xml') ? readDocx(files) : readXlsx(files);
  }
  if (isOle) {
    try {
      return readXls(bytes);
    } catch (error) {
      throw new TableReadError(error instanceof Error ? error.message : 'Excel faylı oxunmadı');
    }
  }
  if (extension === 'xlsx') throw new TableReadError('Fayl Excel faylı deyil və ya zədələnib');
  // Many systems save "Excel" exports as an HTML table or Excel 2003 XML under the .xls name.
  const sheets = readText(decodeText(bytes), file.name);
  if (extension === 'xls' && sheets.length === 0) throw new TableReadError('Excel faylı boşdur və ya oxunmadı');
  return sheets;
}

export function readText(text: string, name = 'Mətn'): TableSheet[] {
  const trimmed = text.replace(/^\uFEFF/, '').trim();
  if (!trimmed) return [];
  if (/urn:schemas-microsoft-com:office:spreadsheet/.test(trimmed.slice(0, 2000)) && /<(?:\w+:)?Worksheet\b/.test(trimmed)) return readSpreadsheetMl(trimmed);
  if (trimmed.startsWith('<') && /<table\b/i.test(trimmed)) return readHtmlTables(trimmed, name);
  if (trimmed.startsWith('[')) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      throw new TableReadError('JSON oxunmadı');
    }
    if (!Array.isArray(parsed)) throw new TableReadError('JSON massiv olmalıdır');
    const items = limitRows(parsed.filter((item) => item && typeof item === 'object') as Record<string, unknown>[], () => false);
    const keys = [...new Set(items.flatMap((item) => Object.keys(item)))];
    if (keys.length > MAX_IMPORT_COLUMNS) throw new ImportLimitError(tooManyColumnsMessage());
    return [{ name, rows: [keys, ...items.map((item) => keys.map((key) => cellText(item[key])))] }];
  }
  const lines = trimmed.split(/\r?\n/);
  const delimiter = detectDelimiter(lines.slice(0, 20));
  // Lines of bare separators (";;;") are the empty formatted rows Excel writes: they do not count.
  return [{ name, rows: limitRows(lines.map((line) => limitColumns(splitDelimited(line, delimiter))), isEmptyCells) }];
}

// Files saved by Excel on Windows are often in the ANSI code page rather than UTF-8.
function decodeText(bytes: Uint8Array) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1254').decode(bytes);
  }
}

function detectDelimiter(lines: string[]) {
  const candidates = ['\t', ';', ','];
  const score = (delimiter: string) => lines.reduce((sum, line) => sum + (line.split(delimiter).length - 1), 0);
  return candidates.reduce((best, delimiter) => (score(delimiter) > score(best) ? delimiter : best), candidates[0]);
}

function splitDelimited(line: string, delimiter: string) {
  const cells: string[] = [];
  let current = '';
  let quoted = false;
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    if (quoted) {
      if (char === '"' && line[index + 1] === '"') {
        current += '"';
        index += 1;
      } else if (char === '"') quoted = false;
      else current += char;
    } else if (char === '"' && current.trim() === '') {
      quoted = true;
      current = '';
    } else if (char === delimiter) {
      cells.push(current.trim());
      current = '';
    } else current += char;
  }
  cells.push(current.trim());
  return cells;
}

// Empty cells at the end of a line do not count; real data beyond the column limit does.
function limitColumns(cells: string[]) {
  let end = cells.length;
  while (end > 0 && !cells[end - 1]) end -= 1;
  if (end > MAX_IMPORT_COLUMNS) throw new ImportLimitError(tooManyColumnsMessage());
  return cells.slice(0, end);
}

function cellText(value: unknown) {
  if (value === null || value === undefined) return '';
  return typeof value === 'object' ? JSON.stringify(value) : String(value).trim();
}

// ---------- HTML tables and Excel 2003 XML ----------

const HTML_ENTITIES: Record<string, string> = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function htmlText(html: string) {
  return html
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number(dec)))
    .replace(/&([a-z]+);/gi, (entity, key) => HTML_ENTITIES[key.toLowerCase()] ?? entity)
    .replace(/\s+/g, ' ')
    .trim();
}

function readHtmlTables(html: string, name: string): TableSheet[] {
  const tables = [...html.matchAll(/<table\b[^>]*>([\s\S]*?)<\/table>/gi)];
  return tables.map((table, index) => ({
    name: tables.length > 1 ? `Cədvəl ${index + 1}` : name,
    rows: limitRows([...table[1].matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)].map((row) => {
      const cells: string[] = [];
      for (const cell of row[1].matchAll(/<t[dh]\b([^>]*)>([\s\S]*?)<\/t[dh]>/gi)) {
        cells.push(htmlText(cell[2]));
        // A merged cell keeps the columns of the following cells in place.
        const span = Number(cell[1].match(/colspan\s*=\s*["']?(\d+)/i)?.[1] || 1);
        for (let extra = 1; extra < Math.min(span, 50); extra += 1) cells.push('');
      }
      return limitColumns(cells);
    }), isEmptyCells),
  }));
}

function readSpreadsheetMl(xml: string): TableSheet[] {
  return [...xml.matchAll(/<(?:\w+:)?Worksheet\b([^>]*)>([\s\S]*?)<\/(?:\w+:)?Worksheet>/g)].map((sheet, index) => {
    const builder = new SheetBuilder();
    let nextRow = 0;
    for (const row of sheet[2].matchAll(/<(?:\w+:)?Row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?Row>)/g)) {
      const rowIndex = Number(attr(row[1], 'ss:Index')) - 1;
      nextRow = rowIndex >= 0 ? rowIndex : nextRow;
      let nextColumn = 0;
      for (const cell of (row[2] || '').matchAll(/<(?:\w+:)?Cell\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?Cell>)/g)) {
        const columnIndex = Number(attr(cell[1], 'ss:Index')) - 1;
        const column = columnIndex >= 0 ? columnIndex : nextColumn;
        const data = (cell[2] || '').match(/<(?:\w+:)?Data\b[^>]*>([\s\S]*?)<\/(?:\w+:)?Data>/);
        builder.put(nextRow, column, data ? decodeXml(data[1].replace(/<[^>]+>/g, '')).trim() : '');
        nextColumn = column + 1 + Number(attr(cell[1], 'ss:MergeAcross') || 0);
      }
      nextRow += 1;
    }
    return { name: attr(sheet[1], 'ss:Name') || `Vərəq ${index + 1}`, rows: builder.rows() };
  });
}

// ---------- .xlsx ----------

// Inflates one zip entry and stops once the whole workbook has unpacked beyond the budget, so a
// small "zip bomb" cannot fill the memory of the tab.
async function inflateRaw(data: Uint8Array, budget: { left: number }): Promise<Uint8Array> {
  const runtime = globalThis as any;
  if (typeof runtime.DecompressionStream !== 'function') {
    throw new TableReadError('Brauzer Excel faylını aça bilmir. Brauzeri yeniləyin və ya faylı CSV kimi saxlayın.');
  }
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new runtime.DecompressionStream('deflate-raw'));
  const reader = (stream as ReadableStream<Uint8Array>).getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      budget.left -= value.byteLength;
      if (budget.left < 0) throw new TableReadError('Excel faylının məzmunu çox böyükdür');
      chunks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  const result = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return result;
}

// An entry of a zip: called, its text; `bytes()`, its content as it is (a picture).
type ZipEntry = { (): Promise<string>; bytes(): Promise<Uint8Array> };

async function unzip(bytes: Uint8Array): Promise<Map<string, ZipEntry>> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = -1;
  for (let index = bytes.length - 22; index >= Math.max(0, bytes.length - 65557); index -= 1) {
    if (view.getUint32(index, true) === 0x06054b50) {
      end = index;
      break;
    }
  }
  if (end < 0) throw new TableReadError('Fayl zədələnib və ya Excel faylı deyil');
  const count = view.getUint16(end + 10, true);
  let position = view.getUint32(end + 16, true);
  const files = new Map<string, ZipEntry>();
  const budget = { left: MAX_IMPORT_UNPACKED_BYTES };
  for (let entry = 0; entry < count; entry += 1) {
    if (position + 46 > bytes.length) throw new TableReadError('Excel faylının quruluşu düzgün deyil');
    if (view.getUint32(position, true) !== 0x02014b50) throw new TableReadError('Excel faylının quruluşu düzgün deyil');
    const method = view.getUint16(position + 10, true);
    const compressedSize = view.getUint32(position + 20, true);
    const nameLength = view.getUint16(position + 28, true);
    const extraLength = view.getUint16(position + 30, true);
    const commentLength = view.getUint16(position + 32, true);
    const localOffset = view.getUint32(position + 42, true);
    const name = decoder.decode(bytes.subarray(position + 46, position + 46 + nameLength));
    position += 46 + nameLength + extraLength + commentLength;
    const content = async () => {
      const dataStart = localOffset + 30 + view.getUint16(localOffset + 26, true) + view.getUint16(localOffset + 28, true);
      const data = bytes.subarray(dataStart, dataStart + compressedSize);
      if (method === 0) return data;
      if (method === 8) return inflateRaw(data, budget);
      throw new TableReadError('Excel faylı tanınmayan üsulla sıxılıb');
    };
    files.set(name, Object.assign(async () => decoder.decode(await content()), { bytes: content }));
  }
  return files;
}

function decodeXml(text: string) {
  return text
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number(dec)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
    // Excel escapes control characters as _x000D_.
    .replace(/_x([0-9a-f]{4})_/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
}

const attr = (tag: string, name: string) => {
  const match = tag.match(new RegExp(`\\s${name}="([^"]*)"`));
  return match ? decodeXml(match[1]) : undefined;
};

// The text of a string item: plain <t> or rich-text runs, without phonetic hints (<rPh>).
function stringItemText(xml: string) {
  const withoutPhonetic = xml.replace(/<(?:\w+:)?rPh\b[\s\S]*?<\/(?:\w+:)?rPh>/g, '');
  let text = '';
  for (const match of withoutPhonetic.matchAll(/<(?:\w+:)?t(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?t>/g)) text += decodeXml(match[1]);
  return text;
}

function columnIndex(reference: string) {
  const letters = reference.replace(/[^A-Z]/gi, '').toUpperCase();
  let index = 0;
  for (const letter of letters) index = index * 26 + (letter.charCodeAt(0) - 64);
  return index - 1;
}

// 7.4999999999 stored by Excel for 7.5 becomes "7.5".
function numberText(raw: string) {
  const value = Number(raw);
  return Number.isFinite(value) ? String(parseFloat(value.toPrecision(12))) : raw;
}

function parseSheet(xml: string, sharedStrings: string[]): string[][] {
  const builder = new SheetBuilder();
  let nextRow = 0;
  for (const rowMatch of xml.matchAll(/<(?:\w+:)?row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?row>)/g)) {
    const rowNumber = Number(attr(rowMatch[1], 'r'));
    const rowIndex = Number.isInteger(rowNumber) && rowNumber > 0 ? rowNumber - 1 : nextRow;
    nextRow = rowIndex + 1;
    let nextColumn = 0;
    for (const cellMatch of (rowMatch[2] || '').matchAll(/<(?:\w+:)?c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?c>)/g)) {
      const reference = attr(cellMatch[1], 'r');
      const column = reference ? columnIndex(reference) : nextColumn;
      nextColumn = column + 1;
      const type = attr(cellMatch[1], 't');
      const body = cellMatch[2] || '';
      const valueMatch = body.match(/<(?:\w+:)?v>([\s\S]*?)<\/(?:\w+:)?v>/);
      const raw = valueMatch ? decodeXml(valueMatch[1]) : '';
      let text = '';
      if (type === 's') text = sharedStrings[Number(raw)] ?? '';
      else if (type === 'inlineStr') text = stringItemText(body);
      else if (type === 'str' || type === 'e') text = raw;
      else if (type === 'b') text = raw === '1' ? 'TRUE' : 'FALSE';
      else text = raw === '' ? '' : numberText(raw);
      builder.put(rowIndex, column, text.trim());
    }
  }
  return builder.rows();
}

type ZipFiles = Awaited<ReturnType<typeof unzip>>;

const PICTURE = /\.(png|jpe?g|gif|bmp|webp)$/i;
// A logo or a stamp is smaller than a photo of a table.
const SMALLEST_PICTURE = 8 * 1024;

// The pictures of a Word or Excel file (word/media, xl/media), in the order the document shows them
// when it says so (`order`: their paths), the rest after them.
async function zipPictures(files: ZipFiles, folder: string, order: string[] = []) {
  const paths = [...files.keys()].filter((path) => path.startsWith(folder) && PICTURE.test(path));
  paths.sort((a, b) => {
    const rank = (path: string) => (order.includes(path) ? order.indexOf(path) : order.length);
    return rank(a) - rank(b) || a.localeCompare(b, undefined, { numeric: true });
  });
  const pictures: File[] = [];
  for (const path of paths) {
    const content = await files.get(path)!.bytes();
    if (content.length < SMALLEST_PICTURE) continue;
    const extension = path.split('.').pop()!.toLowerCase();
    pictures.push(new File([content.slice().buffer as ArrayBuffer], path.split('/').pop()!, { type: `image/${extension === 'jpg' ? 'jpeg' : extension}` }));
  }
  return pictures;
}

async function readXlsx(files: ZipFiles): Promise<TableSheet[]> {
  const read = async (name: string) => {
    const loader = files.get(name);
    return loader ? loader() : '';
  };
  const workbook = await read('xl/workbook.xml');
  if (!workbook) throw new TableReadError('Bu fayl Excel iş kitabı deyil');
  const relations = new Map<string, string>();
  for (const match of (await read('xl/_rels/workbook.xml.rels')).matchAll(/<(?:\w+:)?Relationship\b[^>]*>/g)) {
    const id = attr(match[0], 'Id');
    const target = attr(match[0], 'Target');
    if (id && target) relations.set(id, target.startsWith('/') ? target.slice(1) : `xl/${target}`);
  }
  const sharedStrings = [...(await read('xl/sharedStrings.xml')).matchAll(/<(?:\w+:)?si\b[^>]*>([\s\S]*?)<\/(?:\w+:)?si>/g)].map((match) =>
    stringItemText(match[1])
  );
  const sheets: TableSheet[] = [];
  for (const match of workbook.matchAll(/<(?:\w+:)?sheet\b[^>]*>/g)) {
    const name = attr(match[0], 'name') || `Vərəq ${sheets.length + 1}`;
    const id = attr(match[0], 'r:id') ?? match[0].match(/\s\w+:id="([^"]*)"/)?.[1];
    const path = id ? relations.get(id) : undefined;
    if (!path || !files.has(path)) continue;
    sheets.push({ name, rows: parseSheet(await read(path), sharedStrings) });
  }
  if (sheets.every((sheet) => sheet.rows.every(isEmptyCells))) {
    const pictures = await zipPictures(files, 'xl/media/');
    if (pictures.length) throw new ScannedFileError('Excel faylında cədvəl yox, şəkil var.', pictures);
  }
  return sheets;
}

// ---------- .docx ----------

// The text of a Word paragraph or cell: its runs, with tabs and line breaks as spaces.
function wordText(xml: string) {
  let text = '';
  for (const match of xml.matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:(?:tab|br|cr)\b[^>]*\/>/g)) text += match[1] !== undefined ? decodeXml(match[1]) : ' ';
  return text.replace(/\s+/g, ' ').trim();
}

// Every table of the document as a sheet ("Cədvəl 1", ...): a merged cell (gridSpan) keeps the
// columns after it in place, a vertically merged one is empty. The paragraphs outside tables come
// last, one per row, as the sheet "Mətn" (titles and dates the importers may read).
async function readDocx(files: ZipFiles): Promise<TableSheet[]> {
  const xml = await files.get('word/document.xml')!();
  const sheets: TableSheet[] = [];
  const outside = xml.replace(/<w:tbl>[\s\S]*?<\/w:tbl>/g, (table) => {
    const builder = new SheetBuilder();
    let rowIndex = 0;
    for (const row of table.matchAll(/<w:tr\b[^>]*>([\s\S]*?)<\/w:tr>/g)) {
      let column = 0;
      for (const cell of row[1].matchAll(/<w:tc\b[^>]*>([\s\S]*?)<\/w:tc>/g)) {
        const span = Number(cell[1].match(/<w:gridSpan w:val="(\d+)"/)?.[1] || 1);
        const continued = /<w:vMerge\s*\/>|<w:vMerge w:val="continue"/.test(cell[1]);
        const text = continued ? '' : [...cell[1].matchAll(/<w:p\b[^>]*>([\s\S]*?)<\/w:p>/g)].map((paragraph) => wordText(paragraph[1])).filter(Boolean).join(' ');
        builder.put(rowIndex, column, text);
        column += Math.max(1, span);
      }
      rowIndex += 1;
    }
    const rows = builder.rows();
    if (!rows.every(isEmptyCells)) sheets.push({ name: `Cədvəl ${sheets.length + 1}`, rows });
    return '';
  });
  const paragraphs = [...outside.matchAll(/<w:p\b[^>]*>([\s\S]*?)<\/w:p>/g)].map((match) => wordText(match[1])).filter(Boolean);
  if (paragraphs.length) sheets.push({ name: 'Mətn', rows: limitRows(paragraphs.map((text) => [text]), isEmptyCells) });
  // No table, but a picture: a photo or a scan of the table pasted into Word.
  if (!sheets.some((sheet) => sheet.name !== 'Mətn')) {
    const targets = new Map<string, string>();
    for (const match of (await (files.get('word/_rels/document.xml.rels')?.() ?? '')).matchAll(/<(?:\w+:)?Relationship\b[^>]*>/g)) {
      const id = attr(match[0], 'Id');
      const target = attr(match[0], 'Target');
      if (id && target) targets.set(id, target.startsWith('/') ? target.slice(1) : `word/${target}`);
    }
    const order = [...xml.matchAll(/r:embed="([^"]+)"/g)].map((match) => targets.get(match[1])).filter((path): path is string => Boolean(path));
    const pictures = await zipPictures(files, 'word/media/', order);
    if (pictures.length) throw new ScannedFileError('Word faylında cədvəl yox, şəkil var.', pictures, sheets);
  }
  return sheets;
}

// ---------- .pdf ----------

// A text PDF has no table structure, only positioned text: items on one line become a row and
// a wide gap between items starts a new cell. Scanned PDFs (pictures) have no text to read.
async function readPdf(bytes: Uint8Array): Promise<TableSheet[]> {
  const pdfjs = await import('pdfjs-dist');
  // Bundled as a plain .js worker: servers without a MIME type for .mjs still deliver it.
  const { default: PdfWorker } = await import('pdfjs-dist/build/pdf.worker.min.mjs?worker');
  const worker = new PdfWorker();
  pdfjs.GlobalWorkerOptions.workerPort = worker;
  try {
    return await readPdfText(pdfjs, bytes);
  } finally {
    worker.terminate();
  }
}

async function readPdfText(pdfjs: typeof import('pdfjs-dist'), bytes: Uint8Array): Promise<TableSheet[]> {
  const document = await pdfjs.getDocument({ data: bytes, isEvalSupported: false }).promise;
  if (document.numPages > MAX_IMPORT_PDF_PAGES) {
    await document.destroy();
    throw new TableReadError(`PDF-də ən çoxu ${MAX_IMPORT_PDF_PAGES} səhifə ola bilər. Faylı hissələrə bölün.`);
  }
  const sheets: TableSheet[] = [];
  let hasText = false;
  for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
    const page = await document.getPage(pageNumber);
    const content = await page.getTextContent();
    type Item = { text: string; x: number; y: number; end: number; height: number };
    const items: Item[] = [];
    for (const raw of content.items as any[]) {
      if (typeof raw.str !== 'string' || raw.str.trim() === '') continue;
      const [, , , , x, y] = raw.transform;
      items.push({ text: raw.str, x, y, end: x + (raw.width || 0), height: Math.abs(raw.height || raw.transform[3] || 10) });
    }
    if (items.length) hasText = true;
    items.sort((a, b) => b.y - a.y || a.x - b.x);
    const lines: Item[][] = [];
    for (const item of items) {
      const line = lines[lines.length - 1];
      if (line && Math.abs(line[0].y - item.y) <= Math.max(2, item.height * 0.4)) line.push(item);
      else lines.push([item]);
    }
    const rows = lines.map((line) => {
      line.sort((a, b) => a.x - b.x);
      const cells: string[] = [];
      let previous: Item | null = null;
      for (const item of line) {
        const gap = previous ? item.x - previous.end : Infinity;
        if (previous && gap < item.height * 0.8) cells[cells.length - 1] += (gap > item.height * 0.15 ? ' ' : '') + item.text;
        else cells.push(item.text);
        previous = item;
      }
      return cells.map((cell) => cell.replace(/\s+/g, ' ').trim());
    });
    sheets.push({ name: `Səhifə ${pageNumber}`, rows });
  }
  await document.destroy();
  if (!hasText) {
    throw new ScannedFileError('PDF-də mətn yoxdur (skan edilmiş şəkildir).');
  }
  // The pages of one report form one table.
  return [{ name: 'PDF', rows: limitRows(sheets.flatMap((sheet) => sheet.rows), isEmptyCells) }];
}
