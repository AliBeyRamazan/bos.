// The academy's settings on the client: read from the server when the site opens (before signing in
// too) and put in force for every screen (backend/src/services/academySettings.ts: lesson times,
// rules, subjects' full names, texts). Leadership changes them in İdarəetmə → Tənzimləmələr.
import { apiJson } from '@/app/lib/api';
import {
  getCourseLifecycle,
  invalidateAfterConfigImport,
  setCourseLifecycle,
  useAcademySettings,
  type CourseLifecycle,
} from '@/app/lib/session-store';
import { applyAcademySettings, type AcademySettings } from '@backend/services/academySettings';

export type { CourseLifecycle };

// 1 … the number of courses the academy has (İdarəetmə → Tənzimləmələr).
export const allCourses = () => Array.from({ length: getCourseLifecycle().maxCourse }, (_, index) => index + 1);

type SettingsEnvelope = { settings: AcademySettings; lifecycle: CourseLifecycle };

function take(body: SettingsEnvelope) {
  applyAcademySettings(body.settings);
  setCourseLifecycle(body.lifecycle);
  return body;
}

export async function loadAcademySettings() {
  // With the token when signed in: the announcement comes only then.
  return take(await apiJson<SettingsEnvelope>('/settings', { fallback: 'Tənzimləmələr yüklənmədi' }));
}

export async function saveAcademySettings(settings: AcademySettings, nextLifecycle: Partial<CourseLifecycle>) {
  return take(await apiJson<SettingsEnvelope>('/admin/settings', {
    method: 'PUT',
    json: { settings, lifecycle: nextLifecycle },
    fallback: 'Tənzimləmələr yadda saxlanmadı',
  }));
}

// The technical part of the settings (Texniki panel: name and emblem, scales, sessions, mail).
export async function saveTechnicalSettings(settings: AcademySettings) {
  return take(await apiJson<SettingsEnvelope>('/system/settings', {
    method: 'PUT',
    json: { settings },
    fallback: 'Texniki tənzimləmələr saxlanılmadı',
  }));
}

// A configuration file (from "Konfiqurasiyanı yüklə") back into this server.
export async function importConfiguration(config: unknown) {
  const result = take(await apiJson<SettingsEnvelope>('/system/import', {
    method: 'POST',
    json: { config },
    fallback: 'Konfiqurasiya faylı yüklənmədi',
  }));
  invalidateAfterConfigImport();
  return result;
}

export { useAcademySettings };
