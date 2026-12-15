# Təhlükəsizlik Qeydləri

## 2026-11-18 tarixində qeydə alınmış asılılıq bildirişi

İnkişaf alətlər zənciri hazırda [CVE-2026-112366 / GHSA-fc5q-39xc-vjpf](https://github.com/advisories/GHSA-fc5q-39xc-vjpf) boşluğundan təsirlənən `picomatch` paketini ehtiva edir. Bu tarixə qədər upstream bildirişində yamaqlanmış buraxılış qeyd olunmayıb. Buna görə kök qovluqdakı tam `npm audit` yoxlaması təsirlənmiş build və lint asılılıq zəncirini göstərir; bunlar on müstəqil boşluq deyil. Hesabatı susdurmaq üçün Vite və ya typescript-eslint versiyalarını köhnə versiyalara endirməyə məcbur etməyin.

Tətbiq istifadəçidən gələn glob ifadələrini qəbul etmir. Production backend imici `picomatch` paketini ehtiva etmir; frontend isə statik fayllar kimi göndərilir. Yalnız etibarlı mənbə kodundan build alın və CI resurs/vaxt məhdudiyyətlərini aktiv saxlayın. Upstream düzəlişini izləyin və əlçatan olduqda lockfile-ı yeniləyin. Bu bildiriş inkişaf alətləri üçün açıq qalır.

`npm run audit:production` hər iki production asılılıq ağacını yoxlayır və CI-də məcburidir. O, tam inkişaf asılılıqları auditini əvəz etmir. Ayrı bir `runtime-images` CI tapşırığı bütün üç yerləşdirmə imicini qurur və skan edir, High/Critical tapıntıları rədd edir və JSON hesabatlarını saxlayır. Production backend imici npm/yarn və onların qlobal asılılıqlarını silir; runtime ƏS paketləri imic qurulan zaman yenilənir. PostgreSQL köhnəlmiş upstream Go ikili faylı əvəzinə imtiyazsız istifadəçiyə keçid üçün Alpine-in `su-exec` alətindən istifadə edir. Lokal skan əmrləri üçün [konteyner yerləşdirmə təlimatlarına](deploy/docker/README.md) baxın.

Bu sənəd cari mənbə kodunda görünən nəzarət mexanizmlərini təsvir edir. O, penetrasiya testi hesabatı və ya production təhlükəsizlik sertifikatı deyil. Real yerləşdirmələr həmçinin proxy, TLS, verilənlər bazası icazələri, ehtiyat nüsxə girişi və kursant məlumatlarının emalını ayrıca yoxlamalıdır.

## Demo və real backend ayrı rejimlərdir

`npm run dev` standart olaraq təqdimat hesabları və nümunə məlumatlardan istifadə edir. Demo backend istifadəçinin brauzerində işləyir, yaddaşdaxili verilənlər bazasından istifadə edir və demo vəziyyətini IndexedDB-də saxlayır. Onun sessiya tokeni real server tərəfindən imzalanmış etimadnamə deyil. Demo şifrələri və tokenləri təhlükəsiz real hesablar kimi qəbul edilməməlidir.

`VITE_USE_MOCK_API=true` açıq şəkildə verilmədikcə production build-lər real API-dən istifadə edir. Real akademiya məlumatları ilə heç vaxt demo rejimli build yerləşdirməyin.

## Real backend nəzarət mexanizmləri

- Şifrələr bcrypt ilə hash olunur. JWT imzalama açarı `JWT_SECRET` vasitəsilə məcburidir; açar ən azı 32 bayt olmalıdır (`.env.example` faylındakı nümunə dəyər başlanğıcı dayandırır). Tokenlər standart olaraq səkkiz saatdan sonra bitir və hesab versiyası/ləğv edilmə yoxlamalarını ehtiva edir.
- Frontend bearer tokeni cari tab üçün `sessionStorage`-da saxlayır. Bu, brauzer yenidən başladıqda tokenin qalmasını məhdudlaşdırır, lakin həmin origin daxilində işləyən skriptdən tokeni qorumur.
- Route-lar autentifikasiya, rol/kurs səlahiyyətləndirməsi və ciddi sorğu validasiyasından istifadə edir. API dəyişikliklər və giriş cəhdləri üçün əməliyyat jurnalı (audit trail) aparır.
- HTTP metod nəzarəti method-override başlıqlarını və dəstəklənməyən metodları rədd edir. Helmet aktivdir və API cavabları sərt Content Security Policy (`default-src 'none'`) daşıyır. Veb səhifənin öz siyasəti veb server tərəfindən təyin olunur (bax: [DEPLOYMENT.md](DEPLOYMENT.md)).
- Uğursuz girişlər autentifikasiya servisində IP/istifadəçi adı cütü üzrə məhdudlaşdırılır (on beş dəqiqədə beş uğursuz cəhd), bir hesaba qarşı təkrarlanan uğursuzluqlardan sonra isə yavaşıdılır. Express giriş limiti hər IP üçün on dəqiqədə əlli uğursuz sorğu həddi əlavə edir; ümumi API limiti standart olaraq hər müştəri üçün on beş dəqiqədə altı yüz sorğudur. Bu yaddaşdaxili limitlər proses daxilindədir.
- JSON sorğu ölçüləri və multipart yükləmə ölçüləri Express tətbiqində və yükləmə route-larında məhdudlaşdırılıb.
- API ilə eyni hostdan təqdim olunan səhifəyə həmişə icazə verilir. Digər mənşələr `CORS_ORIGINS` mühit dəyişəninə (vergüllə ayrılmış) əlavə edilir. Eyni mənşəli reverse proxy normal frontend sorğuları üçün brauzer CORS ehtiyacını aradan qaldırır.
- Müəllimlər yalnız öz hesab ID-lərinə bağlanmış dərslərə daxil ola bilirlər. Köhnə/idxal edilmiş adlar bir dəfə uyğunlaşdırılır; açıq ID siyahıları (boş siyahı daxil olmaqla) əsas götürülür. Uyğunlaşdırılmamış idxal adları hesablar əlavə edildikdə bağlanır; bağlanmış dərs heç vaxt təkrar istifadə olunan ada keçmir. Düzəliş sorğuları müəllimin öz dərsini və həmin dərsin kursantını göstərməlidir; bir müəllim bir dərs üçün ən çox 25 sorğu göndərə bilər və hər sorğu yalnız bir dəfə cavablandırılır. Əvəzedici eyni kafedranın müəllimi olmalıdır və yalnız seçilmiş dərsi götürür; sorğunun rədd edilməsi və ya geri çəkilməsi həmin dərsi geri qaytarır.
- Unudulmuş şifrələr qorunan administrator hesab route-ları vasitəsilə yenilənir; e-poçtla sıfırlama linki yoxdur. Girişlər rate-limit ilə qorunur və server xətaları (`5xx`) istifadəçinin əleyhinə sayılmır. Şifrənin dəyişdirilməsi köhnə sessiyaları etibarsız edir.
- Əməliyyat jurnalı route-ları hərf registrindən asılı olmayaraq uyğunlaşdırır, uğursuz girişləri öz payında saxlayır (2000 qeyd) və hətta zədələnmiş JSON gövdələrindən belə şifrələri heç vaxt loqlamır.
- İş zamanı sessiya bitdikdə ekran yerində qalır və şifrə soruşan yenidən giriş dialoqu açılır ki, yadda saxlanmamış jurnal qeydləri itməsin.

## Məlumatların saxlanması və yerləşdirmə məhdudiyyətləri

PostgreSQL adapteri prosesdaxili snapshot saxlayır və onu `app_state` ilə `journal_records` cədvəllərinə yazır. Tək backend nüsxəsi işlədin. Verilənlər bazasının tətbiq kilidi (xüsusi sessiya tərəfindən saxlanılan advisory lock) əlavə nüsxələri rədd edir, snapshot reviziyaları isə köhnəlmiş yazışların qarşısını alır. Jurnalın verilənlər bazası rolu superuser deyil; hesabat oxuyucuları yalnız şifrə və ailə məlumatlarını daşımayan `journal_*` view-ları üzərində `SELECT` icazəsi alır. Ehtiyat nüsxələr şifrə hash-ləri daxil olmaqla hər şeyi saxlayır: onları yalnız administratorların oxuya biləcəyi şəkildə qoruyun.

`JWT_SECRET`, verilənlər bazası URL-i və opsional inteqrasiya açarlarını serverdə saxlayın. Backend-i reverse proxy arxasında loopback ünvanına bağlayın, bütün real istifadəçi trafiki üçün HTTPS istifadə edin və `TRUST_PROXY` parametrini həmin proxy-yə uyğun tənzimləyin. `.env` fayllarını commit etməyin.

Opsional Gemini inteqrasiyası real kursant məlumatları ilə istifadə olunmazdan əvvəl məlumat axını, giriş nəzarəti, saxlama müddəti və provayder konfiqurasiyası baxımından ayrıca qiymətləndirilməlidir.

## HTTP metodları və başlıqlar

- `backend/src/middleware/httpMethodSecurity.ts` method-override başlıqlarını və dəstəklənməyən və ya təhlükəli metodları bloklayır. API yalnız `GET`, `POST`, `PUT`, `DELETE` və CORS preflight `OPTIONS` metodlarına icazə verir.
- Helmet `backend/src/app.ts` daxilində aktivdir. API cavabları sərt Content Security Policy (`default-src 'none'; frame-ancestors 'none'`) daşıyır: bunlar JSON və fayllardır, heç nə yükləyə və ya başqa səhifəyə yerləşdirilə bilməz. Veb səhifə öz siyasətini veb serverdən alır; bax: [DEPLOYMENT.md](DEPLOYMENT.md). Cross-Origin Embedder Policy söndürülmüş qalır.
- Yoxlamalar (override başlıqları, `TRACE`/`PATCH`, yalnız oxuma endpoint-ləri, server detalları olmadan `OPTIONS`) `backend/tests/unit/http-surface.test.mjs` faylındadır.

## PUT və DELETE route-ları

Qorunan hər bir `PUT` və ya `DELETE` route-unu üç qat üzrə nəzərdən keçirin:

1. Autentifikasiya middleware-i imzalanmış bearer tokeni və cari hesab versiyasını yoxlayır.
2. Route middleware-i rol və kurs/taqım əhatə dairəsini yoxlayır.
3. Servis validasiyası dəyişdirilə bilən sahələri məhdudlaşdırır, identifikatorları və dəyərləri yoxlayır.

Silinmiş kursantlar, taqımlar, fənlər və kafedralar servis tərəfindən dəstəkləndiyi yerlərdə arxiv/bərpa axınından istifadə edir. Hər `DELETE` əməliyyatının geri qaytarıla bilən olduğunu fərz etməyin; konkret route-u yoxlayın. Kod `backend/src/routes/`, `backend/src/middleware/` və `backend/src/services/` qovluqlarındadır.

## Giriş və çıxış formatları

Dərs cədvəli yükləmə API-si JSON və DOCX qəbul edir; kursant/hesab və imtahan API-ləri strukturlaşdırılmış JSON qəbul edir. Brauzer idxal dialoqları həmçinin cədvəl fayllarını, mətn PDF-lərini və şəkilləri oxuyur, məzmunu öncədən göstərir və strukturlaşdırılmış məlumat göndərir. OCR lokal işləyir və növbəti səhifəni render etməzdən əvvəl əvvəlki səhifəni sərbəst buraxır. Şəkillər 10 MB fayl limitini paylaşır; skanlar səhifə sayı və canvas piksel büdcəsi ilə məhdudlaşdırılır. Tətbiq PDF və Excel iş kitabı ixracları generasiya edir.

## Yoxlama

Repozitoriyaya backend unit testləri və Playwright UI testləri daxildir:

```bash
npm run test:backend
npm run test:ui
```

Tarixi tətbiq qeydləri (mass assignment, imtiyaz sahələri, xəta ağırlıq səviyyələri) [docs/archive/](docs/archive/) qovluğunda saxlanılır. Cari arxitektura və yerləşdirmə tələbləri üçün [ARCHITECTURE.md](ARCHITECTURE.md), [backend/README.md](backend/README.md) və [DEPLOYMENT.md](DEPLOYMENT.md) sənədlərinə baxın.

E-poçtla şifrə bərpası yoxdur: unudulmuş şifrə administrator tərəfindən yenilənir və bu zaman hesabın açıq sessiyaları bağlanır. CSV ixracları formulabənzər mətni zərərsizləşdirir. Sorğu loqları query string parametrlərini buraxır.
