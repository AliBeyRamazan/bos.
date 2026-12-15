// Kafedra-scoped journal oversight, IDOR guards, and department lesson approval service.
import { randomUUID } from 'crypto';
import type { Request, Response } from 'express';
import { getDatabase, updateDatabase } from '../database/init.js';
import type { Database } from '../database/state.js';
import {
  asRecords,
  sanitizeCategoryRecord,
  type ProjectionRecord,
} from '../security/dataClassification.js';
import {
  authorizeDepartmentScope,
  resolveRoleTokenId,
  type RoleTokenId,
} from '../security/accessControl.js';
import {
  DEFAULT_PAGE_SIZE,
  MAX_V1_PAGE_SIZE,
  paginateRows,
  type PaginationMeta,
} from '../utils/pagination.js';
import { subjectKey } from '../utils/subjectKey.js';

export interface DepartmentActor {
  readonly id?: string;
  readonly roleTokenId?: RoleTokenId | null;
  readonly departmentId?: string | null;
}

export type DepartmentScopeCheck =
  | { readonly ok: true; readonly department: string | null; readonly isDirector: boolean; readonly roleTokenId: RoleTokenId }
  | { readonly ok: false; readonly status: 403; readonly error: string };

export type DepartmentApprovalCheck =
  | { readonly ok: true; readonly subject: ProjectionRecord; readonly kafedra: string; readonly roleTokenId: RoleTokenId }
  | { readonly ok: false; readonly status: 403 | 404; readonly error: string };

export type DepartmentJournalProjection =
  | {
      readonly ok: true;
      readonly categoryId: 'JOURNAL';
      readonly department: string;
      readonly subjects: string[];
      readonly grades: ProjectionRecord[];
      readonly attendance: ProjectionRecord[];
      readonly pagination: PaginationMeta;
    }
  | { readonly ok: false; readonly status: 403; readonly error: string };

export interface DepartmentJournalApproval {
  readonly id: string;
  readonly approvedById: string;
  readonly approvedByRole: RoleTokenId;
  readonly kafedra: string;
  readonly subject: string;
  readonly date: string;
  readonly course: number;
  readonly team: number;
  readonly note: string;
  readonly approvedAt: string;
}

// Directors may access any kafedra; senior teachers are restricted to their own live kafedra.
export function guardDepartmentScope(
  db: Database,
  actor: DepartmentActor | null | undefined,
  requestedKafedra?: unknown
): DepartmentScopeCheck {
  const liveTeacher = actor?.id ? db.teachers?.[actor.id] : undefined;
  const roleTokenId = actor?.roleTokenId ?? resolveRoleTokenId(db, liveTeacher);
  const kafedra = String((liveTeacher ? liveTeacher.kafedra : actor?.departmentId) ?? '').trim() || null;
  return authorizeDepartmentScope(roleTokenId ? { roleTokenId, kafedra } : null, requestedKafedra);
}

export function guardDepartmentSubjectApproval(
  db: Database,
  actor: DepartmentActor | null | undefined,
  subjectName: unknown
): DepartmentApprovalCheck {
  const matchedSubject = asRecords(db.subjects).find((s) => subjectKey(s.name) === subjectKey(subjectName));
  if (!matchedSubject) {
    return { ok: false, status: 404, error: 'Fənn tapılmadı' };
  }
  const subjectKafedra = String(matchedSubject.kafedra || '').trim();
  const scope = guardDepartmentScope(db, actor, subjectKafedra);
  if (!scope.ok) {
    return {
      ok: false,
      status: 403,
      error: scope.error === 'Yalnız öz kafedranızın jurnal məlumatlarına baxa bilərsiniz'
        ? 'Yalnız öz kafedranızın fənlərini təsdiqləyə bilərsiniz'
        : scope.error,
    };
  }
  if (!scope.isDirector && (!subjectKafedra || subjectKafedra.toLowerCase() !== String(scope.department || '').toLowerCase())) {
    return {
      ok: false,
      status: 403,
      error: 'Yalnız öz kafedranızın fənlərini təsdiqləyə bilərsiniz',
    };
  }
  return {
    ok: true,
    subject: matchedSubject,
    kafedra: subjectKafedra,
    roleTokenId: scope.roleTokenId,
  };
}

export function projectDepartmentJournal(
  db: Database,
  actor: DepartmentActor | null | undefined,
  query?: Record<string, unknown>
): DepartmentJournalProjection {
  const scope = guardDepartmentScope(db, actor, query?.kafedra);
  if (!scope.ok) return scope;

  const targetKafedra = scope.department;
  const departmentSubjects = asRecords(db.subjects).filter(
    (s) => !targetKafedra || String(s.kafedra || '').trim().toLowerCase() === targetKafedra.toLowerCase()
  );
  const allowedSubjectKeys = new Set(departmentSubjects.map((s) => subjectKey(s.name)));
  const matchesDepartment = (record: ProjectionRecord) =>
    !targetKafedra || allowedSubjectKeys.has(subjectKey(record.subject));

  const grades = asRecords(db.grades)
    .filter(matchesDepartment)
    .map((g) => sanitizeCategoryRecord('GRADES', g, { allowListOnly: true }));
  const attendance = asRecords(db.attendance)
    .filter(matchesDepartment)
    .map((a) => sanitizeCategoryRecord('ATTENDANCE', a, { allowListOnly: true }));

  const pagedGrades = paginateRows(grades, query, {
    enforceDefault: true,
    defaultLimit: DEFAULT_PAGE_SIZE,
    maxLimit: MAX_V1_PAGE_SIZE,
  });

  return {
    ok: true,
    categoryId: 'JOURNAL',
    department: targetKafedra || 'ALL',
    subjects: departmentSubjects.map((s) => String(s.name || '')),
    grades: pagedGrades.records,
    attendance: attendance.slice(0, MAX_V1_PAGE_SIZE),
    pagination: pagedGrades.pagination,
  };
}

export async function approveDepartmentJournal(req: Request, res: Response) {
  const db = getDatabase();
  const { subject, date, course, team, note } = req.body as {
    subject: string;
    date: string;
    course: number;
    team: number;
    note?: string;
  };
  const check = guardDepartmentSubjectApproval(db, req.principal ?? req.teacher, subject);
  if (!check.ok) {
    return res.status(check.status).json({ error: check.error });
  }

  const approval: DepartmentJournalApproval = {
    id: randomUUID(),
    approvedById: req.teacher!.id,
    approvedByRole: check.roleTokenId,
    kafedra: check.kafedra,
    subject: String(check.subject.name || subject),
    date,
    course,
    team,
    note: note ? String(note).trim() : '',
    approvedAt: new Date().toISOString(),
  };

  await updateDatabase((draft) => {
    draft.departmentApprovals = Array.isArray(draft.departmentApprovals) ? draft.departmentApprovals : [];
    draft.departmentApprovals.push(approval);
  });

  return res.status(200).json({ categoryId: 'JOURNAL', approved: true, approval });
}
