import { touchRecord, type Database } from '../database/init.js';

export function catalogKey(value: unknown) {
  return String(value || '').trim().toLowerCase();
}

function subjectDeletionKeys(subject: any) {
  return [subject?.id, subject?.name, subject?.code]
    .map(catalogKey)
    .filter(Boolean);
}

// Deleted subjects are remembered so the legacy relational tables cannot bring them back on restart.
export function rememberDeletedSubjectKeys(db: Database, subjects: any[]) {
  const existing = new Set((db.deletedSubjectKeys || []).map(catalogKey).filter(Boolean));
  for (const subject of subjects) {
    for (const key of subjectDeletionKeys(subject)) {
      existing.add(key);
    }
  }
  db.deletedSubjectKeys = Array.from(existing);
}

export function forgetDeletedSubjectKeys(db: Database, subject: any) {
  const keys = new Set(subjectDeletionKeys(subject));
  db.deletedSubjectKeys = (db.deletedSubjectKeys || [])
    .map(catalogKey)
    .filter((key) => key && !keys.has(key));
}

// Every place a subject is referenced by its name (or code): lessons, grades, attendance, teacher
// requests, graduates' academic records and snapshots in the deleted-data archive.
export function renameSubjectEverywhere(db: Database, oldValues: string[], nextName: string) {
  const values = new Set(oldValues.map((value) => String(value || '')).filter(Boolean));
  if (values.size === 0) return;
  const rename = (record: any) => {
    if (!record || !values.has(String(record.subject || ''))) return false;
    record.subject = nextName;
    return true;
  };
  (db.schedule || []).forEach(rename);
  // Grades and attendance are stored row by row: the rows renamed here have to be reported.
  (db.grades || []).forEach((record: any) => rename(record) && touchRecord(db, 'grades', record));
  (db.attendance || []).forEach((record: any) => rename(record) && touchRecord(db, 'attendance', record));
  (db.requests || []).forEach(rename);
  for (const student of db.archivedStudents || []) {
    (student?.academicArchive?.grades || []).forEach(rename);
    (student?.academicArchive?.attendance || []).forEach(rename);
    (student?.grades || []).forEach(rename);
    (student?.attendance || []).forEach(rename);
  }
  for (const entry of db.deletedArchive || []) {
    const data = entry?.data || {};
    (data.grades || []).forEach(rename);
    (data.attendance || []).forEach(rename);
    (data.schedule || []).forEach(rename);
  }
}

// Same for a kafedra name: subjects, teachers, cadets (active, graduated and archived snapshots).
export function renameKafedraEverywhere(db: Database, oldName: string, nextName: string) {
  const rename = (record: any) => {
    if (record && record.kafedra === oldName) record.kafedra = nextName;
  };
  (db.subjects || []).forEach(rename);
  Object.values(db.teachers || {}).forEach(rename);
  (db.students || []).forEach(rename);
  (db.archivedStudents || []).forEach(rename);
  for (const entry of db.deletedArchive || []) {
    const data = entry?.data || {};
    (data.students || []).forEach(rename);
    (data.subjects || []).forEach(rename);
    if (data.kafedra?.name === oldName) data.kafedra.name = nextName;
  }
}
