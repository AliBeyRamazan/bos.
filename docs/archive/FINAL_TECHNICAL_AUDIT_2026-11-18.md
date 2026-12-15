# Elektron jurnalın ətraflı texniki auditi — 18 noyabr 2026

İlkin `e776515` versiyasının auditi aşağıda sadalanan təkrarlana bilən səhvləri aşkar etdi.
Tətbiq düzəlişləri `41c7c6e` kommitində, inzibati məhdudiyyətlərin birbaşa yoxlamaları isə
`59099a1` kommitində yerləşir. Bu versiyalarda tətbiqin kodu eynidir. İşçi Docker-obrazlarının qorunması və obrazların məcburi
skanlanması `856ebe9` kommitində əlavə edilib.
Bu hesabat yalnız elektron jurnala aiddir; dərs cədvəli layihəsi dəyişdirilməyib.

## Tapılan və düzəldilən problemlər

| Prioritet | Problem və sübut | Düzəliş |
| --- | --- | --- |
| P1: işçi obrazların paketləri | Təmiz production npm audit əsas obrazlardakı zəif sistem paketlərini və qlobal alətləri əks etdirmirdi. Trivy app obrazında 7 High; web obrazında 1 Critical və 9 High; PostgreSQL obrazında 2 Critical və 45 High aşkar etdi. Bunlar skanerin paketlər haqqında qeydləridir, hər bir CVE-nin jurnal vasitəsilə istismar olunmasının sübutu deyil. Hətta ən son rəsmi PostgreSQL belə `gosu` daxilində zəif Go runtime saxlayırdı. | Əsas obrazlar və sistem paketləri yeniləndi. app obrazından lazımsız npm/yarn silindi; web APK-paketlərini yeniləyir. Yeni PostgreSQL obrazı rəsmi ilkinləşdirmə prosesini qoruyur, postgres istifadəçisinə keçid üçün Alpine `su-exec` istifadə edir; yığım UID/GID və gözlənilən upstream əmrini yoxlayır. Hər bir işçi obrazın təkrar skanlanması: 0 tapıntı. CI indi hər üç obrazı ayrıca yığır və skan edir, High/Critical olduqda imtina verir. |
| P1: məlumat bütövlüyü | Dərsin paket şəklində saxlanması `studentId: true` dəyərini `1` ID-sinə çevirirdi, `[1]` massivini də ID kimi qəbul edirdi. Massivlər və məntiqi dəyərlər qiymət çevrilməsindən keçirdi. Birinci qeydi düzgün, ikincisi yanlış olan sorğu HTTP 200 alır və hər ikisini yazırdı. | `backend/src/services/journalSave.ts` ID və qiyməti yalnız rəqəm və ya rəqəmli sətir kimi, statusu isə yalnız sətir kimi qəbul edir. Yanlış element istənilən kursant yazılmadan əvvəl bütün sorğunu rədd edir. Birbaşa reqressiya testi bütün bu cür dəyərlər üçün HTTP 400 cavabını, qiymətlərin və davamiyyətin dəyişməzliyini yoxlayır. Bu zaman müəllimin hüquqlarını aşmaq mümkün olmurdu: qüsur giriş yoxlamasına aid idi. |
| P2: məlumat bütövlüyü | Boşluqlardan və tabulyasiyadan ibarət qiymət əsl sıfıra çevrilirdi. | Boşluq sətri indi qiymətin olmaması deməkdir. Rəqəmli sətirlər və əsl sıfır ayrıca yoxlanılıb: düzgün saxlanılır. Düzəlişdən əvvəl iki yeni test səhvləri təkrarlayırdı; düzəlişdən sonra keçir. |
| P2: naviqasiya | Əsas səhifədən «Davamiyyətə bax» düyməsinə basdıqdan sonra davamiyyət bəzən açılmırdı. Beş təkrarda ilkin kod üç imtina verdi. Brauzer izi klik anında sürüşdürmə zamanı kartın yerini dəyişdiyini göstərdi. | `src/styles/motion.css` faylında kartın görünməsində şəffaflıq saxlanıldı, `translateY` yerdəyişməsi silindi. Eyni dəyişdirilməmiş test ardıcıl beş təkrardan keçdi. Taymautlar artırılmadı, keçid yoxlaması silinmədi. |
| P2: CI etibarlılığı | Son ilkin GitHub Actions işəsalması qırmızı idi: yuxarıdakı brauzer keçidi və davamiyyətin rəqabətli silinməsi zamanı müdafiə imtinasının örtülməmiş iki sətri. Təkrar bulud yoxlaması lokalda yalnız dolayı yolla icra olunan inzibati sahələrin dəyişdirilməsinə qadağa qoyan daha beş sətri aşkar etdi. Lokal 100% örtük CI nəticəsini təsdiqləmirdi. | Birbaşa POST-upsert testi (rəqabətli silinmədən sonra qeydi yenidən yaratmadan 404) və adi, mövcud olmayan və avtorizasiyadan keçməmiş hesablar üçün inzibati sahələrin yoxlamaları əlavə edildi. İcraçı çağırılmadan imtina, bazanın dəyişməzliyi və hətta administratorda server sahələrinin silinməsi yoxlanıldı. 100% həddi qorundu; tətbiq sətirləri örtükdən çıxarılmadı. |

Yeni reqressiyalar `backend/tests/unit/journal-lesson.test.mjs`,
`backend/tests/unit/transaction-races.test.mjs` və `backend/tests/unit/validation-contracts.test.mjs` fayllarında yerləşir.
İnzibati sahələrin iki birbaşa yoxlaması ilə birlikdə altı test əlavə olunub;
yoxlamaların sayı sırf say artırmaq xatirinə artırılmayıb.

## Asılılıqlar: açıq qeyd

Tərtibat alətlərinin tam auditi `picomatch` səbəbindən **bir zəncirdə High səviyyəli 10 düyün** barədə məlumat verir:
[CVE-2026-112366 / GHSA-fc5q-39xc-vjpf](https://github.com/advisories/GHSA-fc5q-39xc-vjpf).
Yoxlama tarixinə dərc olunmuş upstream xəbərdarlığına görə düzəldilmiş buraxılış yoxdur,
4.0.7 daxil olmaqla əvvəlki versiyalar təsirlənib. Bu, işləyən jurnalın on müstəqil zəifliyi deyil,
bir ilkin xəbərdarlıqdır.

Asılılıq Vite və mənbə kodunu yoxlayan alətlər tərəfindən istifadə olunur. Yenilənmiş production backend-də,
silinmiş qlobal npm ağacı da daxil olmaqla, o yoxdur; frontend statik fayllar şəklində çatdırılır. Tətbiq
ziyarətçilərdən gələn glob-şablonları yığım alətlərinə ötürmür. Yığım etibarlı mənbə kodları üçün
vaxt və resurs məhdudiyyətləri ilə işə salınmalıdır; düzəliş çıxdıqdan sonra lockfile yenilənməlidir.
Yaşıl sayğac xatirinə Vite və typescript-eslint versiyalarının məcburi endirilməsi aparılmayıb.
Qeyd tərtibat və yığım mühiti üçün açıq qalır.

Kök və backend production-asılılıqlarının yoxlaması **0 zəiflik** göstərir.
GitHub Actions-də məcburi olan `npm run audit:production` əmri əlavə edilib.
Ayrıca məcburi `runtime-images` yoxlaması app/web/PostgreSQL obrazlarını yığır və
obraz paketlərini Trivy ilə skan edir; onun JSON-hesabatları GitHub Actions-də saxlanılır.
Dev-asılılıqların auditi hələ də qeyd olunan açıq xəbərdarlığı ehtiva edir.
Risk sahəsinin təfərrüatları `SECURITY.md` faylında yazılıb.

## Ətraflı yoxlama sahəsi

| Sahə | Nə yoxlanılıb və praktiki nəticə |
| --- | --- |
| Avtorizasiya və sessiyalar | JWT imzasının, müddətin, hesab versiyasının, deaktivasiyanın, ləğvetmənin və fəaliyyətsizliyin server yoxlaması; giriş və çıxış, şifrə dəyişikliyi, cəhd məhdudiyyəti. Frontend Bearer-tokeni `sessionStorage` daxilində saxlanılır; bu, artıq origin daxilində icra olunan koda qarşı müdafiə deyil. |
| Rollar və hüquqlar | Müəllim öz dərsləri və taqımları ilə, inspektor isə təyin olunmuş kurslarla məhdudlaşır; server girişi düymələrin gizlədilməsindən asılı olmayaraq yoxlayır. Öz hüquqlarından daha geniş hüquq verilməsinə və daha yüksək səlahiyyətli hesabın dəyişdirilməsinə qadağalar yoxlanılıb. |
| Jurnal | Paket şəklində saxlama, boş qiymət və sıfır fərqi, dublikatlar, tarix/dərs növü məhdudiyyətləri, kənar kursantlar, bloklanma və təkrar sorğu, rəqabətli dəyişikliklər. |
| Yaddaş | PostgreSQL, saxlama növbəsi, tranzaksiyalar, nasazlıqdan sonra bərpa, reviziyalar və normallaşdırılmış jurnal sətirləri. Arxitektura tək backend üçün nəzərdə tutulub; VB bloklaması ikinci nüsxəni rədd edir. Bu yerləşdirmə məhdudiyyəti qüvvədə qalır. |
| Giriş və idxal | Formatların və təqvim tarixlərinin validasiyası, icazə verilən sahələr, JSON və fayl ölçüsü hədləri, dərs cədvəli/siyahı idxalı, ixrac zamanı formulların ekranlanması. Naməlum ixtiyari fayl formatları dəstəklənən hesab olunmur. |
| HTTP və jurnallaşdırma | Qorunan marşrutlar, method override qadağası, security headers, CORS, şəxsi API-cavabların keşlənməməsi, lokallaşdırılmış səhvlər və auditdə şifrələrin olmaması. |
| Production frontend | Real API yığımı, demo backend-in olmamasının avtomatik yoxlaması, lokal OCR resursları, əsas ssenarilərin brauzer vasitəsilə əlçatanlığı. |
| Demo | Bütün müəllimlərin generasiyası, keçmiş və bugünkü dərslərin doldurulması, saxlanılmış demo-nun dublikatsız və əl ilə edilən dəyişiklikləri itirmədən yenilənməsi. Gələcək dərslər boş qalır. |
| İstismar | HTTPS və PostgreSQL ilə təcrid olunmuş qəbul quraşdırması, ehtiyat nüsxə, bərpa, nasazlıqlar və yenidən başlatmalar. İşçi baza sınaq bazası kimi istifadə olunmur. |
| Biometriya | Avtomatik backend/browser/Python yoxlamaları; quraşdırılmış işçi konfiqurasiyada üz tanıma ilə giriş söndürülüb. Kameraların dəqiqliyi, işıqlandırma şəraiti və real hücumlara davamlılıq bu testlərlə təsdiqlənmir. |

## Cari işəsalma nəticələri

| Yoxlama | Nəticə |
| --- | --- |
| Backend, Node 24.22.2 | 1260 / 1260, ötürülmədən |
| Backend, Node 26.13.1 | 1260 / 1260, ötürülmədən |
| Backend sətirləri | 21 021 / 21 021, hər iki versiyada 100%; yüklənməmiş runtime-modul yoxdur |
| Funksiyalar / budaqlar, Node 24 | 95,30% / 80,98% |
| Funksiyalar / budaqlar, Node 26 | 95,30% / 80,99% |
| TypeScript və ESLint | Keçdi |
| Demo generasiyası və miqrasiyalar | 4 / 4 |
| Brauzer API-müştərisi | 16 / 16 |
| Tam interfeys | Bir tam işəsalmada 111 / 111, 16,7 dəqiqə, ötürülmə və təkrar cəhd olmadan |
| Python face-service | 11 / 11 |
| Real PostgreSQL | Saxlama, yenidən başlatmalar, rəqabət, ikinci backend qadağası, backup və restore keçdi |
| Qəza backup/restore ssenariləri | 10 / 10, manifestin zədələnməsi/olmaması, bərpa və ehtiyat diskin imtinası, məşğul bazanın təmizlənməsinə qadağa daxil olmaqla |
| Production-yığım və demo-nun olmaması yoxlaması | Keçdi |
| Production npm audit, frontend və backend | Hər ağacda 0 zəiflik |
| Yeni yığımın Docker-qəbulu | Bütün 10 mərhələ keçdi: HTTPS, rollar, yazma, yenidən başlatmalar, backup/restore və nasazlıq bildirişi |
| Docker-obrazlarının paket skanlanması | Trivy 0.76.2: bütün üç yenilənmiş obrazda 0 tapıntı; OS və Node.js paketləri yoxlanılıb |
| Düzəldilmiş kodun GitHub Actions yoxlaması | [44246421815 nömrəli işəsalma](https://github.com/alikazimov060-cell/JURNAL-NEMO/actions/runs/44246421815): bütün dörd yoxlama uğurludur — backend/build, browser, PostgreSQL və runtime-images |

GitHub-da ötürülmədən 1260 backend-testi və 100% sətir örtüyü,
16 API-müştəri yoxlaması və 19,9 dəqiqə ərzində vahid tam 111 / 111 brauzer işəsalması ayrıca təsdiqlənib.
Yeni runtime-obraz yoxlaması da uğurla başa çatıb.

100% **kompilasiya olunmuş backend JavaScript** sətirlərinə aiddir. Bu, budaqların,
frontend-in və ya bütün mümkün istifadəçi əməliyyatlarının 100%-i demək deyil. Tam brauzer işəsalması
ayrıca nəzərə alınır; tamamlanmamış işəsalma nəticələri uğurlu sayılmır.
Backend coverage və PostgreSQL yoxlamaları ardıcıl icra olunub, çünki hər iki
əmr `backend/dist` qovluğunu yenidən yaradır.

Təcrid olunmuş production-quraşdırmada 93 müəllim eyni vaxtda 1860
qiymət və 1860 davamiyyət qeydi saxlayıb. Yenilənmiş obrazların təkrar qəbulunda
93 sorğu üçün mediana 253 ms, p95 — 320 ms, maksimum — 321 ms təşkil edib. Bu, bu maşındakı sintetik lokal yükdür,
gələcək serverdəki sürətə zəmanət deyil. Backend-in ştat rejimində yenidən başladılmasından,
prosesin qəza ilə dayanmasından və PostgreSQL-in yenidən başladılmasından sonra bütün qeydlər qorunub saxlanıb.

Əlavə olaraq 18 noyabr cari tarixi ilə 5174 portunda işləyən demo-sayt yoxlanılıb:
**212 dərs, 212 doldurulub, «Yazılmayıb 0»**. Rəhbər və müəllim girişi
JavaScript səhvləri olmadan keçib. Əvvəlki çəkilişdəki 208 rəqəmi başqa günə aiddir.

## Düzəlişdən sonra obrazlar

Trivy 0.76.2 SHA-256 yoxlaması ilə rəsmi buraxılışdan əldə edilib. 17 noyabr 2026 saat 19:04 UTC-də
yenilənmiş və 18 noyabr saat 05:35 UTC-də yüklənmiş baza istifadə olunub.
Skanlama konkret CVE-ləri istisna etməyib və düzəldilməmiş zəiflikləri nəzərdən qaçırmayıb.
Hər JSON-da boş analiz nəticəsi deyil, faktiki aşkar olunmuş paketlərin siyahısı mövcuddur:

| Obraz | Image ID (SHA-256 başlanğıcı) | Yoxlanılmış paketlər | Tapıntılar |
| --- | --- | --- | --- |
| `elektron-jurnal-app:local` | `61153a6b54c762f2` | 27 OS, 158 Node.js | 0 |
| `elektron-jurnal-web:local` | `ea3c0fb5196baf9e` | 71 OS | 0 |
| `elektron-jurnal-postgres:local` | `92f5141bad71f7f6` | 54 OS | 0 |

Eyni image ID-lər quraşdırılmış versiyada da təsdiqlənib; ops xidməti app obrazından istifadə edir.
Adi `deploy:up` indi əsas obrazları `--pull` vasitəsilə yeniləyir; `--no-build`
artıq yoxlanılmış hazır obrazlar üçün saxlanılıb. PostgreSQL 18-ci əsas versiyada qalır.
VB obrazının yığılması və onun üzərində tam PostgreSQL inteqrasiyası CI-yə də daxil edilib.
`su-exec` alətinin təyinatı və root-dan seçilmiş UID/GID-ə keçid
[upstream sənədləşməsində](https://github.com/ncopa/su-exec) təsvir olunub; öz istifadəçi keçid
mexanizmi yazılmayıb.

## Quraşdırılmış lokal versiya və məlumatların qorunması

Yeniləmədən əvvəl `https://localhost:5544/` ünvanında HTTPS, əsas səhifənin və health-in 200 cavabları,
həmçinin avtorizasiyasız qapalı API-lərin 401 cavabı yoxlanılıb. Localhost sertifikatı aşkar şəkildə yoxlanılır,
11 noyabr 2027-ci ilə qədər etibarlıdır. Bu, akademiyanın gələcək domeninin deyil, lokal sertifikatdır.

Bazada bir texniki hesab var, kursant və tədris qeydləri yoxdur; yeddi sətir
auditə aiddir. Tətbiq rolunun superuser, CREATEDB və CREATEROLE hüquqları yoxdur. Yeniləmədən əvvəl
`jurnal-2026-11-18_092200.dump` və `jurnal-2026-11-18_094510.dump` ehtiyat nüsxələri yaradılıb;
ayrıca fayl sisteminə kopyalanması təsdiqlənib. `/dev/nvme0n1p5` və `/dev/nvme0n1p4` bölmələri eyni
fiziki diskdə yerləşir: bu nüsxə bütün daşıyıcının sıradan çıxmasından qorumur. İstismar üçün
başqa diskdə və ya serverdə əlavə nüsxə lazımdır. Sirlər və arxivlər Git-dən
kənardadır. Müvəqqəti sınaq bazaları bu quraşdırmadan ayrıdır.

Quraşdırılmış versiya yeni app/web/ops obrazları ilə yenilənib; PostgreSQL daxil olmaqla
bütün dörd konteyner healthy vəziyyətindədir. Yeniləmədən əvvəl və sonra `app_state` çəkilişinin və
`journal_records` sətirlərinin heşləri, həmçinin hesab və kursant sayları üst-üstə düşüb.
PostgreSQL konteynerinin növbəti yenilənməsi zamanı eyni volume saxlanılıb; baza
sıfırlanmayıb. Server 18.7 versiyasına yenilənib, əsas proses root deyil, UID/GID 70 ilə işləyir.
Quraşdırılmış bazanın nüsxəsinin ayrıca yoxlama bazasına bərpası
və yeniləmədən sonrakı istismar diaqnostikası uğurla keçib. HTTPS health 200 cavabı verir.

## Yekun rəy və qəbul sərhədləri

**Jurnal nümayişə, texniki qəbula və nəzarət olunan pilot mərhələsinə akademiyaya təhvil verilməyə
hazırdır. Tərtibatı təsbit edib cari mərhələni yekunlaşdırmaq olar.**
Lokal yoxlamalar və GitHub Actions-in bütün dörd müstəqil yoxlaması keçib.
Bu auditin nəticələrinə görə bu mərhələni bloklayan açıq təkrarlana bilən tətbiq qüsuru
qalmayıb. Dev-alətlərin açıq xəbərdarlığı yuxarıda göstərilib;
ştat istismarı üçün aşağıdakı qəbul və infrastruktur şərtləri qalır.

Real istismara başlamazdan əvvəl akademiya istifadəçi ssenarilərini qəbul edir,
rolları və qiymətləndirmə qaydalarını təsdiqləyir, öz serverini, domenini və etibarlı TLS-i,
ehtiyat nüsxələrə girişi və hədəf infrastrukturda bərpanı tənzimləyir. Hostun yenidən
başladılmasının və real avadanlıqda işin yoxlanması bu qəbula aiddir.
Biometriyanı aktivləşdirmək üçün kameraların, dəqiqliyin və biometrik məlumatların emal
qaydasının ayrıca yoxlanması tələb olunacaq. Bu şərtlər test örtüyü faizi ilə əvəz olunmur.

Cari lokal yoxlamanın loqları `/tmp/journal-audit-2026-11-18/` qovluğundadır;
onlar müvəqqətidir. Daimi örtük hesabatı `npm run test:coverage` əmri ilə
`coverage/backend/` qovluğunda, Docker-qəbul hesabatı isə `release/out/deployment-acceptance/` qovluğunda yaradılır.
Yoxlanılan GitHub Actions kommiti — `856ebe98709d959acde68d0cda39fdef5a14cdff`;
bu hesabatın növbəti kommiti yalnız sənədləşməni dəyişir və `[skip ci]` ilə işarələnib.
Generasiya olunan nəticələr kommit edilmir. Yoxlama xarici pentest deyil
və gələcəkdə heç bir qüsurun olmayacağına zəmanət vermir.
