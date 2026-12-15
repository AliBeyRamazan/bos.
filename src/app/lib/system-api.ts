// The server's own state for administrators: the nightly backup and the weekly restore check.
import type { Personnel, Position } from '@backend/services/personnel';
import { apiFetch, apiJson, buildApiUrl, getAuthHeaders } from '@/app/lib/api';
import { setPersonnel } from '@/app/lib/session-store';

export type BackupProblem = { level: 'danger' | 'warning'; text: string };
export type BackupStatus = {
  configured: boolean;
  // The demo mode keeps its data in the browser: it has no backups to report.
  demo?: boolean;
  lastBackupAt: string | null;
  lastRestoreCheckAt: string | null;
  problems: BackupProblem[];
};

export function fetchBackupStatus(): Promise<BackupStatus> {
  return apiJson<BackupStatus>('/health/backup', { fallback: 'Ehtiyat nüsxənin vəziyyəti yüklənmədi' });
}

export type DatabaseHealth = { ok: boolean; database: string; version?: string; name?: string; size?: string; error?: string };

export async function fetchDatabaseHealth(): Promise<DatabaseHealth> {
  const response = await apiFetch(buildApiUrl('/health/db'), { headers: getAuthHeaders(false) });
  return response.json();
}

export type AdminOverview = {
  online: Array<{ id: string; name: string; username: string; role: 'admin' | 'inspector' | 'teacher'; lastActive: string }>;
  failedLogins: Array<{ at: string; login: string; account: string | null }>;
  failedLast24h: number;
  security: Array<{ at: string; action: string; target: string }>;
};

export function fetchAdminOverview(): Promise<AdminOverview> {
  return apiJson<AdminOverview>('/admin/overview', { fallback: 'Ümumi baxış yüklənmədi' });
}

export type ServerInfo = {
  sessions: { tokenLifetime: string; idleMinutes: { admin: number; inspector: number; teacher: number } };
  backups: { configured: boolean; copy: boolean; keepDays: number; keepMonths: number };
  ai: { configured: boolean };
};

// The server's own settings as the technical panel shows them (no secrets).
export function fetchServerInfo(): Promise<ServerInfo> {
  return apiJson<ServerInfo>('/system/server-info', { fallback: 'Serverin tənzimləmələri yüklənmədi' });
}

// The technical panel's actions (technical administrators only).
export type SystemInfo = {
  version: string | null;
  node: string | null;
  uptimeSeconds: number | null;
  memoryMb: number | null;
  records: Record<'accounts' | 'cadets' | 'graduates' | 'grades' | 'attendance' | 'lessons' | 'auditEntries', number>;
};

export const fetchSystemInfo = () => apiJson<SystemInfo>('/system/info', { fallback: 'Sistemin vəziyyəti yüklənmədi' });
export const takeBackupNow = () => apiJson<{ ok: boolean; file?: string }>('/system/backup', { method: 'POST', fallback: 'Ehtiyat nüsxə alınmadı' });
export const clearReportCaches = () => apiJson<{ ok: boolean }>('/system/cache/clear', { method: 'POST', fallback: 'Yaddaş təmizlənmədi' });
export const fetchConfiguration = () => apiJson<Record<string, unknown>>('/system/export', { fallback: 'Konfiqurasiya alınmadı' });
export const setSystemAdmin = (id: string, systemAdmin: boolean) =>
  apiJson<{ id: string; systemAdmin: boolean }>(`/system/admins/${encodeURIComponent(id)}`, { method: 'PUT', json: { systemAdmin }, fallback: 'İcazə dəyişmədi' });

// Vəzifələr və rütbələr: the lists with how many accounts hold each position.
export type PersonnelState = Personnel & { holders: Record<string, number>; ownRights: number };
export const fetchSystemPersonnel = () => apiJson<PersonnelState>('/system/personnel', { fallback: 'Vəzifələr yüklənmədi' });
export const saveSystemPersonnel = async (personnel: { ranks: string[]; positions: Array<Position & { was?: string }> }) => {
  const saved = await apiJson<PersonnelState>('/system/personnel', { method: 'PUT', json: personnel, fallback: 'Vəzifələr saxlanılmadı' });
  setPersonnel(saved);
  return saved;
};
export const endAllSessions = () => apiJson<{ ended: number }>('/system/sessions/end-all', { method: 'POST', fallback: 'Sessiyalar bağlanmadı' });

// The leadership accounts and which of them are technical administrators.
export type SystemAdmin = { id: string; username: string; name: string; surname: string; title: string; isActive: boolean; systemAdmin: boolean };
export const fetchSystemAdmins = () => apiJson<SystemAdmin[]>('/system/admins', { fallback: 'Texniki administratorlar yüklənmədi' });
