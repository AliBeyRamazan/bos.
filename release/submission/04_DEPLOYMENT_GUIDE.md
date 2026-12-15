# 04 — Quraşdırma və bərpa

Ətraflı əsas təlimat: mənbə arxivində `DEPLOYMENT.md`. Burada cari PostgreSQL versiyasının quraşdırma ardıcıllığı göstərilir. Hədəf serverin ünvanları, disk yolları və xidmət hesabları quraşdırma zamanı müəyyən olunur.

## 1. Hazırlıq

Node.js və npm, PostgreSQL və onun `pg_dump`/`pg_restore` alətləri, HTTPS üçün Apache 2.4 lazımdır. Backend bir nüsxə işləyir. Server və brauzer saatları düzgün olmalıdır; server üçün `TZ=Asia/Baku` təyin edin.

```bash
npm ci
npm ci --prefix backend
npm run build:prod
npm run build --prefix backend
```

`dist/` və `backend/dist/` qurma nəticəsidir. Serverdə backend-in paketləri, `backend/scripts/`, `deploy/` və server konfiqurasiyası da saxlanılır; ehtiyat nüsxə əmrləri `backend/scripts/database-backup.mjs` istifadə edir.

## 2. PostgreSQL

DBA `templates/postgres-create-app-user.sql` nümunəsi üzrə superuser olmayan tətbiq hesabı, jurnal bazası və ayrıca boş bərpa-yoxlama bazası yaradır. Tətbiq hesabı öz cədvəllərini yaratmağa icazəli olmalıdır. Şifrədə xüsusi simvollar URL qaydasında kodlaşdırılır.

`templates/env.production.template` faylını layihənin kökünə `.env` kimi köçürün. `JWT_SECRET`, `DATABASE_URL`, `BACKUP_DIR`, `RESTORE_CHECK_DATABASE_URL` və mühitin yollarını doldurun. Nümunə dəyərlərlə serveri işə salmayın.

```bash
npm run db:init --prefix backend
npm run db:create-admin --prefix backend -- --login AZ12345 --name Ad --surname Soyad
```

İlk administrator əmri backend dayandırılmış halda işlədilir; eyni bazanın kilidini götürür. Şifrə konsolda göstərilmədən soruşulur; avtomatlaşdırmada `NEW_ADMIN_PASSWORD` mühit dəyişəni istifadə edilə bilər. Hesabları birbaşa məlumat cədvəllərinə SQL ilə əlavə etməyin; qalan hesablar interfeysdən yaradılır və ya fayldan idxal olunur.

## 3. API və HTTPS

Backend `127.0.0.1:5001` kimi loopback ünvanında, frontend Apache vasitəsilə HTTPS-də verilir. `deploy/apache/elektron-jurnal.conf` daxilində host, sertifikat, frontend yolu və backend ünvanını doldurun. İctimai trafik üçün yalnız veb-server açılır. PostgreSQL və backend portları müvafiq daxili bağlantılarla məhdudlaşdırılır. `TRUST_PROXY` proxy-yə uyğun seçilir.

```bash
npm start --prefix backend
```

Linux üçün `templates/elektron-jurnal-backend.service`, Windows üçün `templates/windows-register-tasks.ps1` nümunələri var. Avtobaşlama quraşdırıldıqdan sonra serverin yenidən başladılması ilə yoxlanılır.

## 4. Ehtiyat nüsxə

`BACKUP_DIR` bazadan ayrı diskdə, ikinci nüsxə üçün `BACKUP_COPY_DIR` başqa maşında seçilir. `PG_BIN` PostgreSQL alətləri PATH-də deyilsə təyin edilir. Standart saxlanma: son 14 gün və son 12 ayın ilk nüsxəsi.

```bash
npm run db:backup --prefix backend
npm run db:verify-backup --prefix backend
```

Yoxlama yalnız `RESTORE_CHECK_DATABASE_URL` ilə göstərilən ayrıca bazanı istifadə edir: arxiv bərpa edilir, saylar və yoxlama cəmləri müqayisə olunur, storage başladılır. İşlək bazanın ünvanını bu dəyişənə yazmayın. Planlaşdırma nümunələri `deploy/linux/` və `deploy/windows/register-backup-tasks.ps1` altındadır.

## 5. Real bərpa və yenilənmə

Backend-i dayandırın. Yeni boş PostgreSQL bazası yaradın. Əvvəlki nüsxəni həmin bazaya bərpa edin:

```bash
node backend/scripts/database-backup.mjs restore --file /backup/jurnal-TARIX_VAXT.dump --into postgres://jurnal_app:PAROL@127.0.0.1:5432/jurnal_new
```

Skript arxivin yoxlama cəmini və bərpa edilmiş məlumatı yoxlayır. Sonra `DATABASE_URL` yeni bazaya yönəldilir və backend başladılır. Giriş, jurnal, audit, idxal və ixrac yoxlanılır. Yenilənmədən əvvəl həm baza nüsxəsi, həm əvvəlki tətbiq paketi saxlanılır; geri qayıtma həmin uyğun cütlüklə aparılır.

Docker ilə ayrı iş mühiti və sınaq əmrləri mənbədəki `deploy/docker/README.md`-dədir. `npm run deploy:init`, `npm run deploy:up`, `npm run deploy:check`, `npm run deploy:backup`, `npm run deploy:verify` istifadə olunur. Lokal sertifikat hədəf domenin etibarlı sertifikatı ilə əvəz edilir; nüsxə üçün müstəqil fiziki daşıyıcı seçilir. İnsan pilotunun protokolu `deploy/PILOT_ACCEPTANCE.md`-dədir.
