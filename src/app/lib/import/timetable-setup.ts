// The electronic timetable's backup file (cedvel-ehtiyat-nusxesi.json) read as the academy's starting
// catalog: its departments become kafedras, its subjects are placed in the kafedra that teaches them,
// its groups become the courses' platoons, and its staff list (with vəzifə, rütbə and elmi dərəcə)
// becomes the list of teacher accounts to make. The timetable has no passport IDs: the staff list
// goes out as an Excel sheet to fill in and comes back through "Hesabları fayldan idxal et".
//
// A teacher's lessons reach the account by the name the timetable's lessons write ("Ad Soyad"), so
// the account takes its name and surname from there; the staff profile adds the patronymic.

type AnyRecord = Record<string, any>;

export type SetupSubject = { name: string; kafedra: string; note: string };
export type SetupStaff = {
  surname: string;
  name: string;
  patronymic: string;
  kafedra: string;
  title: string;
  rank: string;
  academicDegree: string;
  subjects: string[];
  note: string;
};
export type TimetableSetup = {
  kafedras: string[];
  subjects: SetupSubject[];
  teams: Array<{ course: number; team: number }>;
  staff: SetupStaff[];
};

export class SetupFileError extends Error {}

const clean = (value: unknown) => String(value ?? '').replace(/\s+/g, ' ').trim();
const upperFirst = (value: string) => (value ? value.charAt(0).toLocaleUpperCase('az') + value.slice(1) : value);
// "Dil hazırlığı" → "Dil hazırlığı kafedrası", as the academy's staff lists write it.
export const kafedraName = (department: string) => (/kafedra/i.test(department) ? department : `${department} kafedrası`);

export function readTimetableSetup(raw: unknown): TimetableSetup {
  const state = raw && typeof raw === 'object' ? (raw as AnyRecord) : null;
  const motor = state?.generatorData?.motorData || {};
  if (!state || !Array.isArray(state.subjects) || !Array.isArray(state.departments) || !state.generatorData) {
    throw new SetupFileError('Bu fayl elektron cədvəlin ehtiyat nüsxəsi deyil (cedvel-ehtiyat-nusxesi.json gözlənilir)');
  }
  const people: AnyRecord[] = (Array.isArray(state.teachers) && state.teachers.length ? state.teachers : Array.isArray(state.generatorData?.generation?.teacherConfigSnapshot) ? state.generatorData.generation.teacherConfigSnapshot : [])
    .filter((teacher: AnyRecord) => teacher && !teacher.is_mock && clean(teacher.name));

  // Departments and the subjects they list.
  const departments = (state.departments as AnyRecord[])
    .map((department) => ({ name: clean(department?.name), subjects: (Array.isArray(department?.subjects) ? department.subjects : []).map(clean).filter(Boolean) as string[] }))
    .filter((department) => department.name);
  const departmentOf = (teacher: AnyRecord) => clean(teacher.department);
  const subjectsOf = (teacher: AnyRecord): string[] => (Array.isArray(teacher.subjects) ? teacher.subjects : []).map(clean).filter(Boolean);
  // How many of a department's teachers teach the subject.
  const teaching = (department: string, subject: string) => people.filter((teacher) => departmentOf(teacher) === department && subjectsOf(teacher).includes(subject)).length;
  const mostTeaching = (candidates: string[], subject: string) => candidates
    .map((department, index) => ({ department, count: teaching(department, subject), index }))
    .sort((a, b) => b.count - a.count || a.index - b.index)[0];

  const subjectNames = [...new Set((state.subjects as AnyRecord[]).map((subject) => clean(subject?.name)).filter(Boolean))];
  const subjects: SetupSubject[] = subjectNames.map((name) => {
    const listing = departments.filter((department) => department.subjects.includes(name)).map((department) => department.name);
    if (listing.length === 1) return { name, kafedra: kafedraName(listing[0]), note: '' };
    if (listing.length > 1) {
      const chosen = mostTeaching(listing, name);
      return { name, kafedra: kafedraName(chosen.department), note: `cədvəldə ${listing.length} kafedrada: ${listing.map(kafedraName).join(', ')}` };
    }
    // No department lists it: the kafedra of the teachers who teach it, if any.
    const byTeachers = [...new Set(people.filter((teacher) => subjectsOf(teacher).includes(name)).map(departmentOf).filter(Boolean))];
    const chosen = byTeachers.length ? mostTeaching(byTeachers, name) : null;
    return chosen && chosen.count
      ? { name, kafedra: kafedraName(chosen.department), note: 'kafedrası cədvəldə yoxdur: müəllimlərinə görə' }
      : { name, kafedra: 'General', note: 'kafedrası cədvəldə yoxdur' };
  });

  // The platoons: the generator's groups ("101" = 2nd course, 1st platoon), or the lessons' groups.
  const teams = new Map<string, { course: number; team: number }>();
  const addTeam = (course: number, group: unknown) => {
    const team = Number.parseInt(String(group).split('-')[0], 10) - (course - 1) * 100;
    if (Number.isInteger(course) && course > 0 && Number.isInteger(team) && team > 0) teams.set(`${course}|${team}`, { course, team });
  };
  const groups: AnyRecord[] = Array.isArray(motor.groups) ? motor.groups : [];
  for (const group of groups) if (group && group.active !== false) addTeam(Number(group.course), group.id);
  if (!groups.length) {
    for (const lesson of state.generatorData?.generation?.previewLessons || []) for (const group of lesson?.groups || []) addTeam(Number(lesson.course), group);
  }

  const staff: SetupStaff[] = people.map((teacher) => {
    const profile: AnyRecord = teacher.staff_profile && typeof teacher.staff_profile === 'object' ? teacher.staff_profile : {};
    const words = clean(teacher.name).split(' ');
    const name = words[0];
    const surname = words.slice(1).join(' ') || words[0];
    const full = clean(profile.full_name).split(' ').filter(Boolean);
    const notes: string[] = [];
    let patronymic = clean(profile.patronymic);
    if (full.length >= 2) {
      if (full[0] === surname && full[1] === name) patronymic ||= full.slice(2).join(' ');
      else notes.push(`siyahıda: ${full.join(' ')}`);
    }
    let department = departmentOf(teacher);
    if (!department) {
      const own = subjectsOf(teacher);
      const guess = departments
        .map((item, index) => ({ name: item.name, count: own.filter((subject) => item.subjects.includes(subject)).length, index }))
        .filter((item) => item.count > 0)
        .sort((a, b) => b.count - a.count || a.index - b.index)[0];
      if (guess) {
        department = guess.name;
        notes.push('kafedra fənlərinə görə təxmin edilib');
      } else {
        notes.push('kafedra yoxdur');
      }
    }
    const civilian = clean(profile.employment_type) === 'civilian' || teacher.is_milki === true || teacher.civilian === true;
    return {
      surname,
      name,
      patronymic,
      kafedra: department ? kafedraName(department) : '',
      title: upperFirst(clean(profile.position)) || 'Müəllim',
      rank: clean(profile.special_rank) || (civilian ? 'mülki işçi' : ''),
      academicDegree: clean(profile.academic_note),
      subjects: subjectsOf(teacher),
      note: notes.join('; '),
    };
  }).sort((a, b) => a.kafedra.localeCompare(b.kafedra, 'az') || a.surname.localeCompare(b.surname, 'az') || a.name.localeCompare(b.name, 'az'));

  const kafedras = [...new Set([...departments.map((department) => kafedraName(department.name)), ...subjects.map((subject) => subject.kafedra), ...staff.map((person) => person.kafedra)])]
    .filter((name) => name && name !== 'General')
    .sort((a, b) => a.localeCompare(b, 'az'));

  if (!kafedras.length && !subjects.length && !teams.size) throw new SetupFileError('Faylda kafedra, fənn və ya taqım tapılmadı');
  return {
    kafedras,
    subjects: subjects.sort((a, b) => a.kafedra.localeCompare(b.kafedra, 'az') || a.name.localeCompare(b.name, 'az')),
    teams: [...teams.values()].sort((a, b) => a.course - b.course || a.team - b.team),
    staff,
  };
}

/** The staff list as the accounts import reads it back: the passport IDs are left to fill in. */
export function staffSheet(staff: SetupStaff[]) {
  return [
    ['№', 'Soyad', 'Ad', 'Ata adı', 'Pasport ID', 'Kafedra', 'Vəzifə', 'Rütbə', 'Elmi dərəcə', 'Rol', 'E-poçt', 'Telefon', 'Şifrə', 'Cədvəldəki fənləri', 'Qeyd'],
    ...staff.map((person, index) => [index + 1, person.surname, person.name, person.patronymic, '', person.kafedra, person.title, person.rank, person.academicDegree, 'Müəllim', '', '', '', person.subjects.join(', '), person.note]),
  ];
}
