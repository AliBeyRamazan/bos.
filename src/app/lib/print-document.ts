// Shared builder and safe popup printer for print-ready A4 documents
// (personal file, exam protocol, cadet extract).

export interface PrintDocumentOptions {
  /** Plain-text document title; escaped automatically before inserting into <title>. */
  title: string;
  /** Inner HTML rendered inside the A4 <div class="page"> container. */
  body: string;
  /** Document-specific CSS appended after the shared A4 base print stylesheet. */
  styles?: string;
}

export interface PrintDocument {
  readonly html: string;
  print: () => void;
}

const POPUP_BLOCKED_ERROR = 'Çap pəncərəsi açılmadı: brauzerdə açılan pəncərələrə icazə verin';

const A4_BASE_PRINT_STYLES = `
      @page { size: A4 portrait; margin: 15mm 14mm 16mm; }
      * { box-sizing: border-box; }
      body { font-family: "Times New Roman", Times, serif; color: #000; font-size: 12px; margin: 0; }
      .academy { text-align: center; font-weight: bold; font-size: 12.5px; letter-spacing: 0.02em; }
      table { width: 100%; border-collapse: collapse; }
      thead { display: table-header-group; }
      tr { page-break-inside: avoid; }
      th, td { border: 1px solid #000; padding: 3px 5px; }
      th { background: #f2f2f2; font-size: 11px; }
      .hint { font-size: 9px; color: #333; }
      @media screen { body { background: #e5e7eb; } .page { background: #fff; max-width: 210mm; margin: 12px auto; padding: 15mm 14mm; box-shadow: 0 2px 12px rgba(0,0,0,.15); } }`;

export function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function buildPrintHtml({ title, body, styles }: PrintDocumentOptions): string {
  const extraStyles = styles ? `\n${styles}` : '';
  return `<!doctype html>
<html lang="az">
  <head>
    <meta charset="utf-8" />
    <title>${escapeHtml(title)}</title>
    <style>${A4_BASE_PRINT_STYLES}${extraStyles}
    </style>
  </head>
  <body>
    <div class="page">
${body}
    </div>
  </body>
</html>`;
}

function openPrintPopup(html: string): void {
  const printWindow = window.open('', '_blank');
  if (!printWindow) throw new Error(POPUP_BLOCKED_ERROR);
  printWindow.opener = null;
  printWindow.document.write(html);
  printWindow.document.close();
  printWindow.focus();
  printWindow.print();
}

export function createPrintDocument(options: PrintDocumentOptions): PrintDocument {
  const html = buildPrintHtml(options);
  return {
    html,
    print: () => openPrintPopup(html),
  };
}
