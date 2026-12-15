// Reader for the old Excel 97-2003 format (.xls, BIFF8): an OLE compound file holding a
// "Workbook" stream of binary records. Only cell values are read; formatting is ignored.
import type { TableSheet } from './read-table';
import { SheetBuilder } from './limits';

export class XlsReadError extends Error {}

const END_OF_CHAIN = 0xfffffffe;
const FREE_SECTOR = 0xffffffff;

// ---------- OLE compound file ----------

function readCompoundStream(bytes: Uint8Array, names: string[]): Uint8Array | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 512 || view.getUint32(0, true) !== 0xe011cfd0 || view.getUint32(4, true) !== 0xe11ab1a1) {
    throw new XlsReadError('Fayl Excel 97-2003 (.xls) formatında deyil');
  }
  const sectorSize = 1 << view.getUint16(30, true);
  const miniSectorSize = 1 << view.getUint16(32, true);
  const fatSectorCount = view.getUint32(44, true);
  const firstDirectorySector = view.getUint32(48, true);
  const miniStreamCutoff = view.getUint32(56, true);
  const firstMiniFatSector = view.getUint32(60, true);
  let difatSector = view.getUint32(68, true);
  const sectorOffset = (sector: number) => (sector + 1) * sectorSize;

  // The FAT sectors are listed in the header, then in a chain of DIFAT sectors.
  const fatSectors: number[] = [];
  for (let index = 0; index < 109 && fatSectors.length < fatSectorCount; index += 1) fatSectors.push(view.getUint32(76 + index * 4, true));
  const perDifat = sectorSize / 4 - 1;
  for (let guard = 0; difatSector !== END_OF_CHAIN && difatSector !== FREE_SECTOR && fatSectors.length < fatSectorCount && guard < 10000; guard += 1) {
    const base = sectorOffset(difatSector);
    for (let index = 0; index < perDifat && fatSectors.length < fatSectorCount; index += 1) fatSectors.push(view.getUint32(base + index * 4, true));
    difatSector = view.getUint32(base + perDifat * 4, true);
  }
  const fat: number[] = [];
  for (const sector of fatSectors) {
    const base = sectorOffset(sector);
    for (let index = 0; index < sectorSize / 4 && base + index * 4 + 4 <= bytes.length; index += 1) fat.push(view.getUint32(base + index * 4, true));
  }

  const chain = (start: number, table: number[]) => {
    const sectors: number[] = [];
    const seen = new Set<number>();
    for (let sector = start; sector !== END_OF_CHAIN && sector !== FREE_SECTOR && sector < table.length; sector = table[sector]) {
      if (seen.has(sector)) throw new XlsReadError('Excel faylı zədələnib');
      seen.add(sector);
      sectors.push(sector);
    }
    return sectors;
  };
  const readBig = (start: number, size?: number) => {
    const sectors = chain(start, fat);
    const output = new Uint8Array(sectors.length * sectorSize);
    sectors.forEach((sector, index) => output.set(bytes.subarray(sectorOffset(sector), sectorOffset(sector) + sectorSize), index * sectorSize));
    return size === undefined ? output : output.subarray(0, size);
  };

  const directory = readBig(firstDirectorySector);
  const directoryView = new DataView(directory.buffer, directory.byteOffset, directory.byteLength);
  type Entry = { name: string; type: number; start: number; size: number };
  const entries: Entry[] = [];
  for (let offset = 0; offset + 128 <= directory.length; offset += 128) {
    const nameLength = directoryView.getUint16(offset + 64, true);
    let name = '';
    for (let index = 0; index + 2 < nameLength && index < 64; index += 2) name += String.fromCharCode(directoryView.getUint16(offset + index, true));
    entries.push({ name, type: directory[offset + 66], start: directoryView.getUint32(offset + 116, true), size: directoryView.getUint32(offset + 120, true) });
  }
  const root = entries.find((entry) => entry.type === 5);
  const target = entries.find((entry) => entry.type === 2 && names.includes(entry.name));
  if (!target) return null;
  if (target.size >= miniStreamCutoff || !root) return readBig(target.start, target.size);

  // Small streams live in the mini stream, addressed through the mini FAT.
  const miniStream = readBig(root.start, root.size);
  const miniFatBytes = firstMiniFatSector === END_OF_CHAIN ? new Uint8Array(0) : readBig(firstMiniFatSector);
  const miniFatView = new DataView(miniFatBytes.buffer, miniFatBytes.byteOffset, miniFatBytes.byteLength);
  const miniFat = Array.from({ length: miniFatBytes.length / 4 }, (_, index) => miniFatView.getUint32(index * 4, true));
  const sectors = chain(target.start, miniFat);
  const output = new Uint8Array(sectors.length * miniSectorSize);
  sectors.forEach((sector, index) => output.set(miniStream.subarray(sector * miniSectorSize, (sector + 1) * miniSectorSize), index * miniSectorSize));
  return output.subarray(0, target.size);
}

// ---------- BIFF8 records ----------

type Record = { type: number; data: Uint8Array };

function readRecords(stream: Uint8Array, from: number) {
  const view = new DataView(stream.buffer, stream.byteOffset, stream.byteLength);
  const records: Record[] = [];
  for (let offset = from; offset + 4 <= stream.length; ) {
    const type = view.getUint16(offset, true);
    const length = view.getUint16(offset + 2, true);
    records.push({ type, data: stream.subarray(offset + 4, offset + 4 + length) });
    offset += 4 + length;
    if (type === 0x000a) break;
  }
  return records;
}

const latin1 = (data: Uint8Array, start: number, count: number) => {
  let text = '';
  for (let index = 0; index < count; index += 1) text += String.fromCharCode(data[start + index]);
  return text;
};
const utf16 = (data: Uint8Array, start: number, count: number) => {
  let text = '';
  for (let index = 0; index < count; index += 1) text += String.fromCharCode(data[start + index * 2] | (data[start + index * 2 + 1] << 8));
  return text;
};

// XLUnicodeString inside one record: u16 length (u8 for short strings), flags, characters.
function unicodeString(data: Uint8Array, offset: number, shortLength = false) {
  const count = shortLength ? data[offset] : data[offset] | (data[offset + 1] << 8);
  const flagsAt = offset + (shortLength ? 1 : 2);
  const wide = (data[flagsAt] & 0x01) !== 0;
  return wide ? utf16(data, flagsAt + 1, count) : latin1(data, flagsAt + 1, count);
}

// The shared string table can run over several CONTINUE records; a string cut by a record
// boundary carries on after a fresh flags byte that says whether its characters are 1 or 2 bytes.
function sharedStrings(chunks: Uint8Array[]): string[] {
  const strings: string[] = [];
  let chunk = 0;
  let position = 8;
  const total = chunks[0] ? new DataView(chunks[0].buffer, chunks[0].byteOffset, chunks[0].byteLength).getUint32(4, true) : 0;
  const ensure = () => {
    while (chunk < chunks.length && position >= chunks[chunk].length) {
      chunk += 1;
      position = 0;
    }
    return chunk < chunks.length;
  };
  const byte = () => {
    if (!ensure()) throw new XlsReadError('Excel faylının sətir cədvəli zədələnib');
    return chunks[chunk][position++];
  };
  const skip = (count: number) => {
    let left = count;
    while (left > 0 && ensure()) {
      const step = Math.min(left, chunks[chunk].length - position);
      position += step;
      left -= step;
    }
  };
  for (let index = 0; index < total && ensure(); index += 1) {
    const count = byte() | (byte() << 8);
    const flags = byte();
    let wide = (flags & 0x01) !== 0;
    const runs = flags & 0x08 ? byte() | (byte() << 8) : 0;
    const extSize = flags & 0x04 ? byte() | (byte() << 8) | (byte() << 16) | (byte() << 24) : 0;
    let text = '';
    for (let read = 0; read < count; ) {
      if (position >= chunks[chunk].length) {
        chunk += 1;
        position = 0;
        if (chunk >= chunks.length) break;
        wide = (chunks[chunk][position++] & 0x01) !== 0;
      }
      const data = chunks[chunk];
      const available = wide ? Math.floor((data.length - position) / 2) : data.length - position;
      const take = Math.min(count - read, available);
      text += wide ? utf16(data, position, take) : latin1(data, position, take);
      position += take * (wide ? 2 : 1);
      read += take;
    }
    skip(runs * 4 + extSize);
    strings.push(text);
  }
  return strings;
}

function rkNumber(rk: number) {
  let value: number;
  if (rk & 0x02) value = rk >> 2;
  else {
    const buffer = new DataView(new ArrayBuffer(8));
    buffer.setUint32(4, rk & 0xfffffffc, true);
    value = buffer.getFloat64(0, true);
  }
  return rk & 0x01 ? value / 100 : value;
}

const numberText = (value: number) => (Number.isFinite(value) ? String(parseFloat(value.toPrecision(12))) : '');

function parseSheet(records: Record[], strings: string[]): string[][] {
  const builder = new SheetBuilder();
  const put = (row: number, column: number, text: string) => builder.put(row, column, text.trim());
  let pendingFormula: { row: number; column: number } | null = null;
  for (const { type, data } of records) {
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    const row = data.length >= 4 ? view.getUint16(0, true) : 0;
    const column = data.length >= 4 ? view.getUint16(2, true) : 0;
    switch (type) {
      case 0x00fd: // LABELSST
        put(row, column, strings[view.getUint32(6, true)] ?? '');
        break;
      case 0x0203: // NUMBER
        put(row, column, numberText(view.getFloat64(6, true)));
        break;
      case 0x027e: // RK
        put(row, column, numberText(rkNumber(view.getUint32(6, true))));
        break;
      case 0x00bd: { // MULRK
        const last = view.getUint16(data.length - 2, true);
        for (let col = column, offset = 4; col <= last && offset + 6 <= data.length - 2; col += 1, offset += 6) {
          put(row, col, numberText(rkNumber(view.getUint32(offset + 2, true))));
        }
        break;
      }
      case 0x0204: // LABEL
        put(row, column, unicodeString(data, 6));
        break;
      case 0x0205: // BOOLERR
        if (data[7] === 0) put(row, column, data[6] ? 'TRUE' : 'FALSE');
        break;
      case 0x0006: { // FORMULA: the cached result; a text result follows in a STRING record
        if (view.getUint16(12, true) === 0xffff) {
          if (data[6] === 0) pendingFormula = { row, column };
          else if (data[6] === 1) put(row, column, data[8] ? 'TRUE' : 'FALSE');
        } else put(row, column, numberText(view.getFloat64(6, true)));
        break;
      }
      case 0x0207: // STRING
        if (pendingFormula) put(pendingFormula.row, pendingFormula.column, unicodeString(data, 0));
        pendingFormula = null;
        break;
    }
  }
  return builder.rows();
}

export function readXls(bytes: Uint8Array): TableSheet[] {
  const stream = readCompoundStream(bytes, ['Workbook', 'Book']);
  if (!stream) throw new XlsReadError('Faylda Excel iş kitabı tapılmadı');
  const view = new DataView(stream.buffer, stream.byteOffset, stream.byteLength);
  if (view.getUint16(0, true) !== 0x0809 || view.getUint16(4, true) !== 0x0600) {
    throw new XlsReadError('Bu çox köhnə Excel versiyasıdır. Faylı Excel-də açıb .xlsx kimi saxlayın.');
  }
  const globals = readRecords(stream, 0);
  const sheets: Array<{ name: string; offset: number }> = [];
  const sstChunks: Uint8Array[] = [];
  let inSst = false;
  for (const { type, data } of globals) {
    if (type === 0x0085 && data[5] === 0) {
      sheets.push({ name: unicodeString(data, 6, true), offset: new DataView(data.buffer, data.byteOffset, data.byteLength).getUint32(0, true) });
    }
    if (type === 0x00fc) {
      sstChunks.push(data);
      inSst = true;
    } else if (type === 0x003c && inSst) sstChunks.push(data);
    else inSst = false;
  }
  const strings = sharedStrings(sstChunks);
  return sheets.map((sheet) => ({ name: sheet.name, rows: parseSheet(readRecords(stream, sheet.offset), strings) }));
}
