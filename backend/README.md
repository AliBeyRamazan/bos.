# Elektron Jurnal Backend

Backend TypeScript dilində yazılmış Node.js/Express API-sidir. Real yerləşdirmələrdə PostgreSQL istifadə olunur; lokal təqdimat rejimində isə eyni route və servis kodu brauzerdə yaddaşdaxili demo verilənlər bazası üzərində işləyir.

## Tələblər və konfiqurasiya

Layihənin kök qovluğunda `.env` faylı yaradın. Backend onu həmin yerdən oxuyur. Minimum olaraq aşağıdakıları təyin edin:

```env
JWT_SECRET=<ən azı 32 təsadüfi bayt, məsələn aşağıdakı əmrin çıxışı>
DATABASE_URL=postgres://jurnal_app:<parol>@127.0.0.1:5432/jurnal
```

İmzalama açarını bir dəfə generasiya edin; server 32 baytdan qısa açarı və ya nümunə dəyəri qəbul etmir:

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```

Faydalı opsional parametrlər:

| Dəyişən | Standart dəyər | Təyinatı |
| --- | --- | --- |
| `PORT` | `5000` | API portu |
| `HOST` | `127.0.0.1` | Dinləmə ünvanı; reverse proxy arxasında loopback nəzərdə tutulub |
| `TRUST_PROXY` | `loopback` | Express proxy etibar parametri; real proxy topologiyasına uyğun təyin edin |
| `JWT_EXPIRES_IN` | `8h` | İmzalanmış bearer token-in ömrü (`Texniki panel` 1–24 saat arası başqa dəyər qoya bilər) |
| `REPORT_SETTLE_SECONDS` | `60` | Yalnız jurnal dəyişdikdə rəhbərlik və ya inspektor hesabatının nə qədər köhnə qala biləcəyi (`0`: həmişə aktual) |
| `CORS_ORIGINS` | boş | API-yə müraciət edə bilən əlavə brauzer mənşələri (vergüllə ayrılmış); API ilə eyni hostdan açılan səhifə üçün əlavə etmək lazım deyil |
| `API_RATE_LIMIT_MAX` | `600` | Hər 15 dəqiqədə bir müştəri üçün maksimum API sorğusu |
| `BACKEND_INSTANCE_COUNT` | `1` | Elan olunmuş backend proses sayı; `1` olaraq saxlayın |
| `GEMINI_API_KEY` | boş | Opsional Gemini inteqrasiyasını aktivləşdirir |

Verilənlər bazası və ehtiyat nüsxələr üçün [`../.env.example`](../.env.example) və [DEPLOYMENT.md](../DEPLOYMENT.md) fayllarına baxın.

Real akademiya məlumatları üçün heç vaxt demo giriş məlumatlarını və ya demo build-ini istifadə etməyin. Verilənlər bazası URL-i və JWT açarı server tərəfində qalmalı və frontend-in `VITE_*` dəyişənlərinə əlavə edilməməlidir.

## Quraşdırma və işə salma

```bash
npm install --prefix backend
npm run db:init --prefix backend          # cədvəlləri yaradır (hər başlanğıcda da avtomatik icra olunur)
npm run db:create-admin --prefix backend -- --login <pasport ID> --name <ad> --surname <soyad>
npm run dev:full
```

`npm run dev:full` əmri backend-i və Vite frontend-i birlikdə işə salır. API standart olaraq `5000` portunda dinləyir; Vite frontend-i `5174` portunda açır və `/api` sorğularını API-yə proxy edir. Real lokal backend üçün frontend mühitində `VITE_USE_MOCK_API=false` təyin edin.

Production əmrləri:

```bash
npm run build --prefix backend
npm start --prefix backend
```

Backend standart olaraq loopback ünvanına bağlanır. Onu HTTPS təmin edən və host/proxy başlıqlarını düzgün ötürən reverse proxy arxasına yerləşdirin (`X-Forwarded-Host` başlığı API-yə proxy arxasında öz səhifəsini tanımağa imkan verir). Digər mənşələr `CORS_ORIGINS` dəyişəninə yazılır.

## PostgreSQL yaddaşı və proses sayı

`app_state` cədvəli tətbiqin vəziyyət snapshot-unu, `journal_records` cədvəli isə hər qiymət, davamiyyət qeydi və audit yazısı üçün ayrıca sətir saxlayır (`src/database/schema.ts`). Servislər prosesdaxili snapshot üzərində oxuma/yazma edir və yazışları növbələyir. **Tək backend nüsxəsi** işlədin: xüsusi verilənlər bazası sessiyası PostgreSQL advisory lock saxlayır və eyni baza üçün ikinci prosesin açılmasına icazə vermir. Köhnə `APP_STATE_MULTI_INSTANCE_ACK` bayrağı bu kilidi keçə bilməz. Snapshot reviziya yoxlamaları köhnəlmiş yazışlara qarşı əlavə qoruma təmin edir.

Verilənlər bazası əmrləri (`--prefix backend`): `db:test` (bağlantı və cədvəllər), `db:init`, `db:create-admin`, `db:backup`, `db:verify-backup`, `db:restore`; bax: [DEPLOYMENT.md](../DEPLOYMENT.md).

## Əsas API qrupları

Bütün route-lar `/api` altında quraşdırılıb.

- `/auth`: giriş, sessiya profili, öz şifrəsini dəyişmə və çıxış (unudulmuş şifrə administrator tərəfindən sıfırlanır).
- `/students`, `/grades`, `/attendance`, `/schedule`: jurnal qeydləri və dərs cədvəlinin idarə olunması.
- `/admin`, `/archive`, `/requests`: akademiya idarəetməsi, silinmiş məlumatlar arxivi və sorğular.
- `/statistics`, `/exams`, `/alerts`: çıxarışlar, hesabatlar, imtahan sxemləri/nəticələri və xəbərdarlıqlar.
- `/audit`, `/monitoring`: əməliyyat jurnalı qeydləri və əməliyyat vəziyyəti.
- `/ai`: opsional AI hesabatları və inteqrasiya endpoint-ləri.

Qorunan route-lar bearer JWT autentifikasiyası və backend səlahiyyət yoxlamalarından istifadə edir. `/api/health` ictimaidir; `/api/health/db` administrator tələb edir.

## İdxal və ixrac

- Dərs cədvəli idxalı JSON və DOCX fayllarını qəbul edir.
- Kursant idxalı JSON qəbul edir.
- İmtahan nəticələri imtahan ekranının dəstəklədiyi formatlarla idxal oluna bilər.
- Brauzer idxal dialoqları cədvəl fayllarını, PDF-ləri və şəkilləri lokal olaraq oxuyur, yoxlanılmış öncədən baxış göstərir və bu API-lərə strukturlaşdırılmış JSON göndərir. Dərs cədvəli yükləmə endpoint-inin özü DOCX/JSON qəbul edir.
- Hesabat ekranları PDF və Excel iş kitabı (`.xlsx`) ixracı təqdim edir.

## Testlər

```bash
npm run test:backend
```

Real PostgreSQL inteqrasiya yoxlaması Docker və uyğun PostgreSQL imici tələb edir:

```bash
npm run test:integration --prefix backend
```

Bu əmr yalnız loopback-a bağlı müvəqqəti `postgres:18-alpine` konteyneri, superuser olmayan tətbiq rolu və ayrıca verilənlər bazaları yaradır. Server yenidən başladılması zamanı məlumatların qorunmasını, paralel hesab yaradılmasını və illik kurs keçidini yoxlayır, ikinci backend-in qoşulmasını bloklayır və real ehtiyat nüsxə/bərpa prosesini sınaqdan keçirir. Bitdikdən sonra konteyner və müvəqqəti fayllar silinir. `PG_TEST_IMAGE` başqa test PostgreSQL imici seçmək üçün istifadə oluna bilər. Bu əmr heç vaxt tətbiqin konfiqurasiya olunmuş canlı bazasından istifadə etmir. Mərhələ skripti xüsusi test bazasına qarşı əl ilə də işlədilə bilər; vəziyyəti ayırmaq üçün `IT_STATE_FILE` istifadə edin.

### Yük və sui-istifadə skriptləri (k6)

`backend/tests/perf/` qovluğunda k6 skriptləri yerləşir; onları yalnız test bazası ilə işləyən test backend-inə qarşı işlədin. k6-nı ayrıca quraşdırın (<https://k6.io/docs/get-started/installation/>), backend-i başladın və məsələn `k6 run backend/tests/perf/k6-stress.js` icra edin.

| Skript | Təyinatı |
|---|---|
| `k6-smoke.js` | admin, cədvəl, kursantlar, qiymətlər və davamiyyət üzərində yarat/sil dövrəsi (məlumat yazır) |
| `k6-stress.js` | yalnız oxuma yükü |
| `k6-schedule-upload.js`, `k6-schedule-overload-upload.js`, `k6-schedule-overload-crud.js` | dərs cədvəli yükləmə və həddindən artıq yüklənmə (məlumat yazır) |
| `k6-auth-bruteforce.js`, `k6-rate-limit.js` | şifrə təxmin etmə və sorğu limitləri |
| `k6-idor.js` | hesablararası giriş icazəsi yoxlamaları |

Mühit dəyişənləri: `BASE_URL` (standart `http://localhost:5000`), `LOGIN_USER` və `LOGIN_PASS` (məcburi), `BAD_PASS` (brute-force və rate-limit skriptləri), `SCHEDULE_TEACHER` (opsional), `NEW_USER_PASS_PREFIX` (IDOR skripti).

`npm run test:coverage --prefix backend` (repozitoriyanın kökündən) bütün backend test dəstini coverage limitləri ilə işlədir və `coverage/backend/index.html` faylını yaradır. Build inventarı yüklənməmiş runtime fayllarını sıfır sətir əhatəsi kimi hesablayır. PostgreSQL inteqrasiya testi ilə ardıcıl işlədin, çünki hər iki əmr `backend/dist` qovluğunu yenidən qurur. Risk xəritəsi, metrikalar və məhdudiyyətlər üçün [TESTING.md](../TESTING.md) faylına baxın.
Backend üzrə ümumi sətir əhatəsi limiti 100%-dir. [13 noyabr hesabatı](../docs/archive/TEST_COVERAGE_100_REPORT_2026-11-13.md) müstəqil şəkildə yoxlanılmış Node 24/26 nəticələrini və bu faizin əhatə dairəsini sənədləşdirir.

Kök layihədə həmçinin Playwright UI testləri (`npm run test:ui`) və real-fetch brauzer müştəri testləri (`npm run test:api-client`) mövcuddur. Layihənin tam icmalı üçün [README.md](../README.md) və production yerləşdirmə qeydləri üçün [DEPLOYMENT.md](../DEPLOYMENT.md) sənədlərinə baxın.
