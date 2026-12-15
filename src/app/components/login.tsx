import type { RightsMap } from '@backend/services/accessRights';
import { useEffect, useRef, useState } from 'react';
import { BookOpenText, GraduationCap, LockKeyhole, UserRound, Users } from 'lucide-react';
import { apiFetch, buildApiUrl, extractApiErrorMessage, resetDemoData, setAuthToken, USE_MOCK_API } from '@/app/lib/api';
import { AcademyAuthField, AcademyAuthHelp, AcademyAuthLayout, AcademyAuthPasswordToggle, AcademyAuthSubmit, AUTH_FORM_CLASS, AUTH_LOGIN_DESCRIPTION } from './AcademyAuthLayout';
import { useBranding } from '@/app/components/branding';
import { useAcademySettings } from '@/app/lib/academy-settings';

const FEATURES = [
  { icon: BookOpenText, label: 'Tədris jurnalı' },
  { icon: Users, label: 'Kursantlar və müəllimlər' },
  { icon: GraduationCap, label: 'Qiymətləndirmə' },
];

interface LoginProps {
  onLogin: (user: {
    role: 'admin' | 'teacher' | 'inspector';
    id?: string;
    username?: string;
    name: string;
    surname: string;
    title: string;
    kafedra?: string;
    assignedCourses?: Array<{ course: number; team: number }>;
    systemAdmin?: boolean;
    rights?: RightsMap;
  }) => void;
}

export function Login({ onLogin }: LoginProps) {
  const brand = useBranding();
  const { settings } = useAcademySettings();
  const [userNumber, setUserNumber] = useState('');
  const [password, setPassword] = useState('');
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [demoNotice, setDemoNotice] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const userInputRef = useRef<HTMLInputElement | null>(null);

  // The demo keeps its data in this browser. Opening the page with ?demoReset=1 starts it over
  // (before a presentation), without a reset button on the screen everybody sees.
  useEffect(() => {
    if (!USE_MOCK_API) return;
    const url = new URL(window.location.href);
    if (!url.searchParams.has('demoReset')) return;
    url.searchParams.delete('demoReset');
    window.history.replaceState(null, '', url.pathname + url.search + url.hash);
    void resetDemoData()
      .then(() => setDemoNotice('Demo məlumatları ilkin vəziyyətə qaytarıldı.'))
      .catch(() => setError('Demo məlumatlarını sıfırlamaq olmadı'));
  }, []);

  const toRole = (teacher: any): 'admin' | 'teacher' | 'inspector' => {
    if (teacher?.isAdmin) return 'admin';
    if (teacher?.isInspector) return 'inspector';
    if (teacher?.role === 'inspector') return 'inspector';
    return 'teacher';
  };

  const completeLogin = (payload: any) => {
    const teacher = payload?.teacher || {};
    const token = payload?.token;
    if (typeof token !== 'string' || !token || !payload?.teacher?.id) throw new Error('Giriş cavabı düzgün deyil. Yenidən daxil olmağa cəhd edin.');
    setAuthToken(token);
    setPassword('');
    setPasswordVisible(false);

    onLogin({
      role: toRole(teacher),
      id: teacher?.id,
      username: teacher?.username,
      name: teacher?.name || '',
      surname: teacher?.surname || '',
      title: teacher?.title || '',
      kafedra: teacher?.kafedra || '',
      assignedCourses: Array.isArray(teacher?.assignedCourses) ? teacher.assignedCourses : [],
      systemAdmin: teacher?.systemAdmin === true,
      rights: teacher?.rights && typeof teacher.rights === 'object' ? teacher.rights : undefined,
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!userNumber.trim() || !password) {
      setError('Zəhmət olmasa pasport ID və şifrəni daxil edin');
      return;
    }

    try {
      setLoading(true);
      setError('');

      const response = await apiFetch(buildApiUrl('/auth/login'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userNumber: userNumber.trim(), password }),
      });

      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        const serverUnavailable = response.status >= 500 ? 'Backend serveri cavab vermir. Serverin işlədiyini yoxlayın.' : '';
        setError(extractApiErrorMessage(payload) || serverUnavailable || 'Giriş uğursuz oldu');
        return;
      }

      completeLogin(payload);
    } catch {
      setError('Serverə qoşulmaq olmadı');
    } finally {
      setLoading(false);
    }
  };

  return (
    <AcademyAuthLayout
      logo={brand.logo}
      academyName={brand.academyName}
      ministryLine={brand.ministryLine}
      systemName={brand.systemName}
      title="Elektron jurnal"
      description="Tədris prosesinin, qiymətləndirmənin və davamiyyətin vahid idarəetmə sistemi."
      features={FEATURES}
      titleId="login-title"
      loginTitle="Sistemə giriş"
      loginDescription={AUTH_LOGIN_DESCRIPTION}
      notices={<>
        {demoNotice && <div role="status" className="mb-4 rounded-xl border border-success-border bg-success-soft px-4 py-3 text-sm text-success-strong">{demoNotice}</div>}
        {settings.notice.maintenance && <div role="status" className="mb-4 rounded-xl border border-warning-border bg-warning-soft px-4 py-3 text-sm text-warning-strong" data-testid="login-maintenance"><b>Texniki işlər.</b> {settings.notice.maintenanceText}</div>}
      </>}
    >
      <div className="animate-in fade-in-0 duration-200">
        <form onSubmit={(event) => void handleSubmit(event)} className={AUTH_FORM_CLASS} aria-busy={loading} data-testid="login-form">
          <AcademyAuthField
            ref={userInputRef}
            id="userNumber"
            data-testid="login-user"
            label="Pasport ID"
            icon={UserRound}
            type="text"
            value={userNumber}
            onChange={(event) => setUserNumber(event.target.value)}
            placeholder="Məs: AZ00001"
            autoComplete="username"
            autoCapitalize="characters"
            spellCheck={false}
          />
          <AcademyAuthField
            id="password"
            data-testid="login-password"
            label="Şifrə"
            icon={LockKeyhole}
            type={passwordVisible ? 'text' : 'password'}
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            placeholder="Şifrənizi daxil edin"
            autoComplete="current-password"
            trailing={<AcademyAuthPasswordToggle visible={passwordVisible} inputId="password" onToggle={() => setPasswordVisible((visible) => !visible)} />}
          />
          {error && <div role="alert" className="rounded-xl border border-danger-border bg-danger-soft px-4 py-3 text-sm text-danger-strong">{error}</div>}
          <AcademyAuthSubmit busy={loading} testId="login-submit" />
        </form>
        <AcademyAuthHelp />
      </div>
    </AcademyAuthLayout>
  );
}
