import { Clock3 } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/app/components/ui/dialog';
import { workButton, workPrimary } from '@/app/components/workspace-ui';
import type { SessionWarning } from '@/app/lib/session-watch';

const minutesText = (seconds: number) => (seconds >= 90 ? `${Math.ceil(seconds / 60)} dəqiqə` : `${Math.max(1, seconds)} saniyə`);

// Shown a few minutes before the session ends. It does not hide the page: the unsaved work stays visible.
export function SessionWarningDialog({ warning, onContinue, onClose }: { warning: SessionWarning | null; onContinue: () => void; onClose: () => void }) {
  return (
    <Dialog open={Boolean(warning)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md" data-testid="session-warning-dialog">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Clock3 className="h-5 w-5 text-warning" aria-hidden="true" />
            Sessiya tezliklə bitəcək
          </DialogTitle>
          <DialogDescription>
            {warning?.canExtend
              ? `Uzun müddət fəaliyyət olmadığı üçün sessiya təxminən ${minutesText(warning.secondsLeft)} sonra bitəcək. Davam etmək üçün düyməni basın.`
              : `İş günü üçün ayrılmış sessiya müddəti təxminən ${warning ? minutesText(warning.secondsLeft) : ''} sonra bitir. Yadda saxlanmamış məlumatları saxlayın; sonra yenidən daxil olmaq lazım olacaq.`}
          </DialogDescription>
        </DialogHeader>
        <div className="flex justify-end gap-2">
          {warning?.canExtend ? (
            <button type="button" className={workPrimary} onClick={onContinue} data-testid="session-continue">Davam et</button>
          ) : (
            <button type="button" className={workButton} onClick={onClose}>Bağla</button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
