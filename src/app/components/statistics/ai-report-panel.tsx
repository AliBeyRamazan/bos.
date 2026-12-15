// "AI Hesabat": a report on one cadet for the chosen period and indicators, exportable as PDF/Excel.
import { useEffect, useMemo, useState } from 'react';
import { DateField } from '@/app/components/ui/date-field';
import { Select } from '@/app/components/ui/select';
import { exportStatisticsExcel, exportStatisticsPdf } from '@/app/lib/statistics-api';
import { generateAIStudentReport, type AIRequestedMetric, type AIStudentReportResponse } from '@/app/lib/ai-report-api';
import { ordinal } from '@backend/services/ordinals';
import { formatDate, formatDateTime } from '@backend/services/dates';
import { AttendanceRate, gradeBand } from '@/app/components/extract-shared';
import { academySettings } from '@backend/services/academySettings';

export type AiStudentOption = { id: number; fullName: string; studentNumber: string; course: number; team: number };

export function AiReportPanel({ aiCourses, aiTeamsByCourse, aiStudents, aiOptionsLoading, aiOptionsError }: {
  aiCourses: number[];
  aiTeamsByCourse: Array<{ course: number; teams: number[] }>;
  aiStudents: AiStudentOption[];
  aiOptionsLoading: boolean;
  aiOptionsError: string;
}) {
  const [selectedCourse, setSelectedCourse] = useState('');
  const [selectedTeam, setSelectedTeam] = useState('');
  const [selectedStudentId, setSelectedStudentId] = useState('');
  const [aiDateFrom, setAiDateFrom] = useState('');
  const [aiDateTo, setAiDateTo] = useState('');
  const [selectedMetrics, setSelectedMetrics] = useState<AIRequestedMetric[]>([
    'attendance_daily',
    'attendance_rate',
    'daily_lesson_average',
    'overall_lesson_average',
    'subject_breakdown',
  ]);
  const [aiReportLoading, setAiReportLoading] = useState(false);
  const [aiReportError, setAiReportError] = useState('');
  const [aiReport, setAiReport] = useState<AIStudentReportResponse | null>(null);
  const [aiExportLoading, setAiExportLoading] = useState<'pdf' | 'excel' | null>(null);
  const metricOptions: Array<{ key: AIRequestedMetric; label: string; helper: string }> = [
    { key: 'attendance_daily', label: 'Gündəlik davamiyyət', helper: 'Günlər üzrə davamiyyət statistikası' },
    { key: 'attendance_rate', label: 'Davamiyyət faizi', helper: 'Kursant, taqım və sistem üzrə müqayisə' },
    { key: 'daily_lesson_average', label: 'Gündəlik orta qiymət', helper: 'Hər gün üzrə orta qiymət' },
    { key: 'overall_lesson_average', label: 'Ümumi orta qiymət', helper: 'Kursantın ümumi nəticəsi' },
    { key: 'subject_breakdown', label: 'Fənlər üzrə nəticə', helper: 'Fənlər üzrə orta bal' },
  ];


  const selectedCourseNumber = Number(selectedCourse);
  const selectedTeamNumber = Number(selectedTeam);

  const teamOptionsForCourse = useMemo(() => {
    if (!Number.isFinite(selectedCourseNumber) || selectedCourseNumber <= 0) return [];
    const match = aiTeamsByCourse.find((item) => item.course === selectedCourseNumber);
    return match?.teams || [];
  }, [aiTeamsByCourse, selectedCourseNumber]);

  const studentOptions = useMemo(() => {
    if (!Number.isFinite(selectedCourseNumber) || !Number.isFinite(selectedTeamNumber)) return [];
    return aiStudents
      .filter((student) => student.course === selectedCourseNumber && student.team === selectedTeamNumber)
      .sort((a, b) => a.fullName.localeCompare(b.fullName, 'az'));
  }, [aiStudents, selectedCourseNumber, selectedTeamNumber]);

  useEffect(() => {
    setSelectedTeam('');
    setSelectedStudentId('');
  }, [selectedCourse]);

  useEffect(() => {
    setSelectedStudentId('');
  }, [selectedTeam]);

  const toggleMetric = (metric: AIRequestedMetric) => {
    setSelectedMetrics((prev) => {
      if (prev.includes(metric)) return prev.filter((item) => item !== metric);
      return [...prev, metric];
    });
  };

  const handleGenerateAIReport = async () => {
    if (!selectedCourse || !selectedTeam || !selectedStudentId) {
      setAiReportError('Kurs, taqım və kursant seçilməlidir');
      return;
    }
    if (selectedMetrics.length === 0) {
      setAiReportError('Ən azı bir göstərici seçin');
      return;
    }
    if (aiDateFrom && aiDateTo && aiDateFrom > aiDateTo) {
      setAiReportError('Başlanğıc tarixi bitmə tarixindən böyük ola bilməz');
      return;
    }

    try {
      setAiReportLoading(true);
      setAiReportError('');
      const response = await generateAIStudentReport({
        course: Number(selectedCourse),
        team: Number(selectedTeam),
        studentId: Number(selectedStudentId),
        requestedMetrics: selectedMetrics,
        dateFrom: aiDateFrom || null,
        dateTo: aiDateTo || null,
      });
      setAiReport(response);
    } catch (error) {
      setAiReport(null);
      setAiReportError(error instanceof Error ? error.message : 'Təhlil hazırlanarkən xəta baş verdi');
    } finally {
      setAiReportLoading(false);
    }
  };

  const handleExportAIReport = async (format: 'pdf' | 'excel') => {
    if (!aiReport?.snapshotId) {
      setAiReportError('İxrac üçün əvvəlcə təhlili hazırlayın');
      return;
    }

    try {
      setAiExportLoading(format);
      setAiReportError('');
      const params = {
        course: aiReport.filters.course,
        team: aiReport.filters.team,
        snapshotId: aiReport.snapshotId,
      };

      if (format === 'pdf') {
        await exportStatisticsPdf(params);
      } else {
        await exportStatisticsExcel(params);
      }
    } catch (error) {
      setAiReportError(error instanceof Error ? error.message : 'Təhlil ixrac olunmadı');
    } finally {
      setAiExportLoading(null);
    }
  };

  return (
      <div className="space-y-6">
        <div className="bg-white rounded-xl border border-slate-200 p-6">
          <h3 className="text-lg font-bold text-slate-900 mb-1">Kursant təhlilinin hazırlanması</h3>
          <p className="text-sm text-slate-600 mb-5">
            Kurs, taqım və kursant seçin, sonra lazım olan göstəriciləri seçərək təhlili hazırlayın. Təhlil serverdə qaydalar üzrə avtomatik aparılır; məlumat heç bir xarici xidmətə göndərilmir.
          </p>

          {aiOptionsError && (
            <div className="mb-4 rounded-lg border border-danger-border bg-danger-soft text-danger-strong px-4 py-3 text-sm">
              {aiOptionsError}
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-5">
            <div>
              <label className="block text-sm font-medium text-slate-800 mb-2">Kurs</label>
              <Select
                value={selectedCourse}
                onChange={(e) => setSelectedCourse(e.target.value)}
                className="w-full border border-input rounded-lg px-3 py-2.5 text-sm"
                disabled={aiOptionsLoading}
              >
                <option value="">Kurs seçin</option>
                {aiCourses.map((course) => (
                  <option key={course} value={course}>{ordinal(course)} kurs</option>
                ))}
              </Select>
            </div>

            <div>
              <label className="block text-sm font-medium text-slate-800 mb-2">Taqım</label>
              <Select
                value={selectedTeam}
                onChange={(e) => setSelectedTeam(e.target.value)}
                className="w-full border border-input rounded-lg px-3 py-2.5 text-sm"
                disabled={aiOptionsLoading || !selectedCourse}
              >
                <option value="">Taqım seçin</option>
                {teamOptionsForCourse.map((team) => (
                  <option key={team} value={team}>Taqım {team}</option>
                ))}
              </Select>
            </div>

            <div>
              <label className="block text-sm font-medium text-slate-800 mb-2">Kursant</label>
              <Select
                value={selectedStudentId}
                onChange={(e) => setSelectedStudentId(e.target.value)}
                className="w-full border border-input rounded-lg px-3 py-2.5 text-sm"
                disabled={aiOptionsLoading || !selectedCourse || !selectedTeam}
              >
                <option value="">Kursant seçin</option>
                {studentOptions.map((student) => (
                  <option key={student.id} value={student.id}>
                    {student.fullName} {student.studentNumber ? `(${student.studentNumber})` : ''}
                  </option>
                ))}
              </Select>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-5">
            <div>
              <label className="block text-sm font-medium text-slate-800 mb-2">Başlanğıc tarixi</label>
              <DateField
                aria-label="Təhlilin başlanğıc tarixi"
                value={aiDateFrom}
                onChange={setAiDateFrom}
                className="w-full border border-input rounded-lg bg-white px-3 py-2.5 text-sm text-slate-900 placeholder:text-meta hover:border-slate-600 focus-visible:border-ring focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-0 focus-visible:outline-ring"
                disabled={aiReportLoading}
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-800 mb-2">Bitmə tarixi</label>
              <DateField
                aria-label="Təhlilin bitmə tarixi"
                value={aiDateTo}
                onChange={setAiDateTo}
                className="w-full border border-input rounded-lg bg-white px-3 py-2.5 text-sm text-slate-900 placeholder:text-meta hover:border-slate-600 focus-visible:border-ring focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-0 focus-visible:outline-ring"
                disabled={aiReportLoading}
              />
            </div>
          </div>

          <div className="mb-5">
            <p className="text-sm font-medium text-slate-800 mb-3">Göstəricilər</p>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {metricOptions.map((metric) => (
                <label key={metric.key} className="flex gap-3 items-start border border-slate-200 rounded-lg px-3 py-3 cursor-pointer hover:bg-slate-50">
                  <input
                    type="checkbox"
                    checked={selectedMetrics.includes(metric.key)}
                    onChange={() => toggleMetric(metric.key)}
                    className="mt-0.5 accent-brand"
                  />
                  <span>
                    <span className="block text-sm font-semibold text-slate-900">{metric.label}</span>
                    <span className="block text-xs text-slate-600">{metric.helper}</span>
                  </span>
                </label>
              ))}
            </div>
          </div>

          {aiReportError && (
            <div className="mb-4 rounded-lg border border-danger-border bg-danger-soft text-danger-strong px-4 py-3 text-sm">
              {aiReportError}
            </div>
          )}

          <button
            type="button"
            onClick={() => void handleGenerateAIReport()}
            disabled={aiReportLoading || aiOptionsLoading}
            className="px-5 py-3 rounded-lg bg-brand text-white font-semibold hover:bg-brand-hover active:bg-brand-deep transition-colors disabled:opacity-60 disabled:cursor-not-allowed"
          >
            {aiReportLoading ? 'Hesabat hazırlanır...' : 'Təhlili hazırla'}
          </button>
        </div>

        {aiReport && (
          <div className="bg-white rounded-xl border border-slate-200 p-6">
            <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
              <div>
                <h4 className="text-lg font-bold text-slate-900">Kursant təhlili</h4>
                <p className="text-xs text-meta mt-1">
                  Yaradılma vaxtı: {formatDateTime(aiReport.generatedAt)}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void handleExportAIReport('pdf')}
                  disabled={aiExportLoading !== null || !aiReport.snapshotId}
                  className="px-4 py-2 rounded-lg border border-slate-300 bg-white text-slate-900 text-sm font-semibold hover:border-slate-400 hover:bg-slate-50 disabled:opacity-60"
                >
                  {aiExportLoading === 'pdf' ? 'PDF hazırlanır...' : 'PDF'}
                </button>
                <button
                  type="button"
                  onClick={() => void handleExportAIReport('excel')}
                  disabled={aiExportLoading !== null || !aiReport.snapshotId}
                  className="px-4 py-2 rounded-lg border border-slate-300 bg-white text-slate-900 text-sm font-semibold hover:border-slate-400 hover:bg-slate-50 disabled:opacity-60"
                >
                  {aiExportLoading === 'excel' ? 'Excel hazırlanır...' : 'Excel'}
                </button>
              </div>
            </div>

            <div className="mt-5 rounded-lg border border-slate-300 bg-white p-6 print:border-0 print:p-0">
              <div className="border-b border-slate-200 pb-4 text-center">
                <p className="text-xs font-semibold uppercase tracking-wide text-slate-700">{academySettings().branding.systemName}</p>
                <h5 className="mt-1 text-xl font-bold text-slate-900">Kursant üzrə təhlil</h5>
                <p className="mt-1 text-sm text-slate-600">
                  {aiReport.student.fullName || `${aiReport.student.surname} ${aiReport.student.name}`.trim()} - {aiReport.student.studentNumber || '-'}
                </p>
              </div>

              <div className="mt-5 grid grid-cols-1 gap-3 md:grid-cols-4">
                <div className="border border-slate-200 px-3 py-2">
                  <p className="text-xs text-slate-700">Kurs / taqım</p>
                  <p className="text-base font-bold">{aiReport.student.course}/{aiReport.student.team}</p>
                </div>
                <div className="border border-slate-200 px-3 py-2">
                  <p className="text-xs text-slate-700">Ümumi orta qiymət</p>
                  <p className={`text-base font-bold ${typeof aiReport.summary.overallAverage === 'number' && gradeBand(aiReport.summary.overallAverage) === 'fail' ? 'text-danger' : ''}`}>{String(aiReport.summary.overallAverage ?? '-')}</p>
                </div>
                <div className="border border-slate-200 px-3 py-2">
                  <p className="text-xs text-slate-700">Davamiyyət</p>
                  <p className="text-base font-bold">
                    {aiReport.summary.overallAttendanceRate === null || aiReport.summary.overallAttendanceRate === undefined
                      ? '-'
                      : typeof aiReport.summary.overallAttendanceRate === 'number'
                        ? <AttendanceRate rate={aiReport.summary.overallAttendanceRate} />
                        : `${aiReport.summary.overallAttendanceRate}%`}
                  </p>
                </div>
                <div className="border border-slate-200 px-3 py-2">
                  <p className="text-xs text-slate-700">Dövr</p>
                  <p className="text-base font-bold">
                    {aiReport.filters.dateFrom ? formatDate(aiReport.filters.dateFrom) : 'İlk qeyd'} — {aiReport.filters.dateTo ? formatDate(aiReport.filters.dateTo) : 'son qeyd'}
                  </p>
                </div>
              </div>

              <div className="mt-6">
                <h5 className="text-sm font-bold uppercase text-slate-700">Hesabat mətni</h5>
                <p className="mt-2 whitespace-pre-line text-sm leading-7 text-slate-800">{aiReport.reportText}</p>
              </div>

              <div className="mt-6 grid grid-cols-1 gap-4 md:grid-cols-2">
                <div>
                  <h5 className="text-sm font-bold uppercase text-slate-700">Əsas göstəricilər</h5>
                  <table className="mt-2 w-full border-collapse text-sm">
                    <tbody>
                      {[
                        ['Qiymət qeydləri', aiReport.summary.gradeRecords],
                        ['Davamiyyət qeydləri', aiReport.summary.attendanceRecords],
                        ['Taqımın orta qiyməti', aiReport.summary.teamAverageGrade],
                        ['Taqımın davamiyyəti (%)', aiReport.summary.teamAttendanceRate],
                        ['Akademiya üzrə orta qiymət', aiReport.summary.systemAverageGrade],
                        ['Akademiya üzrə davamiyyət (%)', aiReport.summary.systemAttendanceRate],
                        ['Taqımın dərs sayı', aiReport.summary.scheduleEntriesForTeam],
                      ].map(([label, value]) => (
                        <tr key={String(label)} className="border border-slate-200">
                          <td className="px-3 py-2 font-medium text-slate-700">{String(label)}</td>
                          <td className="px-3 py-2 text-right font-semibold text-slate-900">{String(value ?? '-')}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div>
                  <h5 className="text-sm font-bold uppercase text-slate-700">Tövsiyələr</h5>
                  <ol className="mt-2 list-decimal space-y-2 pl-5 text-sm leading-6 text-slate-800">
                    {aiReport.recommendations.map((item, index) => (
                      <li key={`${item}-${index}`}>{item}</li>
                    ))}
                  </ol>
                </div>
              </div>

              {'subjectBreakdown' in aiReport.metricData && Array.isArray((aiReport.metricData as any).subjectBreakdown) && (
                <div className="mt-6">
                  <h5 className="text-sm font-bold uppercase text-slate-700">Fənn üzrə xülasə</h5>
                  <table className="mt-2 w-full border-collapse text-sm">
                    <thead>
                      <tr className="bg-slate-100 text-slate-700">
                        <th className="border border-slate-200 px-3 py-2 text-left">Fənn</th>
                        <th className="border border-slate-200 px-3 py-2 text-left">Orta qiymət</th>
                        <th className="border border-slate-200 px-3 py-2 text-left">Qiymət sayı</th>
                      </tr>
                    </thead>
                    <tbody>
                      {((aiReport.metricData as any).subjectBreakdown as Array<Record<string, unknown>>).map((row, index) => (
                        <tr key={`${String(row.subject || '-')}-${index}`}>
                          <td className="border border-slate-200 px-3 py-2">{String(row.subject || '-')}</td>
                          <td className={`border border-slate-200 px-3 py-2 ${typeof row.averageGrade === 'number' && gradeBand(row.averageGrade) === 'fail' ? 'font-semibold text-danger' : ''}`}>{String(row.averageGrade ?? '-')}</td>
                          <td className="border border-slate-200 px-3 py-2">{String(row.totalGrades ?? '-')}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
  );
}
