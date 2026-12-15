import { useEffect, useState, type FormEvent } from 'react';
import { Eye, EyeOff, Loader2, LockKeyhole } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/app/components/ui/dialog';
import { apiFetch, buildApiUrl, readApiError, setAuthToken } from '@/app/lib/api';
import { cn } from '@/app/components/ui/utils';
import { workButton, workInput, workPrimary } from '@/app/components/workspace-ui';

// Shown when the session runs out while someone is working. The page underneath stays mounted, so
// unsaved journal marks survive: after signing in again the user simply presses "save" once more.
export function SessionExpiredDialog({
  open,
  message,
  username,
  userId,
  onRestored,
  onLogout,
}: {
  open: boolean;
  message: string;
  username: string;
  userId?: string;
  onRestored: () => void;
  onLogout: () => void;
}) {
  const [password, setPassword] = useState('');
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setPassword('');
    setError('');
    setVisible(false);
  }, [open]);

  const finishSignIn = (payload: any) => {
    // Only the same account may continue the work on this screen.
    if (typeof payload?.token !== 'string' || !payload?.teacher?.id || (userId && payload.teacher.id !== userId)) {
      onLogout();
      return;
    }
    setAuthToken(payload.token);
    setPassword('');
    onRestored();
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!password) {
      setError('Şifrəni daxil edin');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const response = await apiFetch(buildApiUrl('/auth/login'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userNumber: username, password }),
      });
      if (!response.ok) {
        setError(await readApiError(response, 'Şifrə yanlışdır'));
        return;
      }
      finishSignIn(await response.json());
    } catch {
      setError('Serverə qoşulmaq olmadı');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open}>
      <DialogContent
        hideClose
        onEscapeKeyDown={(event) => event.preventDefault()}
        onPointerDownOutside={(event) => event.preventDefault()}
        onInteractOutside={(event) => event.preventDefault()}
        // It cannot be closed, so it must fit: a zoomed-in laptop or a phone on its side scrolls it.
        className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-md"
        data-testid="session-expired-dialog"
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <LockKeyhole className="h-5 w-5 text-warning" aria-hidden="true" />
            Sessiyanın müddəti bitib
          </DialogTitle>
          <DialogDescription>
            {/* The message already asks to sign in again; only what happens to the work is added. */}
            {message.replace(/\s*Yenidən daxil olun\.?\s*$/u, '.').replace(/\.\.$/, '.')} Yadda saxlanmamış məlumatlar bu ekranda qalır: yenidən daxil olun və işi davam etdirin.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-3">
          <div>
            <label htmlFor="session-username" className="mb-1 block text-xs font-semibold text-slate-800">Pasport ID</label>
            <input id="session-username" className={workInput} value={username} readOnly autoComplete="username" />
          </div>
          <div>
            <label htmlFor="session-password" className="mb-1 block text-xs font-semibold text-slate-800">Şifrə</label>
            <div className="relative">
              <input
                id="session-password"
                type={visible ? 'text' : 'password'}
                className={`${workInput} pr-10`}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                autoComplete="current-password"
                autoFocus
              />
              <button
                type="button"
                onClick={() => setVisible((value) => !value)}
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                aria-label={visible ? 'Şifrəni gizlət' : 'Şifrəni göstər'}
              >
                {visible ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>
          {error && <p role="alert" className="text-sm text-danger">{error}</p>}
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <button type="button" className={cn(workButton, 'border-danger-border text-danger hover:border-danger-border hover:bg-danger-soft')} onClick={onLogout} disabled={busy}>Çıxış</button>
            <button type="submit" className={workPrimary} disabled={busy}>
              {busy && <Loader2 className="h-4 w-4 animate-spin text-live-on-dark" aria-hidden="true" />}
              Yenidən daxil ol
            </button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
