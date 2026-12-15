# Elektron Jurnal Sisteminin Dizaynı

Bu, Elektron Jurnal Sistemi üçün React/Vite frontend tətbiqidir. Repozitoriya həmçinin `backend/` qovluğunda opsional Express/PostgreSQL backend-i ehtiva edir.

**Sistem sahibi və qəbul edən tərəf üçün texniki bələdçi:** [işə salma, API, JWT və refresh, şifrələr, gizli açarlar, quraşdırma, ehtiyat nüsxələr və suallara hazır cavablar](TECHNICAL_GUIDE_RU.md).

Son texniki tapıntılar, düzəlişlər, yerləşdirmə yoxlamaları və qalan qəbul şərtləri:
[yekun texniki audit, 18 noyabr 2026](docs/archive/FINAL_TECHNICAL_AUDIT_2026-11-18.md).

## Lokal inkişaf (Local development)

```bash
npm install
npm run dev
```

Brauzerdə http://localhost:5174/ ünvanını açın. Standart inkişaf əmri verilənlər bazası və ya backend mühit dəyişənləri tələb etmədən frontend-i təqdimat (demo) rejimində işə salır. Demo rejimi `backend/src` içindəki real backend kodunu brauzerdə yaddaşdaxili (in-memory) verilənlər bazası və nümunə məlumatlarla işlədir; beləliklə, icazələr, validasiya, statistika və PDF/Excel ixracları ortaq tətbiq kodunu sınaqdan keçirir. Demo rejimi yaddaş, şəbəkə və autentifikasiya üçün brauzer adapterlərindən istifadə edir və real yerləşdirmə infrastrukturunu yoxlamır. Demo hesabları aşağıda göstərilib.
Əgər `5174` portu bu layihənin əvvəlki işə salınması tərəfindən tutulubsa, başlanğıc skripti həmin prosesi dayandırır. Port başqa tətbiq tərəfindən tutulubsa xəbərdarlıq göstərilir və başlanğıc dayanır; lazım gələrsə `npm run dev:frontend -- --port 5175` əmri ilə başqa port seçin.

Təqdimat hesabları (hər kəs pasport ID ilə daxil olur; böyük/kiçik hərf fərq etmir):

| Pasport ID | Rol | Şifrə |
| --- | --- | --- |
| `AZ00001` | Rəhbərlik (admin) | `admin123` |
| `AZ00002` | İnspektor, 1-ci kurs | `demo1234` |
| `AZ00003` | İnspektor, 2-ci kurs | `demo1234` |
| `AZ00004` | İnspektor, 3-cü kurs | `demo1234` |
| `AZ00005` | İnspektor, 4-cü kurs | `demo1234` |
| `AZ00006` | Müəllim (Elnur Bağırlı) | `demo1234` |
| `AZ00007` | Müəllim (Rauf Səmədzadə, Elnur Bağırlının həmkarı: "Əvəzedici müəllim" sorğusunda seçilə bilən müəllim) | `demo1234` |
| `AZ00008`–`AZ00010` | Müəllimlər | `demo1234` |

Demo məlumatlarında 1907 kişi kursant mövcuddur: 1-ci kursda 543, 2-ci kursda 568, 3-cü kursda 495 və 4-cü kursda 301 nəfər olmaqla hər biri təxminən 25 nəfərlik 77 taqımda yerləşdirilib. Həmçinin bütün dörd kursun qiymətləri ilə məzunlar, müəllimlər, kafedralar, fənlər, jurnal üzrə 10 iyul dərs günü və hər taqım üçün üç fənndən ibarət payız semestri (qiymətlər, sərbəst işlər, aralıq və semestr imtahanı nəticələri, fənn üzrə qiymətləndirmə sxemləri), davamiyyət, sorğular, statistika və AI hesabatları daxildir. Təqdimat məlumatlarında e-poçt sahələri istifadə edilmir.
Dəyişikliklər brauzerdə (IndexedDB) saxlanılır və səhifə tam yeniləndikdən sonra da qalır; demo ünvanını `?demoReset=1` parametri ilə açmaq nümunə məlumatları ilkin vəziyyətə qaytarır.
Hər bir demo müəllimin bu günə qədərki dərsləri davamiyyət və qiymətlərlə doldurulub; bu günün qeydləri daxiletməni nümayiş etdirmək üçün redaktəyə açıq qalır. Mövcud yadda saxlanılmış demolar əl ilə edilən işi qoruyaraq bütün müəllimlər üçün çatışmayan qeydləri yerindəcə tamamlayır. Bu, demo yüklənəndə akademiya günü üzrə bir dəfə yoxlanılır ki, əvvəlki ziyarətdən bəri keçmişə düşən dərslər də tamamlansın.
Xəbərdarlıq testləri öz tamamlanmamış dərslərini ayrıca yaradır.
Bu hesablar `5174` portundakı demo rejiminə aiddir. Quraşdırılmış jurnalın və ya dərs cədvəlinin öz hesabları və şifrələri olur; həmin sistemlər üçün yerləşdirmənin məxfi giriş təlimatlarından istifadə edin.
Bu təqdimat hesabları və şifrələri yalnız demo istifadəsi üçün əlavə olunub; onları real akademiya hesabları üçün istifadə etməyin və demo rejimli build-i real kursant məlumatları ilə yerləşdirməyin.

## Rollar

- **Admin:** Bütün akademiya, hesablar, kafedralar, fənlər, illik kurs keçidi (`Yeni tədris ili`).
- **İnspektor:** Rəhbərliyin ekranları, lakin adminin təyin etdiyi kurs(lar)la məhdudlaşır: jurnallar, qiymətlər və davamiyyət (təsdiqlənmişlər daxil olmaqla), imtahanlar, kursant axtarışı, dərs cədvəli, müəllim sorğuları (təsdiq/imtina), hesabatlar, arxiv. `İdarəetmə` (`Kursantlar və taqımlar`, `Giriş hesabları`, kafedralar, fənlər, kurs keçidi) yalnız adminlərdə qalır.
- Rol daxilində hesab bölmə-bölmə məhdudlaşdırıla bilər ("Səlahiyyətlər": öz fərdi səlahiyyətləri və ya vəzifə şablonu — `İdarəetmə` və `Texniki panel` bölmələrində təyin olunur).
- **Müəllim:** Yalnız öz hesab ID-sinə bağlı dərslər. İdxal zamanı dəqiq tam adlar bir dəfə uyğunlaşdırılır; hesabın adı dəyişdirildikdə əlaqə qorunur. Müəllimlər öz dərslərini qiymətləndirir, "Dərs cədvəlim" bölməsində həftəlik cədvəllərini görür və təsdiqlənmiş jurnalı yenidən açmaq üçün inspektor və ya admindən sorğu göndərə bilirlər. Rəhbərlik və kursun inspektoru yazılmamış jurnallar barədə onlara xatırlatma göndərə bilər.
- Hər kəs öz şifrəsini dəyişir (`Şifrəni dəyiş`); unudulmuş şifrə administrator tərəfindən yenidən təyin olunur.

Kursant, taqım, fənn və ya kafedra silindikdə onun qiymətləri və davamiyyəti ilə birlikdə arxivə ("Arxiv" → "Silinmiş məlumatlar") köçürülür və oradan bərpa edilə bilər.

## Aralıq və semestr imtahanları

"Əsas səhifə" → "Aralıq İmtahanlar" / "Semestr İmtahanları" (adminlər və kursun inspektorları).
Bir fənn üzrə 100 bal semestr imtahanından (50) və imtahanqabağı baldan (50) ibarətdir: sərbəst iş (10), aralıq imtahanlar (heç biri, 25/15/10 ballıq biri və ya 10 + 15 ballıq ikisi) və semestr ortalamasının (0–10) əmsala vurulması (məsələn, 25 ballıq aralıq imtahanla 1.5). Adminlər hər fənnin sxemini "Qiymətləndirmə sxemi" bölməsində təyin edir; hissələrin cəmi 50 olması üçün əmsal avtomatik təklif olunur.

Kursant ən azı 17 imtahanqabağı bal və ən azı 3 qiymət topladıqda fənnin semestr imtahanına buraxılır; digərləri "Bildirişlər" bölməsində görünür və onların imtahan xanaları kilidli qalır. Ballar bu gün əl ilə daxil edilə və ya idxal oluna bilər (CSV/JSON sətirləri "vəsiqə nömrəsi; bal") — `PUT /api/exams/results` sonradan avtomatlaşdırılmış axın üçün eyni məlumatı `source: "import" | "auto"` ilə qəbul edir. Hər imtahan cədvəli PDF və Excel formatında ixrac olunur. Qiymətləndirmə qaydaları server və ekranlar arasında ortaq istifadə olunan `backend/src/services/examScoring.ts` faylındadır.

## İdxal və ixrac

İdxal olunan cədvəllər 10 MB, 10 000 sətir, 200 sütun (boş formatlanmış sətir və sütunlar sayılmır) və 100 PDF səhifəsi ilə məhdudlaşdırılıb ki, yanlış fayl brauzeri dondura bilməsin.

- Dərs cədvəlinin yüklənməsi: JSON və ya Word (`.docx`) faylları ("Cədvəl"). Kursant/hesab və imtahan idxal dialoqları həmçinin brauzerdə Excel, Word, CSV/JSON, PDF və şəkilləri oxuyur, öncədən baxış göstərir və yoxlanılmış strukturlaşdırılmış məlumatları API-yə göndərir. OCR skanları lokal olaraq, hər dəfə bir səhifə olmaqla oxuyur.
- Jurnal hesabatı ("Statistika"): çap üçün PDF (hər cədvəlin ilk 500 sətri) və bütün sətirləri ehtiva edən, hər bölmə üçün ayrıca vərəqli Excel iş kitabı (`.xlsx`).
- AI hesabatı, qiymət və davamiyyət çıxarışları, kursant profili: Excel (`.xlsx`); AI hesabatı həmçinin PDF, profil isə çap edilə bilən səhifə ("Save as PDF") kimi.

Excel faylları CSV deyil, real `.xlsx` iş kitablarıdır; buna görə kompüterin siyahı ayırıcısından asılı olmayaraq sütunlar düzgün açılır.

İnkişaf zamanı real backend-dən istifadə etmək üçün `VITE_USE_MOCK_API=false` təyin edin.

Frontend `/api` sorğularını `http://localhost:5000` ünvanına proxy edir. Tam sistemi (frontend + backend) işə salmaq üçün əvvəlcə backend-i quraşdırıb konfiqurasiya edin (bax: [backend/README.md](backend/README.md)), sonra bu əmrləri icra edin:

```bash
npm install --prefix backend
npm run dev:full
```

Backend PostgreSQL istifadə edir və dövlət snapshot-unu proses yaddaşında saxladığı üçün tək nüsxə (single instance) olaraq işlədilməlidir. Konfiqurasiya və yerləşdirmə məhdudiyyətləri üçün [backend/README.md](backend/README.md) və [DEPLOYMENT.md](DEPLOYMENT.md) sənədlərinə baxın. [ARCHITECTURE.md](ARCHITECTURE.md) cari işləmə rejimlərini və məlumat axınını izah edir.

Digər faydalı əmrlər:

```bash
npm run build:prod
npm run preview
```

`npm run build:prod` əmri `dist/` qovluğunda production frontend-i qurur və onun içində demo rejiminin olmadığını yoxlayır (hər real quraşdırma üçün bunu işlədin; adi `npm run build` həmin yoxlamanı ötürür). Bu qovluq mənbə kodu deyil, generasiya olunan çıxışdır; Git tərəfindən iqnor edilir və build əmri ilə yenidən yaradıla bilər. `npm run dev` mənbə kodunu birbaşa təqdim edir və `dist/` tələb etmir.

Yoxlamalar: `npm run lint` (ESLint), `npm run typecheck`, `npm run test:backend` (yaddaşdaxili bazada API testləri, server tələb etmir), `npm run test:demo` (təqdimat seed-i və yadda saxlanılmış məlumatların tamamlanması), `npm run test:api-client` (idarə olunan şəbəkə xətaları ilə real brauzer fetch testləri) və `npm run test:ui` (demo rejimində Playwright). `npm test` dörd test dəstini ardıcıl işlədir. `npm run test:coverage` backend testlərini coverage limitləri ilə çalışdırır və hesabatı `coverage/backend/index.html` faylına yazır. Backend sətir əhatəsi limiti 100%-dir; əhatə dairəsi üçün [TESTING.md](TESTING.md) və nəticələr üçün [təsdiqlənmiş coverage hesabatına](docs/archive/TEST_COVERAGE_100_REPORT_2026-11-13.md) baxın.
UI testləri bir worker və `5194` portundakı öz serverindən istifadə edir. `UI_BASE_URL` artıq işləyən test serverini seçir; `PLAYWRIGHT_CHROMIUM_EXECUTABLE` quraşdırılmış Chromium yolunu göstərə bilər. API-client testləri `5196` portundan istifadə edir və həmişə real fetch rejimində işləyir. Backend coverage və PostgreSQL inteqrasiya testlərini ardıcıl işlədin: hər iki əmr `backend/dist` qovluğunu yenidən qurur.
`npm run test:integration --prefix backend` real PostgreSQL, yenidən başlatma, paralellik və ehtiyat nüsxə yoxlamalarını müvəqqəti Docker konteynerində icra edir və sonra konteyneri silir; konfiqurasiya olunmuş canlı bazaya toxunmur.

Orijinal dizayn burada mövcuddur:
https://www.figma.com/design/ai14LQyNVKNVBUevV587BS/Electronic-Journal-System-Design.

PostgreSQL, HTTPS, planlı ehtiyat nüsxələr və bərpa yoxlamaları ilə production yerləşdirməsi: [deploy/docker/README.md](deploy/docker/README.md). İnsan tərəfindən pilot qəbulu: [deploy/PILOT_ACCEPTANCE.md](deploy/PILOT_ACCEPTANCE.md).
