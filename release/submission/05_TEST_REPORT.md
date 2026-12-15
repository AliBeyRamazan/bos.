# 05 — Yoxlama nəticələri

Bu sənəd cari PostgreSQL versiyasına aiddir. Əvvəlki verilənlər bazası versiyalarının nəticələri bu paket üçün sübut hesab edilmir. Paketin dəqiq mənbə vəziyyəti `PACKAGE_INFO.txt`-də göstərilir.

## Təkrarlanan yoxlamalar

```bash
npm ci
npm ci --prefix backend
npm run typecheck
npm run lint
npm run test:backend
npm run test:ui
npm run build:prod
npm audit
npm audit --prefix backend
npm run test:deployment
```

Backend testləri yaddaş bazasında API və icazələri, storage testləri isə ayrıca fake bağlantılarla PostgreSQL adapterini yoxlayır. Bunlar real PostgreSQL inteqrasiya testini əvəz etmir.

Real inteqrasiya: yalnız ayrıca boş sınaq bazasında `backend/tests/integration/persistence.it.mjs` faylının `prepare`, backend-in yenidən başladılması, `verify`, yenidən başladılması, `final`, `cleanup` mərhələləri. Ayrı qaçış üçün `IT_STATE_FILE` istifadə edin. Avtomatik təkrarlama əmri backend-in `test:integration` skriptidir; təlimat `backend/README.md`-dədir.

2026-11-11 tarixli yekun yoxlamalar:

| Yoxlama | Nəticə |
| --- | --- |
| Backend | 316/316 |
| Tam UI qaçışı | 105 keçdi, 0 uğursuz, 1 xarici hesab tələb edən smoke buraxıldı |
| Son dil düzəlişlərindən sonra əlavə UI qaçışı | 9/9 |
| TypeScript, ESLint, frontend/backend qurması | Keçdi |
| PostgreSQL, yenidən başlama, paralel sorğular, ehtiyat nüsxə və bərpa | Keçdi |
| npm audit: kök / backend | 0 / 0 |

Production Docker mühitində 93 müəllim 1 860 kursantın jurnalını eyni vaxtda saxladı: 3 720 qeyd, p95 495 ms, maksimum 526 ms. Brauzerdən üç rol, backend və PostgreSQL restartı, proses qəzasından avtomatik qalxma, paralel nüsxələr, bərpa və monitorinqin xəta/bərpa dövrü keçdi. Baza kiçik tarixçəli və sünidir; bu ölçmələr hədəf serverin çoxillik həcmini təsdiqləmir.

Ətraflı sübutlar və məhdudiyyətlər mənbə paketindəki `PRODUCTION_READINESS_REPORT_2026-11-11.md` və `REMEDIATION_REPORT_2026-11-11.md` fayllarındadır. Sınaq məlumatları sünidir; hədəf infrastruktura dair nəticə çıxarılmır.

## Hədəf mühitdə hələ yoxlanılmalı

Akademiyanın konkret serveri, TLS, proxy və firewall, PostgreSQL hesabının hüquqları, ehtiyat nüsxə diski və şəbəkə nüsxəsi, avtomatik başlama və real yük. Test məlumatları süni olmalıdır; işlək bazada inteqrasiya və yük testləri işlədilmir.

## Əlavə yoxlamalar — 2026-11-12

Backend: **324/324**. Səkkiz yeni server ssenarisi və real PostgreSQL-də on ehtiyat nüsxə/bərpa nasazlığı ssenarisi əlavə edildi. Dəyişdirilmiş və yarımçıq arxiv, çatışmayan manifest, uğursuz bərpadan sonra təkrar, işlək/dolu bazanın qorunması, ikinci nüsxə diskinin xətası və bərpası yoxlandı. Yeni sınaqla tapılmış bərpa yoxlamasının vaxtından əvvəl təmizlənməsi düzəldildi; bərpa bir tranzaksiyada aparılır. Production Docker qəbul sınağı təkrar keçdi. Ətraflı nəticələr: `TEST_COVERAGE_REPORT_2026-11-12.md`.

Müəllim ID-si kimi obyektin irsi xidmət xassələrinin qəbul edilməsi də düzəldildi. Həqiqi API bu cür sorğuları heç bir dərs yaratmadan rədd edir; aidiyyəti brauzer ssenarisi ayrıca keçdi.

## Testlərin sonrakı genişləndirilməsi — 2026-11-12

Backend: **870/870**, Node 24 və Node 26 ilə. Bu saya bütün qeydiyyatlı qorunan API metodları və rolları
üzrə 522 daxili yoxlama daxildir; onlar ayrıca istifadəçi ssenariləri kimi təqdim edilmir. API brauzer
klienti: **16/16**. Backend-in kompilyasiya olunmuş JavaScript sətirlərinin əhatəsi **89,01%**;
yüklənməyən runtime faylları sıfırla hesablanır. `npm run test:coverage` HTML/JSON/LCOV hesabatı yaradır
və minimum hədləri yoxlayır. Layihə üzrə test xəritəsi `TESTING.md`, təfərrüatlar və məhdudiyyətlər
`TEST_EXPANSION_REPORT_2026-11-12.md` faylındadır. GitHub workflow-u əlavə edilib; bulud CI nəticəsi
yalnız dəyişikliklər göndərildikdən və workflow icra olunduqdan sonra məlum olacaq.

## Backend sətirlərinin tam əhatəsi — 2026-11-13

Node 24.22.2 və Node 26.13.0 ilə ayrı-ayrı tam icralar: **1237/1237**, xəta və buraxılmış sınaq yoxdur.
Kompilyasiya olunmuş backend JavaScript: **20 965/20 965 sətir, 100%**, 121 runtime modulu;
yüklənməyən runtime modulu yoxdur. Ümumi sətir həddi 100%-ə qaldırılıb. Yalnız iki boş tip modulu
ölçmədən çıxarılır; React və Python sətirləri bu faizə daxil deyil. Node 24-də budaqlar **80,76%**,
funksiyalar **95,45%** əhatə olunur. 100% sətir bütün giriş kombinasiyalarının yoxlanması demək deyil.

Real PostgreSQL inteqrasiyası, 10 ehtiyat nüsxə/bərpa nasazlığı, API brauzer klienti **16/16**,
üz xidmətinin Python sınaqları **11/11**, lint, tip yoxlaması və production yığımı keçib.
Son vahid UI icrası CI tənzimləmələri və süni demo hesabı ilə **107/107** keçib: xəta və buraxılmış
sınaq yoxdur. Ssenarilərin təqvimdən asılı gözləntiləri və paralel test serverlərinin Vite keşləri düzəldilib.
Ətraflı sübut və tapılmış xətaların düzəlişləri: `TEST_COVERAGE_100_REPORT_2026-11-13.md`.
Bu yoxlamalar işlək konteynerləri avtomatik yeniləmir.

## Son texniki audit və iş mühitinin yenilənməsi — 2026-11-13

Parol işçi axınının qəzası, saxlanma diaqnostikasının daimi nasazlığı, müddəti bitmiş sessiyada
xidməti elanın görünməsi, mümkün olmayan tarixlər və kəsr kurs/taqım nömrələrinin qəbulu düzəldildi.
Cədvəlin vacib sahələrinin `null` ilə silinməsi və gecə xatırlatmalarında UTC/Bakı tarix fərqi də düzəldildi.
Node 24 və Node 26: **1251/1251**, backend **21 017/21 017 sətir, 100%**.
API brauzer klienti **16/16**, Python **11/11**, real PostgreSQL inteqrasiyası və production Docker
qəbul sınağı keçdi. 93 müəllim 1860 kursant üçün 3720 jurnal qeydi saxladı.

Lokal HTTPS iş mühiti yeniləndi; əvvəlki məlumatın dəyişmədiyi və administrator girişinin işlədiyi
yoxlandı. Yeniləmədən əvvəl nüsxə alındı, ikinci nüsxə ilə SHA-256 eyniliyi və ayrıca bazada bərpa
təsdiqləndi. Hədəf serverin sertifikatı, müstəqil nüsxə daşıyıcısı və müəllimlərlə qəbul ayrıca qalır.
Son vahid UI icrası Node 24 ilə **107/107**, xəta və buraxılmış sınaq yoxdur. Ətraflı audit: [FINAL_SENIOR_AUDIT_2026-11-13.md](../../FINAL_SENIOR_AUDIT_2026-11-13.md).
