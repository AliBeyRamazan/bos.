import { test, expect } from '@playwright/test';
import type { ScoreboardResponse } from '../../src/app/lib/exams-api';
import type { StudentProfile } from '../../src/app/lib/students-api';

test.beforeEach(async ({ page }) => {
  await page.goto('/tests/fixtures/api-client.html');
});

test('print-document exposes a 2-export interface, escapes HTML safely, includes A4 base styles, and opens popups with opener=null', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const printDoc = await import('/src/app/lib/print-document.ts');
    const exports = Object.keys(printDoc).sort();

    const escaped = {
      xss: printDoc.escapeHtml(`<script>alert("x&'y")</script>`),
      nullVal: printDoc.escapeHtml(null),
      undefVal: printDoc.escapeHtml(undefined),
      empty: printDoc.escapeHtml(''),
      zero: printDoc.escapeHtml(0),
      az: printDoc.escapeHtml('Əə Şş Çç Ğğ İı Öö Üü'),
    };

    const doc = printDoc.createPrintDocument({
      title: `Hesabat </title><script>alert(1)</script>`,
      styles: '      h1 { color: #111; }',
      body: '      <h1>Başlıq</h1>',
    });

    const events: string[] = [];
    const originalOpen = window.open;
    let writtenHtml = '';
    let openerValue: unknown = 'initial';
    let openerClearedBeforeWrite = false;

    window.open = ((url?: string | URL, target?: string) => {
      events.push(`open:${String(url)}:${String(target)}`);
      const fakeWindow = {
        get opener() {
          return openerValue;
        },
        set opener(val: unknown) {
          openerValue = val;
          events.push(`opener=${String(val)}`);
        },
        document: {
          write(html: string) {
            openerClearedBeforeWrite = openerValue === null;
            writtenHtml = html;
            events.push('write');
          },
          close() {
            events.push('close');
          },
        },
        focus() {
          events.push('focus');
        },
        print() {
          events.push('print');
        },
      };
      return fakeWindow as unknown as Window;
    }) as typeof window.open;

    let blockedError = '';
    try {
      doc.print();
      window.open = (() => null) as typeof window.open;
      try {
        doc.print();
      } catch (error) {
        blockedError = error instanceof Error ? error.message : String(error);
      }
    } finally {
      window.open = originalOpen;
    }

    return {
      exports,
      escaped,
      html: doc.html,
      writtenMatchesHtml: writtenHtml === doc.html,
      openerValue,
      openerClearedBeforeWrite,
      events,
      blockedError,
    };
  });

  expect(result.exports).toEqual(['createPrintDocument', 'escapeHtml']);
  expect(result.escaped).toEqual({
    xss: '&lt;script&gt;alert(&quot;x&amp;&#39;y&quot;)&lt;/script&gt;',
    nullVal: '',
    undefVal: '',
    empty: '',
    zero: '0',
    az: 'Əə Şş Çç Ğğ İı Öö Üü',
  });
  expect(result.html).toContain('<!doctype html>');
  expect(result.html).toContain('<html lang="az">');
  expect(result.html).toContain('<title>Hesabat &lt;/title&gt;&lt;script&gt;alert(1)&lt;/script&gt;</title>');
  expect(result.html).not.toContain('<script>alert(1)</script>');
  expect(result.html).toContain('@page { size: A4 portrait; margin: 15mm 14mm 16mm; }');
  expect(result.html).toContain('@media screen');
  expect(result.html).toContain('h1 { color: #111; }');
  expect(result.html).toContain('<div class="page">');
  expect(result.html).toContain('<h1>Başlıq</h1>');
  expect(result.writtenMatchesHtml).toBe(true);
  expect(result.openerValue).toBeNull();
  expect(result.openerClearedBeforeWrite).toBe(true);
  expect(result.events).toEqual(['open::_blank', 'opener=null', 'write', 'close', 'focus', 'print']);
  expect(result.blockedError).toBe('Çap pəncərəsi açılmadı: brauzerdə açılan pəncərələrə icazə verin');
});

test('personalFileHtml and cadetExtractHtml share A4 print styles and escape untrusted profile fields', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const { personalFileHtml } = await import('/src/app/components/personal-file.ts');
    const { cadetExtractHtml } = await import('/src/app/components/kursant-anketi.tsx');

    const profile: StudentProfile = {
      student: {
        id: 1,
        name: 'Anar <img src=x onerror=alert(1)>',
        surname: 'Kərimov & "Oğlu"',
        studentNumber: 'AZ<101>',
        course: 2,
        team: 3,
        kafedra: 'Hüquq',
        phone: '+994501112233',
        status: 'archived',
        graduationYear: 2026,
        archivedAt: '2026-06-20T10:00:00Z',
        archiveReason: 'graduated',
        createdAt: '2022-09-15T00:00:00Z',
        updatedAt: '2026-06-20T10:00:00Z',
        gradeCount: 1,
        attendanceCount: 2,
        averageGrade: 8.5,
        family: {
          status: 'full',
          guardian: 'none',
          note: `Qeyd <script>bad()</script> & 'test'`,
        },
      },
      courseSummary: [{ course: 1, gradeCount: 10, averageGrade: 8.4 }],
      gradeTable: [
        {
          course: 2,
          subject: 'Cinayət <hüququ>',
          count: 1,
          averageGrade: 9,
          grades: [{ grade: 9, date: '2026-10-08' }],
        },
      ],
      grades: [
        {
          id: 'g-1',
          date: '2026-10-08',
          course: 2,
          subject: 'Cinayət <hüququ>',
          grade: 9,
          teacherName: 'Əliyev & Co',
        },
      ],
      attendance: [
        { id: 'a-1', date: '2026-10-08', subject: 'Cinayət <hüququ>', status: 'iştirak edir', teacherName: 'Əliyev' },
        { id: 'a-2', date: '2026-10-09', subject: 'Cinayət <hüququ>', status: 'qayıb', teacherName: 'Əliyev' },
      ],
      notes: [{ id: 'n-1', studentId: 1, createdAt: '2026-10-10', updatedAt: '2026-10-10', note: '<b>Nümunəvi</b> kursant' }],
      exams: {
        range: { startDate: '2026-09-15', endDate: '2026-12-30' },
        current: [],
        history: [
          {
            semester: '2026-1',
            subject: 'Cinayət <hüququ>',
            type: 'semester',
            sequence: 1,
            score: 45,
            maxScore: 50,
            date: '2026-12-20',
            course: 2,
          },
        ],
      },
    };

    const emptyProfile: StudentProfile = {
      ...profile,
      student: { ...profile.student, studentNumber: '', status: 'active', family: undefined },
      courseSummary: [],
      gradeTable: [],
      grades: [],
      attendance: [],
      notes: [],
      exams: undefined,
    };

    return {
      personal: personalFileHtml(profile),
      extract: cadetExtractHtml(profile),
      emptyExtract: cadetExtractHtml(emptyProfile),
    };
  });

  for (const html of [result.personal, result.extract]) {
    expect(html).toContain('@page { size: A4 portrait; margin: 15mm 14mm 16mm; }');
    expect(html).toContain('<div class="page">');
    expect(html).not.toContain('<script>bad()</script>');
    expect(html).not.toContain('<img src=x onerror=alert(1)>');
    expect(html).not.toContain('<b>Nümunəvi</b>');
    expect(html).toContain('Kərimov &amp; &quot;Oğlu&quot;');
    expect(html).toContain('Anar &lt;img src=x onerror=alert(1)&gt;');
    expect(html).toContain('AZ&lt;101&gt;');
    expect(html).toContain('Cinayət &lt;hüququ&gt;');
    expect(html).toContain('Qeyd &lt;script&gt;bad()&lt;/script&gt; &amp; &#39;test&#39;');
  }

  expect(result.personal).toContain('<h1>ŞƏXSİ İŞ</h1>');
  expect(result.personal).toContain('&lt;b&gt;Nümunəvi&lt;/b&gt; kursant');
  expect(result.personal).toContain('20.06.2026');

  expect(result.extract).toContain('font-family: Arial, sans-serif;');
  expect(result.emptyExtract).toContain('<p class="empty">Məlumat yoxdur</p>');
  expect(result.emptyExtract).toContain('<div class="muted">— · 2/3</div>');
});

test('protocolHtml renders midterm and semester sheets with shared A4 styles and HTML escaping', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const { protocolHtml } = await import('/src/app/components/exams/exam-protocol.ts');

    const baseBoard: ScoreboardResponse = {
      filters: { course: 2, team: 4, subject: 'Hüquq & <Təcrübə>' },
      range: { startDate: '2026-09-15', endDate: '2026-12-30' },
      scheme: { freeWorkMax: 10, coefficient: 2, midterms: [20] },
      rules: { admissionMinScore: 17, admissionMinGrades: 3, preExamMax: 50 },
      summary: {
        studentCount: 2,
        admittedCount: 1,
        notAdmittedCount: 1,
        averagePreExam: 28.5,
        averageTotal: 86,
        examEnteredCount: 1,
        passedCount: 1,
        failedCount: 0,
        midtermEntered: [1],
        letters: { B: 1 },
      },
      rows: [
        {
          studentId: 1,
          studentName: 'Məmmədov <Elçin>',
          studentNumber: 'AZ20001',
          gradeCount: 4,
          average: 8.5,
          activityScore: 17,
          activityMax: 20,
          freeWorkScore: 7,
          freeWorkCount: 1,
          midtermScores: [18],
          midtermTotal: 18,
          preExamTotal: 42,
          preExamMax: 50,
          admitted: true,
          admissionIssues: [],
          semesterExam: 44,
          total: 86,
          letter: 'B',
          letterLabel: 'Çox yaxşı',
          status: 'passed',
          results: {},
        },
        {
          studentId: 2,
          studentName: 'Quliyev "Murad"',
          studentNumber: 'AZ20002',
          gradeCount: 2,
          average: 5,
          activityScore: 10,
          activityMax: 20,
          freeWorkScore: 5,
          freeWorkCount: 1,
          midtermScores: [null],
          midtermTotal: 0,
          preExamTotal: 15,
          preExamMax: 50,
          admitted: false,
          admissionIssues: ['Bal azdır'],
          semesterExam: null,
          total: null,
          letter: null,
          letterLabel: null,
          status: 'not-admitted',
          results: {},
        },
      ],
    };

    const commission = {
      chair: 'Sədr <A>',
      members: ['Üzv & 1', `Üzv '2'`],
      teacher: 'Müəllim "X"',
      head: 'Rəis <Y>',
    };

    return {
      midterm: protocolHtml({
        mode: 'midterm',
        board: baseBoard,
        sequence: 1,
        maxScore: 20,
        date: '2026-11-15',
        kafedra: 'Kafedra <1>',
        commission,
      }),
      semester: protocolHtml({
        mode: 'semester',
        board: baseBoard,
        sequence: 1,
        maxScore: 50,
        date: '2026-05-20',
        commission,
      }),
    };
  });

  for (const html of [result.midterm, result.semester]) {
    expect(html).toContain('@page { size: A4 portrait; margin: 15mm 14mm 16mm; }');
    expect(html).toContain('<div class="page">');
    expect(html).toContain('<h1>İMTAHAN CƏDVƏLİ</h1>');
    expect(html).toContain('Hüquq &amp; &lt;Təcrübə&gt;');
    expect(html).toContain('Məmmədov &lt;Elçin&gt;');
    expect(html).toContain('Quliyev &quot;Murad&quot;');
    expect(html).toContain('Sədr &lt;A&gt;');
    expect(html).toContain('Üzv &amp; 1');
    expect(html).toContain('Üzv &#39;2&#39;');
    expect(html).toContain('Müəllim &quot;X&quot;');
    expect(html).toContain('Rəis &lt;Y&gt;');
  }

  expect(result.midterm).toContain('1-ci aralıq imtahan');
  expect(result.midterm).toContain('2026/2027-ci tədris ili, payız semestri');
  expect(result.midterm).toContain('Kafedra &lt;1&gt;');
  expect(result.midterm).toContain('iştirak etməyib');

  expect(result.semester).toContain('Semestr imtahanı');
  expect(result.semester).toContain('2025/2026-cı tədris ili, yaz semestri');
  expect(result.semester).toContain('buraxılmayıb');
  expect(result.semester).toContain('B (çox yaxşı)');
});

test('table-export exposes a 2-export interface and extract-table drops unused/duplicated exports', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const tableExport = await import('/src/app/lib/table-export.ts');
    const extractTable = await import('/src/app/components/statistics/extract-table.tsx');
    return {
      tableExportKeys: Object.keys(tableExport).sort(),
      extractTableKeys: Object.keys(extractTable).sort(),
    };
  });

  expect(result.tableExportKeys).toEqual(['exportTableAsExcel', 'exportTableAsPdf']);
  expect(result.extractTableKeys).toEqual(['ExportableExtractTable']);
});
