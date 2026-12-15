# Layihəni necə yoxlamalı

Testlərin sayı dəstin ölçüsünü göstərir, etibarlılığı isə yoxlanılan şərtlər verir: məlumatların qorunması, giriş hüquqları, hesablamalar, interfeys davranışı və nasazlıqlardan sonra bərpa. Hətta 100% sətir əhatəsi belə məlumatların, əməliyyatların və xarici şəraitin bütün kombinasiyalarını yoxlamır.

Aktual nəticələr və düzəlişlər: [13 noyabr yekun auditi](docs/archive/FINAL_SENIOR_AUDIT_2026-11-13.md).
Təqdimat hazırlığı, giriş və demo məlumat dəyişikliklərinin yoxlanılması:
[17 noyabr](docs/archive/PRESENTATION_READY_2026-11-17.md).

## Əmrlər

`npm ci` və `npm ci --prefix backend` icrasından sonra:

| Əmr | Nəyi yoxlayır |
| --- | --- |
| `npm run lint` | Kod xətaları və React hooks qaydaları |
| `npm run typecheck` | Müştəri, ortaq məntiq və Playwright konfiqurasiyalarının tipləri |
| `npm run test:backend` | İzolyasiya olunmuş yaddaşdaxili baza ilə real Express API; PostgreSQL adapteri əlavə olaraq imitasiya bağlantıları ilə yoxlanılır |
| `npm run test:coverage` | Eyni tam server dəsti, əhatə ölçümü və məcburi minimum hədlər |
| `npm run test:demo` | Keçmiş demo dərslərinin tamamlanması, əl ilə dəyişikliklərin qorunması və təkrarların olmaması |
| `npm run test:api-client` | Real `fetch` və idarə olunan HTTP cavabları/şəbəkə nasazlıqları ilə Chromium-da API müştərisi |
| `npm run test:ui` | Demo yaddaşı ilə brauzerdə tam istifadəçi ssenariləri |
| `npm test` | Server, demo, API-müştəri və UI testlərini ardıcıl işlədir |
| `npm run test:integration --prefix backend` | Müvəqqəti Docker konteynerində real PostgreSQL, yenidən başlatmalar, paralellik, ehtiyat nüsxələr və bərpa |
| `npm run build:prod` | Production build-i və içində demo hesablarının/rejiminin olmadığının yoxlanması |
| `npm run test:deployment` | Ayrı production stendi: HTTPS, rollar, yük, proses nasazlıqları və ehtiyat nüsxələmə; Docker tələb edir |

Backend coverage və PostgreSQL inteqrasiya testlərini **ardıcıl** işə salın: hər iki əmr `backend/dist` qovluğunu yenidən yaradır. Brauzer testlərindən əvvəl mənbə kodundakı dəyişiklikləri bitirin, əks halda Vite ssenarinin ortasında səhifəni yeniləyə bilər.

Playwright öz portlarından istifadə edir: UI — `5194`, API müştərisi — `5196`, hər biri bir brauzer worker-i ilə. Vite optimallaşdırma keşləri də ayrılıb (`node_modules/.vite-ui-tests` və `.vite-api-tests`) ki, fərqli demo və real API alias-ları olan paralel serverlər bir-birinin asılılıqlarını əvəzləməsin. Adi inkişaf serveri öz standart keşindən istifadə edir.
Adi işə salma inkişaf portlarını təmizləmir və işçi bazaya qoşulmur. Sistemdəki Chromium üçün `PLAYWRIGHT_CHROMIUM_EXECUTABLE=/usr/bin/chromium` təyin edin; əks halda brauzeri `npx playwright install chromium` əmri ilə quraşdırın. `UI_BASE_URL` UI testlərini göstərilən xarici **test** serverinə yönəldir; API müştərisi həmişə öz serverini və `VITE_USE_MOCK_API=false` rejimini istifadə edir.

## Coverage hesabatı

`npm run test:coverage` aşağıdakıları yaradır:

- `coverage/backend/index.html` — fayllar cədvəli və testlərin çatmadığı sətirlər;
- `coverage/backend/summary.json` — rəqəmlər, yüklənməmiş/istisna edilmiş fayllar və hədd yoxlamasının nəticəsi;
- `coverage/backend/lcov.info` — alətlər üçün birləşdirilmiş LCOV faylı;
- `coverage/backend/raw.lcov` — Node-un ilkin ölçümü;
- `coverage/backend/api-surface.json` — qeydiyyatdan keçmiş route-ların və ictimai istisnaların siyahısı.

Node-un daxili coverage mexanizmi istifadə olunur, əlavə npm asılılığı yoxdur. Production mühitindəki Node 24 dəstəklənir. Ölçülən obyekt **kompilə olunmuş backend JavaScript kodudur**; sətir nömrələri TypeScript-ə daşınmır və müştəri kodu faizə daxil edilmir. Sətir/budaq semantikası V8 əsaslıdır, buna görə bu rəqəm layihənin istifadəçi funksiyalarının faizi demək deyil. Böyük sabitləri və route qeydiyyatlarını ehtiva edən fayllar da ümumi saya daxildir; ayrıca biznes modullarını və budaqları da qiymətləndirmək lazımdır.

Yüklənməmiş runtime faylları bütün fiziki sətirlər üzrə sıfır kimi hesablanır. Onların funksiya və budaq sayı məlum olmadığı üçün həmin iki metrika ölçülmüş faylları əks etdirir. Tiplər silindikdən sonra boş qalan modullar ayrıca sadalanır. Eyni faylın fərqli URL parametrləri ilə importları birləşdirilir; sətir sayı ikiqat sayılmır, düşmə sayının maksimumu götürülür. Son xidməti source map sətri nəzərə alınmır. Hesabat faizi artırmaq üçün server entrypoint fayllarını süni şəkildə yükləmir.

Hədlər `backend/tests/coverage-budgets.json` faylında təyin edilib: ümumi minimum və autentifikasiya, validasiya, qiymətlər, dərsin saxlanması, icazələr, ailə məlumatları və AI hesabatları üçün ayrıca tələblər. Həddən aşağı düşmə əmri xəta ilə bitirir. Tələb olunan faylın çatışmaması da xəta sayılır.
Backend sətirləri üzrə ümumi hədd **100%**, budaqlar üzrə **70%**, funksiyalar üzrə **88%**-dir. 13 noyabr 2026 tarixinə bütün 1237 server yoxlaması Node 24 və Node 26 üzərində uğurla keçir: 121 runtime modulunda **20 965 / 20 965 sətir**. Bu, seçilmiş server sahəsinin tam sətir əhatəsidir; React və Python sətirlərinin faizi ölçülməyib. Səbəbi düzəltmək əvəzinə həddi aşağı salmaq olmaz. Hədlər əhatənin azalmasına qarşı qorumadır; yeni ssenari əlavə edildikdə məzmunlu nəticələrin yoxlanması yenə də vacibdir.

## Ssenari xəritəsi

| Sahə | `backend/tests/unit/` daxilində server yoxlamaları | `tests/ui/` və ya `tests/browser-api/` daxilində brauzer yoxlamaları |
| --- | --- | --- |
| Giriş, sessiyalar, ortaq kompüter | `auth-hardening`, `password-policy`, `login-pacing`, `session-limits`, `shared-computer`, `account-deactivation` | `login`, `session`, `shared-computer`; API `client` |
| API girişi və rollar | `api-surface`, `rights`, `security`, `http-surface`, `inspector` | `rights`, `workspaces`, `system-panel` |
| Qiymətlər, davamiyyət, birgə dərs, kilidlər | `journal-lesson`, `journal-cells`, `lesson-kinds`, `legacy-clients`, `teacher-requests`, `corrections` | `teacher-journal`, `grades`, `lesson-kinds`, `daily-work` |
| Dərs cədvəli, müəllim ID-ləri, əvəzetmə, idxal | `schedule-identities`, `schedule-status`, `replacement`, `smart-import`, `catalog-import` | `schedule`, `timetable-setup`, `timetable-project`, `smart-import`, `import-limits` |
| Kursantlar, ailə məlumatları, axtarış, qeydlər | `student-records`, `family-privacy`, `students`, `students-move` | `search`, `student-import`, `promotion` |
| Kurs keçidi, arxiv və bərpa | `promotion`, `archive`, `student-records` | `promotion`, `audit` |
| Hesabatlar, sıfır qiymətlər, qayıb səbəbləri, imtahanlar | `reports`, `exams`, `weekly-report`, `report-cache`, `overview`, `ai-reports` | `attendance-extract`, `grade-extract`, `free-work`, `exam-protocol`, `weekly-report`, `results-overviews` |
| Soraqçalar, hesablar, tənzimləmələr | `reference-data`, `accounts-admin`, `settings`, `teachers` | `accounts`, `reference-data`, `teachers`, `settings` |
| Dərnəklər, xəbərdarlıqlar və müəllim fəaliyyəti | `clubs`, `alerts`, `warnings`, `teacher-activity` | `clubs`, `alerts`, `home` |
| Azərbaycan dilində mesajlar, tam fənn adları | `review-fixes`, `remediation`; API xəta davranışı | `localization`, `subject-names`; API `client` |
| Məlumatlar, paralellik, ehtiyat nüsxələr və monitorinq | `storage`, `storage-perf`, `backup-status`, `operations-schedule`; real DB — `tests/integration/` | `system-panel`; HTTPS və nasazlıqlar — `scripts/test-deployment.mjs` |
| Production-un demondan təcridi | `production-bundle` və `build:prod` | API müştərisi `USE_MOCK_API=false` olduğunu açıq yoxlayır |

Cədvəldəki adlar `.test.mjs`/`.spec.ts` sonluğu olmayan fayl adlarıdır; qruplar eyni davranışın bir neçə səviyyəsini əhatə edir. Xəritədə sətrin olması həmin sahədə bütün xətaların istisna edildiyi demək deyil.

## 12 noyabr genişləndirilmiş dəstində əlavə olunanlar

Matris bütün qeydiyyatdan keçmiş Express route-larını avtomatik aşkar edir. Hər qorunan metod və yol kombinasiyası üçün tokensiz və saxta tokenli sorğuların rədd edilməsi (`GET` üçün `HEAD` daxil olmaqla) yoxlanılır. İnzibati və texniki route-lar üçün əlavə olaraq müəllim və inspektor rollarına imtina yoxlanılır. Əsas qeydlərin vəziyyəti rədd edilmiş sorğulardan əvvəl və sonra müqayisə olunur. İctimai istisnalar açıq şəkildə sadalanır; yeni qorunmamış route yoxlamadan səssiz keçə bilməz. Bu, giriş sərhədinin yoxlanmasıdır; ayrı-ayrı qeydlərə girişi ixtisaslaşdırılmış ssenarilər də yoxlayır.

API müştərisi ayrıca olaraq sessiyanın bitməsini, giriş imtinasını, `403`/`423`/`500` cavablarını, oxunmayan proxy cavabını, şəbəkə nasazlığını, sorğunun ləğvini, köhnə tokenin cari tab-a köçürülməsini, işləyicilərin silinməsini, string/`URL`/`Request` sorğularında fənn adlarının çevrilməsini, tənzimləmələri və çap ixracını yoxlayır. HTTP cavabları test tərəfindən idarə olunur; bu yoxlamalar canlı API-nin əlçatanlığını təsdiqləmir.

AI bölməsində inspektorun kurs sərhədləri, kursant seçimi, tarix aralığı, sıfır qiymətlər, qeydlərin olmaması, dərsburaxma səbəbləri, hesabat müəllifi, səhv/böyük idxal və məhdud snapshot tarixçəsi yoxlanılıb. Ailə məlumatları müəllim tərəfindən oxunma və yazılmadan qorunur. Kursantlar üzrə səhifələmədən əvvəl filtrləmə, fərqli kursların tarixçəsi, qeydlər, arxiv filtrləri, bərpada ID toqquşması, məşğul vəsiqə nömrəsi, idxal dublikatları və təkrar sorğular yoxlanılıb.

Testlər iki xətanı təkrarlayıb düzəlişlərini təsbit edib: `Request` obyekti fənn adlarının əks çevrilməsindən yan keçirdi, yalnız boşluqlardan ibarət qeyd isə boş kimi yadda saxlanılırdı.

Konkret birgə mühazirə ssenariləri test brauzerində sabit gündən istifadə edir ki, cədvəlin başqa günü gözlənilən birləşmənin tərkibini dəyişməsin. Bütün kurs üzrə böyük hesabat ayrı məhdudlaşdırılmış timeout ilə hazır məzmuna görə gözlənilir. Ümumi icranın və təkrarların yekun rəqəmləri genişləndirmə hesabatında ayrıca verilib.

## Avtomatlaşdırma və nəticələrin sərhədləri

`.github/workflows/tests.yml` push və pull request zamanı Node 24 üzərində üç müstəqil tapşırıq işə salır: statik yoxlamalar/coverage/production build, brauzer ssenariləri və PostgreSQL. Coverage hesabatı artefakt kimi saxlanılır; brauzer nasazlığında xəta materialları və trace saxlanılır. Actions SHA ilə bərkidilib. Bu dəyişikliklər göndərilib workflow faktiki icra olunana qədər GitHub CI nəticəsi məlum olmur.

UI smoke testi `UI_TEST_USER`/`UI_TEST_PASS` (və ya `TEST_USER`/`TEST_PASS`) oxuyur. `UI_BASE_URL` verildikdə xarici test serverini yoxlaya bilir. Etimadnamələr olmadan lokal olaraq ötürülür; CI-də məlumatların olmaması xəta sayılır. Workflow öz demo serverinin ictimai sintetik hesabını ötürür, buna görə bu smoke testi işçi hesablara giriş olmadan icra olunur. Demo ssenariləri real verilənlər bazasını əvəz etmir; buna görə inteqrasiya ayrıca işə salınır. Backend coverage bütün React interfeysini, Nginx, Docker və avadanlığı ölçmür. Çoxillik tarixçə ilə yük, Akademiya mühiti, xarici ehtiyat nüsxə daşıyıcısı və insan tərəfindən qəbul [deploy/PILOT_ACCEPTANCE.md](deploy/PILOT_ACCEPTANCE.md) üzrə ayrıca yoxlama tələb edir.

Testlər canlı production mühitinin yenilənməsini başlatmır. Yerləşdirmə və ehtiyat nüsxələmə qaydası [deploy/docker/README.md](deploy/docker/README.md) faylında təsvir olunub. Bu genişləndirmənin nəticələri [docs/archive/TEST_EXPANSION_REPORT_2026-11-12.md](docs/archive/TEST_EXPANSION_REPORT_2026-11-12.md) hesabatında qeyd edilib.

Server sətirlərinin 100%-ə çatdırıldığı və qüsurların düzəldildiyi növbəti mərhələ [TEST_COVERAGE_100_REPORT_2026-11-13.md](docs/archive/TEST_COVERAGE_100_REPORT_2026-11-13.md) faylında təsvir olunub. Həmin mərhələnin CI parametrləri ilə yekun vahid UI icrası: **107/107**, xətasız və buraxılışsız; API müştərisi — **16/16**, Python servisi — **11/11**, real PostgreSQL və production build uğurla keçib.
