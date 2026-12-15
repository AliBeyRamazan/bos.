import { ADMISSION_MIN_GRADES, ADMISSION_MIN_SCORE, GRADE_SCALE_MAX, roundScore, type ExamScheme } from '@backend/services/examScoring';

interface SchemeBarProps {
  scheme: ExamScheme;
  className?: string;
  /** Emphasises the exam being entered: a midterm sequence or the semester exam. */
  highlight?: number | 'semester';
}

// The 100 points of a subject as one bar: what each part is worth and where the admission line is.
export function SchemeBar({ scheme, className = '', highlight }: SchemeBarProps) {
  const activityMax = roundScore(scheme.coefficient * GRADE_SCALE_MAX);
  const segments = [
    { key: 'activity', label: `Fəaliyyət (orta × ${scheme.coefficient})`, value: activityMax, color: 'bg-chart-1', light: 'bg-slate-100 text-slate-700 border-slate-300' },
    { key: 'free-work', label: 'Sərbəst iş', value: scheme.freeWorkMax, color: 'bg-chart-2', light: 'bg-slate-100 text-slate-700 border-slate-300' },
    ...scheme.midterms.map((max, index) => ({
      key: `midterm-${index + 1}`,
      label: `${index + 1}-ci aralıq imtahan`,
      value: max,
      color: index === 0 ? 'bg-chart-3' : 'bg-chart-4',
      light: 'bg-slate-100 text-slate-700 border-slate-300',
      sequence: index + 1,
    })),
    { key: 'semester', label: 'Semestr imtahanı', value: scheme.semesterExamMax, color: 'bg-chart-5', light: 'bg-slate-100 text-slate-700 border-slate-300' },
  ];
  const total = segments.reduce((sum, segment) => sum + segment.value, 0);
  const isHighlighted = (segment: (typeof segments)[number]) =>
    highlight === 'semester' ? segment.key === 'semester' : 'sequence' in segment && segment.sequence === highlight;

  return (
    <div className={className}>
      <div className="mb-1.5 flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-[11px] font-black uppercase tracking-[0.14em] text-slate-700">100 balın tərkibi</p>
        <p className="text-[11px] text-slate-600">
          İmtahana buraxılma: imtahanaqədər <b className="text-slate-700">≥ {ADMISSION_MIN_SCORE}</b> bal və <b className="text-slate-700">≥ {ADMISSION_MIN_GRADES}</b> qiymət
        </p>
      </div>
      <div className="relative flex h-3 overflow-hidden rounded-full bg-slate-200">
        {segments.map((segment) => (
          <div
            key={segment.key}
            className={`${segment.color} ${highlight !== undefined && !isHighlighted(segment) ? 'opacity-40' : ''} border-r border-white/70 last:border-r-0`}
            style={{ width: `${(segment.value / Math.max(total, 1)) * 100}%` }}
            title={`${segment.label}: ${segment.value} bal`}
          />
        ))}
        {/* The 17-point admission line sits inside the first (pre-exam) half. */}
        <div className="absolute inset-y-0 w-0.5 bg-slate-900/70" style={{ left: `${(ADMISSION_MIN_SCORE / Math.max(total, 1)) * 100}%` }} title={`Buraxılma həddi: ${ADMISSION_MIN_SCORE} bal`} />
      </div>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {segments.map((segment) => (
          <span
            key={segment.key}
            className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-semibold ${segment.light} ${isHighlighted(segment) ? 'ring-2 ring-brand' : ''}`}
          >
            <span className={`h-2 w-2 rounded-full ${segment.color}`} />
            {segment.label}: {segment.value}
          </span>
        ))}
      </div>
    </div>
  );
}
