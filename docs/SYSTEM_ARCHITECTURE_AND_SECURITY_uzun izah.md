# Elektron Jurnal — Sistem Arxitekturası, Təhlükəsizlik və Təqdimat Sənədləşdirməsi

**Sənədin məqsədi:** Bu sənəd "Elektron Jurnal" sisteminin real kod bazasına əsaslanan texniki arxitekturasını, verilənlər bazası əlaqəsini, API bölgüsünü, token/RBAC/IDOR mexanizmlərini, təhlükəsizlik tədbirlərini və yoxlama/təqdimat zamanı şifahi müdafiə üçün sual-cavab xülasəsini əhatə edir.  
**Prinsip:** Hər bölmədə **"Hazırkı vəziyyət (Kod bazasına əsasən)"** ilə **"Gələcək mərhələ / Planlaşdırılan"** açıq şəkildə ayrılıb; heç bir planlaşdırılan xüsusiyyət hazır kimi təqdim edilmir.

---

## 1. Proqramlaşdırma Dilləri, Framework-lər və Texnologiya Stacki

### Hazırkı vəziyyət (Kod bazasına əsasən)

| Qat / Modul | Dil | Framework / Əsas Kitabxanalar | Qeyd |
|---|---|---|---|
| **Frontend (`src/`)** | TypeScript (`~5.9.3`), JSX/TSX, CSS | React `18.3.1`, Vite `6.4.6`, Tailwind CSS `4.3.3`, Radix UI, Lucide React, Sonner | SPA arxitekturası; Redux və ya ayrıca router istifadə olunmur, yüngül lokal state ilə işləyir |
| **İdxal / İxrac və OCR (`src/app/lib/`)** | TypeScript | `jspdf` `4.2.1`, `jspdf-autotable`, `mammoth` (DOCX), `pdfjs-dist`, `tesseract.js` + `@tesseract.js-data/aze` | OCR tam oflayn işləyir (`/ocr/aze.traineddata.gz` yerli serverdən verilir, internet tələb etmir) |
| **Backend API (`backend/src/`)** | TypeScript (`^5.2.2`, ESM `"type": "module"`) | Node.js (cari mühitdə `v24.15.0`, min. Node 20+), Express `4.22.3`, `helmet` `7.1.0`, `cors` `2.8.5`, `express-rate-limit` `8.4.1`, `multer` `2.5.0`, `bcryptjs` `2.4.3`, `dotenv` `16.0.0` | Şifrələmə və sessiya tokenləri üçün xarici kitabxana deyil, Node daxili `crypto` (`HKDF-SHA256`, `AES-256-GCM`, `HMAC-SHA256`) istifadə olunur |
| **Verilənlər Bazası Sürücüsü** | SQL (PostgreSQL) + TypeScript | `pg` `8.23.1` (`pg.Pool` və `pg.Client`) | **ORM (Prisma/TypeORM/Sequelize) istifadə olunmur**; bütün sorğular birbaşa parametrizə olunmuş SQL (`$1, $2, ...`) ilə yazılır |
| **Skriptlər və Yerləşdirmə (`scripts/`, `deploy/`)** | JavaScript ESM (`.mjs`), PowerShell (`.ps1`), Bash (`.sh`), Docker, Nginx/Apache | Docker (`app`, `web`/Nginx, `postgres:18-alpine`), systemd timer-ləri (Linux), Task Scheduler + Apache (Windows) | Ehtiyat nüsxə (`pg_dump`), bərpa yoxlaması (`pg_restore`) və bundle skanı avtomatlaşdırılıb |
| **Keyfiyyət və Test Alətləri** | TypeScript, ESM (`.mjs`) | `node:test` (1,397+ backend unit testi), Playwright `1.59.1` (API-client + 111 UI testi), ESLint `9.39.5` + `typescript-eslint` | Paket meneceri: `npm` (`package-lock.json` kök və `backend/` üçün ayrı saxlanır) |

### Gələcək mərhələ / Planlaşdırılan
- Yeni biznes modulları (elektron imza inteqrasiyası, kadr/mühasibatlıq modulu, bildiriş servisi və s.) əlavə olunarkən **eyni TypeScript + Node.js/Express + PostgreSQL** çərçivəsində davam etmək ən məntiqli seçimdir:
  - Frontend və backend arasında tiplər və qaydalar (`dataClassification.ts`, `roleTokens.ts`, `accessRights.ts`, `teacherNames.ts`) birbaşa paylaşılır.
  - Komandada əlavə dil/runtime yükü yaranmır; bütün əsas tətbiq TypeScript + Node.js/Express + PostgreSQL xətti ilə vahid qalır.
  - Baza gələcəkdə tam relasiyalı çox-cədvəlli sxemə genişlənərsə, versiyalı SQL miqrasiya qovluğu (`migrations/` + `node-pg-migrate`) əlavə oluna bilər.

---

## 2. İndiki Vəziyyət vs Gələcək Arxitektura (Server, Lokal/Test DB və API-lər)

### Hazırkı vəziyyət (Kod bazasına əsasən)
Sistem 3 iş rejimini dəstəkləyir:
1. **Təqdimat (Demo) rejimi (`npm run dev`):** Vite `5174` portunda açılır. `vite.config.ts` Node-a xas modulları (`postgres`, `init`, `tokenEngine`) brauzer shim-ləri ilə əvəzləyir və `backend/src/app.ts` brauzerdə yaddaş/IndexedDB üzərində işləyir. **Real akademiya datası üçün istifadə edilmir** və `npm run build:prod` onu istehsal paketindən tam çıxarır.
2. **Real Backend + Bulud/Lokal Test PostgreSQL (`npm run dev:full` / `npm run db:verify:free --prefix backend`):**
   - Express backend `127.0.0.1:5000` (loopback) ünvanında işləyir.
   - Hazırda canlı test **Neon Free Tier PostgreSQL 18.7** bazasına `.env`-dəki birbaşa (direct, TLS aktiv) `DATABASE_URL` vasitəsilə qoşulub və tam doğrulandı.
   - Tək backend instansiyası (`BACKEND_INSTANCE_COUNT=1`) PostgreSQL session **advisory lock** (`backend/src/database/instanceLock.ts`) tutur — eyni bazaya təsadüfən ikinci backend qoşulmasının qarşısını alır.
3. **İstehsal Yerləşdirməsi (`deploy/`):** Nginx (Docker) və ya Apache (Windows) reverse proxy HTTPS-i qəbul edir, statik `dist/` fayllarını verir və `/api` sorğularını loopback-dəki backend-ə yönləndirir.

#### Bir API Sorğusunun Sistem Daxilindəki Yolu
```text
Client (React UI / API çağırışı)  -->  Authorization: Bearer ejt.v1.<şifrələnmiş>.<mac>
  ▼
Reverse Proxy (Nginx / Apache — HTTPS, HSTS) [istehsalda]
  ▼
Express Global Middleware Qatı (backend/src/app.ts):
  1. helmet (CSP default-src 'none', frame-ancestors 'none', x-powered-by bağlı)
  2. cors (eyni origin + CORS_ORIGINS) -> requestIdMiddleware -> burstDetector -> apiLimiter
  3. httpMethodSecurity (override başlıqları, TRACE/PATCH bloklanır) -> metrics -> requestLogger -> errorResponseFormatter
  4. body parser limitləri (1mb JSON / 100kb form / 8kb client log) + Cache-Control: no-store
  5. auditTrail (dəyişiklik diff-i) + apiRequestLogMiddleware (bütün sorğular + 403/login/rotate/logout auditi)
  ▼
Marşrut Mühafizə Zənciri (backend/src/routes/*.ts & routes/categories.ts):
  6. authMiddleware (tokenEngine.ts deşifrələmə + auth_sessions hash/ləğv + canlı roleTokenId/scope + idle/maintenance)
  7. requireDataCategory('<CATEGORY_ID>') (17 data kateqoriyası üzrə rol icazəsi + X-Data-Category)
  8. requireAdmin / requireAdminOrInspector / requireSystemAdmin + requireRight(...)
  9. validateRequestParams / Query / Body + protectAdminFields
  ▼
Controller / Service (Biznes məntiqi + ViewerAccess obyekt/kurs/dərs/kafedra IDOR yoxlaması + DTO filtrasiya)
  ▼
DAL / Repositories (backend/src/database/repositories/* & init.ts — parametrizə olunmuş SQL)
  ▼
Vahid PostgreSQL Verilənlər Bazası (5 əsas cədvəl + 12 read-only view)
```

### Gələcək mərhələ / Planlaşdırılan
- **Ayrı mühitlər:** `dev` (lokal/Neon test), `staging` (qəbul sınağı) və `prod` (akademiyanın qapalı serveri/VPS-i) tam izolyasiya olunmuş `.env` və ayrı PostgreSQL bazaları ilə işləyəcək.
- **Yüklənmə artımı və üfüqi miqyaslama (Multi-instance):** Hazırda `app_state` yaddaş snapshot + `instanceLock` modeli səbəbindən **1 backend instansiyası** məhdudiyyəti var (sintetik sınaqda 93 paralel müəllim / 3,720 qeyd p95 = 320 ms nəticə verib). Gələcəkdə çox-instansiyalı (load-balanced) klaster lazım olarsa, `app_state` tam relasiyalı cədvəllərə bölünəcək, rate-limiter və fəaliyyətsizlik keşləri Redis-ə köçürüləcək (`auth_sessions` artıq PostgreSQL-dədir).
- **Kənar qurum inteqrasiyaları:** Hesabat/BI və ya xarici sistemlər əsas cədvəllərə deyil, yalnız read-only `journal_*` view-larına və ya xüsusi məhdudlaşdırılmış `/api/v1/categories/*` endpoint-lərinə qoşulacaq.

---

## 3. API Bölgüsü, Endpoint-lər, Pagination və Data Kateqoriyaları

### Hazırkı vəziyyət (Kod bazasına əsasən)
Layihədə iki uyğunlaşdırılmış marşrut təbəqəsi eyni təhlükəsizlik və kateqoriya qoruyucusundan (`requireDataCategory`) keçir:
- **Mövcud UI uyğunluğu üçün `/api/*` modulları:** `/api/health`, `/api/v1/health`, `/api/settings`, `/api/auth/*`, `/api/admin/*`, `/api/system/*`, `/api/students/*`, `/api/grades/*`, `/api/attendance/*`, `/api/journal/*`, `/api/schedule/*`, `/api/exams/*`, `/api/clubs/*`, `/api/requests/*`, `/api/archive/*`, `/api/statistics/*`, `/api/ai/*`, `/api/audit/*`, `/api/alerts/*`, `/api/monitoring/*`.
- **Tam izolyasiya olunmuş versiyalı `/api/v1/categories/*` endpoint-ləri (17 Data Kateqoriyası):**

| # | Data Kateqoriyası | Həssaslıq | V1 Endpoint | Saxlama Mənbəyi | İcazəli Rol Token ID-ləri |
|---|---|---|---|---|---|
| 1 | `PUBLIC_META` | `PUBLIC` | `/api/v1/health`, `/api/v1/categories/public-meta` | `app_state.settings` | Anonim + Hamı |
| 2 | `AUTH_SESSIONS` | `RESTRICTED_SECURITY` | `/api/v1/categories/auth-sessions/{login,logout,me,session,rotate}` | `auth_sessions` | Login anonim + Hamı |
| 3 | `ACCOUNTS` | `CONFIDENTIAL_PII` | `/api/v1/categories/accounts` | `app_state.teachers` | `RT_SYSADMIN`, `RT_ADMIN` |
| 4 | `CATALOG` | `INTERNAL_REFERENCE` | `/api/v1/categories/catalog` | `app_state.{kafedras,subjects,rooms,calendarEvents,personnel}` | Hamı |
| 5 | `SCHEDULE` | `INTERNAL_REFERENCE` | `/api/v1/categories/schedule` | `app_state.schedule` | Hamı (rol həddi ilə) |
| 6 | `CADETS_CORE` | `CONFIDENTIAL_PII` | `/api/v1/categories/cadets` | `app_state.students` | Hamı (ailə PII silinir) |
| 7 | `CADETS_SENSITIVE_PII` | `CONFIDENTIAL_PII` | `/api/v1/categories/cadets-family`, `/:id/notes` | `app_state.{students.family,studentNotes}` | `RT_SYSADMIN`, `RT_ADMIN`, `RT_INSPECTOR` |
| 8 | `GRADES` | `ACADEMIC_OPERATIONAL` | `/api/v1/categories/grades` | `journal_records(grades)` | Hamı (dərs/kurs həddi ilə) |
| 9 | `ATTENDANCE` | `ACADEMIC_OPERATIONAL` | `/api/v1/categories/attendance` | `journal_records(attendance)` | Hamı (dərs/kurs həddi ilə) |
| 10 | `JOURNAL` | `ACADEMIC_OPERATIONAL` | `/api/v1/categories/journal/{lesson,department,department/approve}` | `journal_records(grades,attendance)` | Hamı / kafedra: `RT_SENIOR_TEACHER` |
| 11 | `EXAMS` | `ACADEMIC_OPERATIONAL` | `/api/v1/categories/exams/{configs,scoreboard,teacher-scoreboard}` | `app_state.exam*` | Hamı (rol həddi ilə) |
| 12 | `CLUBS` | `ACADEMIC_OPERATIONAL` | `/api/v1/categories/clubs` | `app_state.clubs` | `RT_SYSADMIN`, `RT_ADMIN` |
| 13 | `REQUESTS` | `ACADEMIC_OPERATIONAL` | `/api/v1/categories/requests` | `app_state.requests` | Hamı (öz sorğusu/kursu) |
| 14 | `ARCHIVE` | `CONFIDENTIAL_PII` | `/api/v1/categories/archive/{deleted,students}` | `app_state.{archivedStudents,deletedArchive}` | `RT_SYSADMIN`, `RT_ADMIN`, `RT_INSPECTOR` |
| 15 | `ANALYTICS_REPORTS` | `ACADEMIC_OPERATIONAL` | `/api/v1/categories/analytics/{overview,statistics}` | Törəmə + `app_state.aiReports` | `RT_SYSADMIN`, `RT_ADMIN`, `RT_INSPECTOR` |
| 16 | `AUDIT_AND_MONITORING` | `RESTRICTED_SECURITY` | `/api/v1/categories/audit/{changes,api-requests,security-events,alerts}` | `journal_records(auditLog)` + `api_request_logs` + `security_audit_logs` | Audit/Logs: Admin; Alerts: Hamı |
| 17 | `SYSTEM_CONFIG` | `RESTRICTED_SECURITY` | `/api/v1/categories/system/{info,classification}` | `app_state.{settings,personnel}` | `info`: `RT_SYSADMIN`; `classification`: Admin |

#### Pagination Mexanizmi (`backend/src/utils/pagination.ts`)
- Həm `?page=1&limit=50`, həm də `?limit=50&offset=0` parametrləri dəstəklənir (bütün siyahı query sxemlərində `page` regex ilə yoxlanır).
- `/api/v1/categories/*` siyahı endpoint-lərində pagination **məcburi həddlidir** (`DEFAULT_PAGE_SIZE = 50`, `MAX_V1_PAGE_SIZE = 200`), cavab obyektində `pagination: { page, limit, total, totalPages }` və HTTP başlıqlarında `X-Page`, `X-Limit`, `X-Total-Count`, `X-Total-Pages` (CORS `exposedHeaders`-də açıq) qaytarılır.
- Köhnə `/api/*` endpoint-ləri React UI geriyə uyğunluğunu qorumaq üçün `?limit`/`?page` göndərildikdə səhifələyir (max `1000`).

### Gələcək mərhələ / Planlaşdırılan
- React UI-nin köhnə `/api/*` çağırışları mərhələli şəkildə tam `/api/v1/categories/*` endpoint-lərinə və məcburi `{ data, pagination }` zərfinə keçirilə bilər; bu keçid tamamlandıqda köhnə unversioned alias-lar deprecation başlığı ilə bağlanacaq.

---

## 4. Backend və PostgreSQL Əlaqəsi

### Hazırkı vəziyyət (Kod bazasına əsasən)
- **Mərkəzləşdirilmiş Bağlantı Modulu (`backend/src/database/postgres.ts`):**
  - Bütün sorğular tək `pg.Pool` (`max: 10`, `idleTimeoutMillis: 30000`, `connectionTimeoutMillis: 10000`) üzərindən icra olunur.
  - `DATABASE_URL` (və ya `PGHOST`/`PGDATABASE`/`PGUSER`/`PGPASSWORD`) yalnız `.env`-dən oxunur; `DATABASE_SSL=auto` Neon, Supabase, Aiven, Render və `sslmode=require` üçün TLS-i avtomatik aktivləşdirir.
  - `openDedicatedSession(...)` yalnız PostgreSQL session **advisory lock** (`instanceLock.ts`) üçün birbaşa bağlantı saxlayır. Transaction pooler (`-pooler` / port `6543`) aşkarlandıqda açıq xəbərdarlıq verir.
- **Əsas Cədvəllər (`backend/src/database/schema.ts` — 5 cədvəl + 12 read-only view):**
  1. `app_state` (`state_key PK`, `state_json`, `revision`, `created_at`, `updated_at`) — müəllimlər, kursantlar, kafedralar, fənlər, dərs cədvəli, imtahanlar, dərnəklər, sorğular, tənzimləmələr; hər yazma `BEGIN ... COMMIT` tranzaksiyası və `revision` compare-and-swap ilə qorunur.
  2. `journal_records` (`(collection, record_id) PK`, `record_json`, `updated_at`, `journal_records_updated_at_idx`) — qiymət (`grades`), davamiyyət (`attendance`) və əməliyyat auditi (`auditLog`) sətirbəsətir saxlanır; `ChangeTracker` yalnız dəyişən sətirləri batch `unnest(...)` ilə yazır.
  3. `auth_sessions` (`token_id PK`, `token_hash UNIQUE`, `user_id`, `role_token_id CHECK`, `auth_version CHECK >= 1`, `algorithm_version`, `issued_at`, `last_active_at`, `expires_at CHECK > issued_at`, `revoked_at`, `revoked_reason`, `client_ip` + 3 indeks).
  4. `api_request_logs` (`request_id PK`, `requested_at`, `method CHECK`, `path`, `data_category`, `sensitivity`, `actor_id`, `role_token_id`, `token_id`, `status_code CHECK 100..599`, `latency_ms CHECK >= 0`, `client_ip` + 5 indeks).
  5. `security_audit_logs` (`id PK`, `occurred_at`, `event_type CHECK`, `actor_id`, `role_token_id`, `data_category`, `action`, `method CHECK`, `path`, `status_code CHECK`, `client_ip`, `request_id` + 3 indeks).
  - **Read-only View-lar (12 ədəd):** `journal_grades`, `journal_attendance`, `journal_students`, `journal_teachers`, `journal_api_request_logs`, `journal_active_sessions_summary`, `journal_security_audit_logs`, `journal_catalog_subjects`, `journal_schedule`, `journal_exams`, `journal_clubs`, `journal_requests` — parol, token hash və ailə PII sahələrini **heç vaxt** göstərmir.
- **Backup & Restore:** `backend/scripts/database-backup.mjs` (`npm run db:backup`, `db:verify-backup`, `db:restore`) gecə ehtiyat nüsxəsi və həftəlik bərpa yoxlaması üçün hazırdır (`deploy/linux` və `deploy/windows` cədvəlləri ilə).
- **Açıq qeyd (şəffaflıq):** `auth_sessions`, `api_request_logs`, `security_audit_logs` və `journal_records` normal PostgreSQL cədvəlləridir; lakin kursantlar, müəllimlər, cədvəl və imtahanlar hazırda `app_state.state_json` içində saxlandığı üçün onlar arasında SQL səviyyəli `FOREIGN KEY` yoxdur — bütövlük backend servisləri, tranzaksiya rollback və `revision` kilidi ilə qorunur.

### Gələcək mərhələ / Planlaşdırılan
- Baza böyüdükcə `api_request_logs` və `security_audit_logs` cədvəlləri üçün aylıq PostgreSQL partitioning (`PARTITION BY RANGE (requested_at)`) və saxlama müddəti (retention/archive) siyasəti tətbiq ediləcək.
- Çox-instansiyalı işləmə tələb olunarsa, `app_state` tam relasiyalı cədvəllərə (`students`, `teachers`, `schedule_entries` — `FOREIGN KEY` + `ON DELETE RESTRICT`) köçürüləcək və versiyalı SQL miqrasiyaları qoşulacaq.

---

## 5. Token Mexanizmi və Səlahiyyətlər Bölgüsü (RBAC + IDOR)

### Hazırkı vəziyyət (Kod bazasına əsasən)
- **Server-Daxili Şifrələnmiş Token Mühərriki (`backend/src/security/tokenEngine.ts`):**
  - Standart base64-oxunan HS256 JWT istifadə **edilmir** (hətta real `JWT_SECRET` ilə imzalanmış standart HS256/HS384/HS512 JWT gəldikdə backend onu `401` ilə rədd edir).
  - Server `JWT_SECRET` (min. 32 bayt, zəif/əskik olduqda startup dayanır) + isteğe bağlı `TOKEN_PEPPER`-dən `HKDF-SHA256` ilə iki müstəqil açar (`encKey`, `macKey`) çıxarır.
  - Yük (`tokenId`, `id`, `username`, `roleTokenId`, `departmentId`, `scope`, `authVersion`, `algorithmVersion`, `iat`, `exp`) `AES-256-GCM` ilə şifrələnir, sonra `HMAC-SHA256` ilə imzalanır: **`ejt.v1.<base64url(iv|authTag|ciphertext)>.<base64url(mac)>`**.
  - Müddət: mütləq limit default `8 saat` (`JWT_EXPIRES_IN`, Texniki paneldən tənzimlənir); fəaliyyətsizlik limiti (idle timeout): admin/inspektor `30 dəq`, müəllim `60 dəq` (yalnız real istifadəçi hərəkəti `X-User-Activity: 1` sessiyanı canlı saxlayır).
  - Baza doğrulaması: tokenin yalnız `SHA-256` hash-i `auth_sessions`-də saxlanır; `POST /api/auth/session/rotate`, `logout`, parol dəyişikliyi, rol dəyişikliyi və hesab deaktivasiyası köhnə tokeni **dərhal** ləğv edir (`401`).
  - Client ötürməsi: Frontend tokeni `sessionStorage`-da saxlayır və hər sorğuda `Authorization: Bearer <token>` başlığı ilə göndərir (URL query parametrində heç vaxt göndərilmir).

- **5 Sabit Rol Token ID-si və Səlahiyyət Matrisi (`backend/src/security/roleTokens.ts`):**

| Rol Token ID | Kanonik Rol | Əhatə Dairəsi (`scope`) | Nə Edə Bilir | Nə Qadağandır (`403`) |
|---|---|---|---|---|
| `RT_SYSADMIN` | `director` (Texniki admin) | `academy:all` | Bütün akademiya + Texniki panel (`/api/system/*`), bütün sessiyaları bağlamaq, backup/konfiqurasiya | — (sonuncu texniki admin özünü ləğv edə bilməz) |
| `RT_ADMIN` | `director` (Rəhbərlik) | `academy:all` | Hesablar, kursantlar, kataloq, dərs cədvəli, imtahanlar, dərnəklər, hesabatlar, audit (bölmə `rights` daxilində) | Texniki panel (`/api/system/*`), özündən güclü hesab/texniki admin dəyişikliyi |
| `RT_INSPECTOR` | `inspector` | `courses:<kurs:taqım>` | Yalnız təyin edilmiş kurs/taqım kursantları, ailə/qeydlər, jurnallar, imtahanlar, sorğular, hesabatlar | Kənar kurslar (IDOR), İdarəetmə hesab/kataloq, dərnəklər, audit, Texniki panel |
| `RT_SENIOR_TEACHER` | `senior_teacher` | `department:<kafedra>` | Öz dərsləri + yalnız **öz kafedrası** üzrə jurnal baxışı və təsdiqi (`/v1/categories/journal/department`, `/approve`) | Kənar kafedralar (IDOR), hesablar, ailə PII, dərnəklər, audit, Texniki panel |
| `RT_TEACHER` | `teacher` | `lessons:own` | Yalnız `teacherIds` ilə özünə bağlı dərslərdə qiymət, davamiyyət, jurnal yazmaq və öz sorğuları | Kənar müəllimin dərsi/qiyməti (IDOR), rəhbərlik hesabatları, ailə PII, hesablar, audit |

- **Status Kodları:** Token yoxdur/səhvdir/vaxtı bitib/ləğv olunub/idle bitib → **`401 Unauthorized`**; token etibarlıdır, amma rol, bölmə səlahiyyəti (`requireRight`), data kateqoriyası (`requireDataCategory`) və ya obyekt sahibliyi (`ViewerAccess` / kafedra) uyğun deyil → **`403 Forbidden`** (və avtomatik `security_audit_logs`-a `access_denied` kimi yazılır).

### Gələcək mərhələ / Planlaşdırılan
- Frontend-də avtomatik periodik sessiya rotasiyasının (`rotateAuthSession()` artıq `src/app/lib/api.ts`-də hazırdır) arxa fonda cədvəllə işə salınması.
- Qapalı akademiya şəbəkəsində ehtiyac olarsa `HttpOnly; Secure; SameSite=Strict` cookie rejimli token daşınmasına keçid.

---

## 6. Təhlükəsizlik Mexanizmləri və Risklər

### Hazırkı vəziyyət (Kod bazasına əsasən)
| Sahə | Tətbiq Edilən Mexanizm | Təsdiqləyən Test / Sübut |
|---|---|---|
| **Parol təhlükəsizliyi** | `bcrypt` hash (4 worker thread), parol gücü yoxlaması, düz mətn parol saxlanmır və cavabda/logda çıxmır; səhv login cavabı naməlum istifadəçi ilə eyni mətn və eyni vaxtdadır | `password-policy.test.mjs`, `security.test.mjs` |
| **Brute-force qoruması** | `(IP, username)` üzrə 5 səhv / 15 dəq bloklama, hesab üzrə eksponensial gecikmə (`Retry-After`), `loginLimiter` (50/10 dəq), `sessionRotateLimiter`, `apiLimiter` (600/15 dəq) | `login-pacing.test.mjs`, `security.test.mjs` |
| **SQL Injection qorunması** | Bütün PostgreSQL sorğuları yalnız parametrizə olunmuş `$1..$N` formalı `pg` çağırışları ilə yazılır; string birləşdirmə yoxdur | `pentest-criteria.test.mjs`, `unified-db-repositories.test.mjs` |
| **Mass Assignment / Input Validation** | `validateRequestBody/Query/Params` yalnız icazəli sahələri buraxır; əlavə və server sahələri (`roleTokenId`, `systemAdmin`, `authVersion`, `constructor`) `400` ilə rədd edilir; `protectAdminFields` adi istifadəçini `403` ilə dayandırır | `validation-contracts.test.mjs`, `http-surface.test.mjs`, `pentest-criteria.test.mjs` |
| **IDOR / Obyekt icazəsi** | Müəllim yalnız öz `teacherIds` dərsləri, baş müəllim yalnız öz kafedrası, inspektor yalnız `assignedCourses` kursları üzrə çıxış alır; başqa ID → `403`/`404` | `inspector.test.mjs`, `family-privacy.test.mjs`, `senior-teacher-and-scope.test.mjs`, `pentest-criteria.test.mjs` |
| **HTTP & CORS & Yükləmə** | Helmet CSP (`default-src 'none'`), `Cache-Control: no-store`, `X-Powered-By` söndürülüb, `X-HTTP-Method-Override`/`TRACE`/`PATCH` rədd edilir, sərt CORS (`*` yoxdur), JSON 1MB / Multer MIME+uzantı filtri | `hardening.test.mjs`, `http-surface.test.mjs`, `health-and-upload-boundaries.test.mjs` |
| **Secret & Log Gigiyenası** | Bütün gizli dəyərlər `.env`-dədir (`.gitignore`-dadır); loglarda parol, raw token və query string yazılmır; `check-production-bundle.mjs` server token alqoritminin `dist/`-ə düşməməsini yoxlayır | `apiRequestLog.ts`, `auditLog.ts`, `npm run build:prod` |
| **Frontend XSS & Tabnabbing** | `dangerouslySetInnerHTML`, `innerHTML`, `eval`, `new Function` və `?token=` sıfırdır; çap pəncərələri `escapeHtml(...)` + `opener = null` istifadə edir | Step 4 skanı + `npm run typecheck` + `npm run lint` |
| **Audit & Non-Repudiation** | Bütün sorğular `api_request_logs`-da, `403 access_denied` / giriş / çıxış / rotasiya / mutasiya hadisələri `security_audit_logs`-da, sahə-diff dəyişiklikləri `auditLog`-da saxlanır | `security-audit-and-schema.test.mjs`, `verify-free-db.mjs` |
| **Asılılıq Auditi** | `npm run audit:production` (root + backend production paketləri) **0 zəiflik** göstərir | `npm run audit:production` |

### Gələcək mərhələ / Planlaşdırılan və Açıq Risklər (İnfrastruktur Sərhədi)
1. **HTTPS/TLS və HSTS:** İstehsalda reverse proxy (Nginx/Apache) üzərində məcburi TLS sertifikatı və HSTS başlığı konfiqurasiya edilməlidir; Express loopback (`127.0.0.1`) arxasında qalmalıdır.
2. **Brauzer `sessionStorage` riski:** Token `sessionStorage`-da olduğu üçün eyni origin-də işləyən mümkün XSS kodu ona çata bilər (XSS riski kodda aradan qaldırılıb, lakin tam `HttpOnly` cookie mexanizmi gələcək sərtləşdirmə mərhələsidir).
3. **Proses-daxili rate-limiter:** Cari `express-rate-limit` tək backend prosesində işləyir; gələcəkdə multi-instance klasterə keçilərsə Redis store lazımdır.
4. **Dev-toolchain `picomatch` xəbərdarlığı:** Yalnız development/build alətlərində (Vite/ESLint zənciri) upstream patch gözləyir; production backend və statik frontend-də mövcud deyil (`SECURITY.md`).

---

## 7. Yoxlama / Təqdimat Üçün Qısa Danışıq Xülasəsi

> **1) Sistemin ümumi quruluşu (30 saniyəlik cavab):**  
> "Elektron Jurnal üç qatlı arxitektura ilə qurulub: React + TypeScript frontend, Express + TypeScript backend və vahid PostgreSQL verilənlər bazası. Bütün biznes qaydaları, rol yoxlamaları və məlumat filtrləri server tərəfində icra olunur; frontend-də düymələrin gizlədilməsi təhlükəsizlik sərhədi sayılmır. Sistem 17 rəsmi data kateqoriyasına bölünüb və hər kateqoriyanın ayrıca `/api/v1/categories/*` endpoint-i var."

> **2) Token və səlahiyyət (RBAC + IDOR) məntiqi:**  
> "İstifadəçi daxil olduqda parolu `bcrypt` ilə yoxlanır və standart oxuna bilən JWT əvəzinə öz server-daxili şifrələnmiş token mühərrikimiz (`HKDF + AES-256-GCM + HMAC-SHA256`, `ejt.v1.*`) ilə token yaradılır. Tokenin içində istifadəçi ID-si, sabit Rol Token ID-si (`RT_SYSADMIN`, `RT_ADMIN`, `RT_INSPECTOR`, `RT_SENIOR_TEACHER`, `RT_TEACHER`), kafedra və əhatə dairəsi (`scope`) şifrələnmiş şəkildə saxlanır, bazada isə yalnız onun SHA-256 hash-i yazılır. Hər sorğuda backend həm tokenin imzasını, həm bazadakı ləğv statusunu, həm rolu, həm də obyekt sahibliyini (müəllim öz dərsi, baş müəllim öz kafedrası, inspektor öz kursu) yoxlayır. Etibarsız token `401`, kənar resurs və ya rol uyğunsuzluğu `403` qaytarır və `403` cəhdləri avtomatik `security_audit_logs` cədvəlinə yazılır."

> **3) Vahid PostgreSQL və lokal/bulud testdən istehsal serverinə keçid:**  
> "Hazırda bütün sorğular, aktiv sessiyalar, audit qeydləri və jurnal məlumatları tək vahid PostgreSQL bazasında (5 əsas cədvəl + 12 read-only view) cəmlənib. Sistem canlı Neon PostgreSQL 18.7 üzərində bütün 17 kateqoriya üzrə test olunub və avtomatik backend testləri keçib. İstehsal serverinə keçid üçün kod dəyişikliyi tələb olunmur: yalnız `.env`-də istehsal `DATABASE_URL`, `JWT_SECRET` və `TOKEN_PEPPER` verilir, Nginx/Apache HTTPS reverse proxy arxasında `deploy/` skriptləri ilə işə salınır və avtomatik gecə backup/restore yoxlaması aktivləşdirilir."

