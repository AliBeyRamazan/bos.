// The leadership home page: what needs attention today and the state of the courses. Every
// screen it used to hold as a tab is now a section of its own; the attention cards open them.
import { useEffect, useState } from 'react';
import type { NotificationKind } from '@/app/components/notifications';
import { AttentionRow, OverviewPanel, attentionIcons, todayLine, useLeadershipOverview } from '@/app/components/leadership-overview';
import { fetchAdmissionAlerts } from '@/app/lib/exams-api';
import { formatCount } from '@/app/lib/format';
import { AcademyQuote } from '@/app/components/branding';

interface DashboardProps {
  // Leadership sees the latest actions of the audit log on the home page.
  isAdmin?: boolean;
  pendingRequestCount?: number;
  onOpenRequests?: () => void;
  onOpenAlerts?: (kind: NotificationKind) => void;
  onOpenAudit?: () => void;
}

export function Dashboard({
  isAdmin = false,
  pendingRequestCount = 0,
  onOpenRequests,
  onOpenAlerts,
  onOpenAudit,
}: DashboardProps) {
  // Cadet × subject pairs below the admission rule, and those of them with no graded lessons left to catch up.
  const [admission, setAdmission] = useState<{ total: number; unreachable: number } | null>(null);
  const { overview, error: overviewError } = useLeadershipOverview();

  // Counted once when the page opens: the calculation runs over every cadet and subject.
  useEffect(() => {
    let cancelled = false;
    void fetchAdmissionAlerts({ records: 0 })
      .then((response) => !cancelled && setAdmission({ total: response.alertCount, unreachable: response.unreachableCount }))
      .catch(() => !cancelled && setAdmission(null));
    return () => { cancelled = true; };
  }, []);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <h2 className="text-2xl font-bold text-slate-900">Əsas səhifə</h2>
          <p className="mt-1 text-sm text-slate-600">{overview ? todayLine(overview.today) : 'Akademik göstəricilər və gündəlik idarəetmə'}</p>
        </div>
        <AcademyQuote tone="light" />
      </div>

      {overviewError && (
        <div className="rounded-xl border border-danger-border bg-danger-soft px-4 py-3 text-sm text-danger-strong">
          {overviewError}
        </div>
      )}

      <AttentionRow
        items={[
          {
            key: 'requests',
            label: 'Gözləyən sorğular',
            hint: 'müəllimlərin düzəliş və əvəzetmə sorğuları',
            value: pendingRequestCount,
            icon: attentionIcons.Inbox,
            tone: 'amber',
            onOpen: () => onOpenRequests?.(),
          },
          {
            key: 'unfilled',
            label: 'Doldurulmamış dərslər',
            hint: 'jurnalı yazılmamış keçmiş dərslər',
            value: overview ? overview.attention.unfilledLessons : null,
            icon: attentionIcons.ClipboardX,
            tone: 'amber',
            onOpen: () => onOpenAlerts?.('unfilled'),
          },
          {
            key: 'risk',
            label: 'Risk qrupu',
            hint: 'semestr imtahanına buraxılması təhlükədə olanlar',
            value: overview ? overview.attention.riskCadets : null,
            icon: attentionIcons.UserRoundX,
            tone: 'rose',
            onOpen: () => onOpenAlerts?.('risk'),
          },
          {
            key: 'admission',
            label: 'Buraxılma imkanı qalmayıb',
            hint: admission ? `kursant × fənn · ${formatCount(admission.total)} hələ şərti ödəmir` : 'kursant × fənn, semestr imtahanı',
            value: admission ? admission.unreachable : null,
            icon: attentionIcons.FileWarning,
            tone: 'rose',
            onOpen: () => onOpenAlerts?.('admission'),
          },
        ]}
      />
      <OverviewPanel
        overview={overview}
        error={overviewError}
        showActivity={isAdmin}
        onOpenAudit={onOpenAudit}
        attentionSummary={[
          `Gözləyən sorğular: ${pendingRequestCount}`,
          `Doldurulmamış dərslər: ${overview?.attention.unfilledLessons ?? 0}`,
          `Risk qrupu: ${overview?.attention.riskCadets ?? 0}`,
          `Buraxılma imkanı qalmayıb: ${admission?.unreachable ?? 0}`,
        ].join(' · ')}
      />
    </div>
  );
}
