# Yekun texniki audit — 13–14 noyabr 2026

Altı qrup təkrarlana bilən qüsur düzəldilib. PostgreSQL və HTTPS ilə quraşdırılmış lokal versiya
yenilənib. Texniki yoxlama nəzarət olunan pilot mərhələsinə keçməyə imkan verir;
akademiya tərəfindən qəbul və onun infrastrukturunun hazırlanması işə buraxma üçün ayrıca şərtlər olaraq qalır.
Hesabat bu faylın daxil olduğu kommitdəki mənbə kodlarına və yoxlanılmış lokal quraşdırmaya aiddir.

## Tapılan və düzəldilən problemlər

| Prioritet | Qüsur və nəticəsi | Düzəliş və yoxlama |
| --- | --- | --- |
| P1 | bcrypt axınının qəzası və ya gözlənilməz çıxışı gözləyən girişləri tamamlanmamış vəziyyətdə saxlayırdı. Hovuzun qismən işə düşməsi də yaradılmış axınları azad etmirdi. | Gözləyən tapşırıqlar idarə olunan səhvlə başa çatır, hovuz azad olunur, sonrakı tapşırıqlar asinxron bcrypt istifadə edir. `error`/`exit` hadisələri, göndərmə imtinası və qismən ilkinləşdirmə yoxlanılıb. |
| P1 | PostgreSQL nasazlığı və daim xəta verən diaqnostik çıxış zamanı saxlama növbəsi növbəti sorğuları emal etməyi dayandıra bilərdi. | Diaqnostika növbəyə istisna atmır; yazma imtinası gözləyən sorğuları rədd edir və vəziyyəti geri qaytarır. Müvəqqəti və daimi çıxış imtinası, ardınca isə uğurlu yazma yoxlanılıb. |
| P2 | İctimai `/api/settings` fəaliyyətsizlik müddəti bitdikdən və ya texniki rejim açıldıqdan sonra belə JWT-ni kifayət hesab edirdi. Xidməti elan belə sessiya üçün əlçatan qalırdı. | Məcburi olmayan avtorizasiya eyni sessiya və texniki rejim məhdudiyyətlərini yoxlayır. İctimai tərtibat əlçatan qalır; elan mətni gizlədilir. |
| P2 | Format yoxlaması mövcud olmayan tarixləri, məsələn 30 fevralı qəbul edirdi; idxal onları başqa günə keçirə bilərdi. İmtahan təqviminin idxalı və kəsr kurs/taqım nömrələri də yoxlamadan keçirdi. | API, dərs cədvəli və imtahanlar üçün ümumi təqvim yoxlaması tətbiq edilib; yanlış aşkar nəticə tarixi artıq bugünkü tarixlə əvəz olunmur. Kurs və taqım nömrələri tam ədəd olmalıdır. Testlər məlumat dəyişməzdən əvvəl imtinanı, uzun illəri, JSON-idxalını və hesabat servislərinin çağırışlarını yoxlayır. |
| P2 | Dərs cədvəlinin qismən yenilənməsi məcburi sahələr üçün `null` dəyərini buraxırdı və tarixi, kursu, vaxtı və ya fənni silə bilərdi. | Məcburi dərs məlumatları, təqvim tarixləri və tam nömrələr üçün aşkar `null` rədd edilir. Məcburi olmayan sahənin buraxılması və təsviri sahələrin təmizlənməsi əvvəlki kimi dəstəklənir. Hər imtinadan sonra qeydin dəyişməzliyi yoxlanılıb. |
| P2 | Bakı vaxtı ilə gecəyarısından sonra dərs haqqında təkrar xatırlatma eyni yerli gündə qəbul olunurdu: bildiriş tarixi UTC üzrə müqayisə edilirdi. | Bildiriş tarixi akademiyanın saat qurşağında müqayisə olunur. 10:00 və 00:30 üzrə ayrıca reqressiyalar gündə dəqiq bir xatırlatmanı yoxlayır. |

İlk hallar üçün düzəlişdən əvvəl nasazlıq təkrarlanıb: tamamlanmamış Promise-lər, qapalı
elanın verilməsi və yanlış giriş üçün HTTP 201. Reqressiya testləri repozitoriyada saxlanılıb.
Əlavə olaraq yaddaşın zədələnmiş sətirlərinin oxunması yoxlanılıb: diaqnostika onların sayını bildirir,
saz sətirlər qorunur, VB sütunundakı identifikator köhnəlmiş JSON üzərində üstünlüyə malikdir.

## Yoxlamalar

| Yoxlama | Nəticə |
| --- | --- |
| Tam backend, Node 24.22.2 | **1251/1251**, ötürülmədən; örtük hədləri yerinə yetirilib |
| Tam backend, Node 26.13.0 | **1251/1251**, ötürülmədən; örtük hədləri yerinə yetirilib |
| Backend sətir örtüyü | Hər müstəqil tam işəsalmada **21 017 / 21 017, 100%** |
| Budaqlar / funksiyalar, Node 24 | **80,84% / 95,54%** |
| Budaqlar / funksiyalar, Node 26 | **80,94% / 95,26%** |
| Chromium-da tam UI | **107/107**, Node 24.22.2, səhv və ötürülmə olmadan; bir tam işəsalma (10,9 dəqiqə) |
| Brauzer API-müştərisi | **16/16** |
| Python üz tanıma servisi | **11/11** |
| Real PostgreSQL | İnteqrasiya, yenidən başlatma, rəqabət və **10 ehtiyat nüsxə/bərpa qəza ssenarisi** keçdi |
| Production Docker + PostgreSQL + Chromium | 93 müəllimin eyni vaxtda işi daxil olmaqla **10 yoxlama qrupu** |
| Statik yoxlamalar | ESLint, TypeScript, production yığımı, `git diff --check`, actionlint keçdi |
| Asılılıqlar | Node 24-də kök və backend `npm audit`: yoxlama tarixinə **0 məlum zəiflik** |

Örtük kompilasiya olunmuş backend JavaScript kodunu ölçür: 122 runtime-modul, bir dənə də olsun yüklənməmiş modul yoxdur.
İki boş tip modulu ayrıca sadalanıb. React, Python və infrastruktur əməliyyatları bu faizə
daxil deyil. Sətir həddi 100% olaraq qalıb; nəticə xatirinə işçi modullar və yoxlamalar istisna edilməyib.
100% sətir örtüyü 100% budaq və ya bütün giriş məlumat kombinasiyaları demək deyil.

Aralıq UI-işəsalmalarında gözləmə və naviqasiya imtinaları olub. Giriş üçün lokallaşdırma ssenarisi indi
digər giriş ssenariləri ilə eyni taymautla hazır paneli gözləyir; qiymət testi isə
gec görünən sorğu bildirişini emal edir. Konkret gün ssenarilərində təqvim aşkar şəkildə təsbit olunur,
sessiyanın bitməsi yoxlamaları isə vaxtı ayrıca idarə edir. Ekranla müqayisə üçün tarix
eyni brauzerdən oxunur. Uğursuz giriş sayğacı ilkin dəyərə nisbətən dəqiq artım kimi yoxlanılır:
dünənki demo qeydi də son 24 saata daxil ola bilər.
Tam çoxaddımlı ssenari üçün 60 saniyəlik, nəticənin gözlənilməsi üçün isə susmaya görə
10 saniyəlik limit qoyulub; rolların, hesablamaların və lokallaşdırmanın dəqiq yoxlamaları qorunub.

Sintetik production-yoxlama 93 müəllim, 1860 kursant və 3720 jurnal qeydi yaradıb.
Bütün 93 paralel sorğu saxlanılıb; son tamamlanmış işəsalmanın p95 göstəricisi bu maşında 350 ms təşkil edib.
Müəllim və inspektor hüquqlarının sərhədləri, hesabın adının dəyişdirilməsi, demo-şifrələrin rəddi, üç rolun
brauzer girişi, backend-in yenidən başladılması/qəzası, PostgreSQL-in yenidən başladılması, rəqabətli nüsxələr, bərpa və
monitorinq siqnalının işə düşməsi/sönməsi yoxlanılıb. Bu, lokal sintetik nəticədir, akademiyanın avadanlığında
çoxillik bazanın qiymətləndirilməsi deyil. Sınaq VB və konteynerlər yoxlamadan sonra silinib.

## Quraşdırılmış saytın yenilənməsi

- Yoxlanılmış mənbə kodlarından yeni production-obraz quraşdırılıb; ünvan **https://localhost:5544**.
- Yeniləmədən əvvəl `jurnal-2026-11-14_090023.dump` nüsxəsi yaradılıb; SHA-256 ikinci nüsxə ilə üst-üstə düşüb.
- Yeniləmədən əvvəl və sonra tam `app_state` çəkilişi və qiymət/davamiyyət sətirləri SHA-256 üzrə üst-üstə düşüb.
  Bu quraşdırmada bir ilkin administrator var; real kursantlar və dərs cədvəli hələ yüklənməyib.
- İki boş modul daxil olmaqla bütün 124 kompilasiya olunmuş backend faylı cari yığımla üst-üstə düşüb.
  Quraşdırılmış `index.html` frontend-in production-yığımı ilə üst-üstə düşüb.
- Aşkar şəkildə etibarlı lokal sertifikatla TLS, səhifə, API, mövcud administratorun
  əvvəlki şifrə ilə girişi, profil, parametrlər, kursant siyahısı və dərs cədvəli yoxlanılıb.
- Nüsxə ayrıca yoxlama VB-sinə bərpa edilib, məzmun üst-üstə düşüb və backend onun üzərində işə düşüb.
- `app`, `web`, `ops`, `db` healthy statusundadır. Monitorinq: API, VB, disk, nüsxə və bərpa — OK.

Lokal sertifikat öz-özünə imzalanmış olaraq qalır, port yalnız bu maşından əlçatandır. Akademiyanın şəbəkəsi üçün
onun ünvanı, sertifikatı və giriş parametrləri lazımdır. Cari iki nüsxə eyni fiziki diskin müxtəlif bölmələrində
yerləşir; müstəqil daşıyıcı/server zəruri olaraq qalır. Müəllimlərlə pilot,
hədəf serverin yenidən başladılması və real avadanlığın qəbulu avtomatik testlərlə əvəz olunmur.
Quraşdırılmış konfiqurasiyada üz tanıma ilə giriş söndürülüb; real kamera ayrıca qəbul tələb edir.

## Növbəti mərhələdə nə əlavə etmək faydalıdır

1. **Bərpa olunan şəxsi jurnal qaralamaları**: tamamlanmamış girişin ayrıca saxlanılması,
   əlaqə kəsildikdən və ya vərəq bağlandıqdan sonra onu bərpa etmək təklifi. Qaralama
   təsdiqlənmiş qiymətə çevrilməməli və ümumi kompüterin başqa istifadəçisi üçün açılmamalıdır.
2. **Administratorun ikifaktorlu girişi** — bərpa kodları və cihaz dəyişdirmənin aydın prosesi ilə.
3. **VB/ehtiyat nüsxə nasazlığı barədə xarici bildirişlər**: məsul şəxs texniki paneli açmadan
   problem barədə xəbər tutur. Kanalı və alıcını quraşdırmanın sahibi seçir; sirlər və kursant məlumatları
   mesajlara düşməməlidir.

Bunlar ayrıca iterasiya üçün təkliflərdir. Kütləvi istifadədən əvvəl ən faydalı növbəti addım
hədəf infrastrukturda [qəbul vərəqi](../../deploy/PILOT_ACCEPTANCE.md) üzrə pilotdur.

Lokal artefaktlar: `coverage/final-audit-node24/`, `coverage/final-audit-node26/`,
`coverage/final-audit-evidence/`; Docker-qəbul — `release/out/deployment-acceptance/`.
Bu generasiya olunan fayllar kommit edilmir.

Əmrlər və yoxlama sahəsi: [TESTING.md](../../TESTING.md). Bu auditdən əvvəlki nəticələr:
[100% sətir örtüyü hesabatı](TEST_COVERAGE_100_REPORT_2026-11-13.md).
