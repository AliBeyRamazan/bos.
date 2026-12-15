// Kafedras, subjects and platoons from the electronic timetable (POST /admin/catalog/import and
// /import/check). The browser reads the timetable's backup file (src/app/lib/import/timetable-setup.ts)
// and sends what it found; here only what is missing is added: a kafedra, subject or platoon the
// journal already has is left as it is (never renamed, moved or removed), so the same file can be
// sent again after the timetable changes. /check answers what would be added; the import writes all
// of it or nothing.
import type { Request, Response } from 'express';
import { randomUUID } from 'crypto';
import { getDatabase, updateDatabase, type Database } from '../database/init.js';
import { normalizeText } from '../utils/string.js';
import { catalogKey, forgetDeletedSubjectKeys } from './catalog.js';
import { getLifecycleConfig } from './students.js';
import { resolvePrincipal } from '../security/accessControl.js';

const MAX_KAFEDRAS = 100;
const MAX_SUBJECTS = 500;
const MAX_TEAMS = 400;

type Plan = {
  // (Not `errors`: an answer with that key is an error answer, middleware/errorResponse.ts.)
  problems: string[];
  kafedras: Array<{ name: string; exists: boolean }>;
  // `exists` names the kafedra the journal keeps the subject in (it stays there).
  subjects: Array<{ name: string; kafedra: string; exists?: string }>;
  // A platoon leadership removed is not brought back (`removed`).
  teams: Array<{ course: number; team: number; exists: boolean; removed?: boolean }>;
};

const text = (value: unknown) => normalizeText(String(value ?? ''));

// A subject's code: the first letters of its words ("Hüquq nəzəriyyəsi" → "HN", "… [İT]" → "…-İT"),
// numbered when taken.
function subjectCode(name: string, taken: Set<string>) {
  const it = /\[İT\]\s*$/i.test(name);
  const words = name.replace(/\[İT\]\s*$/i, '').split(/[\s-]+/).filter((word) => /\p{L}/u.test(word));
  const base = `${words.map((word) => word.match(/\p{L}/u)![0].toLocaleUpperCase('az')).join('').slice(0, 8) || 'F'}${it ? '-İT' : ''}`;
  let code = base;
  for (let number = 2; taken.has(catalogKey(code)); number += 1) code = `${base}${number}`;
  taken.add(catalogKey(code));
  return code;
}

function plan(db: Database, body: any): Plan {
  const problems: string[] = [];
  const kafedrasIn: unknown[] = Array.isArray(body?.kafedras) ? body.kafedras : [];
  const subjectsIn: any[] = Array.isArray(body?.subjects) ? body.subjects : [];
  const teamsIn: any[] = Array.isArray(body?.teams) ? body.teams : [];
  if (kafedrasIn.length > MAX_KAFEDRAS) problems.push(`Bir dəfəyə ən çox ${MAX_KAFEDRAS} kafedra`);
  if (subjectsIn.length > MAX_SUBJECTS) problems.push(`Bir dəfəyə ən çox ${MAX_SUBJECTS} fənn`);
  if (teamsIn.length > MAX_TEAMS) problems.push(`Bir dəfəyə ən çox ${MAX_TEAMS} taqım`);
  if (problems.length) return { problems, kafedras: [], subjects: [], teams: [] };

  const existingKafedras = new Map((db.kafedras || []).map((item: any) => [catalogKey(item.name), String(item.name)]));
  const kafedras: Plan['kafedras'] = [];
  const named = new Map<string, string>();
  for (const raw of kafedrasIn) {
    const name = text(raw);
    if (name.length < 2 || name.length > 100) {
      problems.push(`Kafedranın adı 2–100 simvol olmalıdır: «${name}»`);
      continue;
    }
    if (named.has(catalogKey(name))) continue;
    const existing = existingKafedras.get(catalogKey(name));
    named.set(catalogKey(name), existing || name);
    kafedras.push({ name: existing || name, exists: Boolean(existing) });
  }

  const existingSubjects = new Map((db.subjects || []).map((item: any) => [catalogKey(item.name), item]));
  const subjects: Plan['subjects'] = [];
  const seenSubjects = new Set<string>();
  for (const raw of subjectsIn) {
    const name = text(raw?.name);
    const written = text(raw?.kafedra);
    if (name.length < 2 || name.length > 200) {
      problems.push(`Fənnin adı 2–200 simvol olmalıdır: «${name}»`);
      continue;
    }
    if (seenSubjects.has(catalogKey(name))) continue;
    seenSubjects.add(catalogKey(name));
    const existing = existingSubjects.get(catalogKey(name));
    if (existing) {
      subjects.push({ name: String(existing.name), kafedra: String(existing.kafedra || ''), exists: String(existing.kafedra || '') });
      continue;
    }
    const kafedra = named.get(catalogKey(written)) || existingKafedras.get(catalogKey(written));
    if (!kafedra) {
      problems.push(`${name}: kafedra tapılmadı (${written || 'göstərilməyib'})`);
      continue;
    }
    subjects.push({ name, kafedra });
  }

  const config = getLifecycleConfig(db.courseLifecycle);
  const teams: Plan['teams'] = [];
  const seenTeams = new Set<string>();
  for (const raw of teamsIn) {
    const course = Number(raw?.course);
    const team = Number(raw?.team);
    if (!Number.isInteger(course) || course < 1 || course > config.maxCourse) {
      problems.push(`Kurs 1-${config.maxCourse} aralığında olmalıdır: ${raw?.course}`);
      continue;
    }
    if (!Number.isInteger(team) || team < 1 || team > 50) {
      problems.push(`${course}-ci kurs: taqım 1–50 aralığında olmalıdır (${raw?.team})`);
      continue;
    }
    const key = `${course}|${team}`;
    if (seenTeams.has(key)) continue;
    seenTeams.add(key);
    const exists = (config.teamsByCourse?.[String(course)] || []).includes(team);
    const removed = !exists && (config.removedTeamsByCourse?.[String(course)] || []).includes(team);
    teams.push({ course, team, exists, ...(removed ? { removed } : {}) });
  }
  teams.sort((a, b) => a.course - b.course || a.team - b.team);
  return { problems, kafedras, subjects, teams };
}

class ImportConflict extends Error {}

export async function importCatalog(req: Request, res: Response, checkOnly = false) {
  try {
    const db = getDatabase();
    const found = plan(db, req.body);
    const newTeams = found.teams.filter((item) => !item.exists && !item.removed);
    const principal = req.principal ?? resolvePrincipal(db, req.teacher?.id);
    if (newTeams.length && !principal?.hasRight('management.students', 'edit')) {
      return res.status(403).json({ error: 'Taqım əlavə etmək üçün «Kursantlar və taqımlar» səlahiyyətiniz yoxdur' });
    }
    if (checkOnly) return res.json(found);
    if (found.problems.length) return res.status(400).json({ error: { message: found.problems[0], details: found.problems } });
    const added = {
      kafedras: found.kafedras.filter((item) => !item.exists).map((item) => item.name),
      subjects: found.subjects.filter((item) => !item.exists).length,
      teams: newTeams.length,
    };
    if (!added.kafedras.length && !added.subjects && !added.teams) return res.json(added);

    const now = new Date().toISOString();
    await updateDatabase((draft) => {
      // Checked again under the write: nothing is changed before this, so a conflict leaves the
      // state as it was.
      const again = plan(draft, req.body);
      if (again.problems.length || JSON.stringify(again) !== JSON.stringify(found)) throw new ImportConflict();
      draft.kafedras = Array.isArray(draft.kafedras) ? draft.kafedras : [];
      for (const name of added.kafedras) draft.kafedras.push({ id: randomUUID(), name, createdAt: now, updatedAt: now });
      draft.subjects = Array.isArray(draft.subjects) ? draft.subjects : [];
      const codes = new Set(draft.subjects.map((item: any) => catalogKey(item.code)).filter(Boolean));
      for (const item of found.subjects.filter((subject) => !subject.exists)) {
        const subject = { id: randomUUID(), name: item.name, kafedra: item.kafedra, code: subjectCode(item.name, codes), createdAt: now, updatedAt: now };
        forgetDeletedSubjectKeys(draft, subject);
        draft.subjects.push(subject);
      }
      const config = getLifecycleConfig(draft.courseLifecycle);
      const teamsByCourse = { ...(config.teamsByCourse || {}) };
      for (const { course, team } of newTeams) {
        const key = String(course);
        teamsByCourse[key] = [...new Set([...(teamsByCourse[key] || []), team])].sort((a, b) => a - b);
      }
      draft.courseLifecycle = { ...(draft.courseLifecycle || {}), teamsByCourse };
    });
    return res.status(201).json(added);
  } catch (error) {
    if (error instanceof ImportConflict) return res.status(409).json({ error: 'Kataloq bu arada dəyişib. Faylı yenidən yoxlayın.' });
    console.error('Import catalog error:', error);
    return res.status(500).json({ error: 'Kafedra və fənlər əlavə edilmədi' });
  }
}
