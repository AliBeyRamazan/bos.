# Məlumatların Təsnifat Siyasəti (`data klasifikasiyası`)

Kodda vahid mənbə: `backend/src/security/dataClassification.ts`  
Role Token ID tərifləri: `backend/src/security/roleTokens.ts`

## 1. Həssaslıq Səviyyələri

| Səviyyə | Mənası | İdarəetmə Qaydaları |
|---|---|---|
| `PUBLIC` | Girişdən əvvəl tələb olunan qeyri-həssas metaməlumatlar | Anonim `GET` sorğuları üçün təhlükəsizdir (`/api/*` üzərində `Cache-Control: no-store`); heç vaxt gizli açarları və ya heyət siyahılarını ehtiva etmir |
| `INTERNAL_REFERENCE` | Akademiyanın soraq strukturları (kafedralar, fənlər, otaqlar, dərs cədvəli) | Yalnız autentifikasiya olunmuş hesablar üçün; rol və bölmə səlahiyyətlərinə görə məhdudlaşdırılır |
| `ACADEMIC_OPERATIONAL` | Qiymətlər, davamiyyət, jurnal qeydləri, imtahanlar, dərnəklər, sorğular, analitika | Kurs, taqım və dərs əhatə dairəsinin ciddi yoxlanıldığı autentifikasiya olunmuş hesablar üçün |
| `CONFIDENTIAL_PII` | Kursant kimlik məlumatları, ailə məlumatları, şəxsi qeydlər, əməkdaş hesabları, arxivlər | Rol və əhatə dairəsi ilə məhdudlaşdırılır; ailə üzrə fərdi məlumatlar əsas kursant siyahılarından təcrid olunur; şifrə/hash heç vaxt açıqlanmır |
| `RESTRICTED_SECURITY` | Sessiyalar, audit/sorğu loqları, sistem konfiqurasiyası | Ən sərt avtorizasiya (`RT_SYSADMIN`/`RT_ADMIN` və ya sahibə bağlı əhatə dairəsi); sorğu gövdələri heç vaxt loqlanmır |

## 2. Kanonik Role Token ID-ləri

| Role Token ID | Hesab Rolu | Əhatə Dairəsi |
|---|---|---|
| `RT_SYSADMIN` | Texniki Administrator (`isAdmin && systemAdmin`) | Bütün akademiya + Texniki panel (`/api/system/*`) |
| `RT_ADMIN` | Akademiya Admini (`isAdmin`) | Təyin olunmuş bölmə səlahiyyətləri daxilində akademiya üzrə idarəetmə |
| `RT_INSPECTOR` | İnspektor (`isInspector`) | Yalnız təyin edilmiş kurslar/taqımlar (`assignedCourses`) |
| `RT_TEACHER` | Müəllim | Yalnız dərs cədvəlindəki öz dərsləri (`teacherIds`) |

## 3. Məlumat Kateqoriyaları Matrisi (17 Kateqoriya)

| # | Kateqoriya ID | V1 Slug | Həssaslıq | İcazəli Role Token ID-lər | Vahid DB Mənbəyi | Loq Siyasəti |
|---|---|---|---|---|---|---|
| 1 | `PUBLIC_META` | `public-meta` | `PUBLIC` | Anonim + Hamısı | `app_state.settings` | `METADATA_ONLY` |
| 2 | `AUTH_SESSIONS` | `auth-sessions` | `RESTRICTED_SECURITY` | Anonim (giriş) + Hamısı | `auth_sessions` | `NEVER_LOG_BODY` |
| 3 | `ACCOUNTS` | `accounts` | `CONFIDENTIAL_PII` | `RT_SYSADMIN`, `RT_ADMIN` | `app_state.teachers` | `REDACTED_DIFF` |
| 4 | `CATALOG` | `catalog` | `INTERNAL_REFERENCE` | Hamısı | `app_state.{kafedras,subjects,rooms,calendarEvents,personnel}` | `REDACTED_DIFF` |
| 5 | `SCHEDULE` | `schedule` | `INTERNAL_REFERENCE` | Hamısı | `app_state.schedule` | `REDACTED_DIFF` |
| 6 | `CADETS_CORE` | `cadets` | `CONFIDENTIAL_PII` | Hamısı (əhatə dairəsi üzrə) | `app_state.students` | `REDACTED_DIFF` |
| 7 | `CADETS_SENSITIVE_PII` | `cadets-family` | `CONFIDENTIAL_PII` | `RT_SYSADMIN`, `RT_ADMIN`, `RT_INSPECTOR` | `app_state.{students.family,studentNotes}` | `METADATA_ONLY` |
| 8 | `GRADES` | `grades` | `ACADEMIC_OPERATIONAL` | Hamısı (əhatə dairəsi üzrə) | `journal_records(grades)` | `REDACTED_DIFF` |
| 9 | `ATTENDANCE` | `attendance` | `ACADEMIC_OPERATIONAL` | Hamısı (əhatə dairəsi üzrə) | `journal_records(attendance)` | `REDACTED_DIFF` |
| 10 | `JOURNAL` | `journal` | `ACADEMIC_OPERATIONAL` | Hamısı (əhatə dairəsi üzrə) | `journal_records(grades,attendance)` | `REDACTED_DIFF` |
| 11 | `EXAMS` | `exams` | `ACADEMIC_OPERATIONAL` | Hamısı (əhatə dairəsi üzrə) | `app_state.{examConfigs,examResults,examAbsences,examCommissions}` | `REDACTED_DIFF` |
| 12 | `CLUBS` | `clubs` | `ACADEMIC_OPERATIONAL` | `RT_SYSADMIN`, `RT_ADMIN` | `app_state.clubs` | `REDACTED_DIFF` |
| 13 | `REQUESTS` | `requests` | `ACADEMIC_OPERATIONAL` | Hamısı (əhatə dairəsi üzrə) | `app_state.requests` | `REDACTED_DIFF` |
| 14 | `ARCHIVE` | `archive` | `CONFIDENTIAL_PII` | `RT_SYSADMIN`, `RT_ADMIN`, `RT_INSPECTOR` | `app_state.{archivedStudents,deletedArchive}` | `REDACTED_DIFF` |
| 15 | `ANALYTICS_REPORTS` | `analytics` | `ACADEMIC_OPERATIONAL` | `RT_SYSADMIN`, `RT_ADMIN`, `RT_INSPECTOR` | Törəmə view-lar + `app_state.aiReports` | `METADATA_ONLY` |
| 16 | `AUDIT_AND_MONITORING` | `audit` | `RESTRICTED_SECURITY` | Hamısı (route-dan asılı: audit/metrikalar yalnız admin; xəbərdarlıqlar rol üzrə) | `journal_records(auditLog)` + `api_request_logs` | `METADATA_ONLY` |
| 17 | `SYSTEM_CONFIG` | `system` | `RESTRICTED_SECURITY` | `RT_SYSADMIN`, `RT_ADMIN` (Texniki panel yalnız `RT_SYSADMIN`) | `app_state.{settings,personnel}` + ehtiyat nüsxələr | `METADATA_ONLY` |

## 4. Sahələrin Gizlədilməsi (Redaction) Qaydaları

- **Heç bir API cavabında açıqlanmır:** `password`, `passwordResetToken`, `passwordResetExpiry`, `loginPasswordPlain`, `authVersion`, `failedLoginAttempts`, `lockedUntil`, xam `token_hash` və server sirləri (`JWT_SECRET`, `TOKEN_PEPPER`, `DATABASE_URL`).
- **Kateqoriyalararası sahə təcridi:** `CADETS_CORE` və `ANALYTICS_REPORTS` ailə üzrə fərdi məlumat sahələrini (`familyStatus`, `guardian`, `familyNote`, `familyUpdatedAt`, `familyUpdatedBy`) açıq şəkildə çıxarır.
