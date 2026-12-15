// The server's own settings (its .env file) as the technical panel may read them:
// sessions, backups, the AI reports. Each row says what it means for the users and where it is set, so
// nobody has to open the server to know; they are changed there by the server's administrator
// (DEPLOYMENT.md), with a restart. No password or key is ever shown.
import { useEffect, useState } from 'react';
import { CircleCheck, CircleMinus, Server, TriangleAlert } from 'lucide-react';
import { fetchServerInfo, type ServerInfo } from '@/app/lib/system-api';
import { USE_MOCK_API } from '@/app/lib/api';

type State = 'ok' | 'off' | 'warn';
type Row = { label: string; state: State; status: string; meaning: string; where: string };

// "8h" → "8 saat", "45m" → "45 dəq", "2d" → "2 gün"; anything else as written.
export function lifetimeText(value: string) {
  const match = /^(\d+)\s*([smhd])$/.exec(String(value || '').trim());
  if (!match) return value;
  return `${match[1]} ${({ s: 'san', m: 'dəq', h: 'saat', d: 'gün' } as const)[match[2] as 's' | 'm' | 'h' | 'd']}`;
}

function rowsOf(info: ServerInfo): Row[] {
  const idle = info.sessions.idleMinutes;
  return [
    { label: 'Sessiyalar', state: 'ok', status: `Ən çoxu ${lifetimeText(info.sessions.tokenLifetime)}`, meaning: `Bir giriş ən çoxu ${lifetimeText(info.sessions.tokenLifetime)} davam edir; işləmədikdə bağlanır: rəhbərlik ${idle.admin} dəq, inspektor ${idle.inspector} dəq, müəllim ${idle.teacher} dəq sonra.`, where: 'Bu rəqəmlər serverindir; «Giriş və təhlükəsizlik» bölməsində başqasını yazmaq olar.' },
    info.backups.configured
      ? { label: 'Ehtiyat nüsxə', state: 'ok', status: 'Qurulub', meaning: `Verilənlər bazasının nüsxəsi hər gecə alınır${info.backups.copy ? ' və ikinci yerə də köçürülür' : ''}; ${info.backups.keepDays} gün və ${info.backups.keepMonths} ay saxlanılır.`, where: 'Əlavə nüsxəni «Xidmət» bölməsində istənilən vaxt almaq olar.' }
      : { label: 'Ehtiyat nüsxə', state: 'warn', status: 'Qurulmayıb', meaning: 'Gecə nüsxəsi alınmır və «Ehtiyat nüsxə indi» düyməsi işləmir: server xarab olsa, məlumat bərpa olunmaya bilər.', where: 'Qurmaq üçün serverin .env faylında BACKUP_DIR yazılır və gecə tapşırığı qeydiyyata alınır (DEPLOYMENT.md).' },
    info.ai.configured
      ? { label: 'Süni intellekt hesabatları', state: 'ok', status: 'Qoşulub', meaning: '«Hesabatlar» bölməsində kursant haqqında süni intellektin yazdığı hesabatı almaq olar.', where: 'Açar serverin .env faylındadır (GEMINI_API_KEY).' }
      : { label: 'Süni intellekt hesabatları', state: 'off', status: 'Qoşulmayıb', meaning: 'Süni intellektin yazdığı hesabat yoxdur; qalan bütün hesabatlar adi qaydada işləyir.', where: 'Qoşmaq istəsəniz, serverin .env faylında GEMINI_API_KEY yazılır.' },
  ];
}

const STATE_STYLE: Record<State, { icon: typeof CircleCheck; className: string }> = {
  ok: { icon: CircleCheck, className: 'text-success-strong' },
  warn: { icon: TriangleAlert, className: 'text-warning-strong' },
  off: { icon: CircleMinus, className: 'text-slate-600' },
};

export function ServerCard() {
  const [info, setInfo] = useState<ServerInfo | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    fetchServerInfo().then(setInfo).catch((failure) => setError(failure instanceof Error ? failure.message : 'Yüklənmədi'));
  }, []);
  return (
    <section className="work-surface p-4 sm:p-5" data-testid="settings-server">
      <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900"><Server className="h-4 w-4 text-brand" />Serverdə qurulanlar</h3>
      <p className="mb-4 mt-1 text-xs leading-relaxed text-slate-600">
        Yalnız baxmaq üçündür. Bunlar saytdan deyil, serverin öz faylında (.env) qurulur: onları serverin administratoru dəyişir və server yenidən başladılır. Şifrələr və açarlar burada heç vaxt göstərilmir.
        {USE_MOCK_API && ' Bu demo brauzerdə işləyir və əsl serveri yoxdur: əsl serverdə burada onun öz vəziyyəti görünür.'}
      </p>
      {error ? <p className="text-sm text-slate-600">{error}</p> : !info ? <p className="text-sm text-slate-600">Yüklənir...</p> : (
        <ul className="divide-y divide-slate-200">
          {rowsOf(info).map((row) => {
            const { icon: Icon, className } = STATE_STYLE[row.state];
            return (
              <li key={row.label} className="grid gap-1 py-3 first:pt-0 last:pb-0 sm:grid-cols-[13rem_1fr] sm:gap-4">
                <div>
                  <p className="text-sm font-semibold text-slate-900">{row.label}</p>
                  <p className={`mt-0.5 flex items-center gap-1 text-xs font-semibold ${className}`}><Icon className="h-3.5 w-3.5" />{row.status}</p>
                </div>
                <div className="text-sm text-slate-800">
                  <p>{row.meaning}</p>
                  <p className="mt-0.5 text-xs text-slate-600">{row.where}</p>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
