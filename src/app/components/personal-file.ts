import { kafedraLabel } from '@/app/lib/format';
// A cadet's personal file ("Şəxsi iş"): one print-ready A4 document with the personal and family
// data, the results of every course and subject, the attendance and the teachers' notes, as a
// graduate's record for the archive (printed or saved as PDF from the browser).
import type { StudentProfile } from '@/app/lib/students-api';
import { createPrintDocument, escapeHtml } from '@/app/lib/print-document';
import { familyLabel, guardianLabel } from '@backend/services/family';
import { formatDate } from '@backend/services/dates';
import { ordinal } from '@backend/services/ordinals';
import { academySettings } from '@backend/services/academySettings';

const PRESENT = 'iştirak edir';

const PERSONAL_FILE_STYLES = `
      h1 { text-align: center; font-size: 18px; letter-spacing: 0.12em; margin: 12px 0 14px; }
      h2 { font-size: 13px; margin: 16px 0 6px; border-bottom: 1px solid #000; padding-bottom: 2px; }
      .head { display: grid; grid-template-columns: 30mm 1fr; gap: 14px; }
      .photo { width: 30mm; height: 40mm; border: 1px solid #000; display: flex; align-items: center; justify-content: center; font-size: 10px; color: #444; }
      dl { display: grid; grid-template-columns: max-content 1fr; gap: 3px 10px; margin: 0; }
      dt { font-weight: bold; }
      dd { margin: 0; border-bottom: 1px dotted #555; }
      th { text-align: left; }
      .sign { margin-top: 24px; display: grid; grid-template-columns: 1fr 1fr; gap: 20px; }
      .line { border-bottom: 1px solid #000; height: 18px; }`;

const day = (value: unknown) => {
  const text = String(value || '').slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(text) ? formatDate(text) : '—';
};

function personalFileDocument(profile: StudentProfile) {
  const { student } = profile;
  const archived = student.status === 'archived';
  const present = profile.attendance.filter((item) => String(item.status || '').trim() === PRESENT).length;
  const excused = profile.attendance.filter((item) => !['', PRESENT, 'qayıb'].includes(String(item.status || '').trim())).length;
  const absent = profile.attendance.length - present - excused;
  const enrolled = String(student.createdAt || '').slice(0, 4);
  const facts: Array<[string, string]> = [
    ['Soyadı, adı', `${student.surname} ${student.name}`],
    ['Vəsiqə nömrəsi', student.studentNumber || '—'],
    ['Təhsil illəri', archived ? `${enrolled || '—'} — ${student.graduationYear || '—'}` : `${enrolled || '—'} — davam edir`],
    [archived ? 'Son kurs, taqım' : 'Kurs, taqım', student.course ? `${ordinal(student.course)} kurs, ${ordinal(student.team)} taqım` : '—'],
    ['Kafedra', kafedraLabel(student.kafedra)],
    ['Telefon', student.phone || '—'],
    ['Ailə vəziyyəti', familyLabel(student.family) || 'Qeyd edilməyib'],
    ['Himayə', guardianLabel(student.family) || 'Yoxdur'],
    ...(student.family?.note ? [['Ailə haqqında qeyd', student.family.note] as [string, string]] : []),
    ...(archived ? [['Arxivə köçürülüb', day(student.archivedAt)] as [string, string]] : []),
  ];
  const courses = profile.courseSummary || [];
  const subjects = [...profile.gradeTable].sort((left, right) => Number(left.course || 0) - Number(right.course || 0) || left.subject.localeCompare(right.subject, 'az'));
  const exams = profile.exams?.history || [];
  const row = (cells: unknown[]) => `<tr>${cells.map((cell) => `<td>${escapeHtml(cell)}</td>`).join('')}</tr>`;
  return createPrintDocument({
    title: `Şəxsi iş — ${student.surname} ${student.name}`,
    styles: PERSONAL_FILE_STYLES,
    body: `      <div class="academy">${escapeHtml(academySettings().texts.academyName)}</div>
      <h1>ŞƏXSİ İŞ</h1>
      <div class="head">
        <div class="photo">Foto 3×4</div>
        <dl>${facts.map(([label, value]) => `<dt>${escapeHtml(label)}:</dt><dd>${escapeHtml(value)}</dd>`).join('')}</dl>
      </div>
      <h2>Kurslar üzrə nəticələr</h2>
      ${courses.length ? `<table><thead><tr><th>Kurs</th><th>Qiymət sayı</th><th>Orta qiymət</th></tr></thead><tbody>${courses.map((item) => row([`${ordinal(item.course)} kurs`, item.gradeCount, item.averageGrade])).join('')}</tbody></table>` : '<p>Qiymət yoxdur.</p>'}
      <h2>Fənlər üzrə</h2>
      ${subjects.length ? `<table><thead><tr><th>Kurs</th><th>Fənn</th><th>Qiymət sayı</th><th>Orta qiymət</th></tr></thead><tbody>${subjects.map((item) => row([item.course ? ordinal(item.course) : '—', item.subject, item.count, item.averageGrade ?? '—'])).join('')}</tbody></table>` : '<p>Fənn üzrə qiymət yoxdur.</p>'}
      ${exams.length ? `<h2>İmtahan nəticələri</h2><table><thead><tr><th>Tarix</th><th>Fənn</th><th>İmtahan</th><th>Bal</th></tr></thead><tbody>${exams.map((item) => row([day(item.date), item.subject, item.type === 'semester' ? 'Semestr imtahanı' : `${ordinal(item.sequence)} aralıq imtahan`, `${item.score} / ${item.maxScore}`])).join('')}</tbody></table>` : ''}
      <h2>Davamiyyət</h2>
      <p>Qeyd olunmuş dərs: <b>${profile.attendance.length}</b> · iştirak: <b>${present}</b> (${profile.attendance.length ? Math.round((present / profile.attendance.length) * 100) : 0}%) · üzrlü səbəblə: <b>${excused}</b> · qayıb: <b>${absent}</b></p>
      ${profile.notes.length ? `<h2>Müəllimlərin qeydləri</h2><table><thead><tr><th>Tarix</th><th>Qeyd</th></tr></thead><tbody>${profile.notes.map((note) => row([day(note.createdAt), note.note])).join('')}</tbody></table>` : ''}
      <div class="sign">
        <div><div class="line"></div><span class="hint">Kadrlar şöbəsinin rəisi (imza, soyadı, adı)</span></div>
        <div><div class="line"></div><span class="hint">Tarix</span></div>
      </div>`,
  });
}

export function personalFileHtml(profile: StudentProfile) {
  return personalFileDocument(profile).html;
}

export function printPersonalFile(profile: StudentProfile) {
  personalFileDocument(profile).print();
}
