# Layihənin Arxitekturası

## Ümumi baxış

Elektron Jurnal Sistemi Express API tərəfindən dəstəklənən React tətbiqidir. Real backend tətbiq vəziyyətini PostgreSQL-də saxlayır. Təqdimatlar və lokal UI inkişafı üçün Vite eyni route, validasiya, icazə və hesabat kodunu brauzerdə yaddaşdaxili verilənlər bazası üzərində işlədə bilir; demo rejimi dəyişikliklərini IndexedDB-də saxlayır.

## İşləmə rejimləri

### Demo rejimi

`npm run dev` əmri Vite-ı `5174` portunda işə salır. İnkişaf rejimində `VITE_USE_MOCK_API=false` təyin edilmədikcə demo rejimi standart olaraq aktivdir. Bu rejim nümunə hesablar və məlumatlardan istifadə edir və verilənlər bazası tələb etmir.

### Real backend

Frontend `/api` sorğularını Express servisinə göndərir. Lokal inkişaf zamanı Vite bu sorğuları `http://localhost:5000` ünvanına proxy edir. Production API bazası build zamanı `VITE_API_BASE_URL`, iş zamanı `window.__APP_CONFIG__.API_BASE_URL` ilə təyin edilə və ya veb server API-ni eyni origin üzərindən reverse proxy etdikdə `/api` kimi saxlanıla bilər.

Backend `JWT_SECRET` və PostgreSQL bağlantısı (`DATABASE_URL`, yaxud standart `PGHOST`, `PGDATABASE`, `PGUSER` və `PGPASSWORD`) tələb edir. Reverse proxy arxasında işləməsi üçün standart olaraq loopback ünvanına bağlanır.

## Məlumatlar və yaddaşda saxlanma

`backend/src/database/state.ts` tətbiqin vəziyyət strukturunu müəyyən edir. `backend/src/database/init.ts` içindəki PostgreSQL adapteri onu PostgreSQL cədvəllərində (`backend/src/database/schema.ts`) saxlayır: `app_state` jurnal sətirlərindən başqa hər şeyin JSON snapshot-unu, `journal_records` isə hər qiymət, davamiyyət qeydi və audit yazısı üçün ayrıca sətir saxlayır (hər yadda saxlama yalnız `changeTracking.ts` tərəfindən izlənən dəyişmiş sətirləri yazır). Servislər prosesdaxili vəziyyət üzərində işləyir və yazışları növbəyə qoyur; hər flush tək tranzaksiyadır və rədd edilən tranzaksiya yaddaşdakı dəyişiklikləri də geri qaytarır. Yalnız oxuma üçün `journal_*` view-ları hesabatlara eyni məlumatları adi sütunlar şəklində təqdim edir.

Tək backend nüsxəsi işlədin. Xüsusi verilənlər bazası sessiyası ikinci nüsxəni rədd etmək üçün prosesin bütün ömrü boyu PostgreSQL advisory lock saxlayır, reviziya yoxlamaları isə köhnəlmiş snapshot yazışlarının qarşısını alır. Köhnə təsdiq bayrağı bu nəzarətləri keçə bilməz. Gecə ehtiyat nüsxələri və həftəlik bərpa yoxlaması `backend/scripts/database-backup.mjs` skripti ilə işləyir (bax: [DEPLOYMENT.md](DEPLOYMENT.md), "Ehtiyat nüsxələr").

Demo vəziyyəti ayrıdır: `src/demo-backend/seed.ts` faylında yaradılır, brauzer yaddaşında işləyir və lokal olaraq IndexedDB-də saxlanılır (qiymətlər və davamiyyət, dərs cədvəli və qalan məlumatlar ayrı hissələr kimi — hər biri yalnız dəyişdikdə yenidən yazılır).

### Rəhbərliyin sayt üzərindən tənzimlədikləri

Tədris ili ərzində akademiyanın dəyişdiyi heç bir parametr üçün proqramçı tələb olunmur. `İdarəetmə` bölməsində:

- **Tənzimləmələr** (`backend/src/services/academySettings.ts`, `state.settings`): kursların sayı və keçid günü, semestr tarixləri, dərs saatları (Word dərs cədvəlini oxumaq üçün də istifadə olunur), semestr imtahanına buraxılış qaydası, davamiyyət xəbərdarlıq hədləri, taqım ölçüsü, fənlərin tam adları, akademiyanın adı və hesabatları imzalayan şəxs; otaqlar. Server saxlanılmış tənzimləmələri dəyişən kimi tətbiq edir; müştəri sayt açıldıqda onları yükləyir.
- **Yeni tədris ili** (`backend/src/services/promotion.ts`): öncədən baxışdan sonra kurslar əl ilə yuxarı keçirilir; son kurs arxivə məzun olur, taqımlar kursantlarla birlikdə keçir, hər inspektor öz kursunu izləyir, yerində qalır və ya azad olunur, əvvəlcədən ehtiyat nüsxə alınır.
- **Akademik təqvim** (redaktə rejimi), fənnin MTP saatları (`Kafedralar və fənlər`) və fənnin imtahan komissiyası (`backend/src/services/referenceData.ts`).
- **Dərs cədvəli → Elektron cədvəldən idxal** (`src/app/lib/import/timetable-project.ts`): elektron dərs cədvəli layihəsinin ehtiyat nüsxə faylı (`cedvel-ehtiyat-nusxesi.json`) bütün kursların generasiya olunmuş cədvəlini, akademik təqvimi, otaqları və fənlərin MTP saatlarını bir dəfəyə gətirir.

### Texniki panel

Akademiyanın nadir hallarda dəyişdiyi parametrlər `Texniki panel` bölməsindədir (`backend/src/services/systemService.ts`, `/api/system/*`, `src/app/leadership/system-page.tsx`) və yalnız texniki administrator kimi işarələnmiş admin hesablarına açıqdır (`teacher.systemAdmin`; heç biri işarələnməyibsə bütün adminlər texniki administrator sayılır, sonuncu bu hüququ itirə bilməz və texniki administrator hesabını yalnız texniki administrator dəyişə bilər):

- **Görünüş:** saytın adı, akademiyanın adı və emblemi (başlıq, giriş səhifəsi, brauzer tab-ı) və ana səhifələrdəki mətnlər;
- **Qiymət şkalası:** bütün hesabatlarda və həftəlik hesabatda istifadə olunan 10 ballıq şkala (qeyri-kafi, kafi, yaxşı, əla) və 100 ballıq qiymətin A–E hərfləri;
- **Vəzifələr və rütbələr** (`backend/src/services/personnel.ts`, `state.personnel`): hesab formalarında seçilən rütbələr və vəzifələr, hər vəzifənin öz sahiblərinə verdiyi səlahiyyətlərlə birlikdə (bax: aşağıdakı "Səlahiyyətlər" bölməsi). İstifadədə olan vəzifənin adı dəyişdirilə bilər (sahibləri avtomatik yenilənir), lakin silinə və ya başqa rola köçürülə bilməz;
- **Giriş və təhlükəsizlik:** sessiyalar (rol üzrə fəaliyyətsizlik limitləri, ən uzun sessiya müddəti), öz sessiyasından başqa bütün sessiyaları sonlandırmaq və digər texniki administratorların təyini;
- **Elan və texniki iş:** seçilmiş rollar üçün müəyyən tarixə qədər bütün səhifələrin üzərində elan və texniki iş rejimi: yalnız texniki administratorlar daxil olub işləyir, digər bütün istifadəçilər sistemdən çıxarılır və giriş səhifəsində panelin mətnini görür (yadda saxlanmamış jurnal qeydləri yenidən girişdən sonra saxlanılır);
- **Xidmət:** dərhal ehtiyat nüsxə almaq, keşlənmiş hesabatları təmizləmək, sistem vəziyyəti və bütün konfiqurasiyanı (tənzimləmələr, təqvim, otaqlar, imtahan sxemləri və komissiyaları, vəzifə və rütbələr; hesablar, kursantlar və jurnal qeydləri olmadan) fayla ixrac edib geri idxal etmək — saxlamaq və ya başqa serverə köçürmək üçün;
- **Server:** serverin öz parametrləri (yalnız oxuma), hər birinin mənası və harada təyin edildiyi ilə (sessiyalar, ehtiyat nüsxələr, AI hesabatları).

Kodda məqsədli şəkildə sabit saxlanılanlar: 100 ballıq qiymətin strukturu (`50 + 50`) və 10 ballıq qiymət şkalası; üç rol və hər birinin gördüyü məlumat əhatəsi (hamısı, təyin edilmiş kurslar, öz dərsləri); həmçinin serverin gizli açarları (`.env`: verilənlər bazası, JWT açarı) — bunlar serverdə qalır, verilənlər bazasına və ehtiyat nüsxələrə düşmür.

### Səlahiyyətlər

`backend/src/services/accessRights.ts` bölmələri (menyu səhifələri və `İdarəetmə` tab-ları), hər birinə hansı rolların malik olduğunu və dəyişiklik icazəsinin olub-olmadığını sadalayır. Hesabın səlahiyyətləri onun rolunu bölmə-bölmə daraldır: "Yoxdur" (bağlı), "Baxış" (oxuma) və ya "Dəyişmə" (redaktə). Bunlar hesabın özündən ("fərdi", `teacher.rights`) və ya vəzifə şablonundan gəlir; heç biri yoxdursa, rol bütün bölmələrə malik olur. Server bunları hər route-da yoxlayır (`middleware/rights.ts`: rol qoruyucularından sonra `requireRight`; rolun ümumiyyətlə malik olmadığı bölmələrə xidmət edən route rol qoruyucularının öhdəsində qalır); profil və hər sessiya yoxlaması səlahiyyətləri qaytardığı üçün menyu, səhifə düymələri və `İdarəetmə` tab-ları yenidən daxil olmadan yenilənir. Texniki administratordan başqa heç kim özündə olmayan səlahiyyəti verə və ya özündən daha geniş səlahiyyətli hesabı dəyişə bilməz.

### Yük altında işləmə

Backend hər sorğunu tək axında (single thread) cavablandırdığı üçün ağır əməliyyatlar əsas axını uzun müddət tutmamalıdır:

- şifrələr dördə qədər worker axınında hash olunur və yoxlanılır (`backend/src/utils/passwords.ts`);
- günün giriş qeydləri hər on saniyədə birlikdə yazılır (`services/accountActivity.ts`);
- jurnal kursant və taqım üzrə qruplaşdırılmış saxlanılır (`services/journalByStudent.ts`) və hər yadda saxlamada yerindəcə yenilənir ki, dərsin saxlanması, müəllim xəbərdarlıqları, buraxılış proqnozu və taqımın qiymətləri bütün jurnalı deyil, yalnız öz qeydlərini oxusun; yalnız cədvəldən gələn məlumatlar cədvəl dəyişənə qədər keşlənir;
- müəllimin cədvəli və xəbərdarlıqları onun öz sətirlərindən (`ViewerAccess.ownLessons`) alınır;
- yalnız jurnal dəyişdikdə rəhbərliyin və inspektorların hesabatları bir dəqiqəyə qədər keşdən verilə bilər (`middleware/responseCache.ts`, `REPORT_SETTLE_SECONDS`);
- verilənlər bazası kilidinin yoxlaması timeout olduqda təkrar sorğu göndərir ki, qısa yüklənmə anı serveri dayandırmasın (`database/instanceLock.ts`).

## Tətbiqin sahələri

- `src/app/App.tsx` giriş vəziyyətini, naviqasiyanı və ortaq tətbiq qabığını idarə edir.
- `src/app/components/` ana panel, elektron jurnal, kursant axtarışı, statistika, dərs cədvəli, idarəetmə, arxiv və imtahan ekranlarını ehtiva edir. Daha böyük ekranlar hissələrini alt qovluqlarda saxlayır: `journal/` (jurnalın modeli, dialoqları, cədvəlləri, filtrləri), `statistics/` (çıxarış cədvəli, dərs icmalı, AI hesabatı, sorğu detalları) və `management/` (`İdarəetmə` bölməsinin hesablar, kursantlar və kataloq hissələri).
- `src/app/lib/` API müştərilərini, ixrac, idxal və yükləmə köməkçilərini saxlayır.
- `backend/src/routes/` HTTP endpoint-lərini backend servislərinə bağlayır.
- `backend/src/services/` kursantlar, qiymətlər, davamiyyət, dərs cədvəli, imtahanlar, statistika, arxiv, sorğular və hesabatlar üçün icazə və biznes qaydalarını ehtiva edir.
- `backend/src/middleware/` autentifikasiya, validasiya, sorğu limitləri, audit loqlaması və HTTP metod nəzarətlərini ehtiva edir.

Frontend komponent vəziyyəti və kiçik ortaq store-lardan istifadə edir; Redux və ya router istifadə etmir. Backend və frontend sərt TypeScript ilə işləyir, ESLint (`npm run lint`) isə müştərini, backend-i və testləri yoxlayır.

## Giriş modeli

- **Admin:** Akademiya üzrə tam giriş — hesablar, kafedralar, fənlər, akademiya tənzimləmələri və illik kurs keçidi (`Yeni tədris ili`) daxil olmaqla. Texniki administrator (belə işarələnmiş admin) həmçinin `Texniki panel` bölməsini aça bilir.
- **İnspektor:** Rəhbərlik ekranları (jurnallar, nəticələr, imtahanlar, kursantlar, hesabatlar, müəllim sorğuları) yalnız təyin edilmiş kurslar və ya taqımlarla məhdudlaşır; `İdarəetmə` bağlıdır: kursant və taqımların əlavə edilməsi, dəyişdirilməsi, köçürülməsi və silinməsi rəhbərliyə aiddir.
- **Müəllim:** Cədvəldəki `teacherIds` vasitəsilə jurnala giriş. Köhnə və idxal olunmuş tam adlar bir dəfə ID-lərə uyğunlaşdırılır; uyğunlaşdırılmayan adlar hesab yaradılana qədər gözləyir. Mövcud ID-lər heç vaxt ad uyğunluğu ilə əvəzlənmir. Həmmüəllimlər və əvəzetmə/bərpa prosesləri arxivləşdirilmiş sətirlər daxil olmaqla öz ID siyahılarını qoruyur.

Rol daxilində hesab bölmə-bölmə daraldıla bilər (bax: yuxarıdakı "Səlahiyyətlər" bölməsi).

Avtorizasiya backend route middleware-i və servis səviyyəli giriş yoxlamaları ilə təmin edilir. Demo hesablar yalnız təqdimat üçündür və heç vaxt real backend hesabları kimi istifadə edilməməlidir.

## İdxal və ixrac

- Dərs cədvəli idxalı: JSON, DOCX və elektron dərs cədvəli layihəsinin ehtiyat nüsxə faylı (bütün kurslar, təqvim, otaqlar və MTP saatları).
- Konfiqurasiya (`Texniki panel`): vəzifələr və rütbələr daxil olmaqla JSON ixracı və idxalı.
- Kursant idxalı: JSON.
- İmtahan nəticələri: dəstəklənən idxal formatları [README.md](README.md) faylında təsvir olunub.
- Hesabatlar və çıxarışlar PDF və Excel iş kitabı ixracı təqdim edir. Excel ixracının generasiyası cədvəl fayllarının oxunmasından ayrıdır; XLS/XLSX dərs cədvəli idxalı axını yoxdur.

## Əmrlər

```bash
npm run dev                 # demo frontend, port 5174
npm run dev:full            # PostgreSQL backend və frontend
npm run lint                # müştəri, backend və testlər üçün ESLint
npm run typecheck           # frontend TypeScript yoxlaması
npm run build               # frontend production build-i
npm run test:backend        # backend build-i və unit testlər
npm run test:ui             # Playwright UI testləri
```

Quraşdırma və yerləşdirmə təlimatları üçün [README.md](README.md), [backend/README.md](backend/README.md) və [DEPLOYMENT.md](DEPLOYMENT.md) sənədlərinə baxın.
