import { test, expect } from '@playwright/test';
import { dismissRequestPopups } from './popup';

// A small backup of the electronic timetable project (cedvel-ehtiyat-nusxesi.json), as its site
// downloads it: the generated lessons by week, day and pair, the calendar, rooms and subjects.
const backup = {
  courses: [], departments: [], teachers: [], activityLogs: [],
  subjects: [{ name: 'Hüquq nəzəriyyəsi', course: 1, courses: [1], total_hours: 60, lecture_hours: 30, seminar_hours: 28, practice_hours: 0, colloquium_hours: 2 }],
  rooms: [{ id: 'FH-999', name: 'Fakültə zalı 999', type: 'lecture', capacity: 150 }],
  holidays: [{ name: 'Novruz bayramı', start_date: '2027-03-20', end_date: '2027-03-24', courses: 'all', event_type: 'qeyri_is_gunu', blocks_lessons: true }],
  generatorData: {
    motorData: { calendar: { semester_start: '2027-02-08', semester_end: '2027-06-10' } },
    generation: {
      generatedAt: '2027-01-20T10:00:00Z',
      previewTruncated: false,
      previewLessons: [
        // A lecture of platoons 1 and 2 (Monday of the first week, 1st pair).
        { week: 1, day: 1, hour: 1, course: 1, subject: 'Hüquq nəzəriyyəsi', movzu: 'Mövzu 1', lessonType: 'lecture', teacher: 'Elnur Bağırlı', coTeachers: [], room: 'FH-999', groups: ['1', '2'] },
        // A seminar of platoon 1 taught by two halves' teachers (Tuesday, 2nd pair).
        { week: 1, day: 2, hour: 2, course: 1, subject: 'Hüquq nəzəriyyəsi', movzu: 'Mövzu 1', lessonType: 'seminar', teacher: 'Elnur Bağırlı', coTeachers: [], room: 'K1-T01', groups: ['1-A'] },
        { week: 1, day: 2, hour: 2, course: 1, subject: 'Hüquq nəzəriyyəsi', movzu: 'Mövzu 1', lessonType: 'seminar', teacher: 'Yeni Müəllim', coTeachers: [], room: 'K1-T01', groups: ['1-B'] },
      ],
    },
  },
};

test('the electronic timetable\'s backup file is imported on the site: lessons with dates, calendar, rooms, MTP hours', async ({ page }) => {
  test.setTimeout(120000);
  await dismissRequestPopups(page);
  await page.goto('/?freshLogin=1');
  await page.getByTestId('login-user').fill('AZ00001');
  await page.getByTestId('login-password').fill('admin123');
  await page.getByTestId('login-submit').click();
  await expect(page.getByTestId('main-content')).toBeVisible({ timeout: 20000 });
  await page.getByTestId('nav-schedule').click();
  await page.getByRole('button', { name: 'Elektron cədvəldən idxal' }).click();
  await page.getByLabel('Elektron cədvəlin ehtiyat nüsxəsi').setInputFiles({ name: 'cedvel-ehtiyat-nusxesi.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(backup)) });
  const preview = page.getByTestId('timetable-project-preview');
  // Week 1 day 1 is the Monday of the semester's first week: 08.02.2027.
  await expect(preview).toContainText('08.02.2027 – 09.02.2027');
  await expect(preview).toContainText('3 dərs (taqım üzrə)');
  await expect(preview.getByTestId('timetable-project-teachers')).toContainText('Yeni Müəllim');
  await page.getByTestId('timetable-project-run').click();
  const done = page.getByTestId('timetable-project-done');
  await expect(done).toContainText('1-ci kurs: 3 dərs');
  await expect(done).toContainText('Akademik təqvim: 1 tədbir');
  await expect(done).toContainText('MTP saatları: 1 fənn');

  // The days without lessons are in the calendar.
  await page.getByTestId('nav-management').click();
  await page.getByRole('group', { name: 'İdarəetmə bölmələri' }).getByRole('button', { name: 'Akademik təqvim', exact: true }).click();
  await expect(page.getByTestId('calendar-overview')).toContainText('Novruz bayramı');
});
