import { test, expect } from '@playwright/test';

const SAMPLE_OPTIONS = {
  courses: [1],
  teamsByCourse: { '1': [1] },
  subjectsByTeam: { '1-1': ['Hüquq'] },
  students: [
    { id: 1, fullName: 'Birinci Kursant', studentNumber: 'AZ10001', course: 1, team: 1 },
    { id: 2, fullName: 'İkinci Kursant', studentNumber: 'AZ10002', course: 1, team: 1 },
    { id: 3, fullName: 'Üçüncü Kursant', studentNumber: 'AZ10003', course: 1, team: 1 },
  ],
  semester: { startDate: '2026-09-15', endDate: '2026-12-30', fromSchedule: true },
};

const SAMPLE_FREE_WORKS = {
  filters: { course: 1, team: 1 },
  overview: { recordCount: 3, courseTeamCount: 1, studentCount: 3 },
  courseTeamSummary: [
    { course: '1', team: '1', recordCount: 3, studentCount: 3, averageScore: 7.3, lastRecordedAt: '2026-10-10' },
  ],
  records: [
    {
      id: 'fw-1',
      studentId: 1,
      studentName: 'Birinci Kursant',
      studentNumber: 'AZ10001',
      course: '1',
      team: '1',
      subject: 'Hüquq',
      totalScore: 5,
      date: '2026-10-10',
      teacher: 'Müəllim',
      answers: [1, 1, 1, 1, 1, 0, 0, 0, 0, 0],
    },
    {
      id: 'fw-2',
      studentId: 2,
      studentName: 'İkinci Kursant',
      studentNumber: 'AZ10002',
      course: '1',
      team: '1',
      subject: 'Hüquq',
      totalScore: 8,
      date: '2026-10-10',
      teacher: 'Müəllim',
      answers: [1, 1, 1, 1, 1, 1, 1, 1, 0, 0],
    },
    {
      id: 'fw-3',
      studentId: 3,
      studentName: 'Üçüncü Kursant',
      studentNumber: 'AZ10003',
      course: '1',
      team: '1',
      subject: 'Hüquq',
      totalScore: 9,
      date: '2026-10-10',
      teacher: 'Müəllim',
      answers: [1, 1, 1, 1, 1, 1, 1, 1, 1, 0],
    },
  ],
};

test.beforeEach(async ({ page }) => {
  await page.goto('/tests/fixtures/api-client.html');
});

test('FreeWorkPanel reads live GRADE_BANDS dynamically when academy grading settings change', async ({ page }) => {
  await page.route('**/api/exams/options', async (route) => {
    await route.fulfill({ json: SAMPLE_OPTIONS });
  });
  await page.route('**/api/statistics/free-work-overview*', async (route) => {
    await route.fulfill({ json: SAMPLE_FREE_WORKS });
  });

  await page.evaluate(async () => {
    const api = await import('/src/app/lib/api.ts');
    const harness = await import('/tests/fixtures/free-work-harness.tsx');
    api.setAuthToken('admin-token');
    harness.resetAcademySettings();
    harness.mountFreeWorkHarness();
  });

  const panel = page.getByTestId('free-work');
  const groups = panel.getByRole('group', { name: 'Qruplar' });

  try {
    await expect(panel).toContainText('3 kursant');
    await expect(groups.getByRole('button', { name: 'Qeyri-kafi 0' })).toHaveAttribute('title', '0–4 bal');
    await expect(groups.getByRole('button', { name: 'Kafi 1' })).toHaveAttribute('title', '5–6 bal');
    await expect(groups.getByRole('button', { name: 'Yaxşı 1' })).toHaveAttribute('title', '7–8 bal');
    await expect(groups.getByRole('button', { name: 'Əla 1' })).toHaveAttribute('title', '9–10 bal');

    await page.evaluate(async () => {
      const harness = await import('/tests/fixtures/free-work-harness.tsx');
      harness.applyGradingScale({ failMax: 5, satisfactoryMax: 7, excellentMin: 10 });
    });

    await expect(groups.getByRole('button', { name: 'Qeyri-kafi 1' })).toHaveAttribute('title', '0–5 bal');
    await expect(groups.getByRole('button', { name: 'Kafi 0' })).toHaveAttribute('title', '6–7 bal');
    await expect(groups.getByRole('button', { name: 'Yaxşı 2' })).toHaveAttribute('title', '8–9 bal');
    await expect(groups.getByRole('button', { name: 'Əla 0' })).toHaveAttribute('title', '10 bal');

    await panel.getByRole('tab', { name: 'Bütün işlər' }).click();
    await expect(groups.getByRole('button', { name: 'Qeyri-kafi 1' })).toHaveAttribute('title', '0–5 bal');
    await expect(groups.getByRole('button', { name: 'Yaxşı 2' })).toHaveAttribute('title', '8–9 bal');

    await groups.getByRole('button', { name: 'Qeyri-kafi 1' }).click();
    await expect(panel.locator('tbody tr')).toHaveCount(1);
    await expect(panel.locator('tbody')).toContainText('Birinci Kursant');
  } finally {
    await page.evaluate(async () => {
      const harness = await import('/tests/fixtures/free-work-harness.tsx');
      harness.unmountFreeWorkHarness();
      harness.resetAcademySettings();
    });
  }
});
