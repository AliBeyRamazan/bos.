// Reading scanned files (a PDF of pictures, a photo or a scan as PNG/JPG, the pictures of a Word or
// Excel file) with OCR in the browser:
// Tesseract (tesseract.js, Apache-2.0) with its Azerbaijani model, everything served by the site
// itself (the model at /ocr/aze.traineddata.gz, see vite.config.ts), so a closed network needs no
// internet and no page leaves the computer. A page is read at about 300 dpi; a page that reads badly
// is tried turned by 90°, 270° and 180°, and the best reading is kept. The words of a line become
// cells where the gap between them is wide, so a scanned table comes back as rows and columns.
import workerUrl from 'tesseract.js/dist/worker.min.js?url';
import coreSimdUrl from 'tesseract.js-core/tesseract-core-simd-lstm.wasm.js?url';
import coreUrl from 'tesseract.js-core/tesseract-core-lstm.wasm.js?url';
import type { PSM, Worker } from 'tesseract.js';
import type { TableSheet } from './read-table';
import { assertImportFileSize, MAX_IMPORT_PDF_PAGES, MAX_SCAN_PAGE_PIXELS } from './limits';

export type OcrProgress = { page: number; pages: number; share: number; stage: string };
export type OcrResult = { sheets: TableSheet[]; confidence: Map<string, number[]>; pageConfidence: number[] };

// A page reads well enough at this mean word confidence; below it the turned page is tried.
const GOOD_ENOUGH = 60;
// A row with a guessed or unread score: below the import's "check this row" mark (75).
const UNSURE = 60;
const TARGET_WIDTH = 2480; // A4 at 300 dpi
const MAX_SIDE = 4200;
// A page whose neighbouring pixels differ by this much (half of them) is noisy and is smoothed.
const NOISY = 6;

// WebAssembly SIMD (every current Chrome, Edge and Firefox): the faster engine when the browser has it.
const SIMD_PROBE = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11]);
const hasSimd = () => {
  try {
    return WebAssembly.validate(SIMD_PROBE);
  } catch {
    return false;
  }
};

function canvasOf(width: number, height: number) {
  if (!Number.isFinite(width) || !Number.isFinite(height) || Math.ceil(width) * Math.ceil(height) > MAX_SCAN_PAGE_PIXELS) {
    throw new Error('Skanın ölçüsü çox böyükdür. Şəklin ölçüsünü kiçildin və yenidən seçin.');
  }
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  return canvas;
}

// The page turned by any angle, the corners filled white.
function rotated(source: HTMLCanvasElement, degrees: number) {
  const radians = (degrees * Math.PI) / 180;
  const cos = Math.abs(Math.cos(radians));
  const sin = Math.abs(Math.sin(radians));
  const canvas = canvasOf(source.width * cos + source.height * sin, source.width * sin + source.height * cos);
  const context = canvas.getContext('2d')!;
  context.fillStyle = '#fff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.translate(canvas.width / 2, canvas.height / 2);
  context.rotate(radians);
  context.drawImage(source, -source.width / 2, -source.height / 2);
  return canvas;
}

const releaseCanvas = (canvas: HTMLCanvasElement) => { canvas.width = 0; canvas.height = 0; };

function abortable<T>(work: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return work;
  return new Promise((resolve, reject) => {
    const cancel = () => reject(new DOMException('Dayandırıldı', 'AbortError'));
    if (signal.aborted) cancel();
    else signal.addEventListener('abort', cancel, { once: true });
    work.then((value) => { signal.removeEventListener('abort', cancel); resolve(value); }, (error) => { signal.removeEventListener('abort', cancel); reject(error); });
  });
}

async function* pdfPages(bytes: Uint8Array, onCount: (pages: number) => void, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const pdfjs = await import('pdfjs-dist');
  const { default: PdfWorker } = await import('pdfjs-dist/build/pdf.worker.min.mjs?worker');
  const worker = new PdfWorker();
  pdfjs.GlobalWorkerOptions.workerPort = worker;
  const loading = pdfjs.getDocument({ data: bytes, isEvalSupported: false });
  try {
    const document = await loading.promise;
    if (document.numPages > MAX_IMPORT_PDF_PAGES) throw new Error(`PDF-də ən çoxu ${MAX_IMPORT_PDF_PAGES} səhifə ola bilər. Faylı hissələrə bölün.`);
    onCount(document.numPages);
    for (let number = 1; number <= document.numPages; number += 1) {
      signal?.throwIfAborted();
      const page = await document.getPage(number);
      const base = page.getViewport({ scale: 1 });
      const scale = Math.min(TARGET_WIDTH / Math.min(base.width, base.height), MAX_SIDE / Math.max(base.width, base.height), Math.sqrt((MAX_SCAN_PAGE_PIXELS - 10_000) / (base.width * base.height)));
      const viewport = page.getViewport({ scale });
      const canvas = canvasOf(viewport.width, viewport.height);
      try {
        signal?.throwIfAborted();
        const context = canvas.getContext('2d')!;
        context.fillStyle = '#fff';
        context.fillRect(0, 0, canvas.width, canvas.height);
        const rendering = page.render({ canvasContext: context, viewport, canvas } as any);
        const cancel = () => rendering.cancel();
        signal?.addEventListener('abort', cancel, { once: true });
        try { await rendering.promise; }
        finally { signal?.removeEventListener('abort', cancel); }
        signal?.throwIfAborted();
        // The next page is not allocated until this one has been recognised and released.
        yield canvas;
      } finally {
        releaseCanvas(canvas);
        page.cleanup();
      }
    }
  } finally {
    try { await loading.destroy(); }
    finally { worker.terminate(); }
  }
}

async function imagePage(file: File) {
  const bitmap = await createImageBitmap(file);
  // Small photos are enlarged: the model reads letters of about 30 pixels best.
  const scale = Math.min(MAX_SIDE / Math.max(bitmap.width, bitmap.height), Math.max(1, TARGET_WIDTH / Math.min(bitmap.width, bitmap.height) / 1.4), Math.sqrt((MAX_SCAN_PAGE_PIXELS - 10_000) / (bitmap.width * bitmap.height)));
  const canvas = canvasOf(bitmap.width * scale, bitmap.height * scale);
  const context = canvas.getContext('2d')!;
  context.fillStyle = '#fff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.imageSmoothingQuality = 'high';
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return { canvas, scale };
}

async function* scanPages(files: File[], signal?: AbortSignal) {
  let pages = files.length;
  let number = 0;
  const checkCount = () => {
    if (pages > MAX_IMPORT_PDF_PAGES) throw new Error(`Faylda ən çoxu ${MAX_IMPORT_PDF_PAGES} səhifə ola bilər. Faylı hissələrə bölün.`);
  };
  checkCount();
  for (const file of files) {
    signal?.throwIfAborted();
    assertImportFileSize(file);
    const signature = new Uint8Array(await file.slice(0, 5).arrayBuffer());
    if (new TextDecoder().decode(signature) === '%PDF-') {
      const bytes = new Uint8Array(await file.arrayBuffer());
      for await (const canvas of pdfPages(bytes, (count) => { pages += count - 1; checkCount(); }, signal)) {
        yield { canvas, scale: 1, number: ++number, pages };
      }
    } else {
      const scanned = await imagePage(file);
      try {
        signal?.throwIfAborted();
        yield { ...scanned, number: ++number, pages };
      } finally { releaseCanvas(scanned.canvas); }
    }
  }
}

// The mean of each pixel's square neighbourhood, clipped at the page's edges: a pass along the rows,
// then one down the columns.
function boxMean(values: Uint8ClampedArray, width: number, height: number, radius: number) {
  const across = new Float32Array(width * height);
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    let sum = 0;
    let left = 0;
    let right = -1;
    for (let x = 0; x < width; x += 1) {
      for (const end = Math.min(width - 1, x + radius); right < end; ) {
        right += 1;
        sum += values[row + right];
      }
      for (const start = Math.max(0, x - radius); left < start; left += 1) {
        sum -= values[row + left];
      }
      across[row + x] = sum / (right - left + 1);
    }
  }
  const out = new Float32Array(width * height);
  const columns = new Float64Array(width);
  let top = 0;
  let bottom = -1;
  for (let y = 0; y < height; y += 1) {
    for (const end = Math.min(height - 1, y + radius); bottom < end; ) {
      bottom += 1;
      for (let x = 0; x < width; x += 1) columns[x] += across[bottom * width + x];
    }
    for (const start = Math.max(0, y - radius); top < start; top += 1) {
      for (let x = 0; x < width; x += 1) columns[x] -= across[top * width + x];
    }
    const count = bottom - top + 1;
    for (let x = 0; x < width; x += 1) out[y * width + x] = columns[x] / count;
  }
  return out;
}

/** A poor scan or a photo (grey paper, a shadow across the page, noise) evened out: each part of the
 *  page is brightened by its own paper colour, found from the lightest pixels around it, so the paper
 *  becomes white everywhere and the text keeps its strokes; a noisy page is then smoothed a little. */
export function cleanPage(canvas: HTMLCanvasElement, scale = 1) {
  const context = canvas.getContext('2d', { willReadFrequently: true })!;
  const { width, height } = canvas;
  const image = context.getImageData(0, 0, width, height);
  const pixels = image.data;
  const grey = new Uint8ClampedArray(width * height);
  for (let index = 0; index < grey.length; index += 1) {
    const offset = index * 4;
    grey[index] = pixels[offset] * 0.299 + pixels[offset + 1] * 0.587 + pixels[offset + 2] * 0.114;
  }
  // The paper's colour in blocks of about a line's height: the brightest tenth of each block, the
  // block's neighbours included (a block filled by a word still sees paper next to it).
  const block = Math.max(16, Math.round(Math.min(width, height) / 60));
  const across = Math.ceil(width / block);
  const down = Math.ceil(height / block);
  const bright = new Float32Array(across * down);
  const histogram = new Uint32Array(256);
  for (let by = 0; by < down; by += 1) {
    for (let bx = 0; bx < across; bx += 1) {
      histogram.fill(0);
      let count = 0;
      for (let y = by * block; y < Math.min(height, (by + 1) * block); y += 2) {
        for (let x = bx * block; x < Math.min(width, (bx + 1) * block); x += 2) {
          histogram[grey[y * width + x]] += 1;
          count += 1;
        }
      }
      let level = 255;
      for (let seen = 0; level > 0; level -= 1) {
        seen += histogram[level];
        if (seen >= count * 0.1) break;
      }
      bright[by * across + bx] = level;
    }
  }
  const paper = new Float32Array(across * down);
  for (let by = 0; by < down; by += 1) {
    for (let bx = 0; bx < across; bx += 1) {
      let most = 0;
      for (let y = Math.max(0, by - 1); y <= Math.min(down - 1, by + 1); y += 1) for (let x = Math.max(0, bx - 1); x <= Math.min(across - 1, bx + 1); x += 1) most = Math.max(most, bright[y * across + x]);
      paper[by * across + bx] = Math.max(most, 40);
    }
  }
  // Each pixel divided by its paper colour, taken smoothly between the blocks' centres.
  for (let y = 0; y < height; y += 1) {
    const fy = Math.min(down - 1, Math.max(0, (y + 0.5) / block - 0.5));
    const y0 = Math.floor(fy);
    const y1 = Math.min(down - 1, y0 + 1);
    const wy = fy - y0;
    for (let x = 0; x < width; x += 1) {
      const fx = Math.min(across - 1, Math.max(0, (x + 0.5) / block - 0.5));
      const x0 = Math.floor(fx);
      const x1 = Math.min(across - 1, x0 + 1);
      const wx = fx - x0;
      const level = (paper[y0 * across + x0] * (1 - wx) + paper[y0 * across + x1] * wx) * (1 - wy) + (paper[y1 * across + x0] * (1 - wx) + paper[y1 * across + x1] * wx) * wy;
      grey[y * width + x] = (grey[y * width + x] * 255) / level;
    }
  }
  // Noise: neighbouring pixels of a clean scan are mostly equal; on a noisy one they differ by much.
  const differences = new Uint32Array(256);
  let samples = 0;
  for (let index = 0; index < grey.length - 1; index += 7) {
    differences[Math.abs(grey[index] - grey[index + 1])] += 1;
    samples += 1;
  }
  let noise = 0;
  for (let seen = 0; noise < 255; noise += 1) {
    seen += differences[noise];
    if (seen >= samples / 2) break;
  }
  const radius = noise >= NOISY ? Math.max(1, Math.round(scale / 1.5)) : 0;
  const values = radius ? boxMean(grey, width, height, radius) : grey;
  for (let index = 0; index < grey.length; index += 1) {
    const offset = index * 4;
    pixels[offset] = pixels[offset + 1] = pixels[offset + 2] = values[index];
    pixels[offset + 3] = 255;
  }
  context.putImageData(image, 0, 0);
  return canvas;
}

/** How many degrees the page is tilted (a sheet put in the scanner crooked): the angle at which the
 *  dark pixels fall into the sharpest rows and columns, from −8° to 8°. */
export function skewOf(canvas: HTMLCanvasElement) {
  const { width, height } = canvas;
  const pixels = canvas.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, width, height).data;
  const step = Math.max(1, Math.round(Math.max(width, height) / 1200));
  const xs: number[] = [];
  const ys: number[] = [];
  for (let y = 0; y < height; y += step) for (let x = 0; x < width; x += step) if (pixels[(y * width + x) * 4] < 128) {
    xs.push(x / step);
    ys.push(y / step);
  }
  if (xs.length < 500) return 0;
  const across = width / step;
  const down = height / step;
  const sharpness = (degrees: number) => {
    const slope = Math.tan((degrees * Math.PI) / 180);
    const shiftRows = Math.ceil(across * Math.abs(slope)) + 1;
    const shiftColumns = Math.ceil(down * Math.abs(slope)) + 1;
    const rows = new Float64Array(Math.ceil(down) + 2 * shiftRows + 2);
    const columns = new Float64Array(Math.ceil(across) + 2 * shiftColumns + 2);
    for (let index = 0; index < xs.length; index += 1) {
      rows[Math.round(ys[index] - xs[index] * slope) + shiftRows] += 1;
      columns[Math.round(xs[index] + ys[index] * slope) + shiftColumns] += 1;
    }
    let total = 0;
    for (let index = 1; index < rows.length; index += 1) total += (rows[index] - rows[index - 1]) ** 2;
    for (let index = 1; index < columns.length; index += 1) total += (columns[index] - columns[index - 1]) ** 2;
    return total;
  };
  const best = (from: number, to: number, by: number, start: number) => {
    let angle = start;
    let score = sharpness(start);
    for (let degrees = from; degrees <= to + 1e-9; degrees += by) {
      const value = sharpness(degrees);
      if (value > score) {
        score = value;
        angle = degrees;
      }
    }
    return angle;
  };
  const coarse = best(-8, 8, 0.5, 0);
  return Math.round(best(coarse - 0.5, coarse + 0.5, 0.1, coarse) * 10) / 10;
}

/** A scanned page made ready for the model: the paper evened out, straightened, ruling lines removed. */
export function preparePage(canvas: HTMLCanvasElement, scale = 1) {
  cleanPage(canvas, scale);
  const skew = skewOf(canvas);
  return eraseRulings(Math.abs(skew) >= 0.3 ? rotated(canvas, -skew) : canvas);
}

// The ruling lines of a scanned table hide the short cells (a lone "9") from the model, so long thin
// dark runs, horizontal and vertical, are painted white first, with a pixel on each side (the line's
// grey edge). On a noisy or straightened scan a line is broken by small light gaps: a run goes on
// over them as long as it stays mostly dark. Letters are far shorter than such runs.
export function eraseRulings(canvas: HTMLCanvasElement) {
  const context = canvas.getContext('2d', { willReadFrequently: true })!;
  const { width, height } = canvas;
  const image = context.getImageData(0, 0, width, height);
  const pixels = image.data;
  const dark = new Uint8Array(width * height);
  for (let index = 0; index < width * height; index += 1) {
    const offset = index * 4;
    // Light grey counts: a thin ruling line is anti-aliased into grey, and grey runs this long are no letters.
    dark[index] = pixels[offset] * 0.299 + pixels[offset + 1] * 0.587 + pixels[offset + 2] * 0.114 < 200 ? 1 : 0;
  }
  const erase = new Uint8Array(width * height);
  const minimum = Math.max(90, Math.round(Math.min(width, height) * 0.045));
  const gap = Math.max(2, Math.round(minimum / 40));
  // The runs of one row or column: `at(i)` is the i-th pixel's index, `mark` erases a run and its sides.
  const runs = (length: number, at: (position: number) => number, mark: (from: number, to: number) => void) => {
    for (let position = 0; position < length; ) {
      if (!dark[at(position)]) {
        position += 1;
        continue;
      }
      const start = position;
      let last = position;
      let count = 0;
      for (let light = 0; position < length; position += 1) {
        if (dark[at(position)]) {
          count += 1;
          last = position;
          light = 0;
        } else if (++light > gap) break;
      }
      if (last - start + 1 >= minimum && count >= (last - start + 1) * 0.8) mark(start, last);
      position = last + 1;
    }
  };
  for (let y = 0; y < height; y += 1) {
    runs(width, (x) => y * width + x, (from, to) => {
      for (let row = Math.max(0, y - 1); row <= Math.min(height - 1, y + 1); row += 1) erase.fill(1, row * width + from, row * width + to + 1);
    });
  }
  for (let x = 0; x < width; x += 1) {
    runs(height, (y) => y * width + x, (from, to) => {
      for (let y = from; y <= to; y += 1) for (let column = Math.max(0, x - 1); column <= Math.min(width - 1, x + 1); column += 1) erase[y * width + column] = 1;
    });
  }
  for (let index = 0; index < width * height; index += 1) {
    if (!erase[index]) continue;
    const offset = index * 4;
    pixels[offset] = pixels[offset + 1] = pixels[offset + 2] = 255;
  }
  context.putImageData(image, 0, 0);
  return canvas;
}

type Word = { text: string; confidence: number; bbox: { x0: number; y0: number; x1: number; y1: number } };
type Line = { words: Word[]; confidence: number };

// Ruling lines of a scanned table come out as "|", "[" or "_" marks: they are not words.
const isRuling = (text: string) => /^[|[\]_—–\-=:;.,'"`~]+$/.test(text.trim());

type Cell = { text: string; x0: number; x1: number; y0: number; y1: number; confidence: number };

// The words of a line as cells: a wide gap between words starts a new cell.
function cellsOf(line: Line): Cell[] {
  const all = line.words.filter((word) => word.text.trim() && !isRuling(word.text));
  const heights = all.map((word) => word.bbox.y1 - word.bbox.y0).sort((a, b) => a - b);
  const height = heights[Math.floor(heights.length / 2)] || 20;
  // A stick a pixel or two wide is what is left of a ruling line, not a letter ("İ", "l").
  const words = all.filter((word) => word.bbox.x1 - word.bbox.x0 >= height * 0.12).sort((a, b) => a.bbox.x0 - b.bbox.x0);
  const cells: Cell[] = [];
  for (const word of words) {
    const previous = cells[cells.length - 1];
    if (previous && word.bbox.x0 - previous.x1 < height * 1.3) {
      previous.text += ` ${word.text.trim()}`;
      previous.x1 = word.bbox.x1;
      previous.y0 = Math.min(previous.y0, word.bbox.y0);
      previous.y1 = Math.max(previous.y1, word.bbox.y1);
      previous.confidence = Math.min(previous.confidence, word.confidence);
    } else cells.push({ text: word.text.trim(), x0: word.bbox.x0, x1: word.bbox.x1, y0: word.bbox.y0, y1: word.bbox.y1, confidence: word.confidence });
  }
  return cells;
}

// The table's columns: the cells of the rows that have several of them, stacked by their left and
// right edges, overlapping ranges joined. A range only one or two rows use (a centred column title,
// a title over the table) is not a column of its own: such cells go to the nearest column.
function columnsOf(rows: Cell[][]) {
  const multi = rows.filter((cells) => cells.length >= 2);
  const ranges = multi.flat().map((cell) => [cell.x0, cell.x1] as [number, number]).sort((a, b) => a[0] - b[0]);
  const columns: Array<{ range: [number, number]; count: number }> = [];
  for (const [x0, x1] of ranges) {
    const last = columns[columns.length - 1];
    if (last && x0 <= last.range[1]) {
      last.range[1] = Math.max(last.range[1], x1);
      last.count += 1;
    } else columns.push({ range: [x0, x1], count: 1 });
  }
  const needed = Math.max(2, Math.ceil(multi.length * 0.3));
  const kept = columns.filter((column) => column.count >= needed);
  return (kept.length ? kept : columns).map((column) => column.range);
}

const SCORE_TITLE = /^(bal|ball|qiym|grade|score|n[əe]tic)/i;
const isNumber = (text: string) => /^\d{1,3}([.,]\d{1,2})?$/.test(text.trim());

/** The lines of a reading as table rows: each cell in the column it stands in, so a cell the model
 *  missed leaves its column empty instead of moving the others. */
export function linesToRows(lines: Line[], pageWidth = 2480): { rows: string[][]; confidence: number[]; cells: Cell[][]; columns: Array<[number, number]> } {
  const cells = lines.map(cellsOf).filter((row) => row.length);
  const columns = columnsOf(cells);
  const columnOf = (cell: Cell) => {
    const middle = (cell.x0 + cell.x1) / 2;
    const inside = columns.findIndex(([x0, x1]) => middle >= x0 && middle <= x1);
    if (inside >= 0) return inside;
    return columns.reduce((best, [x0, x1], index) => (Math.abs((x0 + x1) / 2 - middle) < Math.abs((columns[best][0] + columns[best][1]) / 2 - middle) ? index : best), 0);
  };
  const rows = cells.map((row) => {
    // A title across the page stays one cell.
    if (row.length === 1 && row[0].x1 - row[0].x0 > pageWidth * 0.45) return [row[0].text];
    const out: string[] = Array.from({ length: columns.length }, () => '');
    for (const cell of row) {
      const index = columnOf(cell);
      out[index] = out[index] ? `${out[index]} ${cell.text}` : cell.text;
    }
    return out;
  });
  const confidence = cells.map((row) => Math.round(row.reduce((sum, cell) => sum + cell.confidence, 0) / row.length));
  return { rows, confidence, cells, columns };
}

// Sparse reading finds every piece of text but not the table's rows: the words are put into lines
// by their height on the page (a word joins a line when its middle is within half a word's height).
function linesOf(data: any): Line[] {
  const words: Word[] = (data.blocks || [])
    .flatMap((block: any) => (block.paragraphs || []).flatMap((paragraph: any) => (paragraph.lines || []).flatMap((line: any) => line.words || [])))
    .filter((word: Word) => word.text.trim() && !isRuling(word.text));
  const middle = (word: Word) => (word.bbox.y0 + word.bbox.y1) / 2;
  const heights = words.map((word) => word.bbox.y1 - word.bbox.y0).sort((a, b) => a - b);
  const height = heights[Math.floor(heights.length / 2)] || 20;
  const lines: Array<{ middle: number; words: Word[] }> = [];
  for (const word of [...words].sort((a, b) => middle(a) - middle(b))) {
    const line = lines.find((item) => Math.abs(item.middle - middle(word)) < height * 0.55);
    if (line) {
      line.words.push(word);
      line.middle = line.words.reduce((sum, item) => sum + middle(item), 0) / line.words.length;
    } else lines.push({ middle: middle(word), words: [word] });
  }
  return lines
    .sort((a, b) => a.middle - b.middle)
    .map((line) => ({ words: line.words, confidence: line.words.reduce((sum, word) => sum + word.confidence, 0) / line.words.length }));
}

const meanConfidence = (lines: Line[]) => {
  const words = lines.flatMap((line) => line.words).filter((word) => word.text.trim() && !isRuling(word.text));
  return words.length ? words.reduce((sum, word) => sum + word.confidence, 0) / words.length : 0;
};

// One cell read again on its own: cut out, enlarged so its text is about 50 pixels high, made black
// and white by its own darkest and lightest (Otsu's threshold; the model's own threshold is thrown by
// a grey cell on a white margin), and read as a line, then as a word, until it reads as a number.
async function readNumber(worker: Worker, page: HTMLCanvasElement, area: { left: number; top: number; width: number; height: number }, textHeight: number, modes: PSM[], signal?: AbortSignal) {
  const scale = Math.min(4, Math.max(1, 50 / Math.max(1, textHeight)));
  const margin = 24;
  const canvas = canvasOf(area.width * scale + margin * 2, area.height * scale + margin * 2);
  try {
    const context = canvas.getContext('2d', { willReadFrequently: true })!;
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.imageSmoothingQuality = 'high';
    const width = Math.round(area.width * scale);
    const height = Math.round(area.height * scale);
    context.drawImage(page, area.left, area.top, area.width, area.height, margin, margin, width, height);
    const image = context.getImageData(margin, margin, width, height);
    const pixels = image.data;
    const histogram = new Float64Array(256);
    for (let offset = 0; offset < pixels.length; offset += 4) histogram[pixels[offset]] += 1;
    const total = pixels.length / 4;
    const sum = histogram.reduce((all, count, level) => all + count * level, 0);
    let threshold = 128;
    let best = -1;
    for (let level = 0, below = 0, belowSum = 0; level < 256; level += 1) {
      below += histogram[level];
      belowSum += histogram[level] * level;
      const above = total - below;
      if (!below || !above) continue;
      const between = below * above * (belowSum / below - (sum - belowSum) / above) ** 2;
      if (between > best) {
        best = between;
        threshold = level;
      }
    }
    for (let offset = 0; offset < pixels.length; offset += 4) pixels[offset] = pixels[offset + 1] = pixels[offset + 2] = pixels[offset] <= threshold ? 0 : 255;
    context.putImageData(image, margin, margin);
    for (const mode of modes) {
      await worker.setParameters({ tessedit_pageseg_mode: mode });
      signal?.throwIfAborted();
      const read = (await abortable(worker.recognize(canvas, {}, { text: true }), signal)).data.text.trim();
      if (isNumber(read)) return read;
    }
    return null;
  } finally { releaseCanvas(canvas); }
}

/** Reads scanned PDFs and pictures into sheets (one per page) with each row's confidence (0–100). */
export async function readScan(files: File[], onProgress: (progress: OcrProgress) => void, signal?: AbortSignal): Promise<OcrResult> {
  signal?.throwIfAborted();
  files.forEach(assertImportFileSize);
  if (files.length > MAX_IMPORT_PDF_PAGES) throw new Error(`Faylda ən çoxu ${MAX_IMPORT_PDF_PAGES} səhifə ola bilər. Faylı hissələrə bölün.`);
  onProgress({ page: 0, pages: 0, share: 0, stage: 'Səhifələr hazırlanır' });
  let current = { page: 0, pages: files.length };
  const { createWorker, OEM, PSM } = await import('tesseract.js');
  const initializing = createWorker('aze', OEM.LSTM_ONLY, {
    workerPath: workerUrl,
    corePath: hasSimd() ? coreSimdUrl : coreUrl,
    langPath: new URL('ocr', new URL('/', window.location.href)).href,
    gzip: true,
    // The worker is a file of the site, not a blob: the web server's policy allows only the site's own.
    workerBlobURL: false,
    logger: (message) => {
      if (message.status === 'recognizing text') onProgress({ ...current, share: message.progress, stage: 'Mətn tanınır' });
      else if (current.page === 0) onProgress({ ...current, share: message.progress || 0, stage: 'Tanıma modeli yüklənir' });
    },
  });
  let worker: Worker;
  try { worker = await abortable(initializing, signal); }
  catch (error) {
    void initializing.then((created) => created.terminate()).catch(() => undefined);
    if (signal?.aborted) throw new DOMException('Dayandırıldı', 'AbortError');
    throw new Error('Mətn tanıma modeli yüklənmədi. Yenidən cəhd edin.');
  }
  try {
    await worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_BLOCK, preserve_interword_spaces: '1', user_defined_dpi: '300' });
    const sheets: TableSheet[] = [];
    const confidence = new Map<string, number[]>();
    const pageConfidence: number[] = [];
    for await (const scanned of scanPages(files, signal)) {
      signal?.throwIfAborted();
      const index = scanned.number - 1;
      current = { page: scanned.number, pages: scanned.pages };
      onProgress({ ...current, share: 0, stage: 'Səhifə təmizlənir' });
      const owned = new Set<HTMLCanvasElement>();
      try {
        const page = preparePage(scanned.canvas, scanned.scale);
        owned.add(page);
        let best = linesOf((await abortable(worker.recognize(page, {}, { blocks: true, text: false }), signal)).data);
        let bestScore = meanConfidence(best);
        let bestTurn: 0 | 90 | 180 | 270 = 0;
        for (const degrees of [90, 270, 180] as const) {
          if (bestScore >= GOOD_ENOUGH || signal?.aborted) break;
          onProgress({ ...current, share: 0, stage: `Səhifə ${degrees}° çevrilib yoxlanılır` });
          const turned = rotated(page, degrees);
          let lines: Line[];
          try { lines = linesOf((await abortable(worker.recognize(turned, {}, { blocks: true, text: false }), signal)).data); }
          finally { releaseCanvas(turned); }
          const score = meanConfidence(lines);
          if (score > bestScore) {
            best = lines;
            bestScore = score;
            bestTurn = degrees;
          }
        }
        // A lone digit in its own cell (the score) is often dropped or misread ("7" as "İ") by the
        // model: in a column that holds numbers, a cell that is empty or not a number is cut out and
        // read again on its own, digits only. So is a score above the column's scale ("92" where the
        // scores are out of 10: the point was lost). The column's title is left as it is.
        const pageCanvas = bestTurn ? rotated(page, bestTurn) : page;
        owned.add(pageCanvas);
        const table = linesToRows(best, pageCanvas.width);
        const numeric = table.columns.map((_, column) => {
          const filled = table.rows.filter((row) => row.length > 1 && row[column]);
          // A score column by its header ("Bal", "Qiymət", "Grade") even when every score was missed.
          if (filled.some((row) => SCORE_TITLE.test(row[column].trim()))) return true;
          return filled.length >= 2 && filled.filter((row) => isNumber(row[column])).length / filled.length >= 0.5;
        });
        const outOfTen = table.columns.map((_, column) => {
          const values = table.rows.filter((row) => row.length > 1 && isNumber(row[column] || '')).map((row) => Number(row[column].replace(',', '.')));
          // The rows' numbers (1, 2, 3 …) are no scores: their 11 and 12 are right.
          const steps = values.filter((value, index) => index > 0 && value - values[index - 1] === 1).length;
          if (values.length >= 3 && steps >= (values.length - 1) * 0.6) return false;
          return values.length >= 3 && values.filter((value) => value <= 10).length / values.length >= 0.7;
        });
        const lostPoint = (text: string, column: number) => outOfTen[column] && /^\d{2}$/.test(text.trim()) && Number(text) > 10;
        if (numeric.some(Boolean)) {
          await worker.setParameters({ tessedit_char_whitelist: '0123456789.,' });
          for (const [rowIndex, row] of table.rows.entries()) {
            if (row.length < 2) continue;
            const band = table.cells[rowIndex];
            const top = Math.min(...band.map((cell) => cell.y0));
            const bottom = Math.max(...band.map((cell) => cell.y1));
            const pad = Math.round((bottom - top) * 0.4);
            for (const [column, [x0, x1]] of table.columns.entries()) {
              if (!numeric[column] || SCORE_TITLE.test(row[column].trim())) continue;
              if (isNumber(row[column]) && !lostPoint(row[column], column)) continue;
              const left = Math.max(0, x0 - pad);
              const upper = Math.max(0, top - pad);
              const rectangle = { left, top: upper, width: Math.min(pageCanvas.width, x1 + pad) - left, height: Math.min(pageCanvas.height, bottom + pad) - upper };
              const read = await readNumber(worker, pageCanvas, rectangle, bottom - top, [PSM.SINGLE_LINE, PSM.SINGLE_WORD], signal);
              const value = read ?? (isNumber(row[column]) ? row[column] : null);
              if (value && lostPoint(value, column)) {
                // Still no point: it is put back, and the row is left for a person to check.
                row[column] = `${value[0]}.${value[1]}`;
                table.confidence[rowIndex] = Math.min(table.confidence[rowIndex], UNSURE);
              } else if (read) {
                // A letter the first reading took for the digit is dropped from the neighbouring cell too.
                if (!isNumber(row[column])) {
                  const stray = band.find((cell) => cell.x0 >= x0 - pad && cell.x1 <= x1 + pad && !isNumber(cell.text));
                  if (stray && column > 0) row[column - 1] = row[column - 1].replace(new RegExp(`\\s*${stray.text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`), '');
                }
                row[column] = read;
              } else if (row[column]) table.confidence[rowIndex] = Math.min(table.confidence[rowIndex], UNSURE);
            }
          }
          await worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_BLOCK, tessedit_char_whitelist: '' });
        }
        signal?.throwIfAborted();
        const name = `Skan ${index + 1}`;
        sheets.push({ name, rows: table.rows });
        confidence.set(name, table.confidence);
        pageConfidence.push(Math.round(bestScore));
      } finally { owned.forEach(releaseCanvas); }
    }
    return { sheets, confidence, pageConfidence };
  } catch (error) {
    if (signal?.aborted) throw new DOMException('Dayandırıldı', 'AbortError');
    if (error instanceof Error && /[əƏıİöÖüÜşŞçÇğĞ]/.test(error.message)) throw error;
    throw new Error('Skanı oxumaq mümkün olmadı. Faylın düzgün açıldığını yoxlayın və yenidən cəhd edin.');
  } finally {
    await worker.terminate();
  }
}
