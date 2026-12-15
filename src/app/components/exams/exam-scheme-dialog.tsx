import { useState } from 'react';
import { toast } from 'sonner';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/app/components/ui/dialog';
import {
  COEFFICIENT_OPTIONS,
  DEFAULT_FREE_WORK_MAX,
  GRADE_SCALE_MAX,
  MIDTERM_MAX_OPTIONS,
  SEMESTER_EXAM_MAX,
  roundScore,
  schemePreExamMax,
  suggestedCoefficient,
  validateScheme,
  type ExamScheme,
} from '@backend/services/examScoring';
import { ExamApiError, updateExamConfig, type ExamConfigsResponse } from '@/app/lib/exams-api';
import { SchemeBar } from '@/app/components/exams/scheme-bar';
import { Select } from '@/app/components/ui/select';

interface ExamSchemeDialogProps {
  configs: ExamConfigsResponse;
  initialSubject: string;
  onClose: () => void;
  onSaved: () => Promise<void> | void;
}

const selectClass =
  'w-full rounded-xl border border-input bg-white px-3 py-2.5 text-sm text-slate-900 outline-hidden hover:border-slate-600 focus-visible:border-ring focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-ring disabled:bg-slate-100 disabled:border-slate-200 disabled:text-meta';
const labelClass = 'mb-1 block text-[11px] font-bold uppercase tracking-wide text-slate-800';

type Draft = { count: 0 | 1 | 2; maxes: [number, number]; coefficient: number };

function draftFromScheme(scheme?: ExamScheme): Draft {
  const midterms = scheme?.midterms || [];
  return {
    count: Math.min(2, midterms.length) as 0 | 1 | 2,
    maxes: [midterms[0] ?? (midterms.length === 2 ? 10 : 25), midterms[1] ?? 15],
    coefficient: scheme?.coefficient ?? suggestedCoefficient([]),
  };
}

const midtermsOf = (draft: Draft) => draft.maxes.slice(0, draft.count);

// The coefficient follows from the midterms: 10 (free work) + midterms + average x coefficient = 50.
// It is picked automatically whenever the midterms change and can still be chosen by hand.
const withSuggestedCoefficient = (draft: Draft): Draft => {
  const suggested = suggestedCoefficient(midtermsOf(draft));
  return COEFFICIENT_OPTIONS.includes(suggested) ? { ...draft, coefficient: suggested } : draft;
};

export function ExamSchemeDialog({ configs, initialSubject, onClose, onSaved }: ExamSchemeDialogProps) {
  const canEdit = configs.canEdit;
  const firstSubject = configs.configs.find((item) => item.subject === initialSubject) || configs.configs[0];
  const [subjectId, setSubjectId] = useState(firstSubject?.subjectId || '');
  const current = configs.configs.find((item) => item.subjectId === subjectId) || firstSubject;
  const [draft, setDraft] = useState<Draft>(draftFromScheme(current?.scheme));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const pickSubject = (id: string) => {
    setSubjectId(id);
    setDraft(draftFromScheme(configs.configs.find((item) => item.subjectId === id)?.scheme));
    setError('');
  };
  const changeMidterms = (patch: Partial<Pick<Draft, 'count' | 'maxes'>>) => {
    setDraft((prev) => {
      const next = { ...prev, ...patch };
      // Typical splits when the number of midterms changes: one worth 25, two worth 10 + 15.
      if (patch.count !== undefined && patch.count !== prev.count) {
        next.maxes = patch.count === 2 ? [10, 15] : [25, 15];
      }
      return withSuggestedCoefficient(next);
    });
  };

  const midterms = midtermsOf(draft);
  const scheme: ExamScheme = {
    midterms,
    coefficient: draft.coefficient,
    freeWorkMax: DEFAULT_FREE_WORK_MAX,
    semesterExamMax: SEMESTER_EXAM_MAX,
  };
  const validation = validateScheme(scheme);
  const preExamMax = schemePreExamMax(scheme);
  const suggested = suggestedCoefficient(midterms);
  const activityMax = roundScore(draft.coefficient * GRADE_SCALE_MAX);

  const save = async (dropOrphanedResults = false) => {
    if (!current || validation) return;
    try {
      setSaving(true);
      setError('');
      const result = await updateExamConfig(current.subjectId, {
        midterms: scheme.midterms,
        coefficient: scheme.coefficient,
        dropOrphanedResults,
      });
      toast.success(
        `${result.subject}: sxem yadda saxlanıldı${result.removedResults ? ` (${result.removedResults} nəticə silindi)` : ''}`
      );
      await onSaved();
      onClose();
    } catch (saveError) {
      if (saveError instanceof ExamApiError && saveError.code === 'orphaned-results') {
        if (window.confirm(saveError.message)) {
          await save(true);
          return;
        }
        setError(saveError.message);
      } else {
        setError(saveError instanceof Error ? saveError.message : 'Sxem yadda saxlanılmadı');
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto rounded-2xl">
        <DialogHeader>
          <DialogTitle>Qiymətləndirmə sxemi</DialogTitle>
          <DialogDescription>
            İmtahanaqədər 50 bal: sərbəst iş ({DEFAULT_FREE_WORK_MAX}) + aralıq imtahanlar + semestr üzrə orta qiymət × əmsal. Qalan 50 bal semestr imtahanıdır.
            {!canEdit && ' Sxemi yalnız rəhbərlik dəyişə bilər.'}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-5">
          <label className="block">
            <span className={labelClass}>Fənn</span>
            <Select aria-label="Sxemin fənni" className={selectClass} value={subjectId} onChange={(e) => pickSubject(e.target.value)}>
              {configs.configs.map((item) => (
                <option key={item.subjectId} value={item.subjectId}>
                  {item.subject}{item.code ? ` · ${item.code}` : ''}
                </option>
              ))}
            </Select>
            {current?.updatedByName && <p className="mt-1 text-[11px] text-meta">Son dəyişiklik: {current.updatedByName}</p>}
          </label>

          <div>
            <span className={labelClass}>Aralıq imtahan sayı</span>
            <div role="radiogroup" aria-label="Aralıq imtahan sayı" className="grid grid-cols-3 gap-1 rounded-xl border border-slate-200 bg-slate-100 p-1">
              {([0, 1, 2] as const).map((count) => (
                <button
                  key={count}
                  type="button"
                  role="radio"
                  aria-checked={draft.count === count}
                  disabled={!canEdit}
                  onClick={() => changeMidterms({ count })}
                  className={`rounded-lg px-3 py-2 text-sm font-semibold transition ${
                    draft.count === count ? 'bg-brand text-white shadow-sm' : 'text-slate-700 hover:bg-slate-200 hover:text-slate-900'
                  }`}
                >
                  {count === 0 ? 'Yoxdur' : `${count} imtahan`}
                </button>
              ))}
            </div>
          </div>

          {draft.count > 0 && (
            <div className={`grid gap-3 ${draft.count === 2 ? 'grid-cols-2' : 'grid-cols-1'}`}>
              {Array.from({ length: draft.count }, (_, index) => (
                <label key={index} className="block">
                  <span className={labelClass}>{index + 1}-ci aralıq imtahanın maksimum balı</span>
                  <Select
                    aria-label={`${index + 1}-ci aralıq imtahanın maksimum balı`}
                    className={selectClass}
                    disabled={!canEdit}
                    value={draft.maxes[index]}
                    onChange={(e) => {
                      const maxes: [number, number] = [...draft.maxes];
                      maxes[index] = Number(e.target.value);
                      changeMidterms({ maxes });
                    }}
                  >
                    {MIDTERM_MAX_OPTIONS.map((value) => (
                      <option key={value} value={value}>{value} bal</option>
                    ))}
                  </Select>
                </label>
              ))}
            </div>
          )}

          <label className="block">
            <span className={labelClass}>Orta qiymətin əmsalı</span>
            <Select
              aria-label="Orta qiymətin əmsalı"
              className={selectClass}
              disabled={!canEdit}
              value={draft.coefficient}
              onChange={(e) => setDraft((prev) => ({ ...prev, coefficient: Number(e.target.value) }))}
            >
              {COEFFICIENT_OPTIONS.map((value) => (
                <option key={value} value={value}>
                  × {value} (maks. {roundScore(value * GRADE_SCALE_MAX)} bal){value === suggested ? ' — tövsiyə olunan' : ''}
                </option>
              ))}
            </Select>
            <p className="mt-1 text-xs text-slate-600">
              Aralıq imtahan dəyişəndə əmsal avtomatik seçilir ki, cəm 50 bal olsun; istəsəniz əl ilə dəyişə bilərsiniz.
            </p>
          </label>

          {/* The arithmetic in plain numbers, e.g. 10 + 20 + 10 × 2 = 50. */}
          <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-700">
            <span className="font-semibold">{DEFAULT_FREE_WORK_MAX}</span> <span className="text-meta">sərbəst iş</span>
            {midterms.map((value, index) => (
              <span key={index}> + <span className="font-semibold">{value}</span> <span className="text-meta">{index + 1}-ci aralıq</span></span>
            ))}
            {' + '}<span className="font-semibold">10 × {draft.coefficient}</span> <span className="text-meta">orta qiymət ({activityMax})</span>
            {' = '}<span className={`font-black ${preExamMax > 50 ? 'text-danger' : preExamMax < 50 ? 'text-warning-strong' : 'text-success'}`}>{preExamMax}</span>
            <span className="text-meta"> / 50</span>
          </div>

          {!validation && <SchemeBar scheme={scheme} />}

          <div className={`rounded-xl border px-3 py-2 text-sm ${validation ? 'border-danger-border bg-danger-soft text-danger-strong' : preExamMax < 50 ? 'border-warning-border bg-warning-soft text-warning-strong' : 'border-success-border bg-success-soft text-success-strong'}`}>
            {validation
              ? validation
              : preExamMax < 50
                ? `İmtahanaqədər maksimum ${preExamMax} bal olur (50-dən az). Tövsiyə olunan əmsal: × ${suggested}.`
                : 'Sxem düzgündür: imtahanaqədər maksimum 50 bal.'}
          </div>

          {error && <div role="alert" className="rounded-xl border border-danger-border bg-danger-soft px-3 py-2 text-sm text-danger-strong">{error}</div>}

          <div className="flex justify-end gap-2">
            <button type="button" onClick={onClose} className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-900 hover:border-slate-400 hover:bg-slate-50">
              {canEdit ? 'Ləğv et' : 'Bağla'}
            </button>
            {canEdit && (
              <button
                type="button"
                onClick={() => void save()}
                disabled={saving || Boolean(validation)}
                className="rounded-xl bg-brand px-4 py-2 text-sm font-semibold text-white hover:bg-brand-hover active:bg-brand-deep disabled:opacity-50"
              >
                {saving ? 'Saxlanılır...' : 'Yadda saxla'}
              </button>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
