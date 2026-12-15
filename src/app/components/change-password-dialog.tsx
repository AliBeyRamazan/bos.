// "Şifrəni dəyiş": the owner sets their own password (the one leadership gave them, say). The
// account's other sessions end; this one goes on with the new token the server gives back.
import { useState } from 'react';
import { KeyRound } from 'lucide-react';
import { toast } from 'sonner';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/app/components/ui/dialog';
import { workInput } from '@/app/components/workspace-ui';
import { apiFetch, buildApiUrl, getAuthHeaders, readApiError, setAuthToken } from '@/app/lib/api';

export function ChangePasswordDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [form, setForm] = useState({ current: '', next: '', again: '' });
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const close = () => {
    setForm({ current: '', next: '', again: '' });
    setError('');
    onClose();
  };
  const submit = async () => {
    if (!form.current || !form.next) {
      setError('Hazırkı və yeni şifrəni yazın');
      return;
    }
    if (form.next !== form.again) {
      setError('Yeni şifrə iki dəfə eyni yazılmalıdır');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const response = await apiFetch(buildApiUrl('/auth/password'), {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({ currentPassword: form.current, newPassword: form.next }),
      });
      if (!response.ok) {
        setError(await readApiError(response, 'Şifrə dəyişdirilmədi'));
        return;
      }
      const answer = await response.json();
      if (answer?.token) setAuthToken(answer.token);
      toast.success('Şifrə dəyişdirildi; başqa kompüterlərdəki girişlər bağlandı');
      close();
    } catch {
      setError('Serverə qoşulmaq olmadı');
    } finally {
      setSaving(false);
    }
  };
  const field = (label: string, key: keyof typeof form, autoComplete: string) => (
    <label className="block text-xs font-semibold text-slate-700">{label}
      <input type="password" autoComplete={autoComplete} value={form[key]} onChange={(event) => setForm({ ...form, [key]: event.target.value })} className={`${workInput} mt-1`} />
    </label>
  );
  return (
    <Dialog open={open} onOpenChange={(next) => !next && close()}>
      <DialogContent className="rounded-2xl sm:max-w-md" data-testid="change-password-dialog">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><KeyRound className="h-5 w-5 text-brand" />Şifrəni dəyiş</DialogTitle>
          <DialogDescription>Rəhbərliyin verdiyi şifrəni öz şifrənizlə əvəz edin. Başqa kompüterlərdə açıq qalan girişlər bağlanacaq.</DialogDescription>
        </DialogHeader>
        <form className="space-y-3" onSubmit={(event) => { event.preventDefault(); void submit(); }}>
          {field('Hazırkı şifrə', 'current', 'current-password')}
          {field('Yeni şifrə', 'next', 'new-password')}
          {field('Yeni şifrə bir daha', 'again', 'new-password')}
          {error && <p role="alert" className="rounded-xl border border-danger-border bg-danger-soft px-3 py-2 text-sm text-danger-strong">{error}</p>}
          <div className="flex justify-end gap-2 pt-1">
            <button type="button" onClick={close} className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold hover:bg-slate-50">Ləğv et</button>
            <button type="submit" disabled={saving} className="rounded-xl bg-brand px-4 py-2 text-sm font-semibold text-white hover:bg-brand-hover disabled:opacity-50" data-testid="change-password-submit">{saving ? 'Saxlanılır...' : 'Şifrəni dəyiş'}</button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
