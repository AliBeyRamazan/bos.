# Nümayişə hazırlıq — 17 noyabr 2026

Jurnal lokal demo nümayişinə hazırdır. Cari versiyanı təsbit edib göstərmək olar.

## Giriş

http://localhost:5174/ ünvanını açın — bu, demo jurnaldır.

| Hesab | Giriş adı | Şifrə |
| --- | --- | --- |
| Rəhbər Canpolad Daanov | `AZ00001` | `admin123` |
| Müəllim Elnur Bağırlı | `AZ00006` | `demo1234` |

https://localhost:5443/ ünvanındakı quraşdırılmış dərs cədvəli və https://localhost:5544/ ünvanındakı
quraşdırılmış jurnal öz hesab bazalarından istifadə edir. Demo məlumatları 5174 portuna aiddir.

## Dəyişikliklər

- Jurnalın və dərs cədvəlinin giriş ekranları eyni düzülüş və üslublardan istifadə edir: geniş kart,
  açıq fon, sahə ikonları və şifrəni göstərmə düyməsi. Dekorativ qıfıl silinib.
- Bütün demo-müəllimlərin bugünkü gün daxil olmaqla boş dərsləri davamiyyət və qiymətlərlə
  doldurulub. Bugünkü qeydlər redaktə edilə bilən qalır. Saxlanılmış demo əl ilə edilən dəyişiklikləri sıfırlamadan yenilənir; təkrar
  işəsalma dublikat yaratmır. Xəbərdarlıq ssenariləri boşluqları yalnız öz sınaq məlumatlarında yaradır.
- Saxlanılmış demo daxil olmaqla AZ00001 hesabının adı Canpolad Daanov olaraq düzəldilib.
- GitHub Actions-də quraşdırılmış Playwright ilə uyğun olan Ubuntu 24.04 təsbit edilib.
  Baza ilə əlaqənin dövri nəzarət yoxlaması indi taymeri aşkar şəkildə idarə edir: paralel
  sorğuların olmamasını və əlaqə itdikdə birdəfəlik dayanmanı yoxlayır.

## Lokal olaraq yoxlanılıb

| Yoxlama | Nəticə |
| --- | --- |
| Jurnalın tipləri və ESLint | Keçdi |
| Jurnalın production-yığımı və onda demo-nun olmaması | Keçdi |
| Node 24.22.2 və Node 26.13.1-də ilk tam backend işəsalması | Hər versiyada 1252 test, səhvsiz |
| CI yoxlamaları dəqiqləşdirildikdən sonra tam backend işəsalması, Node 24.22.2 | 1254 test, səhvsiz |
| Kompilasiya olunmuş backend sətir örtüyü | 21017 / 21017, 100%; yüklənməmiş runtime-modul yoxdur |
| Demo generasiyası və yenilənməsi | 4 test, səhvsiz; bütün müəllimlər və gün dəyişimi yoxlanılıb |
| Jurnalın əsas yoxlamasının brauzer ssenariləri | Bütün 110 ssenari yoxlanılıb |
| Bütün demo-jurnalların doldurulmasının son yoxlaması | 21 brauzer ssenarisi yoxlanılıb; əsas səhifədə bugünkü 208 / 208 dərs doldurulub, «Yazılmayıb 0»; köhnə boşluqlar da doldurulub, dəyişikliklər dublikatsız saxlanılır |
| Ad dəyişdirildikdən sonra təkrar yoxlama | 11 ssenari, səhvsiz |
| Dərs cədvəlinin giriş ekranı | 16 komponent testi, tiplər, ESLint, Knip, formatlama və yığım keçdi |
| 5174 portunda işləyən jurnal | Rəhbər və müəllim girişi işləyir; keçmiş doldurulmamış dərslər 0; JavaScript səhvi yoxdur |

Brauzer dəsti hissə-hissə yoxlanılıb: ümumi işəsalma kəsilməzdən əvvəl 93 ssenari, qalan 15 ssenari
və 2 üz tanıma ilə giriş ssenarisi. Üslubların köçürülməsindən sonra giriş yoxlamaları əlavə olaraq təkrarlanıb;
ad dəyişikliyinin təsir etdiyi ssenarilər düzəlişdən sonra yenidən icra olunub.
100 faiz backend sətirlərinə aiddir; nümayişə hazırlıq brauzerdəki davranışla təsdiqlənib.
Yeni GitHub Actions yoxlamasının nəticəsinə müvafiq kommitdə baxılmalıdır.

GitHub yoxlamasından sonra dərsin təhvil verilməsinin müdafiə şərtləri üzrə iki birbaşa test əlavə olunub:
kənar dərs üçün imtina və dəqiq gün olmadan imtina. Əvvəlki 1252 testin hamısı CI-də də keçib,
lakin bu şərtlərin dörd sətri orada örtük hesabatına düşməyib. İndi hər iki şərt,
imtinadan sonra məlumatlarda dəyişiklik olmaması daxil olmaqla, aşkar şəkildə yoxlanılır. Node 24-də tam təkrar
işəsalma: 1254 / 1254, backend örtüyü 100%. Bu şərtlərin yerləşdiyi faylın bütün 8 ssenarisi
əlavə olaraq Node 26-da keçib. Tətbiq kodu dəyişdirilməyib.
