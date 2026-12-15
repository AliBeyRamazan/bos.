// "Müəllim sorğuları": teachers' correction and replacement requests, answered by leadership and
// by the inspectors of their courses.
import { useEffect, useState } from 'react';
import { ManagementRequests } from '@/app/components/management-requests';
import { RequestDetailDialog } from '@/app/components/statistics/request-detail-dialog';
import { ConfirmDialog, type ConfirmDialogState } from '@/app/components/confirm-dialog';
import { deleteTeacherRequest, fetchTeacherRequests, updateTeacherRequestStatus, type TeacherRequest } from '@/app/lib/request-api';
import { SectionIntro, SectionPage, scopeLabel } from '@/app/leadership/section-ui';
import { canEdit, type Role } from '@/app/leadership/sections';

export function RequestsPage({ role, onChanged }: {
  role: Role;
  // An answer or a deletion changes the pending count shown on the menu.
  onChanged?: () => void;
}) {
  const [requests, setRequests] = useState<TeacherRequest[]>([]);
  const [selectedRequest, setSelectedRequest] = useState<TeacherRequest | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [confirmRequest, setConfirmRequest] = useState<ConfirmDialogState | null>(null);
  const [deletingId, setDeletingId] = useState<number | null>(null);
  const [updatingId, setUpdatingId] = useState<number | null>(null);

  const loadRequests = async () => {
    setLoading(true);
    setError('');
    try {
      setRequests(await fetchTeacherRequests());
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Sorğular yüklənmədi');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadRequests();
  }, []);

  const deleteRequestNow = async (request: TeacherRequest) => {
    try {
      setDeletingId(request.id);
      setError('');
      await deleteTeacherRequest(request.id);
      setRequests((previous) => previous.filter((item) => item.id !== request.id));
      setSelectedRequest((previous) => (previous?.id === request.id ? null : previous));
      onChanged?.();
    } catch (deleteError) {
      setError(deleteError instanceof Error ? deleteError.message : 'Sorğu silinmədi');
    } finally {
      setDeletingId(null);
    }
  };

  const handleDelete = (request: TeacherRequest) => {
    setConfirmRequest({
      title: 'Sorğu silinsin?',
      description: 'Bu sorğu paneldən silinəcək.',
      confirmLabel: 'Sil',
      destructive: true,
      onConfirm: async () => {
        setConfirmRequest(null);
        await deleteRequestNow(request);
      },
    });
  };

  const handleUpdate = async (request: TeacherRequest, status: 'Tesdiqlendi' | 'Reddedildi') => {
    try {
      setUpdatingId(request.id);
      setError('');
      const updated = await updateTeacherRequestStatus(request.id, status);
      setRequests((previous) => previous.map((item) => (item.id === request.id ? updated : item)));
      setSelectedRequest((previous) => (previous?.id === request.id ? updated : previous));
      onChanged?.();
    } catch (updateError) {
      setError(updateError instanceof Error ? updateError.message : 'Sorğu statusu yenilənmədi');
    } finally {
      setUpdatingId(null);
    }
  };

  // Only the inspectors have this page: leadership is not shown the teachers' requests.
  return (
    <SectionPage>
      <SectionIntro page="requests" role={role} />
      <ManagementRequests
        scope={scopeLabel(role)}
        requests={requests}
        loading={loading}
        error={error}
        updatingId={updatingId}
        deletingId={deletingId}
        onRefresh={loadRequests}
        onOpen={setSelectedRequest}
        onUpdate={(request, status) => void handleUpdate(request, status)}
        onDelete={handleDelete}
        readOnly={!canEdit('requests')}
      />
      <RequestDetailDialog
        request={selectedRequest}
        updatingId={updatingId}
        deletingId={deletingId}
        onClose={() => setSelectedRequest(null)}
        onUpdate={(request, status) => void handleUpdate(request, status)}
        onDelete={handleDelete}
        readOnly={!canEdit('requests')}
      />
      <ConfirmDialog request={confirmRequest} onOpenChange={(open) => !open && setConfirmRequest(null)} />
    </SectionPage>
  );
}
