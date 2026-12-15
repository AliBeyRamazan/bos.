// The 100-point subject score and the semester-exam admission rule. Pure functions only: the
// backend computes the official numbers with them and the client imports the same module
// (via @backend) to preview a total while scores are being typed in.
//
//   100 = semester exam (50) + pre-exam score (50)
//   pre-exam = free work (10) + midterm exams (0-25) + average grade (0-10) x coefficient
//
// A subject has no, one or two midterm exams (e.g. one worth 25 or 15, or two worth 10 + 15).
// The coefficient turns the 0-10 semester average into the rest of the 50 points; with a
// 25-point midterm that is 15 points, so the coefficient is 1.5.

export const GRADE_SCALE_MAX = 10;
export const PRE_EXAM_MAX = 50;
export const SEMESTER_EXAM_MAX = 50;
export const DEFAULT_FREE_WORK_MAX = 10;
export const MIDTERM_TOTAL_MAX = 25;
export const MAX_MIDTERMS = 2;
// Admission to the semester exam: at least 17 of the 50 pre-exam points and at least 3 grades, unless
// the academy set its own rule (academySettings.ts). Live bindings: every reader sees the rule in force.
export let ADMISSION_MIN_SCORE = 17;
export let ADMISSION_MIN_GRADES = 3;

export function setAdmissionRule(minScore: number, minGrades: number) {
  ADMISSION_MIN_SCORE = minScore;
  ADMISSION_MIN_GRADES = minGrades;
}

export type ExamType = 'midterm' | 'semester';

export interface ExamScheme {
  /** Maximum points of each midterm exam, in order: [] / [25] / [15] / [10, 15]. */
  midterms: number[];
  /** Multiplier of the 0-10 semester average. */
  coefficient: number;
  freeWorkMax: number;
  semesterExamMax: number;
}

export const SCHEME_PRESETS: Array<{ key: string; label: string; midterms: number[] }> = [
  { key: 'none', label: 'Aralıq imtahan yoxdur', midterms: [] },
  { key: 'one-25', label: '1 aralıq imtahan · 25 bal', midterms: [25] },
  { key: 'one-15', label: '1 aralıq imtahan · 15 bal', midterms: [15] },
  { key: 'one-10', label: '1 aralıq imtahan · 10 bal', midterms: [10] },
  { key: 'two-10-15', label: '2 aralıq imtahan · 10 + 15 bal', midterms: [10, 15] },
];

// Selectable values of a scheme: midterm maximums and the average's coefficient.
export const MIDTERM_MAX_OPTIONS = [5, 10, 15, 20, 25];
export const COEFFICIENT_OPTIONS = [1, 1.5, 2, 2.5, 3, 3.5, 4];

/**
 * Every grade average and score is shown and stored with one decimal: 16.32 -> 16.3,
 * 8.25 -> 8.3. EPSILON keeps halves that binary floating point stores as x.x4999... rounding up.
 */
export const roundScore = (value: number) => Math.round((value + Number.EPSILON) * 10) / 10;
/** True when the value has at most one decimal (16.3 yes, 16.32 no). */
export const hasOneDecimal = (value: number) => Math.abs(Math.round(value * 10) - value * 10) < 1e-6;
const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);

/** The coefficient that makes free work + midterms + average x coefficient add up to 50. */
export function suggestedCoefficient(midterms: number[], freeWorkMax = DEFAULT_FREE_WORK_MAX) {
  return roundScore(Math.max(0, PRE_EXAM_MAX - freeWorkMax - sum(midterms)) / GRADE_SCALE_MAX);
}

export function defaultScheme(): ExamScheme {
  return {
    midterms: [],
    coefficient: suggestedCoefficient([]),
    freeWorkMax: DEFAULT_FREE_WORK_MAX,
    semesterExamMax: SEMESTER_EXAM_MAX,
  };
}

export function schemePreExamMax(scheme: ExamScheme) {
  return roundScore(scheme.freeWorkMax + sum(scheme.midterms) + scheme.coefficient * GRADE_SCALE_MAX);
}

/** Returns an Azerbaijani error message, or null when the scheme is valid. */
export function validateScheme(scheme: ExamScheme): string | null {
  if (!Array.isArray(scheme.midterms) || scheme.midterms.length > MAX_MIDTERMS) {
    return `Fənnin ən çox ${MAX_MIDTERMS} aralıq imtahanı ola bilər`;
  }
  if (scheme.midterms.some((value) => !MIDTERM_MAX_OPTIONS.includes(value))) {
    return `Aralıq imtahanın balı bunlardan biri olmalıdır: ${MIDTERM_MAX_OPTIONS.join(', ')}`;
  }
  if (sum(scheme.midterms) > MIDTERM_TOTAL_MAX) {
    return `Aralıq imtahanların cəmi ${MIDTERM_TOTAL_MAX} baldan çox ola bilməz`;
  }
  if (!COEFFICIENT_OPTIONS.includes(scheme.coefficient)) {
    return `Əmsal bunlardan biri olmalıdır: ${COEFFICIENT_OPTIONS.join(', ')}`;
  }
  if (!Number.isFinite(scheme.freeWorkMax) || scheme.freeWorkMax < 0 || scheme.freeWorkMax > DEFAULT_FREE_WORK_MAX) {
    return `Sərbəst işin balı 0-${DEFAULT_FREE_WORK_MAX} arasında olmalıdır`;
  }
  if (schemePreExamMax(scheme) > PRE_EXAM_MAX + 0.001) {
    return `Sərbəst iş, aralıq imtahanlar və orta qiymət × əmsal cəmi ${PRE_EXAM_MAX} baldan çox ola bilməz (indi ${schemePreExamMax(scheme)})`;
  }
  return null;
}

export function maxScoreFor(scheme: ExamScheme, type: ExamType, sequence: number) {
  if (type === 'semester') return sequence === 1 ? scheme.semesterExamMax : null;
  return scheme.midterms[sequence - 1] ?? null;
}

// Azerbaijani credit-system letter grades.
const LETTERS: Array<{ min: number; letter: string; label: string }> = [
  { min: 91, letter: 'A', label: 'Əla' },
  { min: 81, letter: 'B', label: 'Çox yaxşı' },
  { min: 71, letter: 'C', label: 'Yaxşı' },
  { min: 61, letter: 'D', label: 'Kafi' },
  { min: 51, letter: 'E', label: 'Qənaətbəxş' },
  { min: 0, letter: 'F', label: 'Qeyri-kafi' },
];

/** The letters from A down with their least total and name. */
export const letterScale = () => LETTERS;

/** The least total of each letter, as the academy set them (academySettings.ts). */
export function setLetterScale(mins: { A: number; B: number; C: number; D: number; E: number }) {
  for (const item of LETTERS) if (item.letter in mins) item.min = mins[item.letter as keyof typeof mins];
}

export function letterFor(total: number) {
  const rounded = Math.round(total);
  return LETTERS.find((item) => rounded >= item.min) || LETTERS[LETTERS.length - 1];
}

export interface ScoreInput {
  /** Regular semester grades of the subject (0-10). */
  grades: number[];
  /** Free-work results already scaled to 0..freeWorkMax; averaged when there are several. */
  freeWork: number[];
  /** Midterm scores by sequence (index 0 = first midterm); null = not taken / not entered. */
  midterms: Array<number | null>;
  semesterExam: number | null;
}

export interface ScoreBreakdown {
  gradeCount: number;
  average: number | null;
  activityScore: number;
  activityMax: number;
  freeWorkScore: number;
  freeWorkCount: number;
  midtermScores: Array<number | null>;
  midtermTotal: number;
  preExamTotal: number;
  preExamMax: number;
  admitted: boolean;
  admissionIssues: string[];
  semesterExam: number | null;
  total: number | null;
  letter: string | null;
  letterLabel: string | null;
  status: 'not-admitted' | 'awaiting-exam' | 'passed' | 'failed';
}

/** The numbers of a subject's score without the words: what the reports that add up or compare
 *  thousands of scores need (computeScore adds the admission issues and the letter). */
export function scoreFigures(input: ScoreInput, scheme: ExamScheme) {
  let gradeSum = 0;
  let gradeCount = 0;
  for (const value of input.grades) {
    if (!Number.isFinite(value)) continue;
    gradeSum += value;
    gradeCount += 1;
  }
  let freeWorkSum = 0;
  let freeWorkCount = 0;
  for (const value of input.freeWork) {
    if (!Number.isFinite(value)) continue;
    freeWorkSum += value;
    freeWorkCount += 1;
  }
  return scoreFiguresOfSums({ gradeSum, gradeCount, freeWorkSum, freeWorkCount, midterms: input.midterms, semesterExam: input.semesterExam }, scheme);
}

/** scoreFigures from the sums of the (finite) grades and free-work points, added in their order:
 *  the same numbers without building the lists. */
export function scoreFiguresOfSums(
  { gradeSum, gradeCount, freeWorkSum, freeWorkCount, midterms, semesterExam: examInput }:
  { gradeSum: number; gradeCount: number; freeWorkSum: number; freeWorkCount: number; midterms: ScoreInput['midterms']; semesterExam: number | null },
  scheme: ExamScheme
) {
  // Each part is rounded to one decimal and the totals add up the rounded parts, so the numbers
  // on screen always sum exactly (average 6.9 x 1.5 = 10.35 -> 10.4).
  const average = gradeCount ? roundScore(gradeSum / gradeCount) : null;
  const activityMax = roundScore(scheme.coefficient * GRADE_SCALE_MAX);
  const activityScore = average === null ? 0 : roundScore(Math.min(activityMax, average * scheme.coefficient));
  const freeWorkScore = freeWorkCount ? roundScore(Math.min(scheme.freeWorkMax, freeWorkSum / freeWorkCount)) : 0;
  const midtermScores = scheme.midterms.map((max, index) => {
    const value = midterms[index];
    return value === null || value === undefined || !Number.isFinite(value) ? null : Math.min(max, roundScore(value));
  });
  const midtermTotal = roundScore(sum(midtermScores.map((value) => value ?? 0)));
  const preExamTotal = roundScore(Math.min(PRE_EXAM_MAX, activityScore + freeWorkScore + midtermTotal));
  const admitted = gradeCount >= ADMISSION_MIN_GRADES && preExamTotal >= ADMISSION_MIN_SCORE;
  const semesterExam = admitted && examInput !== null && Number.isFinite(examInput)
    ? Math.min(scheme.semesterExamMax, roundScore(examInput))
    : null;
  const total = semesterExam === null ? null : roundScore(Math.min(100, preExamTotal + semesterExam));
  return { gradeCount, average, activityScore, activityMax, freeWorkScore, freeWorkCount, midtermScores, midtermTotal, preExamTotal, admitted, semesterExam, total };
}

export function computeScore(input: ScoreInput, scheme: ExamScheme): ScoreBreakdown {
  const figures = scoreFigures(input, scheme);
  const admissionIssues: string[] = [];
  if (figures.gradeCount < ADMISSION_MIN_GRADES) {
    admissionIssues.push(`Qiymət sayı ${figures.gradeCount} (ən azı ${ADMISSION_MIN_GRADES})`);
  }
  if (figures.preExamTotal < ADMISSION_MIN_SCORE) {
    admissionIssues.push(`İmtahanaqədər bal ${figures.preExamTotal} (ən azı ${ADMISSION_MIN_SCORE})`);
  }
  const letter = figures.total === null ? null : letterFor(figures.total);

  return {
    gradeCount: figures.gradeCount,
    average: figures.average,
    activityScore: figures.activityScore,
    activityMax: figures.activityMax,
    freeWorkScore: figures.freeWorkScore,
    freeWorkCount: figures.freeWorkCount,
    midtermScores: figures.midtermScores,
    midtermTotal: figures.midtermTotal,
    preExamTotal: figures.preExamTotal,
    preExamMax: Math.min(PRE_EXAM_MAX, schemePreExamMax(scheme)),
    admitted: figures.admitted,
    admissionIssues,
    semesterExam: figures.semesterExam,
    total: figures.total,
    letter: letter?.letter ?? null,
    letterLabel: letter?.label ?? null,
    status: !figures.admitted ? 'not-admitted' : figures.total === null ? 'awaiting-exam' : letter!.letter === 'F' ? 'failed' : 'passed',
  };
}

export type AdmissionOutlook = 'admitted' | 'on-track' | 'at-risk' | 'unreachable';

/**
 * Where a subject's semester-exam admission is heading, with `remaining` graded lessons of the
 * subject still ahead in the timetable:
 * - at best (every remaining lesson a 10, every untaken midterm and missing free work at full
 *   marks) the rule cannot be met: unreachable, the cadet will not sit the exam;
 * - at the cadet's own pace (the remaining lessons at their current average, untaken midterms and
 *   missing free work at the same share) it is not met: at risk;
 * - otherwise on track (or already admitted).
 * A subject without grades yet has no pace: it is on track while it can still be reached.
 */
export function admissionOutlook(input: ScoreInput, scheme: ExamScheme, remaining: number): { outlook: AdmissionOutlook; projected: number | null; best: number } {
  const now = scoreFigures(input, scheme);
  const lessons = Math.max(0, Math.floor(remaining));
  const filled = (gradeValue: number, share: number): ScoreInput => ({
    grades: [...input.grades, ...Array.from({ length: lessons }, () => gradeValue)],
    freeWork: input.freeWork.length ? input.freeWork : [share * scheme.freeWorkMax],
    midterms: scheme.midterms.map((max, index) => {
      const value = input.midterms[index];
      return value === null || value === undefined || !Number.isFinite(value) ? share * max : value;
    }),
    semesterExam: null,
  });
  const best = scoreFigures(filled(GRADE_SCALE_MAX, 1), scheme);
  if (now.admitted) return { outlook: 'admitted', projected: now.preExamTotal, best: best.preExamTotal };
  if (!best.admitted) return { outlook: 'unreachable', projected: null, best: best.preExamTotal };
  if (now.average === null) return { outlook: 'on-track', projected: null, best: best.preExamTotal };
  const pace = scoreFigures(filled(now.average, now.average / GRADE_SCALE_MAX), scheme);
  return { outlook: pace.admitted ? 'on-track' : 'at-risk', projected: pace.preExamTotal, best: best.preExamTotal };
}
