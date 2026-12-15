// A small Word (.docx) writer for the reports the academy files as documents: paragraphs and plain
// bordered tables in Times New Roman, packed with the same zip writer as the Excel exports.
import { escapeXml, zip } from './xlsx.js';

export const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

export type DocxParagraph = { kind: 'paragraph'; text: string; bold?: boolean; center?: boolean; size?: number; spaceBefore?: number };
export type DocxTable = { kind: 'table'; header: string[]; rows: string[][]; widths: number[] };
export type DocxBlock = DocxParagraph | DocxTable;

// Sizes in half-points (24 = 12 pt); widths and spacing in twentieths of a point.
const run = (text: string, bold = false, size = 24) =>
  `<w:r><w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:cs="Times New Roman"/>${bold ? '<w:b/>' : ''}<w:sz w:val="${size}"/><w:szCs w:val="${size}"/></w:rPr><w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r>`;

const paragraph = (block: DocxParagraph) =>
  `<w:p><w:pPr><w:spacing w:before="${block.spaceBefore ?? 0}" w:after="60"/>${block.center ? '<w:jc w:val="center"/>' : ''}</w:pPr>${run(block.text, block.bold, block.size)}</w:p>`;

const cell = (text: string, width: number, bold = false) =>
  `<w:tc><w:tcPr><w:tcW w:w="${width}" w:type="dxa"/></w:tcPr><w:p><w:pPr><w:spacing w:after="0"/></w:pPr>${run(text, bold, 22)}</w:p></w:tc>`;

const BORDERS = ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map((side) => `<w:${side} w:val="single" w:sz="4" w:space="0" w:color="000000"/>`).join('');

const table = (block: DocxTable) =>
  `<w:tbl><w:tblPr><w:tblW w:w="${block.widths.reduce((sum, width) => sum + width, 0)}" w:type="dxa"/><w:tblBorders>${BORDERS}</w:tblBorders><w:tblLayout w:type="fixed"/></w:tblPr>` +
  `<w:tblGrid>${block.widths.map((width) => `<w:gridCol w:w="${width}"/>`).join('')}</w:tblGrid>` +
  `<w:tr><w:trPr><w:tblHeader/></w:trPr>${block.header.map((text, index) => cell(text, block.widths[index], true)).join('')}</w:tr>` +
  block.rows.map((row) => `<w:tr>${row.map((text, index) => cell(text, block.widths[index])).join('')}</w:tr>`).join('') +
  '</w:tbl>';

export async function buildDocx(blocks: DocxBlock[]): Promise<Uint8Array> {
  const body = blocks.map((block) => (block.kind === 'table' ? `${table(block)}<w:p/>` : paragraph(block))).join('');
  // A4 portrait with 2 cm margins.
  const document =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' +
    body +
    '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="567" w:footer="567" w:gutter="0"/></w:sectPr>' +
    '</w:body></w:document>';
  return zip([
    {
      name: '[Content_Types].xml',
      content:
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
    },
    {
      name: '_rels/.rels',
      content:
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
    },
    { name: 'word/document.xml', content: document },
  ]);
}
