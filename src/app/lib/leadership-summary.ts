// "Həftəlik icmal": one Word page for leadership's weekly meeting, from leadership's overview (the
// academy, each course, the weakest platoons, what needs a look) and each course's weekly report for
// the leave. The teachers' requests are the inspectors' and stay out of it. Written in the browser
// with the backend's own .docx writer.
import { buildDocx, type DocxBlock } from '@backend/services/docx';
import { dayTitle, weekTitle } from '@backend/services/dates';
import { ordinal } from '@backend/services/ordinals';
import type { LeadershipOverview, WeeklyReportResponse } from '@/app/lib/statistics-api';
import { formatCount } from '@/app/lib/format';
import { academySettings } from '@backend/services/academySettings';

export type SummaryExtras = {
  week: { from: string; to: string };
  weekly: WeeklyReportResponse[];
  unreachable: number | null;
};

const ROMAN = ['', 'I', 'II', 'III', 'IV', 'V', 'VI'];
const score = (value: number | null) => (value === null ? '—' : value.toFixed(1));
const rate = (value: number | null | undefined) => (value === null || value === undefined ? '—' : `${value}%`);
const gain = (now: number | null, before: number | null) => (now === null || before === null ? '' : ` (${now - before >= 0 ? '+' : '-'}${Math.abs(Math.round((now - before) * 10) / 10)} son həftədə)`);
const optional = (value: number | null) => (value === null ? '—' : formatCount(value));

export function summaryBlocks(overview: LeadershipOverview, extras: SummaryExtras): DocxBlock[] {
  const totals = overview.totals;
  const weakest = [...overview.teams].filter((row) => row.averageScore !== null).sort((left, right) => (left.averageScore ?? 0) - (right.averageScore ?? 0)).slice(0, 5);
  const weeklyOf = new Map(extras.weekly.map((report) => [report.course, report]));
  return [
    { kind: 'paragraph', text: `${weekTitle(extras.week.from, extras.week.to)} tarixlərində`, center: true },
    { kind: 'paragraph', text: 'Akademiyanın tədris göstəriciləri barədə', center: true, bold: true },
    { kind: 'paragraph', text: 'HƏFTƏLİK İCMAL', center: true, bold: true, size: 28 },
    { kind: 'paragraph', text: 'Əsas göstəricilər', bold: true, spaceBefore: 200 },
    {
      kind: 'table',
      header: ['Göstərici', 'Dəyər'],
      widths: [5600, 4000],
      rows: [
        ['Kursantlar', `${formatCount(totals.students)} (${overview.courses.length} kurs, ${totals.teams} taqım)`],
        ['Toplanmış bal (100 bal üzrə)', `${score(totals.averageScore)}${gain(totals.averageScore, totals.averageScoreWeekAgo)}`],
        ['Davamiyyət: semestr / son həftə', `${rate(totals.attendanceRate)} / ${rate(totals.attendanceRateLastWeek)}`],
        ['Risk qrupu (yüksək risk)', `${formatCount(overview.attention.riskCadets)} (${optional(overview.attention.riskHigh ?? null)})`],
        ['Jurnalı doldurulmamış keçmiş dərslər', formatCount(overview.attention.unfilledLessons)],
        ['Semestr imtahanına buraxılma imkanı qalmayıb (kursant × fənn)', optional(extras.unreachable)],
      ],
    },
    { kind: 'paragraph', text: 'Kurslar üzrə', bold: true, spaceBefore: 200 },
    {
      kind: 'table',
      header: ['Kurs', 'Kursant', 'Toplanmış bal', 'Davamiyyət (son həftə)', 'Risk', 'Qeyri-kafi / kafi / əla (həftə)'],
      widths: [900, 1100, 1500, 2100, 900, 3100],
      rows: overview.courses.map((row) => {
        const weekly = weeklyOf.get(row.course);
        return [
          `${ROMAN[row.course] || row.course}`,
          formatCount(row.students),
          score(row.averageScore),
          `${rate(row.attendanceRate)} (${rate(row.attendanceRateLastWeek)})`,
          formatCount(row.risk),
          weekly ? `${weekly.totals.qeyriKafi} / ${weekly.totals.kafi} / ${weekly.totals.ela}` : '—',
        ];
      }),
    },
    { kind: 'paragraph', text: 'Toplanmış balı ən aşağı olan taqımlar', bold: true, spaceBefore: 200 },
    {
      kind: 'table',
      header: ['Kurs, taqım', 'Toplanmış bal', 'Davamiyyət', 'Risk qrupu'],
      widths: [3000, 2200, 2200, 2200],
      rows: weakest.map((row) => [`${ordinal(row.course)} kurs, ${ordinal(row.team)} taqım`, score(row.averageScore), rate(row.attendanceRate), formatCount(row.risk)]),
    },
    { kind: 'paragraph', text: 'Qeyd: «əla» sayı yalnız qiymətlərə görədir; normativlər sistemdə hələ yoxdur. Toplanmış bal semestr boyu artır.', size: 20, spaceBefore: 120 },
    // The signer the academy named in its settings, or a line to write them in by hand.
    ...(academySettings().texts.reportSigner
      ? [{ kind: 'paragraph', text: academySettings().texts.reportSigner, spaceBefore: 600 }, { kind: 'paragraph', text: '____________________________________', spaceBefore: 200 }] as DocxBlock[]
      : [{ kind: 'paragraph', text: '____________________________________', spaceBefore: 600 }, { kind: 'paragraph', text: '(vəzifəsi, rütbəsi, adı və soyadı)', size: 20 }] as DocxBlock[]),
    { kind: 'paragraph', text: dayTitle(overview.today), spaceBefore: 200 },
  ];
}

export async function buildLeadershipSummary(overview: LeadershipOverview, extras: SummaryExtras) {
  return buildDocx(summaryBlocks(overview, extras));
}
