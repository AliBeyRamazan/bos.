# Yerləşdirmə Qeydləri

## Frontend rejimi və API ünvanı

Production build-lər standart olaraq real API-dən istifadə edir. Production build yalnız `VITE_USE_MOCK_API=true` açıq şəkildə təyin edildikdə demo rejimini daxil edir; real yerləşdirmədə bunu təyin etməyin. İnkişaf (development) rejimi `VITE_USE_MOCK_API=false` verilmədikcə demo rejimində işləyir.

Frontend öz API baza URL-ini bu ardıcıllıqla müəyyən edir:

1. İş zamanı `window.__APP_CONFIG__.API_BASE_URL` (yerləşdirilmiş `config.js` faylında təyin olunur).
2. Build zamanı `VITE_API_BASE_URL`.
3. Eyni mənşəli (same-origin) standart olaraq `/api`.

Veb server sorğuları reverse proxy ilə backend-ə ötürdükdə `/api` istifadə edin. API başqa mənşədə (origin) yerləşirsə, baza URL-ini konfiqurasiya edin və frontend mənşəyini `CORS_ORIGINS` siyahısına əlavə edin (aşağıya baxın).

## Backend

`DATABASE_URL` və `JWT_SECRET` dəyişənlərini server mühitində və ya layihə kökündəki `.env` faylında saxlayın; onları frontend build dəyişənlərinə qoymayın. Backend standart olaraq `127.0.0.1` ünvanına bağlanır. Onu reverse proxy arxasından təqdim edin, HTTPS-i proxy-də sonlandırın və `TRUST_PROXY` parametrini proxy yoluna uyğun tənzimləyin. API ilə eyni hostdan təqdim olunan səhifə üçün CORS qeydi lazım deyil; digər mənşələri `CORS_ORIGINS` dəyişənində göstərin (vergüllə ayrılmış, məsələn LAN inkişaf serveri üçün `http://172.16.8.39:5173`).

`JWT_SECRET` ən azı 32 təsadüfi baytdan ibarət olmalıdır; server `.env.example` faylındakı nümunə dəyər ilə başlamaqdan imtina edir. Onu bu əmrlə yaradın:
`node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"`. Sessiya ən çox səkkiz saat davam edir (`JWT_EXPIRES_IN`, standart `8h`) və fəaliyyətsizlik olduqda daha tez bitir (bax: aşağıdakı "Sessiyalar, giriş limitləri və şifrələr" bölməsi).

## Verilənlər bazası (PostgreSQL)

Jurnal məlumatlarını PostgreSQL 16 və ya daha yeni versiyada saxlayır; versiya 18 tövsiyə olunur (18.6 ilə test edilib). Onu jurnalın serverində quraşdırın (Windows: postgresql.org saytından quraşdırıcı; Linux: distributivin paketləri) və yalnız `localhost` üzərində dinləməsini təmin edin.

**Jurnalın rolu və verilənlər bazası.** `postgres` istifadəçisi kimi (məsələn `psql` daxilində):

```sql
CREATE ROLE jurnal_app LOGIN PASSWORD '<uzun təsadüfi parol>';
CREATE DATABASE jurnal OWNER jurnal_app ENCODING 'UTF8' TEMPLATE template0;
REVOKE ALL ON DATABASE jurnal FROM PUBLIC;
-- Həftəlik bərpa yoxlaması üçün (bax: "Ehtiyat nüsxələr"): yoxlamanın üzərinə yaza biləcəyi ikinci baza.
CREATE DATABASE jurnal_restore_check OWNER jurnal_app ENCODING 'UTF8' TEMPLATE template0;
REVOKE ALL ON DATABASE jurnal_restore_check FROM PUBLIC;
```

Bu rol superuser deyil; o, öz bazasının sahibidir və backend hər başlanğıcda cədvəlləri orada yaradır və genişləndirir (`node dist/database/init.js` API-ni işə salmadan eyni əməliyyatı edir). Layihə kökündəki `.env` faylında təyin edin:

```env
DATABASE_URL=postgres://jurnal_app:<parol>@127.0.0.1:5432/jurnal
```

Xüsusi simvolları olan parol URL-də faizlə kodlaşdırılmalıdır (`@` → `%40`, `:` → `%3A`). `pg_hba.conf` faylında bu rola yalnız `127.0.0.1`/`::1` ünvanlarından `scram-sha-256` ilə icazə verin. PostgreSQL başqa kompüterdə işləyirsə, TLS tələb edin: `...?sslmode=verify-full&sslrootcert=<CA faylı>`.

**Nə saxlanılır.** Əsas tətbiq cədvəlləri bütün məlumatları saxlayır: `app_state` (vəziyyətin tək JSON snapshot-u: hesablar, kursantlar, fənlər, dərs cədvəli, sorğular, imtahanlar …), `journal_records` (hər qiymət, davamiyyət qeydi və audit yazısı üçün öz JSON-u ilə ayrıca sətir ki, yadda saxlama yalnız dəyişən sətirləri yazsın), `auth_sessions`, `api_request_logs` və `security_audit_logs`. Hər yadda saxlama reviziya yoxlaması ilə tək tranzaksiyadır; verilənlər bazasının rədd etdiyi yazış yaddaşda da geri qaytarılır. Akademiya ölçülü məlumatlarla test serverində ölçülüb (1 906 kursant, 336 000 jurnal sətri, 169 MB baza): backend 3 saniyəyə başlayır, bir qiymətin saxlanması 3–6 ms çəkir.

**İlk administrator.** Boş bazada heç bir hesab yoxdur. Backend dayandırılmış halda:

```bash
cd backend
node dist/database/createAdmin.js --login <pasport ID> --name <ad> --surname <soyad>
```

Komanda şifrəni soruşur (və ya `NEW_ADMIN_PASSWORD` dəyişənindən oxuyur), backend işləyərkən icradan imtina edir və əməliyyat jurnalına qeyd əlavə edir. Backend-i başladın, daxil olun və digər hesabları `İdarəetmə` bölməsində yaradın. Heç bir administrator daxil ola bilmədikdə eyni əmr yenidən giriş imkanı yaradır. Yaradılan hesab texniki administratordur: `Texniki panel` bölməsini (saytın adı və emblemi, qiymət şkalası, vəzifə və rütbələrin səlahiyyətləri, sessiyalar, texniki iş rejimi, konfiqurasiya faylı) aça bilir və bu hüququ digər admin hesablarına verə bilir. Yeniləmədən əvvəl panelin texniki iş rejimi ("Elan və texniki iş") digər istifadəçiləri mesajla sistemdən çıxarır; yeniləmədən sonra onu söndürün.

**Akademiyanın başlanğıc məlumatları.** Bunlar həmin gün təzə çıxarılmış elektron dərs cədvəlinin ehtiyat nüsxə faylından (`cedvel-ehtiyat-nusxesi.json`, dərs cədvəli saytında "Ehtiyat nüsxə") gəlir:

1. `İdarəetmə` → Kafedralar və fənlər → "Elektron cədvəldən": kafedralar, fənlər (tədris edən kafedrada) və kursların taqımları. Yalnız çatışmayanlar əlavə olunur, buna görə cədvəl dəyişdikdə eyni fayl yenidən yüklənə bilər.
2. Eyni dialoq əməkdaş siyahısını Excel vərəqi kimi verir (soyad, ad, ata adı, kafedra, vəzifə, rütbə, elmi dərəcə). Cədvəldə pasport ID-ləri yoxdur: "Pasport ID" sütununu doldurun və faylı `Giriş hesabları` → "Fayldan idxal et" bölməsindən yükləyin. Boş qalanlar üçün başlanğıc şifrələr yaradılır və giriş vərəqi endirilir; "Qeyd" sütunu yoxlanılmalı sətirləri göstərir (fənlərdən təxmin edilən kafedra, siyahıda fərqli yazılmış ad).
3. `Dərs cədvəli` → `Elektron cədvəldən idxal` bölməsindən eyni faylı yükləyin: MTP mövzuları ilə dərslər, otaqlar, akademik təqvim, fənlərin MTP saatları. Müəllimin dərsləri cədvəldə yazılan ada görə hesaba bağlanır, buna görə bu addımı 2-ci addımdan sonra edin.
4. Kursantlar dərs cədvəlində olmur: hər taqımın siyahısını `Kursantlar və taqımlar` bölməsində yükləyin.
5. Jurnal semestrin ortasında işə salınarsa, Tənzimləmələr → Tədris ili → "Elektron jurnalın başlanğıcı" tarixini ilk iş gününə təyin edin: ondan əvvəlki dərslər kağız jurnalda yazılıb və yazılmamış jurnal kimi sayılmır.

Real dərs cədvəli ilə ölçülüb (12 kafedra, 53 fənn, 77 taqım, 131 müəllim, bir semestrin 19 690 dərsi): hər müəllim öz dərslərinə daxil olur; kataloq 1 saniyədən az, 131 hesab təxminən 4 saniyə, dərs cədvəli isə hər kurs üçün təxminən 2 saniyə çəkir.

**Bir baza üçün bir backend.** Servislər tək yazış növbəsi olan prosesdaxili snapshot üzərində işləyir, buna görə **tək backend nüsxəsi** işlədin:

```env
BACKEND_INSTANCE_COUNT=1
```

Xüsusi verilənlər bazası sessiyası backend-in bütün ömrü boyu advisory lock saxlayır; elan edilmiş saydan asılı olmayaraq eyni baza üçün ikinci backend (eyni və ya başqa kompüterdə) başlamaqdan imtina edir. Köhnə `APP_STATE_MULTI_INSTANCE_ACK` bayrağı bu kilidi keçə bilməz. `app_state` üzərindəki reviziya yoxlaması həmçinin köhnəlmiş yazışları rədd edir. Kilid sessiyası qırılarsa (PostgreSQL yenidən başlayarsa, ona gedən şəbəkə kəsilərsə), backend məlumatları qorumaq üçün `1` çıxış kodu ilə dayanır; `deploy/windows/start-backend.ps1` onu on saniyə sonra yenidən başladır və kompüter yenidən başladıqda PostgreSQL hələ qalxmayıbsa eyni şəkildə gözləyir. Məqsədli şəkildə dayandırılmış backend (`Ctrl+C`, servis dayandırılması) `0` kodu ilə bitir və yenidən başladılmır.

**Hesabatlar və digər sistemlər.** Yalnız oxuma üçün `journal_grades`, `journal_attendance`, `journal_students` və `journal_teachers` view-ları jurnalı şifrələr və ailə məlumatları olmadan adi sütunlar şəklində təqdim edir. Oxuyucu rola yalnız bu view-ları verin:

```sql
CREATE ROLE jurnal_reader LOGIN PASSWORD '<parol>';
GRANT CONNECT ON DATABASE jurnal TO jurnal_reader;
GRANT USAGE ON SCHEMA public TO jurnal_reader;
GRANT SELECT ON journal_grades, journal_attendance, journal_students, journal_teachers TO jurnal_reader;
```

`npm run db:test --prefix backend` server versiyasını, rolu və cədvəlləri göstərir; administratorlar eyni məlumatı `/api/health/db` ünvanında görür.

## Ehtiyat nüsxələr

**Nə icra olunur.** Hər gecə `backend/scripts/database-backup.mjs backup` vahid ardıcıl anın ehtiyat nüsxəsini (`pg_dump`, custom format) Bakı vaxtı ilə `jurnal-<date>_<time>.dump` adı ilə `BACKUP_DIR` qovluğuna manifest (`.json`) ilə birlikdə yazır: manifestdə faylın SHA-256 hash-i, həmin ana olan jurnal sətirlərinin sayı, snapshot-un və hər sətrin yoxlama cəmləri saxlanılır. Ehtiyat nüsxə tamamlanmış sayılmazdan əvvəl arxiv geri oxunur, ikinci nüsxə `BACKUP_COPY_DIR` qovluğuna köçürülür və köhnə nüsxələr silinir: son 14 gün və son 12 ayın hər birinin ilk ehtiyat nüsxəsi saxlanılır (`BACKUP_KEEP_DAYS`, `BACKUP_KEEP_MONTHS`). Hər həftə `... verify` ən yeni ehtiyat nüsxəni yoxlama bazasına bərpa edir, onu sətirbəsətir manifesti ilə müqayisə edir və real itkidən sonra olduğu kimi jurnal yaddaşını həmin nüsxə üzərində işə salır. Administratorların ana səhifəsi son ehtiyat nüsxəni və bərpa yoxlamasını göstərir; ehtiyat nüsxə uğursuz olduqda, 36 saatdan köhnə olduqda, yaxud bərpa yoxlaması uğursuz və ya doqquz gündən köhnə olduqda qırmızı rənglə xəbərdarlıq edir. Akademiya ölçülü məlumatlarla test serverində ehtiyat nüsxə 2 saniyə (4.4 MB), bərpa yoxlaması 7 saniyə çəkib. 2026-11-05 tarixində staging serverdə yenidən yoxlanılıb (PostgreSQL 18, production build, 1,906 kursant, 119,402 qiymət, 232,739 davamiyyət qeydi): ehtiyat nüsxə 7 s (4.6 MB, ikinci yerə köçürüldü), bərpa yoxlaması 26 s (nüsxə ilə eyni, jurnal kopya üzərində açıldı) və Linux taymeri (`OnCalendar`, `deploy/linux` daxilindəki kimi) öz dəqiqəsində işə düşüb `0` çıxış kodu ilə ehtiyat nüsxə yazdı. Ehtiyat nüsxə faylları yalnız sahibi tərəfindən oxuna bilən icazə ilə yazılır (skript icazələri özü təyin edir).

**Tənzimləmələr** (layihə kökündəki `.env`, bax: `.env.example`):

```env
BACKUP_DIR=D:\jurnal-backups
BACKUP_COPY_DIR=\\backup-server\jurnal
RESTORE_CHECK_DATABASE_URL=postgres://jurnal_app:<parol>@127.0.0.1:5432/jurnal_restore_check
PG_BIN=C:\Program Files\PostgreSQL\18\bin
```

`BACKUP_DIR` PostgreSQL məlumatlarının yerləşdiyi diskdən fərqli diskdə olmalıdır; `BACKUP_COPY_DIR` isə başqa kompüterdə (şəbəkə paylaşımı) olmalıdır ki, tək bir nasazlıq hər ikisini itirməsin. PostgreSQL müştəri alətləri (`pg_dump`, `pg_restore`) serverin əsas versiyası ilə eyni və ya daha yeni olmalıdır; `PATH`-da deyilsə, `PG_BIN` onların qovluğunu göstərir. Yoxlama bazası canlı baza olmamalıdır: yoxlama bunu rədd edir və yalnız boş olan və ya əvvəlki yoxlamanın kopyasını saxlayan bazanı təmizləyir.

**Cədvəl.** Windows: bir dəfə administrator hüququ ilə `deploy\windows\register-backup-tasks.ps1` skriptini işə salın (hər gecə 02:30-da ehtiyat nüsxə, bazar günləri 03:30-da yoxlama; server sönülü olduqda buraxılan işə salma açılan kimi icra olunur, uğursuz cəhd üç dəfə təkrarlanır; nüsxə şəbəkə paylaşımına gedirsə `-User DOMAIN\account` istifadə edin). Çıxış `C:\Apache24\logs\elektron-jurnal-backup.log` faylına yazılır. Linux: `deploy/linux` qovluğundakı unit-lər (`systemctl enable --now elektron-jurnal-backup.timer elektron-jurnal-restore-check.timer`).
İlk ehtiyat nüsxəni və yoxlamanı əl ilə işə salın: `npm run db:backup --prefix backend`, sonra `npm run db:verify-backup --prefix backend`.

**İtkidən sonra bərpa.**

1. Backend-i dayandırın.
2. `postgres` istifadəçisi kimi yeni boş verilənlər bazası yaradın:
   `CREATE DATABASE jurnal_new OWNER jurnal_app ENCODING 'UTF8' TEMPLATE template0;`
3. Ən yeni (və ya seçilmiş) ehtiyat nüsxəni ora bərpa edin; əvvəlcə faylın SHA-256 hash-i yoxlanılır, sonra hər sətir manifestlə müqayisə olunur və jurnal yaddaşı onun üzərində işə salınır:

   ```bash
   cd backend
   node scripts/database-backup.mjs restore --file <BACKUP_DIR>/jurnal-<date>_<time>.dump --into postgres://jurnal_app:<parol>@127.0.0.1:5432/jurnal_new
   ```

4. `DATABASE_URL` ünvanını `jurnal_new` bazasına yönəldin (və ya adını dəyişin: `ALTER DATABASE jurnal RENAME TO jurnal_old; ALTER DATABASE jurnal_new RENAME TO jurnal;`), backend-i başladın və daxil olun.
5. View-lar üzərində oxuyucu icazələrini yenidən verin: bərpa prosesi grant-ları daxil etmir.

Ehtiyat nüsxənin alındığı vaxtdan sonra daxil edilmiş məlumatlar (ən çox bir gün) nüsxədə olmur. Bu müddət çoxdursa, point-in-time bərpa üçün PostgreSQL-in fasiləsiz arxivləşdirməsini (WAL) əlavə edin; gecə ehtiyat nüsxələri isə qalır.

**Qorunma.** Ehtiyat nüsxə şifrə hash-ləri daxil olmaqla bütün kursant və hesab məlumatlarını ehtiva edir: `BACKUP_DIR` və ikinci kopyanı yalnız administratorların oxuya biləcəyi şəkildə saxlayın və ehtiyat nüsxələri heç vaxt e-poçtla göndərməyin.

## Veb səhifə təhlükəsizlik başlıqları

Veb səhifənin başlıqları (HTTPS, HSTS, Content Security Policy, frame qorunması) təqdim olunan Apache konfiqurasiyası ilə təyin edilir; bax: aşağıdakı "Apache: HTTPS və reverse proxy" bölməsi.

## Windows köməkçi skriptləri

`deploy/windows/start-backend.ps1` backend-i `5001` portunda işə salır, halbuki lokal Vite inkişafı `5000` portuna proxy edir. Production reverse proxy-ni real backend portuna uyğun konfiqurasiya edin. Köməkçi skriptlər servisləri işə salır; onlar TLS, Apache proxy qaydaları və ya production firewall-u konfiqurasiya etmir. Apache konfiqurasiyası `deploy/apache/elektron-jurnal.conf` faylındadır (növbəti bölmə).

## Apache: HTTPS və reverse proxy

`deploy/apache/elektron-jurnal.conf` hazır Apache 2.4 konfiqurasiyasıdır. O, HTTP-ni HTTPS-ə yönləndirir (Let's Encrypt `/.well-known/acme-challenge/` yolu istisna olmaqla), qurulmuş frontend-i SPA fallback ilə təqdim edir, yalnız `/api/` sorğularını backend-ə proxy edir və HSTS, Content-Security-Policy, `X-Frame-Options: DENY` / `frame-ancestors 'none'`, `X-Content-Type-Options`, `Referrer-Policy` və sərt `Permissions-Policy` (`camera=()`, `microphone=()` və s.) başlıqlarını təyin edir. `assets/` altındakı hash-li fayllar bir il keşlənir; `index.html` və `config.js` hər yüklənmədə yenidən yoxlanılır.

1. Frontend-i `npm run build:prod` ilə qurun (mühitdə və ya `.env` faylında `VITE_USE_MOCK_API=true` olduqda imtina edir, demo rejimini söndürərək qurur və nəticəni demo hesabları və brauzer bazasına görə skan edir; `ALLOW_DEMO_BUILD=1` yalnız ictimai demo saytı üçündür) və `dist/` məzmununu serverin document root qovluğuna köçürün. Backend-i qurun (`backend/` içində `npm run build`).
2. Faylı `conf/extra/` qovluğuna köçürün və yuxarıdakı `Define` yer tutucularını redaktə edin: host adı, document root, backend ünvanı (`start-backend.ps1` üçün `http://127.0.0.1:5001`), sertifikat və açar yolları, ACME webroot.
3. Fayl başlığında sadalanan modulları yükləyin (`mod_ssl`, `mod_headers`, `mod_rewrite`, `mod_alias`, `mod_proxy`, `mod_proxy_http`; opsional `mod_http2`, `mod_filter`, `mod_deflate`, `mod_brotli`), `Listen 80` və `Listen 443` sətirlərinin bir dəfə yazıldığına əmin olun və `httpd.conf` faylına `Include conf/extra/elektron-jurnal.conf` əlavə edin.
4. ACME webroot daxilinə HTTP-01 yoxlaması ilə sertifikat alın (certbot `--webroot`, yaxud fayl sistemi doğrulaması və PEM çıxışı ilə win-acme) və avtomatik yeniləməni aktiv edin.
5. Saytın öz HTTPS mənşəyi üçün CORS qeydi lazım deyil: brauzerlər eyni mənşəli `POST`/`PUT`/`DELETE` sorğularında `Origin` göndərir, backend isə Apache-nin ötürdüyü `Host` / `X-Forwarded-Host` başlıqlarına görə öz səhifəsini tanıyır. Yalnız başqa mənşə (ikinci host adı, LAN inkişaf serveri) `CORS_ORIGINS` siyahısına əlavə olunur.
6. `TRUST_PROXY` dəyişənini təyin etmədən saxlayın (`loopback`): Apache eyni kompüterdə işləyir, proxy etməzdən əvvəl müştərinin göndərdiyi `X-Forwarded-For` / `X-Forwarded-Host` başlıqlarını silir və `mod_proxy` real müştəri ünvanını əlavə edir. Buna görə rate limiter-lər hər müştərini ayrıca sayır və saxta başlıqla keçilə bilməz. Backend-i `127.0.0.1` ünvanına bağlı saxlayın.
   Canlıya çıxmazdan əvvəl staging serverdə yoxlayın: saxta `X-Forwarded-For: 10.9.9.9` başlığı ilə göndərilən sorğu (məsələn `curl -H 'X-Forwarded-For: 10.9.9.9' https://<host>/api/health`) backend-in giriş limitləri üçün saydığı ünvanı dəyişməməlidir (`[auth] login failed` backend loq sətri `ip` göstərir) və öz kompüterinizdən bir login üçün beş səhv şifrədən sonra saxta başlıq dəyişsə belə altıncı cəhd `429` almalıdır. `TRUST_PROXY=true` olduqda backend başlanğıcda xəbərdarlıq verir.
7. `httpd -t` (Windows: `C:\Apache24\bin\httpd.exe -t`) ilə yoxlayın, Apache-ni yenidən başladın, sonra saytı HTTPS üzərindən açıb girişin, PDF idxalının və skan idxalının (İmtahanlar → nəticə vərəqinin fotosu ilə "Ağıllı idxal") brauzer konsolunda CSP xətası olmadan işlədiyini təsdiqləyin. Skan brauzerdə (OCR, WebAssembly — buna görə `'wasm-unsafe-eval'`) saytın `/ocr/aze.traineddata.gz` ünvanından təqdim etdiyi Azərbaycan dili modeli ilə (1.6 MB, build-in içində) oxunur; heç bir səhifə kompüterdən kənara çıxmır və internet tələb olunmur.

Sorğu gövdələri `backend/src/app.ts` faylındakı kimi məhdudlaşdırılıb: adi API sorğuları üçün 1 MB, cədvəl PDF ixracı üçün 6 MB və dərs cədvəli yükləmələri üçün 5.5 MB.
Apache daha böyük elan olunmuş `Content-Length` olduqda sorğu backend-ə çatmadan `413` ilə rədd edir; chunked gövdələr backend-in özü tərəfindən məhdudlaşdırılır. `API_BASE_URL` başqa mənşəyə işarə edirsə, həmin mənşəyi CSP-dəki `connect-src` direktivinə əlavə edin.

## Sessiyalar, giriş limitləri və şifrələr

**Sessiyalar.** Server hər rol üzrə fəaliyyətsizlik müddətini məhdudlaşdırır: administratorlar və inspektorlar 30 dəqiqə, müəllimlər 60 dəqiqə (`SESSION_IDLE_MINUTES_ADMIN`, `SESSION_IDLE_MINUTES_INSPECTOR`, `SESSION_IDLE_MINUTES_TEACHER`), və aktivlikdən asılı olmayaraq hər sessiya `JWT_EXPIRES_IN` müddətindən sonra (standart `8h`) bitir. Yalnız səhifədə klaviatura basışı, klik, toxunuş (dəqiqədə ən çox bir çağırış) və ya "Davam et" düyməsi sessiyanı uzadır; səhifə yenilənməsi və polling uzatmır. Səhifə bitmədən üç dəqiqə əvvəl xəbərdarlıq edir. İzləyici tək backend prosesinin yaddaşında yaşayır (digər giriş vəziyyəti kimi), hansı ki `BACKEND_INSTANCE_COUNT=1` artıq bunu tələb edir; yenidən başladıqdan sonra token fəaliyyətsizlik vaxtını verildiyi andan hesablayır. Texniki administrator saytda `Texniki panel` bölməsində başqa fəaliyyətsizlik limitləri və başqa maksimum sessiya müddəti (1–24 saat) təyin edə bilər; təyin edilənə və ya təmizlənənə qədər bu dəyərlər qüvvədə olur.

**Şifrə təxmin etmə (brute-force).** Bir ünvandan bir login üçün beş səhv şifrə həmin cütü 15 dəqiqə bloklayır. Əlavə olaraq, istənilən ünvanlardan bir login üçün on səhv şifrədən sonra növbəti cəhd ardıcıl olaraq 1, 2, 4, 8 və ən çox 10 saniyə gözləməlidir; tez gələn cəhd dərhal `429` və `Retry-After` ilə cavablandırılır. Hesabın son 30 gündə daxil olduğu etibarlı ünvan bu fasilə ilə saxlanılmır, düzgün şifrə normal rejimi bərpa edir və heç nə hesabı daimi bloklamır. Üç ünvandan on uğursuz cəhd olduqda və əlli cəhddə rəhbərlik əməliyyat jurnalında bildiriş alır.

**Deaktivasiya.** Administrator hesabı deaktiv edə bilər (`Giriş hesabları` → `Deaktiv et`): hesab daxil ola bilmir, açıq sessiyaları dərhal bitir, yazdığı heç bir məlumat silinmir və `Bərpa et` onu geri qaytarır. Sonuncu aktiv administrator deaktiv edilə bilməz. Bu əməliyyat heç vaxt hesabı silmir.

**Şifrə qaydası.** Şifrə siyasətini tətbiq deyil, Akademiya rəhbərliyi müəyyən edir. Tətbiq boş olmayan istənilən şifrəni qəbul edir: bir simvol, boşluqlar və istənilən hərflər daxil olmaqla — uzunluq, böyük hərf, rəqəm, simvol qaydası və ya qadağan edilmiş şifrə siyahısı yoxdur. Yeganə məhdudiyyət texnikidir: bcrypt şifrənin ilk 72 baytını oxuyur, buna görə daha uzun şifrə (72 latın hərfi; `ə`, `ş`, `ğ` və digər iki baytlıq hərflərlə daha az) səssiz kəsilmək əvəzinə xəta mesajı ilə rədd edilir. Şifrələr mətn kimi deyil, bcrypt hash-i (cost 10) kimi saxlanılır. Qısa şifrələri təxmin etmək daha asandır; yuxarıdakı giriş limitləri təxmini yavaşıdır, amma şifrə qaydasını əvəz etmir. Mövcud şifrələr işləməyə davam edir və heç vaxt avtomatik dəyişdirilmir.

## Dəstəklənən fayl formatları

- Dərs cədvəli yükləməsi: JSON və DOCX.
- Kursant idxalı: JSON.
- İmtahan nəticələrinin idxalı: imtahan ekranına və [README.md](README.md) faylına baxın.
- Hesabatlar: PDF və real Excel iş kitabı (`.xlsx`) ixracları.

Tətbiq XLS/XLSX dərs cədvəli və ya kursant idxalını qəbul etmir. Excel ixracları layihənin özü tərəfindən generasiya olunur və silinmiş üçüncü tərəf `xlsx` parserindən asılı deyil.

## Yük: bir server nə qədər daşıyır

2026-11-05 tarixində staging serverdə ölçülüb (Apache-bənzər proxy arxasında production build, PostgreSQL 18, akademiya ölçüsü: real-cost şifrəli 133 hesab, 1,906 kursant, 19,519 dərs, 352,141 jurnal qeydi), hər istifadəçi öz ünvanından:

| An | Yük | Cavab müddəti (median / ən yavaş) |
|---|---|---|
| 8:55, səhər | bütün hesablar 30 s ərzində daxil olur və ana səhifəsini açır | giriş 0.4 s / 2 s; müəllim xəbərdarlıqları 0.08 s; server heç vaxt ardıcıl 1.8 s-dən çox məşğul olmur |
| Cütlüyün sonu | 93 müəllim eyni anda bütöv taqımın dərsini yadda saxlayır, beş rəhbər isə ən ağır on hesabatını açır | dərsin saxlanması 2.6 s / 10 s; server heç vaxt ardıcıl 3.5 s-dən çox məşğul olmur |

Backend 1.4 GB-a qədər yaddaş istifadə edib. Backend və PostgreSQL birlikdə üçün ən azı 4 GB RAM və 4 prosessor nüvəsi planlaşdırın: sorğulara cavab verən axınla yanaşı şifrələr dördə qədər worker axınında yoxlanılır. Müəllimlər jurnal yazarkən rəhbərliyin və inspektorların hesabatları bir dəqiqəyə qədər köhnə qala bilər (`REPORT_SETTLE_SECONDS`, standart `60`; `0` hər hesabatı dərhal yenidən hesablayır): onların öz dəyişiklikləri, həmçinin hesab, kursant və ya dərs cədvəli dəyişiklikləri dərhal əks olunur.

Backend boş bağlantıları 65 s saxlayır; Apache-nin `ttl=60` dəyəri (`deploy/apache` daxilində) bundan aşağı qalır ki, Apache heç vaxt backend-in indicə bağladığı bağlantı üzərindən sorğu göndərməsin.

## Yerləşdirmənin yoxlanması

Real akademiya məlumatlarından istifadə etməzdən əvvəl PostgreSQL bağlantısını və sxemin yaradılmasını (`npm run db:test`), ilk administratoru, API proxy-ni, HTTPS-i, CORS mənşəyini, JWT açarını, ehtiyat nüsxəni və uğurlu bərpa yoxlamasını (hər ikisi administratorların ana səhifəsində görünür), həmçinin dəqiq bir backend nüsxəsinin işlədiyini yoxlayın. Demo hesabları və demo məlumatları yalnız təqdimat üçündür.

## Unudulmuş şifrələr

E-poçt sistemi yoxdur: şifrəsini unudan istifadəçi akademiya administratoruna müraciət edir, administrator isə `İdarəetmə` → `Giriş hesabları` bölməsində yeni şifrə təyin edir (bununla hesabın açıq sessiyaları bağlanır). Server üçün SMTP parametrləri tələb olunmur. Daha sonra hər kəs mövcud şifrəni daxil edərək öz şifrəsini dəyişə bilər (başlıqdakı açar işarəsi — `Şifrəni dəyiş`); bu zaman digər sessiyaları bağlanır.
