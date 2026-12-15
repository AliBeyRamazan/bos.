# Server sətirlərinin əhatəsi: 13 noyabr 2026

Bu, əvvəlki mərhələnin nəticələridir. Daha sonrakı düzəlişlər, yeni yoxlamalar və quraşdırılmış saytın
yenilənməsi [yekun auditdə](FINAL_SENIOR_AUDIT_2026-11-13.md) təsvir olunub.

İşçi modullar ölçmədən çıxarılmadan **backend sətirlərinin 100%-i** əhatə olunub.
Bir tam icra: **1237 yoxlama uğurla keçir, 0 xəta, 0 buraxılma**. Nəticə ayrıca olaraq
production imicindəki Node **24.22.2** və lokal Node **26.13.0** üzərində təsdiqlənib.

## Ölçmə

| Göstərici | Node 24 | Node 26 |
| --- | --- | --- |
| Sətirlər | **20 965 / 20 965, 100%** | **20 965 / 20 965, 100%** |
| Budaqlar | 7559 / 9360, 80,76% | 7560 / 9347, 80,88% |
| Funksiyalar | 2201 / 2306, 95,45% | 2207 / 2319, 95,17% |
| Runtime modulları | 121 | 121 |
| Yüklənməmiş runtime modulları | 0 | 0 |

Əhatə sahəsi bütün backend-in kompilyasiya olunmuş JavaScript kodudur: servislər, middleware, marşrutlar,
saxlama qatı, xidməti CLI və server giriş nöqtəsi (entrypoint). Törəmə proseslər CLI-nin real işə salınmasını,
serverin dayandırılma siqnalını və açıq server soketləri olmadan şifrə heşləməsinin tamamlanmasını test edir.
Onların native V8 əhatə göstəriciləri də hesabata düşür. Sətir nömrələri TypeScript-ə köçürülmür. Funksiya və
budaq statistikaları V8 fərqlərinə görə Node versiyaları arasında fərqlənir.

İnventarizasiyadan yalnız `dist/models/index.js` və `dist/types/index.js` çıxarılıb: tiplər silindikdən sonra
onlar boş `export {}` ehtiva edir. Yüklənməmiş işçi modul bütün sətirlər üzrə sıfır alardı.
Eyni faylın URL parametrləri ilə importları onun yoluna görə birləşdirilir; bir sətir iki dəfə sayılmır.
Source map-in xidməti son sətri saya daxil edilmir. Nəticə fərqli icraları yekun faizdə birləşdirmədən,
hər bir tam icra ilə ayrıca əldə edilib.

`backend/tests/coverage-budgets.json` faylında **100% sətir**, 70% budaq, 88% funksiya həddi,
eləcə də kritik modullar üçün ayrıca tələblər təsbit edilib. Çatışmayan sətir və ya məcburi fayl
`npm run test:coverage` əmrini xəta ilə dayandırır. Hədd müqayisədən əvvəl yuvarlaqlaşdırılmır.

## Düzəldilmiş qüsurlar

1. Şifrə işçi axınları (worker threads) tamamlanmamış tapşırıqlarla belə `unref()` olunurdu. CLI heş
   yaradılmadan əvvəl çıxa bilərdi. Axın tapşırıqları olduğu müddətcə prosesi saxlayır və onlardan sonra sərbəst buraxır.
2. `TRUST_PROXY=true` məntiqi dəyər (boolean) əvəzinə sətir kimi emal olunurdu. Düzgün emal əlavə edildi,
   həmçinin standart dəyər, `false`, keçid sayı və aşkar ünvan da yoxlanıldı.
3. DOCX parseri dərs növünü tanıyırdı, lakin onu yekun dərs cədvəli sətrinə köçürmürdü. İndi
   import mühazirə/seminarı qoruyur; yoxlama layihənin eksportoru ilə yığılmış real DOCX faylından istifadə edir.
4. Import və əl ilə redaktə bitmə vaxtı başlama vaxtından əvvəl olan dərsi qəbul edirdi. Ümumi vaxt yoxlaması
   əks/sıfır aralığı yazmadan əvvəl rədd edir və birrəqəmli `9:00` saat formatının dəstəyini qoruyur.
5. PostgreSQL imtinası zamanı diaqnostika çıxışındakı istisna gözləyən sorğuları cavabsız qoya bilərdi.
   Əvvəlcə geri qaytarma (rollback) yerinə yetirilir, gözləyən sorğuların rədd edilməsi isə `finally` vasitəsilə təmin olunur.
   Belə imtinadan sonra növbəti uğurlu yadda saxlama əməliyyatı yoxlanılıb.

Tip və hesab mövcudluğu yoxlamalarının əlçatmaz dublikatları, müqaviləsi artıq yoxlanılmış parserdən sonra
artıq boş nəticə yoxlaması, müəllim kataloqunun istifadə olunmayan metodu və müəllimin qısa adı üçün
təkrarlanan budaq silinib. Yanlış tip, mövcud olmayan hesab, boş fayl, yanlış tarix və qısa adların emalı
müvafiq testlərdə qalıb. Əhatə sahəsi azaldılmayıb.

Ayrıca olaraq brauzer testlərinin infrastrukturu düzəldilib: Vite-in UI və API klienti fərqli alias-larla
eyni optimallaşdırılmış asılılıq keşindən istifadə edirdi. Eyni vaxtda işə salınma uyğunsuz React
nüsxələrini və `504 Outdated Optimize Dep` xətasını təkrarlayırdı. İndi keşlər bu serverlər və dev-server arasında ayrılıb.

Dörd UI yoxlaması gündən asılı olmayaraq tam iki doldurulmamış dərs gözləyirdi, halbuki demo iki doldurulmamış
jurnal günü saxlayır: cümə günü onlarda üç dərs olurdu. Dəqiq rəqəmlərlə olan ssenarilər üçün təqvim
sabitlənib. Ayrı cümə ssenarisi iki gündəki hər üç dərsi yoxlayaraq bu halın yoxlanmasını qoruyur.
Düzəldilmiş ssenarilər və aşkar demo hesabı ilə smoke yoxlaması **6/6** uğurla keçib.
Workflow öz demo serveri üçün bu açıq sintetik hesabı təyin edir; CI üçün işçi giriş məlumatları və real serverə giriş tələb olunmur.

## Yeni ssenarilər nələri yoxlayır

- Hər bir server emalçısının oxuma/yazma imtinaları: nəzarət olunan cavab, cavabda məxfi
  diaqnostikanın olmaması, məlumatların qorunması. Bu, HTTP giriş hüquqları matrisindən ayrı səviyyədir.
- Köhnə bloklanmamış qiymətlər və qeydlər, təkrar yadda saxlama, dərsin atomar jurnalı,
  qiymətin silinməsi, dərs növü, başqa müəllif, qiymətdən əvvəl iştirak qeydi, yadda saxladıqdan sonra bloklama.
- Asılı məlumatlarla birlikdə kafedraların, taqımların və kursantların silinməsi və bərpası; rəqabətli silinmə,
  məşğul login və yazma əməliyyatı daxilində sonuncu administratorun qorunması, kütləvi silmədə təkrarlanan ID-lər.
- Bir neçə tarix üzrə imtahan hesablanması, nəticə tarixçəsi, buraxılış, sərbəst iş, import limitləri
  və dərs cədvəli keşi. Boş və naməlum nəticələr uydurma ballara çevrilmir.
- Üz tanıma servisinin taymautu, oxunmayan kadr, kadr sayına məhdudiyyət, foto qeydiyyatı xətası,
  metaməlumatların uğursuz yadda saxlanmasından sonra BLOB-un geri çağırılması, qeydiyyatsız fotoya buraxılış verilməməsi.
- Tranzaksiya və geri qaytarma (rollback) xətaları, PostgreSQL blokunun itirilməsi, geri qaytarma zamanı sətir oxunma xətası,
  təkrar yadda saxlama, dövri və yekun üzləşdirmə, event loop-a növbə verən böyük jurnallar.
- DOCX ZIP/HTML və birləşdirilmiş xanalar, JSON importu, adların təhlili, PDF limitləri, tam CSV,
  unikal Excel vərəq adları və söndürülmüş ZIP sıxılması, sıfır dəyərlər və köhnə hesabat formatları.
- Giriş limitləri, sayğacların və sessiyaların təmizlənməsi, xətaların normallaşdırılması, köhnə müraciətlərin redaktəsi,
  uyğun olmayan rol və ya yanlış daxiletmə zamanı məlumatların qorunması, ehtiyat nüsxə olmadan kursun keçirilməsinin rədd edilməsi.

Ümumilikdə 90 server test faylı var. 1237 rəqəminə HTTP matrisinin parametrləşdirilmiş yoxlamaları da daxildir;
bu, müstəqil istifadəçi proseslərinin deyil, yoxlamaların sayıdır.

## Əlavə yoxlama

| Əmr / sahə | Nəticə |
| --- | --- |
| `npm run lint` | Xəta və xəbərdarlıq olmadan keçib |
| `npm run typecheck` | Keçib |
| `npm run build:prod` | Keçib; skaner yığımda demo rejimini aşkarlamır |
| `npm run test:integration --prefix backend` | Real PostgreSQL 18 üzərində keçib: yenidən başlatma, rəqabətlilik, ehtiyat nüsxə/bərpa, 10 imtina ssenarisi |
| `npm run test:api-client` | 16 / 16, keşlər ayrıldıqdan sonra UI serveri ilə eyni vaxtda işləmə daxil olmaqla |
| CI parametrləri və sintetik demo hesabı ilə tam `npm run test:ui` | **107 / 107**, 0 uğursuzluq, 0 buraxılma, 12,4 dəqiqə |
| `npm run test:face-service` | 11 / 11 |
| GitHub workflow / `actionlint` | Sintaksis lokal olaraq yoxlanılıb; bulud icrası hələ başladılmayıb |

Yekun UI nəticəsi bütün düzəlişlərdən sonra bir tam icra ilə əldə edilib. Smoke yoxlaması üçün
`CI=1`, açıq demo hesabının `UI_TEST_USER`/`UI_TEST_PASS` dəyişənləri və sistem Chromium-u istifadə olunub.
Bu, xarici işçi quraşdırmanın deyil, öz nümayiş (demo) serverinin yoxlanmasıdır.

İmtina tarixçəsi ayrıca saxlanılıb: ilk icra keş konflikti səbəbindən dayandırılıb; növbəti tam icra
101 uğurlu test, sabitlənməmiş təqvimə görə 4 uğursuzluq və aşkar giriş məlumatları olmadan 1 buraxılma verib.
Düzəldilmiş ssenarilər əvvəlcə 6/6, daha sonra yekun tam dəst — 107/107 keçib.
Əvvəlki imtinalar uğurlu nəticəyə daxil edilmir.

## Təkrarlama və artefaktlar

Əsas əmr: `npm run test:coverage`. O, əvvəlcə backend-i yenidən yığır. PostgreSQL inteqrasiyası
ondan sonra ardıcıl olaraq işə salınır: `npm run test:integration --prefix backend`, çünki hər iki
əmr `backend/dist` qovluğunu yenidən yaradır. Test məlumatları yaddaşda və ya silinən konteynerlərdə saxlanılır;
işçi verilənlər bazası istifadə olunmur.

- `coverage/backend/index.html`, `summary.json`, `lcov.info`, `raw.lcov` — son tam hesabat;
- `coverage/node24-100/` və `coverage/node26-100/` — ayrı-ayrı Node versiyalarının saxlanılmış nəticələri;
- `coverage/evidence-100/` — bu mərhələnin yoxlama jurnalları.

`coverage/` artefaktları Git tərəfindən iqnor edilir. Repozitoriyaya testlər, konfiqurasiya, hədlər və bu hesabat daxildir.
GitHub Actions həddi mövcud `npm run test:coverage` vasitəsilə işə salır; bulud nəticəsi
yalnız dəyişikliklər göndərildikdən və workflow faktiki icra edildikdən sonra görünəcək.

## Nəticənin sərhədləri

100% sətir o deməkdir ki, ölçülən backend-in icra olunan sətirlərinə çatılıb. Budaqlar təxminən
81% əhatə olunub; 100% sətir bütün giriş və imtina kombinasiyalarının yoxlanıldığı anlamına gəlmir.
React, Python servisi, Docker/Nginx və fiziki avadanlığın sətir faizi bu rəqəmlə ölçülmür.
Brauzer və real PostgreSQL yoxlamaları ayrıca yerinə yetirilir.

Dəyişikliklər və yığım lokaldır. Testlər işçi konteynerləri yeniləmir. Nəticələr Akademiya mühitinin,
kameranın, çoxillik məlumat tarixçəsinin yoxlanmasını və `deploy/PILOT_ACCEPTANCE.md` üzrə qəbul prosesini əvəz etmir.
