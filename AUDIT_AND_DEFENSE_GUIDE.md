# Elektron Jurnal — Texniki Yoxlama, Təhlükəsizlik və Müdafiə Hesabatı

**Tarix:** 26 Noyabr 2026  
**Branch:** `feat/data-categories-token-engine`  
**Texnologiyalar:** React 18 + Vite 6 + TypeScript (Frontend), Express 4 + TypeScript + PostgreSQL 18 (Backend).

---

## 1. Arxitektura: Server — API — Vahid PostgreSQL Əlaqəsi (Təqdimat Üçün Qısa İzah)

Sistem üç aydın qata bölünüb:
1. **Frontend (React/Vite):** İstifadəçi interfeysi heç vaxt verilənlər bazasına birbaşa qoşulmur; bütün əməliyyatları `Authorization: Bearer <token>` başlığı ilə Backend API-yə göndərir. İstehsal (production) paketində demo rejimi və token yaratma alqoritmi **qətiyyən mövcud deyil** (`npm run check:bundle` ilə avtomatik yoxlanılır).
2. **Backend API (Express):** Hər sorğu sabit təhlükəsizlik zəncirindən keçir:
   - `Helmet` (CSP `default-src 'none'`), sərt `CORS`, `X-Powered-By` söndürülüb, `Cache-Control: no-store`
   - `httpMethodSecurity` (`X-HTTP-Method-Override`, `TRACE`, `PATCH` bloklanır) və rate-limiter-lər
   - `authMiddleware` (server-daxili şifrələnmiş token doğrulaması + bazadakı `auth_sessions` hash/ləğv yoxlaması + canlı `roleTokenId` + `authVersion`)
   - `requireDataCategory(...)` (17 Data Kateqoriyası üzrə rol icazəsi və `X-Data-Category` başlığı)
   - `requireAdmin` / `requireAdminOrInspector` / `requireSystemAdmin` + `requireRight` (bölmə səlahiyyətləri)
   - `validateRequestBody/Query/Params` (Mass Assignment qoruması)
   - `apiRequestLogMiddleware` + `auditTrail` (bütün oxuma/yazma sorğuları və `403 access_denied` hadisələri vahid bazaya yazılır)
3. **Vahid PostgreSQL Verilənlər Bazası (`backend/src/database/postgres.ts` + `schema.ts`):**
   Bütün API sorğuları və sistem məlumatları **tək PostgreSQL bazasında** cəmlənib (5 əsas cədvəl + 12 read-only `journal_*` view):
   - `app_state` — akademiya kataloqu, kursantlar, hesablar, dərs cədvəli, imtahanlar, dərnəklər, tənzimləmələr (`revision` ilə yarış qoruması + `instanceLock` advisory lock)
   - `journal_records` — hər qiymət, davamiyyət və dəyişiklik auditi sətri ayrıca row kimi (`collection`, `record_id`, indekslənmiş)
   - `auth_sessions` — bütün sessiyaların **yalnız SHA-256 hash-i**, `role_token_id`, `auth_version`, bitmə və ləğv vaxtı (`CHECK` məhdudiyyətləri ilə)
   - `api_request_logs` — hər `/api/*` sorğusunun izi (`data_category`, `role_token_id`, `token_id`, `status_code`, `latency_ms` — query string, parol və token yazılmır)
   - `security_audit_logs` — `login_success`, `login_failed`, `access_denied` (`403`), `token_rotated`, `logout`, `data_mutation` hadisələri

---

## 2. Token Necə Yaranır, Göndərilir və Səlahiyyətlər Necə Ayrılır? (Şifahi İzah)

1. **Giriş (Login):** İstifadəçi `POST /api/auth/login` (və ya `/api/v1/categories/auth-sessions/login`) ünvanına pasport ID və şifrə göndərir. Şifrə worker thread-də `bcrypt` ilə yoxlanılır (naməlum istifadəçi və səhv parol eyni cavab və eyni vaxtla qayıdır; `(IP, login)` üzrə 5 səhvdə müvəqqəti bloklanır).
2. **Öz Server-Daxili Token Alqoritmimiz (`backend/src/security/tokenEngine.ts`):**
   - Standart base64 oxunan JWT istifadə olunmur. Server `JWT_SECRET` + `TOKEN_PEPPER`-dən `HKDF-SHA256` ilə iki müstəqil açar (`encKey` və `macKey`) çıxarır.
   - Tokenin daxili yükü (`tokenId`, `userId`, `username`, `roleTokenId`, `departmentId`, `scope`, `authVersion`, `iat`, `exp`) `AES-256-GCM` ilə şifrələnir və üzərindən `HMAC-SHA256` imzalanır (**Encrypt-then-MAC**, format: `ejt.v1.<şifrələnmiş_zərf>.<mac>`).
   - Client tokenin içini oxuya və ya `jwt.decode` ilə aça bilmir; alqoritm yalnız serverdə qalır.
   - Eyni anda tokenin yalnız `SHA-256` hash-i PostgreSQL `auth_sessions` cədvəlinə yazılır.
3. **Göndərmə və Doğrulama:** Frontend tokeni `sessionStorage`-da saxlayır və hər sorğuda `Authorization: Bearer ejt.v1...` başlığı ilə göndərir. Backend hər sorğuda:
   - `timingSafeEqual` ilə MAC-ı yoxlayır, `AES-256-GCM` ilə deşifrələyir, vaxtını (`exp`) və fəaliyyətsizlik limitini (`idleMinutes`) yoxlayır;
   - `auth_sessions`-də hash uyğunluğunu və ləğv edilmədiyini yoxlayır (`logout`, parol dəyişikliyi, rol dəyişikliyi və `POST /api/auth/session/rotate` köhnə tokeni dərhal `401` edir);
   - Hesabın canlı `roleTokenId` və `scope` dəyərini bazadan yenidən təsdiqləyir.
4. **Rol Token ID-ləri və Obyekt Səviyyəli (IDOR) Bölgüsü:**
   - **`RT_SYSADMIN`** (`director` — Texniki administrator): tam akademiya + Texniki panel (`/api/system/*`).
   - **`RT_ADMIN`** (`director` — Rəhbərlik): akademiya üzrə idarəetmə, hesablar, kataloq, hesabatlar, audit.
   - **`RT_INSPECTOR`** (`inspector` — İnspektor): yalnız təyin edilmiş kurs/taqımlar üzrə (`assignedCourses`) kursant, jurnal, imtahan, sorğu və hesabatlar.
   - **`RT_SENIOR_TEACHER`** (`senior_teacher` — Baş müəllim): öz dərsləri + yalnız **öz kafedrası** üzrə jurnal nəzarəti və təsdiqi (`/api/v1/categories/journal/department`, `/approve`; başqa kafedra → `403`).
   - **`RT_TEACHER`** (`teacher` — Müəllim): yalnız `teacherIds` ilə özünə bağlı dərslər, qiymətlər, davamiyyət və öz sorğuları.

## 3. 17 Data Kateqoriyası və Ayrılmış API Marşrutları (`/api/v1/categories/*`)

Hər bir data kateqoriyasının ayrıca endpoint-i, `requireDataCategory(...)` qoruyucusu, DTO filtrasiyası və vahid bazada sorğu izi var:

1. `PUBLIC_META` → `/api/v1/health`, `/api/v1/categories/public-meta`
2. `AUTH_SESSIONS` → `/api/v1/categories/auth-sessions/{login,logout,me,session,rotate}`
3. `ACCOUNTS` → `/api/v1/categories/accounts` (yalnız admin; parollar silinir, səhifələnmiş)
4. `CATALOG` → `/api/v1/categories/catalog` (kafedralar, fənlər, otaqlar, təqvim)
5. `SCHEDULE` → `/api/v1/categories/schedule`
6. `CADETS_CORE` → `/api/v1/categories/cadets` (ailə PII sahələri tam təmizlənir, məcburi pagination)
7. `CADETS_SENSITIVE_PII` → `/api/v1/categories/cadets-family` (yalnız rəhbərlik və kurs üzrə inspektor; müəllim → `403`)
8. `GRADES` → `/api/v1/categories/grades`
9. `ATTENDANCE` → `/api/v1/categories/attendance`
10. `JOURNAL` → `/api/v1/categories/journal/lesson`, `/journal/department`, `/journal/department/approve`
11. `EXAMS` → `/api/v1/categories/exams/{configs,scoreboard,teacher-scoreboard}`
12. `CLUBS` → `/api/v1/categories/clubs` (yalnız admin)
13. `REQUESTS` → `/api/v1/categories/requests`
14. `ARCHIVE` → `/api/v1/categories/archive/{deleted,students}`
15. `ANALYTICS_REPORTS` → `/api/v1/categories/analytics/{overview,statistics}`
16. `AUDIT_AND_MONITORING` → `/api/v1/categories/audit/{changes,api-requests,security-events,alerts}`
17. `SYSTEM_CONFIG` → `/api/v1/categories/system/{info,classification}`

---

## 4. Tapılan və Bağlanan Boşluqların Siyahısı

| # | Aşkarlanan Boşluq / Çatışmazlıq | Tətbiq Edilən Həll |
|---|---|---|
| 1 | Standart HS256 JWT payload-ı client tərəfdə `jwt.decode` ilə oxuna bilirdi | Server-daxili şifrələnmiş `tokenEngine.ts` (`HKDF + AES-256-GCM + HMAC-SHA256`, `ejt.v1.*`) tətbiq olundu; standart HS256/HS384/HS512 JWT-lər `401` ilə rədd edilir |
| 2 | Aktiv sessiyalar yalnız RAM-da saxlanılırdı, vahid bazada izlənilmirdi | PostgreSQL `auth_sessions` cədvəli əlavə edildi (yalnız SHA-256 hash, `role_token_id`, `revoked_at`, `CHECK` məhdudiyyətləri) + `POST /api/auth/session/rotate` |
| 3 | Yalnız seçilmiş yazma əməliyyatları loglanırdı; `GET` oxumaları və `403 access_denied` qeydə alınmırdı | `api_request_logs` (bütün sorğular) və `security_audit_logs` (`403 access_denied`, `login_success`, `login_failed`, `token_rotated`, `logout`, `data_mutation`) vahid bazada quruldu |
| 4 | Qarışıq endpoint-lər (`/api/admin/*`, `/api/students/*`) birdən çox data kateqoriyasını birləşdirirdi | 17 Data Kateqoriyası rəsmiləşdirildi (`dataClassification.ts`), `requireDataCategory` bütün `/api/*` və `/api/v1/categories/*` marşrutlarına bağlandı |
| 5 | `CADETS_CORE` sorğusunda `familyStatus`/`guardian` PII sahələrinin sızma riski | `GET /api/v1/categories/cadets` cavabları `sanitizeCategoryRecord('CADETS_CORE', ...)` ilə filtrasiya edildi; ailə məlumatı `CADETS_SENSITIVE_PII` kateqoriyasına ayrıldı |
| 6 | Kafedra üzrə `senior_teacher` (Baş Müəllim) nəzarət/təsdiq rolu və kafedra IDOR qoruması yox idi | `RT_SENIOR_TEACHER` + `departmentId`/`scope` token yükü + `/journal/department` və `/approve` (kənar kafedra → `403`) əlavə edildi |
| 7 | Siyahı endpoint-lərində `?page=` və məcburi max limit həddi standart deyildi | `pagination.ts` yeniləndi (`page`, `limit`, `total`, `totalPages`, `X-Page`/`X-Limit`/`X-Total-Count`/`X-Total-Pages`, v1-də max `200`) |
| 8 | Pulsuz bulud PostgreSQL (Neon/Supabase) üçün TLS və pooler xəbərdarlığı yox idi | `postgres.ts`-ə avtomatik TLS (`DATABASE_SSL=auto`) və transaction-pooler aşkarlaması, `.env.free-db.example` və `db:verify:free` əlavə edildi |
| 9 | `auditLog.ts`-də dublikat qayda, köhnə kök hesabatları və qarışıq/emoji şərhlər | Dublikat silindi, 9 köhnə hesabat `docs/archive/`-ə köçürüldü, `validation.ts`/`rateLimiter.ts`/`permissions.ts` şərhləri təmizləndi |
| 10 | Server token alqoritminin frontend `dist/` paketinə sızma riski | `vite.config.ts` shim + `scripts/check-production-bundle.mjs` avtomatik sızma yoxlaması əlavə edildi |

## 5. Lokal və Canlı Neon Test Mühitində İşə Salma Əmrləri

```bash
# 1. Asılılıqlar (root + backend)
npm ci && npm ci --prefix backend

# 2. .env faylını doldurun (JWT_SECRET >= 32 bayt + Neon Direct DATABASE_URL)
# Nümunə üçün bax: .env.free-db.example

# 3. Canlı PostgreSQL (Neon) üzərində server, 5 vahid cədvəl, /api/v1/health, Rol Token ID-lər, rotation və 403 audit yoxlaması
npm run db:verify:free --prefix backend

# 4. Canlı PostgreSQL (Neon) üzərində bütün 17 Data Kateqoriyasının izolyasiya və baza sorğu testi
npm run test:categories:pg --prefix backend

# 5. Statik yoxlama, təhlükəsizlik auditi, demo və istehsal paketi yoxlaması
npm run typecheck && npm run lint && npm run audit:production && npm run test:demo && npm run build:prod

# 6. Tam backend server (real PostgreSQL ilə) + frontend
npm run dev:full
```

---

## 6. İnfrastruktur və İstismar Səviyyəsində İnsan Nəzarəti Tələb Edən Məqamlar (Faktiki Sərhəd)

Tətbiq kodunun daxilindəki bütün yoxlanılmış boşluqlar bağlanıb; istehsal mühitinə çıxmazdan əvvəl server/infrastruktur komandası aşağıdakıları təsdiqləməlidir:
1. **Reverse Proxy & TLS:** Backend `HOST=127.0.0.1` üzərində saxlanmalı, HTTPS + HSTS Nginx/Apache tərəfində sonlandırılmalı, `TRUST_PROXY` proxy ünvanına uyğunlaşdırılmalıdır.
2. **İstehsal açarları:** `.env`-də güclü `JWT_SECRET` və ayrıca `TOKEN_PEPPER` təyin olunmalı, `.env` və backup faylları yalnız admin oxuyacaq hüquqlarla saxlanmalıdır.
3. **Verilənlər bazası arxitekturası qeydi:** `auth_sessions`, `api_request_logs`, `security_audit_logs` və `journal_records` normal PostgreSQL cədvəlləridir; kataloq/kursant/cədvəl məlumatları isə layihənin seçilmiş `app_state` + `revision` + `instanceLock` (tək backend instansiyası) modeli ilə saxlanır və read-only `journal_*` view-ları üzərindən təqdim edilir.
4. **Dev-toolchain xəbərdarlığı:** Production asılılıq ağacında (`npm run audit:production`) **0 zəiflik** var; yalnız development build alətlərindəki upstream `picomatch` xəbərdarlığı `SECURITY.md`-də sənədləşdirilib və production backend/frontend-ə daxil olmur.
