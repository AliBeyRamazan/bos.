import { apiJson, apiRequest } from '@/app/lib/api';
import type { RightsMap } from '@backend/services/accessRights';
import type { Personnel } from '@backend/services/personnel';

export interface AdminTeacher {
  id: string;
  username: string;
  name: string;
  surname: string;
  // A technical administrator (Texniki panel).
  systemAdmin?: boolean;
  title: string;
  rank?: string;
  academicDegree?: string;
  kafedra: string;
  phone?: string;
  email?: string;
  isAdmin?: boolean;
  isInspector?: boolean;
  role?: 'admin' | 'teacher' | 'inspector';
  assignedCourses?: Array<{ course: number; team: number }>;
  assignedSubjectIds?: string[];
  // Rights of its own (Səlahiyyətlər); absent: its position's, or the whole role's.
  rights?: RightsMap;
  // false: deactivated (cannot sign in; the account and its history stay).
  isActive?: boolean;
  // The day of the last sign-in (the first sign-in of that day), absent when never signed in.
  lastLoginAt?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface AdminKafedra {
  id: string;
  name: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface AdminSubject {
  id: string;
  name: string;
  kafedra: string;
  code: string;
  // The MTP's hours in each course the subject is taught in.
  plan?: Array<{ course: number; total: number; lecture: number; seminar: number; practice: number; kollokvium: number }>;
  createdAt?: string;
  updatedAt?: string;
}

export function fetchAdminTeachers() {
  return apiJson<AdminTeacher[]>('/admin/teachers');
}

export function createAdminTeacher(payload: {
  username: string;
  password: string;
  name: string;
  surname: string;
  title: string;
  rank?: string;
  academicDegree?: string;
  kafedra: string;
  phone?: string;
  email?: string;
  isAdmin?: boolean;
  role?: 'admin' | 'teacher' | 'inspector';
  assignedCourses?: Array<{ course: number; team: number }>;
  assignedSubjectIds?: string[];
  rights?: RightsMap | null;
}) {
  return apiJson<AdminTeacher>('/admin/teachers', { method: 'POST', json: payload });
}

// Any of an account's fields at once (the account card saves its sections with it).
export function updateAdminTeacher(teacherId: string, payload: Partial<{
  username: string; password: string; name: string; surname: string; title: string; rank: string; academicDegree: string;
  kafedra: string; phone: string; email: string | null; role: 'admin' | 'teacher' | 'inspector'; assignedCourses: Array<{ course: number; team: number }>;
  rights: RightsMap | null;
}>) {
  return apiJson<AdminTeacher>(`/admin/teachers/${teacherId}`, { method: 'PUT', json: payload });
}

// The ranks and positions the account forms choose from (kept in the Texniki panel).
export function fetchPersonnel() {
  return apiJson<Personnel>('/admin/personnel');
}

// Every open session of the account ends at once.
export async function endAdminTeacherSessions(teacherId: string) {
  await apiRequest(`/admin/teachers/${teacherId}/sessions/end`, { method: 'POST' });
}

export type AccountImportRow = {
  username: string; password: string; name: string; surname: string; title?: string; rank?: string; academicDegree?: string;
  kafedra?: string; email?: string; phone?: string; role?: 'admin' | 'teacher' | 'inspector'; assignedCourses?: Array<{ course: number; team: number }>;
};
export type AccountImportCheck = { index: number; errors: string[]; newKafedra?: string };

// The server's check of a file of accounts, row by row; nothing is written.
export async function checkAccountsImport(rows: AccountImportRow[], createKafedras: boolean) {
  return (await apiJson<{ rows: AccountImportCheck[] }>('/admin/teachers/import/check', { method: 'POST', json: { rows, createKafedras } })).rows;
}

// Every row or none: a row the server refuses refuses the import.
export function importAccounts(rows: AccountImportRow[], createKafedras: boolean) {
  return apiJson<{ created: number; kafedrasCreated: string[] }>('/admin/teachers/import', { method: 'POST', json: { rows, createKafedras } });
}

// Kafedras, subjects and platoons from the electronic timetable: the server adds only what is missing.
export type CatalogImportBody = { kafedras: string[]; subjects: Array<{ name: string; kafedra: string }>; teams: Array<{ course: number; team: number }> };
export type CatalogImportPlan = {
  problems: string[];
  kafedras: Array<{ name: string; exists: boolean }>;
  subjects: Array<{ name: string; kafedra: string; exists?: string }>;
  teams: Array<{ course: number; team: number; exists: boolean; removed?: boolean }>;
};

export function checkCatalogImport(body: CatalogImportBody) {
  return apiJson<CatalogImportPlan>('/admin/catalog/import/check', { method: 'POST', json: body });
}

export function importCatalog(body: CatalogImportBody) {
  return apiJson<{ kafedras: string[]; subjects: number; teams: number }>('/admin/catalog/import', { method: 'POST', json: body });
}

// Deactivates or restores an account: it cannot sign in while deactivated, nothing is deleted.
export async function setAdminTeacherActive(teacherId: string, active: boolean) {
  await apiRequest(`/admin/teachers/${teacherId}/${active ? 'reactivate' : 'deactivate'}`, { method: 'POST' });
}

export async function deleteAdminTeacher(teacherId: string) {
  await apiRequest(`/admin/teachers/${teacherId}`, { method: 'DELETE' });
}

export function fetchAdminKafedras() {
  return apiJson<AdminKafedra[]>('/admin/kafedras');
}

export function createAdminKafedra(payload: { name: string }) {
  return apiJson<AdminKafedra>('/admin/kafedras', { method: 'POST', json: payload });
}

// A new name for a kafedra: its subjects, accounts and lessons take it too.
export function updateAdminKafedra(id: string, payload: { name: string }) {
  return apiJson<AdminKafedra>(`/admin/kafedras/${id}`, { method: 'PUT', json: payload });
}

export async function deleteAdminKafedra(id: string) {
  await apiRequest(`/admin/kafedras/${id}`, { method: 'DELETE' });
}

export function fetchAdminSubjects() {
  return apiJson<AdminSubject[]>('/admin/subjects');
}

export function createAdminSubject(payload: { name: string; kafedra: string; code: string }) {
  return apiJson<AdminSubject>('/admin/subjects', { method: 'POST', json: payload });
}

// A subject renamed or moved to another kafedra (the server takes all three fields).
export function updateAdminSubject(id: string, payload: { name: string; kafedra: string; code: string }) {
  return apiJson<AdminSubject>(`/admin/subjects/${id}`, { method: 'PUT', json: payload });
}

export type SubjectPlanRow = NonNullable<AdminSubject['plan']>[number];

// A subject's MTP hours per course, as leadership sets them (the total is never below its parts).
export async function updateAdminSubjectPlan(id: string, plan: SubjectPlanRow[]) {
  return (await apiJson<{ plan: SubjectPlanRow[] }>(`/admin/subjects/${id}/plan`, { method: 'PUT', json: { plan } })).plan;
}

export async function deleteAdminSubject(id: string) {
  await apiRequest(`/admin/subjects/${id}`, { method: 'DELETE' });
}

