import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/app/components/ui/alert-dialog';
import { AlertTriangle, CheckCircle2 } from 'lucide-react';
import { useEffect, useState } from 'react';

export type ConfirmDialogState = {
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  destructive?: boolean;
  onConfirm: () => void | Promise<void>;
};

type ConfirmDialogProps = {
  request: ConfirmDialogState | null;
  onOpenChange: (open: boolean) => void;
};

export function ConfirmDialog({ request: activeRequest, onOpenChange }: ConfirmDialogProps) {
  // Keep the last texts while the dialog animates closed, instead of flashing the empty defaults.
  const [shownRequest, setShownRequest] = useState(activeRequest);
  useEffect(() => {
    if (activeRequest) setShownRequest(activeRequest);
  }, [activeRequest]);
  const request = activeRequest || shownRequest;

  return (
    <AlertDialog open={Boolean(activeRequest)} onOpenChange={onOpenChange}>
      <AlertDialogContent className="max-w-md rounded-3xl border-slate-200 p-6 shadow-2xl">
        <AlertDialogHeader className="flex-row items-start gap-4 space-y-0 text-left">
          <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl ${
            request?.destructive ? 'bg-danger-soft text-danger ring-1 ring-danger-border' : 'bg-brand-soft text-brand ring-1 ring-brand-muted'
          }`}>
            {request?.destructive ? <AlertTriangle className="h-5 w-5" /> : <CheckCircle2 className="h-5 w-5" />}
          </span>
          <span>
            <AlertDialogTitle className="text-lg font-bold text-slate-900">{request?.title || 'Təsdiq'}</AlertDialogTitle>
            <AlertDialogDescription className="mt-1.5 text-sm leading-5 text-slate-600">{request?.description}</AlertDialogDescription>
          </span>
        </AlertDialogHeader>
        <AlertDialogFooter className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-2">
          <AlertDialogCancel className="mt-0 rounded-xl border-slate-300 bg-white text-slate-900 hover:border-slate-400 hover:bg-slate-50">
            {request?.cancelLabel || 'Ləğv et'}
          </AlertDialogCancel>
          <AlertDialogAction
            onClick={() => {
              void activeRequest?.onConfirm();
            }}
            className={`rounded-xl text-white shadow-sm ${
              request?.destructive
                ? 'bg-danger hover:bg-danger-hover'
                : 'bg-brand hover:bg-brand-hover active:bg-brand-deep'
            }`}
          >
            {request?.confirmLabel || 'Təsdiq et'}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
