# Yoxlamaların genişləndirilməsi — 12 noyabr 2026

Növbəti mərhələ 13 noyabrda başa çatıb: backend 100% sətir örtüyünə çatıb. Aktual nəticələr və ölçmə
sərhədləri [örtük hesabatında](TEST_COVERAGE_100_REPORT_2026-11-13.md) verilib; aşağıdakı rəqəmlər
12 noyabr mərhələsinə aiddir.

Bütün qeydiyyata alınmış API metodları üçün giriş sərhədlərinin yoxlamaları, ayrıca brauzer
API-müştəri dəsti, AI-hesabat hesablamaları, ailə məlumatlarının qorunması, kursantların axtarışı/idxalı/bərpası
və məcburi hədlərlə təkrarlana bilən örtük hesabatı əlavə edilib.

## Server nəticələri

Hostun Node 26.13.0 versiyasında və ayrıca production-obrazdakı Node 24 versiyasında **870/870, səhv və ötürülmə olmadan**.
Əvvəlki dəst 324 yoxlamadan ibarət idi. Cari saya avtomatik toplanmış giriş matrisinin
**522 daxili yoxlaması** daxildir: bunlar 522 fərqli istifadəçi prosesi deyil, metodların, yolların
və avtorizasiya variantlarının kombinasiyalarıdır. Matrisin beş valideyn testi də Node sayına daxildir.

- `HEAD` daxil olmaqla 212 qorunan metod/yol kombinasiyası tokensiz və saxta tokenlə yoxlanılır.
- 49 inzibati/texniki kombinasiya əlavə olaraq müəllim və inspektor rolları ilə yoxlanılır.
- Rədd edilmiş sorğular, icazə verilən audit qeydi istisna olmaqla, tətbiqin saxlanılan vəziyyətini dəyişmir;
  bütün sahələrin müqayisəsinin gücləndirilmiş variantı ayrıca təkrarlanıb: 527/527 matris yoxlaması.
- Yeddi AI-ssenari girişi, filtrləri, sıfır qiymətləri, məlumatların olmamasını, davamiyyəti,
  müəllifi, yanlış idxalı, sıfırların saxlanmasını və məhdud çəkiliş tarixçəsini yoxlayır.
- Üç ailə məlumatları ssenarisi sosial diqqət qaydalarını, məxfiliyi,
  kurs sərhədlərini, validasiyanı və formanın aşkar təmizlənməsini yoxlayır.
- Yeddi kursant ssenarisi səhifələmədən əvvəl axtarışı, bir neçə kursun tarixçəsini, qeydləri,
  arxiv filtrlərini, bərpa zamanı ID toqquşmasını, məşğul vəsiqə nömrəsini, idxalı və təkrar sorğunu yoxlayır.
- İki örtük hesabatı testi təkrar idxalların birləşdirilməsini, yüklənməmiş faylları,
  hədlərin aşılmasını, itmiş məcburi faylı və mənbə mətninin HTML-də təhlükəsiz göstərilməsini yoxlayır.

## Ölçülmüş örtük

Hesabat backend-in **120 runtime-faylını** nəzərə alır. Server unit-testləri tərəfindən yüklənməyən üç entrypoint-fayl
(`server`, `createAdmin`, `testDatabaseConnection`) sətir metrikasında sıfırla qalır; tiplər silindikdən sonra
qalan iki boş modul ayrıca sadalanıb. Server və administratorun yaradılması
real inteqrasiya ilə yoxlanılıb, lakin onun örtüyü unit-hesabata aid edilmir.

| Metrika | Node 24 | Node 26 |
| --- | --- | --- |
| Sətirlər | **89,01% — 18 664 / 20 969** | **89,01%** |
| Ölçülmüş faylların funksiyaları | 90,17% | 89,82% |
| Ölçülmüş faylların budaqları | 71,29% | 71,18% |

Yüklənməmiş faylların funksiyalarının və budaqlarının tam sayları məlum deyil. V8 qaydaları ilə kompilasiya olunmuş
JavaScript ölçülür; sətir nömrələri source map olmadan `backend/dist` fayllarına aiddir. Bu metrikalarda
Node versiyaları arasındakı fərq gözləniləndir və gizlədilmir. Genişləndirmədən əvvəl ümumi sətir faizi
təxminən **84,7%** təşkil edirdi.

| Modul | Əvvəl, sətirlər | İndi, sətirlər | İndi, budaqlar |
| --- | --- | --- | --- |
| `services/ai` | təxminən 3,1% | 95,47% | 68,44% |
| `services/students` | təxminən 65,0% | 88,35% | 60,37% |
| `services/family` | 0%, yüklənmirdi | 100% | 85,71% |
| `services/journalSave` | — | 89,29% | 81,31% |
| `middleware/auth` | — | 100% | 85,29% |

Yeni `npm run test:coverage` əmri HTML, JSON, LCOV və API siyahısını `coverage/backend/` qovluğunda saxlayır.
Ümumi minimum: 87% sətir, 70% budaq, 88% funksiya; ayrıca hədlər əsas modulları qoruyur.
Bütün hədlər hər iki yoxlanılmış Node versiyasında keçib. Yüklənməmiş fayllar hesabatdan yoxa çıxmır,
bir faylın bir neçə URL üzrə idxalı isə onun töhfəsini ikiqat artırmır. Qaydalar və layihə xəritəsi:
[TESTING.md](../../TESTING.md).

## Brauzer API-si və düzəlişlər

**16/16** brauzer API-müştəri testi keçib. İdarə olunan HTTP-cavablarla real `fetch` çağırışları
yoxlanılır: `401`, `403`, `423`, `500`, adi üsulla və üz tanıma ilə giriş imtinası, sessiyanın
bitmə səbəbi, şəbəkə səhvi, ləğvetmə, proksinin HTML cavabı, köhnə tokenin köçürülməsi, emalçıların silinməsi,
sətir/`URL`/`Request` daxilində fənn adları, parametrlər, çap və boş `204` cavabı.

Yeni testlər mənbə kodunda düzəldilmiş iki səhvi təkrarladı:

1. `Request` ötürüldükdə API-müştərisi tam fənn adının məlumatlardakı yazılışa əks çevrilməsini
   ötürürdü. İndi URL və JSON-gövdəsi çevrilir, metod, başlıqlar və `RequestInit`
   yenidən təyinatları qorunur; çap ixracı və parametrlər öz dəyərlərini saxlayır.
2. Boşluqlardan ibarət qeyd uzunluq yoxlamasından keçir, sonra kəsilir və boş saxlanılırdı. İndi
   server yazmadan əvvəl `400` cavabı verir; test vəziyyətin dəyişməzliyini və düzgün qeydin müəllifini yoxlayır.

## Digər yoxlamalar

- Real PostgreSQL: yenidən başlatmalardan sonra saxlanma, rəqabət, ikinci backend qadağası,
  ehtiyat nüsxənin yaradılması və bərpa — keçdi.
- Artıq mövcud olan bütün **10 qəza** ehtiyat nüsxə/bərpa ssenarisi təkrar keçdi.
  Stend bazası silinib, işçi baza istifadə olunmayıb.
- Python face-service: **11/11**.
- TypeScript, ESLint, production-yığım və yığımda demo-rejimin olmaması — keçdi.
- YAML workflow parser və `actionlint 1.7.12` ilə yoxlanılıb; Actions SHA üzrə təsbit edilib.
- Tam UI-işəsalma: **102 passed, 3 failed, 1 skipped**, 18,5 dəq. Üç imtina aşağıda təsvir olunan
  test gözləmələrinə/tarixinə aiddir. Onların düzəldilməsindən sonra təsirlənmiş hər iki fayl ayrıca yoxlanılıb:
  **4/4 passed**, 1,5 dəq, əvvəl uğursuz olmuş hər üç ssenari daxil olmaqla. Bu test fayllarının
  dəyişdirilməsindən sonra bütün UI-dəstinin təkrar işəsalması aparılmayıb; nəticə tam yaşıl tək işəsalma kimi təqdim olunmur.
  Ötürülən smoke xarici serverin giriş məlumatlarını tələb edir.

Bir xidməti backend işəsalması başqa əmrin `backend/dist` qovluğunu eyni vaxtda yenidən yığması səbəbindən pozulub.
İnteqrasiya bitdikdən sonra o, ardıcıl şəkildə yenidən icra olunub; 870/870 nəticəsi bu
düzgün işəsalmaya aiddir. Bu işəsalma səhvi hədləri azaltmaqla gizlədilməyib.

UI-da köhnə testlərin qeyri-sabit fərziyyələri aşkar edilib: 543 kursant üzrə hesabatın beş saniyəlik gözlənilməsi
və konkret mühazirənin cədvəlin cari günündən asılılığı. Böyük hesabat üçün hazır məzmunun gözlənilməsi
20 saniyə ilə məhdudlaşdırılıb; iki mühazirə ssenarisində sınaq brauzerində tarix təsbit edilib.
Məzmun və saxlanma yoxlamaları silinməyib.

## Avtomatlaşdırma və məhdudiyyətlər

`npm test` indi yeni API-müştəri dəstini daxil edir. GitHub workflow Node 24-də ayrı-ayrı tapşırıqlarda
kod/örtük/yığımı, brauzeri və PostgreSQL-i yoxlayır. Dəyişikliklər dərc olunana qədər GitHub Actions-in
faktiki işəsalması aparılmayıb; workflow-un lokal yoxlaması uğurlu bulud CI kimi təqdim olunmur.

89,01% örtüyü bütün sayta, Python-a, brauzerlərə və infrastruktura deyil, backend-ə aiddir.
Məsələn, legacy `attendance` servisində 74,48% sətir və 54,55% budaq qalır: bu, idxal budaqları və
imtina emalı ilə yanaşı genişləndirmə üçün görünən növbəti sahədir. Dərsin saxlanmasının işçi ssenariləri
ayrıca `journalSave` və onun inteqrasiyası ilə örtülüb.

Real kamera və video-təkrara qarşı müqavimət, Akademiya serverində çoxillik məlumat həcmi,
ehtiyat nüsxələrin xarici fiziki daşıyıcısı və insan qəbulu ayrıca yoxlamalar tələb edir.
Bu mərhələ işçi Docker-konteynerlərini yeniləmir və əvvəlki təhvil arxivini yenidən yığmır.
