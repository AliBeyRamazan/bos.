import { apiJson } from '@/app/lib/api';

// Deleted cadets, teams, subjects and kafedras: kept with their grades and attendance, restorable.
export type DeletedArchiveKind = 'student' | 'students' | 'team' | 'subject' | 'kafedra';

export interface DeletedArchiveEntry {
  id: string;
  kind: DeletedArchiveKind;
  title: string;
  deletedAt: string;
  deletedByName?: string | null;
  courses: number[];
  teamKeys: string[];
  counts: { students: number; grades: number; attendance: number; notes: number; schedule: number; subjects: number };
  studentNames: string[];
  subjectNames: string[];
  kafedraName: string | null;
  team: { course: number; team: number } | null;
}

export interface DeletedArchiveDetail extends DeletedArchiveEntry {
  data: {
    students?: Array<Record<string, any>>;
    grades?: Array<Record<string, any>>;
    attendance?: Array<Record<string, any>>;
    schedule?: Array<Record<string, any>>;
    subjects?: Array<Record<string, any>>;
    kafedra?: Record<string, any>;
  };
}

export async function fetchDeletedArchive(params: { kind?: DeletedArchiveKind | ''; q?: string } = {}) {
  const rows = await apiJson<DeletedArchiveEntry[]>('/archive/deleted', { query: params });
  return Array.isArray(rows) ? rows : [];
}

export function fetchDeletedArchiveEntry(id: string) {
  return apiJson<DeletedArchiveDetail>(`/archive/deleted/${encodeURIComponent(id)}`);
}

export function restoreDeletedArchiveEntry(id: string) {
  return apiJson<{ success: boolean }>(`/archive/deleted/${encodeURIComponent(id)}/restore`, { method: 'POST' });
}
