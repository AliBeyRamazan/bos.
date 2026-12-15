import { apiJson } from '@/app/lib/api';

export interface AuditEntry {
  id: string;
  at: string;
  actorId: string | null;
  actorUsername: string;
  actorName: string;
  actorRole: 'admin' | 'inspector' | 'teacher' | null;
  category: string;
  action: string;
  target: string;
  method: string;
  path: string;
  status: number;
  changes: Array<{ field: string; before: string; after: string }>;
  details: Array<{ label: string; value: string }>;
}

export interface AuditResponse {
  total: number;
  summary: { successful: number; failed: number; actors: number; changes: number };
  entries: AuditEntry[];
  actors: Array<{ id: string; name: string }>;
  categories: string[];
  // The whole selection, not only the page: events per day, per section and the busiest users.
  byDay?: Array<{ day: string; done: number; failed: number }>;
  byCategory?: Array<{ name: string; count: number }>;
  topActors?: Array<{ id: string; name: string; role: 'admin' | 'inspector' | 'teacher' | null; count: number }>;
}

export type AuditQuery = { before?: string; from?: string; to?: string; actor?: string; category?: string; q?: string; limit?: number; offset?: number };

export function fetchAuditLog(params: AuditQuery = {}, signal?: AbortSignal) {
  return apiJson<AuditResponse>('/audit', {
    query: params,
    signal,
    fallback: 'Əməliyyat jurnalı yüklənmədi',
  });
}
