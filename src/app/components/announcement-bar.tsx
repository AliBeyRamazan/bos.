// "Elan" (Texniki panel): one line over every page for the roles it names, until its last day. A user
// may close it for the session (reset on sign-out); a new text shows again.
import { Info, Megaphone, X } from 'lucide-react';
import { useAcademySettings } from '@/app/lib/academy-settings';
import { bakuToday } from '@/app/lib/academy-time';
import { useClosedAnnouncement } from '@/app/lib/session-store';
import type { NoticeRole } from '@backend/services/academySettings';

export function AnnouncementBar({ role }: { role: NoticeRole | undefined }) {
  const { settings } = useAcademySettings();
  const [closed, setClosed] = useClosedAnnouncement();
  const { show, text, tone, roles, until } = settings.notice.announcement;
  if (!show || !text || !role || !roles.includes(role) || (until && until < bakuToday()) || closed === text) return null;
  const close = () => {
    setClosed(text);
  };
  const Icon = tone === 'warning' ? Megaphone : Info;
  return (
    <div role="status" data-testid="announcement" className={`mb-3 flex items-start gap-2 rounded-xl border px-3 py-2 text-sm ${tone === 'warning' ? 'border-warning-border bg-warning-soft text-warning-strong' : 'border-brand/30 bg-brand-soft text-brand'}`}>
      <Icon className="mt-0.5 h-4 w-4 shrink-0" />
      <p className="min-w-0 flex-1 font-medium">{text}</p>
      <button type="button" onClick={close} aria-label="Elanı bağla" className="rounded-md p-0.5 hover:bg-white/60"><X className="h-4 w-4" /></button>
    </div>
  );
}
