// The official exam record sheet ("İmtahan cədvəli") of one platoon: a print-ready A4 page
// (printed or saved as PDF from the browser) and the same sheet as an Excel file.
import { ordinal } from '@backend/services/ordinals';
import { formatDate } from '@backend/services/dates';
import type { XlsxValue } from '@backend/services/xlsx';
import { fileSlug, saveXlsx } from '@/app/lib/download';
import { createPrintDocument, escapeHtml } from '@/app/lib/print-document';
import type { ScoreboardResponse, ScoreboardRow } from '@/app/lib/exams-api';
import { academySettings } from '@backend/services/academySettings';

// The people who sign the sheet; a blank name leaves its line to be written by hand.
export type Commission = { chair: string; members: string[]; teacher: string; head: string };

export type ProtocolInput = {
  commission?: Commission;
  mode: 'midterm' | 'semester';
  board: ScoreboardResponse;
  sequence: number;
  maxScore: number;
  date: string;
  kafedra?: string;
};

const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];

// July–December belong to the autumn semester of year/year+1, January–June to the spring one.
export function academicTerm(date: string) {
  const [year, month] = date.split('-').map(Number);
  return month >= 7 ? `${year}/${ordinal(year + 1)} tədris ili, payız semestri` : `${year - 1}/${ordinal(year)} tədris ili, yaz semestri`;
}

const round = (value: number) => Math.round(value * 10) / 10;
const average = (values: number[]) => (values.length ? round(values.reduce((sum, value) => sum + value, 0) / values.length) : null);
const letterText = (row: ScoreboardRow) => (row.letter ? `${row.letter} (${String(row.letterLabel || '').toLocaleLowerCase('az')})` : '');
const examTitle = (input: ProtocolInput) => (input.mode === 'semester' ? 'Semestr imtahanı' : `${ordinal(input.sequence)} aralıq imtahan`);

type Sheet = {
  details: Array<[string, string]>;
  columns: string[];
  rows: XlsxValue[][];
  summary: Array<[string, string]>;
};

function buildSheet(input: ProtocolInput): Sheet {
  const { board, mode, sequence, maxScore } = input;
  const details: Array<[string, string]> = [
    ['Fənn', board.filters.subject],
    ['Kurs, taqım', `${ordinal(board.filters.course)} kurs, ${ordinal(board.filters.team)} taqım`],
    ...(input.kafedra ? [['Kafedra', input.kafedra] as [string, string]] : []),
    ['İmtahan', `${examTitle(input)} (maksimum ${maxScore} bal)`],
    ['İmtahan tarixi', formatDate(input.date)],
  ];

  if (mode === 'midterm') {
    const scores = board.rows.map((row) => row.midtermScores[sequence - 1] ?? null);
    const sat = scores.filter((score): score is number => score !== null);
    return {
      details,
      columns: ['№', 'Soyadı, adı', 'Vəsiqə nömrəsi', `Bal (${maxScore})`, 'Qeyd', 'İmza'],
      rows: board.rows.map((row, index) => [
        index + 1,
        row.studentName,
        row.studentNumber,
        scores[index] ?? '',
        scores[index] === null ? 'iştirak etməyib' : '',
        '',
      ]),
      summary: [
        ['Siyahı üzrə kursant', String(board.rows.length)],
        ['İmtahanda iştirak edib', String(sat.length)],
        ['İştirak etməyib', String(board.rows.length - sat.length)],
        ['Orta bal', average(sat) === null ? '—' : `${average(sat)} / ${maxScore}`],
      ],
    };
  }

  const sat = board.rows.filter((row) => row.admitted && row.semesterExam !== null);
  const letters = LETTERS.map((letter) => `${letter} — ${sat.filter((row) => row.letter === letter).length}`).join(', ');
  return {
    details,
    columns: ['№', 'Soyadı, adı', 'Vəsiqə nömrəsi', 'İmtahanaqədər (50)', 'İmtahan (50)', 'Yekun (100)', 'Qiymət', 'İmza'],
    rows: board.rows.map((row, index) => [
      index + 1,
      row.studentName,
      row.studentNumber,
      row.preExamTotal,
      !row.admitted ? 'buraxılmayıb' : row.semesterExam ?? 'iştirak etməyib',
      row.admitted ? row.total ?? '' : '',
      row.admitted ? letterText(row) : '',
      '',
    ]),
    summary: [
      ['Siyahı üzrə kursant', String(board.rows.length)],
      ['İmtahana buraxılıb', String(board.rows.filter((row) => row.admitted).length)],
      ['Buraxılmayıb', String(board.rows.filter((row) => !row.admitted).length)],
      ['İmtahanda iştirak edib', String(sat.length)],
      ['Qiymətlər', letters],
      ['Orta yekun bal', average(sat.map((row) => row.total ?? 0)) === null ? '—' : String(average(sat.map((row) => row.total ?? 0)))],
    ],
  };
}

const PROTOCOL_STYLES = `
      h1 { text-align: center; font-size: 17px; letter-spacing: 0.12em; margin: 14px 0 2px; }
      .exam { text-align: center; font-size: 13px; font-weight: bold; margin: 0; }
      .term { text-align: center; font-size: 12px; margin: 2px 0 12px; }
      .details { display: grid; grid-template-columns: max-content 1fr; gap: 2px 10px; margin-bottom: 10px; }
      .details dt { font-weight: bold; }
      .details dd { margin: 0; border-bottom: 1px solid #000; }
      th, td { vertical-align: middle; }
      td.num { text-align: center; white-space: nowrap; }
      td.name { white-space: nowrap; }
      .summary { margin-top: 10px; display: grid; grid-template-columns: max-content 1fr; gap: 1px 10px; }
      .summary dt { font-weight: bold; }
      .summary dd { margin: 0; }
      .signatures { margin-top: 22px; page-break-inside: avoid; }
      .sign { display: flex; align-items: flex-end; gap: 6px; margin-top: 14px; }
      .role { min-width: 210px; font-weight: bold; }
      .line { display: inline-block; border-bottom: 1px solid #000; width: 110px; height: 14px; }
      .line.wide { width: 190px; font-size: 11px; padding-left: 4px; }
      .date { margin-top: 18px; }`;

function protocolDocument(input: ProtocolInput) {
  const sheet = buildSheet(input);
  const numeric = new Set(sheet.columns.map((column, index) => (/\(\d+\)|^№$/.test(column) ? index : -1)).filter((index) => index >= 0));
  const signature = (role: string, name = '') =>
    `<div class="sign"><span class="role">${escapeHtml(role)}</span><span class="line"></span><span class="hint">(imza)</span><span class="line wide">${escapeHtml(name)}</span><span class="hint">(soyadı, adı)</span></div>`;
  const commission = input.commission;
  return createPrintDocument({
    title: `İmtahan cədvəli — ${input.board.filters.subject}, ${input.board.filters.course}/${input.board.filters.team}`,
    styles: PROTOCOL_STYLES,
    body: `      <div class="academy">${escapeHtml(academySettings().texts.academyName)}</div>
      <h1>İMTAHAN CƏDVƏLİ</h1>
      <p class="exam">${escapeHtml(examTitle(input))}</p>
      <p class="term">${escapeHtml(academicTerm(input.date))}</p>
      <dl class="details">${sheet.details.map(([label, value]) => `<dt>${escapeHtml(label)}:</dt><dd>${escapeHtml(value)}</dd>`).join('')}<dt>Müəllim:</dt><dd>${escapeHtml(commission?.teacher) || '&nbsp;'}</dd></dl>
      <table>
        <thead><tr>${sheet.columns.map((column) => `<th>${escapeHtml(column)}</th>`).join('')}</tr></thead>
        <tbody>${sheet.rows
          .map((row) => `<tr>${row.map((cell, index) => `<td class="${numeric.has(index) ? 'num' : index === 1 ? 'name' : ''}">${escapeHtml(cell)}</td>`).join('')}</tr>`)
          .join('')}</tbody>
      </table>
      <dl class="summary">${sheet.summary.map(([label, value]) => `<dt>${escapeHtml(label)}:</dt><dd>${escapeHtml(value)}</dd>`).join('')}</dl>
      <div class="signatures">
        ${signature('İmtahan komissiyasının sədri:', commission?.chair)}
        ${signature('Komissiya üzvləri:', commission?.members[0])}
        ${signature('', commission?.members[1])}
        ${signature('Müəllim:', commission?.teacher)}
        ${signature('Kafedra rəisi:', commission?.head)}
        <div class="date">Tarix: «____» ______________ 20___</div>
      </div>`,
  });
}

export function protocolHtml(input: ProtocolInput) {
  return protocolDocument(input).html;
}

// Opened plainly and cut off from this page, like the cadet extract.
export function printProtocol(input: ProtocolInput) {
  protocolDocument(input).print();
}

export async function saveProtocolXlsx(input: ProtocolInput) {
  const sheet = buildSheet(input);
  const header: XlsxValue[][] = [
    [academySettings().texts.academyName],
    ['İMTAHAN CƏDVƏLİ'],
    [`${examTitle(input)} · ${academicTerm(input.date)}`],
    [],
    ...sheet.details.map(([label, value]) => [label, value]),
    ['Müəllim', input.commission?.teacher || ''],
    [],
  ];
  const tableStart = header.length;
  const rows: XlsxValue[][] = [
    ...header,
    sheet.columns,
    ...sheet.rows,
    [],
    ...sheet.summary.map(([label, value]) => [label, value]),
    [],
    ['İmtahan komissiyasının sədri', input.commission?.chair || ''],
    ['Komissiya üzvləri', (input.commission?.members || []).filter(Boolean).join(', ')],
    ['Müəllim', input.commission?.teacher || ''],
    ['Kafedra rəisi', input.commission?.head || ''],
  ];
  const { board } = input;
  await saveXlsx(
    [{ name: 'İmtahan cədvəli', rows, boldRows: [0, 1, tableStart] }],
    `imtahan-cedveli_${fileSlug(input.mode === 'semester' ? 'semestr' : `araliq-${input.sequence}`)}_${board.filters.course}-kurs_${board.filters.team}-taqim_${fileSlug(board.filters.subject)}.xlsx`
  );
}
