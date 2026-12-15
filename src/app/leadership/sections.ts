// The sections of the site for leadership and inspectors: their names, groups, icons, addresses
// and who may open them. App.tsx builds the menu from this list and renders each section.
import {
  Archive,
  BookOpen,
  BookOpenCheck,
  CalendarCheck2,
  CalendarDays,
  ChartNoAxesCombined,
  ClipboardCheck,
  ClipboardList,
  FileChartColumn,
  History,
  Inbox,
  Layers,
  LayoutDashboard,
  NotebookPen,
  Presentation,
  Search,
  Send,
  Settings,
  TriangleAlert,
  UserCheck,
  UsersRound,
  Wrench,
  type LucideIcon,
} from 'lucide-react';
import { MANAGEMENT_RIGHTS, RIGHTS, hasRight, rightOf, type RightsMap } from '@backend/services/accessRights';

export type Role = 'admin' | 'teacher' | 'inspector';

export type Page =
  | 'dashboard'
  | 'journal'
  | 'my-schedule'
  | 'admission'
  | 'my-requests'
  | 'schedule'
  | 'journals'
  | 'teachers'
  | 'grades'
  | 'attendance'
  | 'free-work'
  | 'exams'
  | 'weekly'
  | 'courses'
  | 'student-search'
  | 'clubs'
  | 'archive'
  | 'alerts'
  | 'requests'
  | 'audit'
  | 'reports'
  | 'management'
  | 'system';

export type SectionGroup = 'home' | 'teaching' | 'results' | 'cadets' | 'oversight' | 'system';

export type Section = {
  page: Page;
  label: string;
  // One line under the page title.
  description: string;
  icon: LucideIcon;
  group: SectionGroup;
  // The address after "#/", so a reload or a shared link opens the same section.
  slug: string;
  testId: string;
  roles: Role[];
  // Only for technical administrators among the roles (the technical panel).
  systemOnly?: boolean;
};

export const GROUP_LABELS: Record<SectionGroup, string> = {
  home: '',
  teaching: 'Tədris',
  results: 'Nəticələr',
  cadets: 'Kursantlar',
  oversight: 'Nəzarət',
  system: 'Sistem',
};

// Who has a section at all comes from the rights' list (services/accessRights.ts): one place for the
// server's checks and the menu. İdarəetmə is every role that has one of its tabs.
function rolesOf(page: Page): Role[] {
  if (page === 'management') return [...new Set(RIGHTS.filter((right) => MANAGEMENT_RIGHTS.includes(right.key)).flatMap((right) => right.roles))];
  if (page === 'system') return ['admin'];
  return rightOf(page)?.roles || [];
}

export const SECTIONS: Section[] = [
  { page: 'dashboard', label: 'Əsas səhifə', description: 'Akademiyanın bugünkü vəziyyəti bir baxışda.', icon: LayoutDashboard, group: 'home', slug: 'esas-sehife', testId: 'nav-dashboard', roles: rolesOf('dashboard') },

  { page: 'journal', label: 'Elektron jurnal', description: 'Dərslərin qiymət və davamiyyət jurnalı.', icon: BookOpen, group: 'teaching', slug: 'elektron-jurnal', testId: 'nav-journal', roles: rolesOf('journal') },
  { page: 'my-schedule', label: 'Dərs cədvəlim', description: 'Həftənin dərsləri: vaxt, fənn, taqım, otaq və mövzu.', icon: CalendarDays, group: 'teaching', slug: 'ders-cedvelim', testId: 'nav-my-schedule', roles: rolesOf('my-schedule') },
  { page: 'admission', label: 'Giriş balları', description: 'Kursantların imtahanaqədərki balları.', icon: ChartNoAxesCombined, group: 'teaching', slug: 'giris-ballari', testId: 'nav-admission', roles: rolesOf('admission') },
  { page: 'my-requests', label: 'Sorğularım', description: 'Göndərdiyiniz düzəliş və əvəzedici müəllim sorğuları və cavabları.', icon: Send, group: 'teaching', slug: 'sorgularim', testId: 'nav-my-requests', roles: rolesOf('my-requests') },
  { page: 'journals', label: 'Jurnallar', description: 'Taqımların jurnallarına baxış və dərslərin icmalı.', icon: BookOpenCheck, group: 'teaching', slug: 'jurnallar', testId: 'nav-journals', roles: rolesOf('journals') },
  { page: 'schedule', label: 'Dərs cədvəli', description: 'Günlər, taqımlar və müəllimlər üzrə dərslər; cədvəlin yüklənməsi.', icon: CalendarDays, group: 'teaching', slug: 'ders-cedveli', testId: 'nav-schedule', roles: rolesOf('schedule') },
  { page: 'teachers', label: 'Müəllimlər', description: 'Müəllimlərin dərsləri, qiymətləndirmələri və təhvil sorğuları.', icon: Presentation, group: 'teaching', slug: 'muellimler', testId: 'nav-teachers', roles: rolesOf('teachers') },

  { page: 'grades', label: 'Qiymətlər', description: 'Kursantların qiymətləri: kurs, taqım, fənn və dövr üzrə çıxarış.', icon: ClipboardCheck, group: 'results', slug: 'qiymetler', testId: 'nav-grades', roles: rolesOf('grades') },
  { page: 'attendance', label: 'Davamiyyət', description: 'Dərsə gəlməyənlər: kursantlar, taqımlar, fənlər və günlər üzrə.', icon: UserCheck, group: 'results', slug: 'davamiyyet', testId: 'nav-attendance', roles: rolesOf('attendance') },
  { page: 'free-work', label: 'Sərbəst işlər', description: 'Sərbəst işlərin nəticələri və təhvil verilməyən işlər.', icon: NotebookPen, group: 'results', slug: 'serbest-isler', testId: 'nav-free-work', roles: rolesOf('free-work') },
  { page: 'exams', label: 'İmtahanlar', description: 'Aralıq və semestr imtahanlarının balları, buraxılış və protokollar.', icon: ClipboardList, group: 'results', slug: 'imtahanlar', testId: 'nav-exams', roles: rolesOf('exams') },

  { page: 'weekly', label: 'Həftəlik məlumat', description: 'Həftənin qiymətləri ilə buraxılış: qeyri-kafi, kafi və əla kursantlar; Word sənədi.', icon: CalendarCheck2, group: 'results', slug: 'heftelik-melumat', testId: 'nav-weekly', roles: rolesOf('weekly') },

  { page: 'courses', label: 'Kurslar və taqımlar', description: 'Hər kursun və taqımın orta balı, davamiyyəti və risk qrupu.', icon: Layers, group: 'cadets', slug: 'kurslar', testId: 'nav-courses', roles: rolesOf('courses') },
  { page: 'student-search', label: 'Kursant axtarışı', description: 'Kursantları ad, soyad, vəsiqə nömrəsi, kurs və taqım üzrə tapın.', icon: Search, group: 'cadets', slug: 'kursantlar', testId: 'nav-student-search', roles: rolesOf('student-search') },
  { page: 'clubs', label: 'Dərnəklər', description: 'Dərnəklər və kurslar: qəbul şərtləri, yoxlanılan bilik və bacarıqlar, üzv kursantlar.', icon: UsersRound, group: 'cadets', slug: 'dernekler', testId: 'nav-clubs', roles: rolesOf('clubs') },
  { page: 'archive', label: 'Arxiv', description: 'Məzunlar bütün kursların qiymətləri ilə, silinmiş məlumatlar bərpa imkanı ilə.', icon: Archive, group: 'cadets', slug: 'arxiv', testId: 'nav-archive', roles: rolesOf('archive') },

  { page: 'alerts', label: 'Xəbərdarlıqlar', description: 'Diqqət tələb edən kursantlar və dərslər bir yerdə.', icon: TriangleAlert, group: 'oversight', slug: 'xeberdarliqlar', testId: 'nav-alerts', roles: rolesOf('alerts') },
  // The inspectors answer the teachers' requests; leadership is not shown them at all.
  { page: 'requests', label: 'Müəllim sorğuları', description: 'Müəllimlərin düzəliş və əvəzetmə sorğuları: cavab və tarixçə.', icon: Inbox, group: 'oversight', slug: 'sorgular', testId: 'nav-requests', roles: rolesOf('requests') },
  { page: 'audit', label: 'Əməliyyat jurnalı', description: 'Dəyişikliklərin tarixçəsi, istifadəçi fəaliyyəti və giriş hadisələri.', icon: History, group: 'oversight', slug: 'emeliyyat-jurnali', testId: 'nav-audit', roles: rolesOf('audit') },

  { page: 'reports', label: 'Hesabatlar', description: 'Jurnal hesabatı, kursant hesabatı və ümumi göstəricilər.', icon: FileChartColumn, group: 'system', slug: 'hesabatlar', testId: 'nav-reports', roles: rolesOf('reports') },
  { page: 'management', label: 'İdarəetmə', description: 'Kursantlar, giriş hesabları, kafedralar və fənlər.', icon: Settings, group: 'system', slug: 'idareetme', testId: 'nav-management', roles: rolesOf('management') },
  { page: 'system', label: 'Texniki panel', description: 'Saytın adı və gerbi, qiymət şkalası, vəzifələr və səlahiyyətlər, sessiyalar, elan və texniki iş, ehtiyat nüsxə: texniki administrator üçün.', icon: Wrench, group: 'system', slug: 'texniki-panel', testId: 'nav-system', roles: rolesOf('system'), systemOnly: true },
];

export const GROUP_ORDER: SectionGroup[] = ['home', 'teaching', 'results', 'cadets', 'oversight', 'system'];

export function sectionOf(page: Page) {
  return SECTIONS.find((section) => section.page === page) as Section;
}

// Sections still being built stay out of the menu and cannot be opened by address.
const PENDING = new Set<Page>([]);

// Whether the signed-in admin is a technical administrator (set by the app with the user).
let systemAccess = false;
export function setSystemAccess(on: boolean) {
  systemAccess = on;
}
// The signed-in account's rights (from the server with the user and each session check); null until
// known, then a role's own sections are open.
let accountRights: RightsMap | null = null;
export function setAccountRights(rights: RightsMap | null | undefined) {
  accountRights = rights && typeof rights === 'object' ? rights : null;
}
const allowedByRights = (section: Section) => {
  if (!accountRights || section.page === 'system') return true;
  if (section.page === 'management') return MANAGEMENT_RIGHTS.some((key) => hasRight(accountRights, key));
  return hasRight(accountRights, section.page);
};
/** The signed-in account's rights and whether it is a technical administrator, for forms that give rights. */
export const accountRightsNow = () => accountRights;
export const systemAccessNow = () => systemAccess;
/** Whether the account may change things in a section (or an İdarəetmə tab: 'management.accounts'). */
export function canEdit(key: string) {
  return !accountRights || hasRight(accountRights, key, 'edit');
}
/** Whether the account may open an İdarəetmə tab or another part named by its right. */
export function canView(key: string) {
  return !accountRights || hasRight(accountRights, key, 'view');
}
const reachable = (section: Section) => !PENDING.has(section.page) && (!section.systemOnly || systemAccess) && allowedByRights(section);

export function sectionsFor(role: Role | undefined) {
  return role ? SECTIONS.filter((section) => section.roles.includes(role) && reachable(section)) : [];
}

export function canOpen(role: Role | undefined, page: Page) {
  return Boolean(role) && sectionOf(page).roles.includes(role as Role) && reachable(sectionOf(page));
}

// The journal for a teacher, the home page for the others; the first section left when that one is closed.
export function defaultPage(role: Role | undefined): Page {
  const home: Page = role === 'teacher' ? 'journal' : 'dashboard';
  return canOpen(role, home) ? home : sectionsFor(role)[0]?.page ?? home;
}

// "#/qiymetler" → 'grades'; anything else (no hash, another address) → null.
export function pageFromHash(hash: string): Page | null {
  if (!hash.startsWith('#/')) return null;
  const slug = decodeURIComponent(hash.slice(2).split(/[/?]/)[0] || '');
  return SECTIONS.find((section) => section.slug === slug)?.page ?? null;
}

export function hashOf(page: Page) {
  return `#/${sectionOf(page).slug}`;
}
