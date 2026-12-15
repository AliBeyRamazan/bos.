# Elektron jurnal: sistem sahibi və qəbul edən tərəf üçün təlimat

Bu sənəd saytla birlikdə nələrin təhvil verildiyini, sistemin necə işə salındığını və texniki suallara necə cavab verilməli olduğunu izah edir. Təsvir bu repozitoriyadakı koda aiddir. Tarixi auditlər ayrıca yoxlamaların nəticələrini qeydə alır, istənilən xətanın tam olmamasını təmin etmir.

**Proqramçı deyilsinizsə:** 1–4 və 11-ci bölmələri oxuyun. Server inzibatçısına bütün sənədi və [Docker təlimatını](deploy/docker/README.md) ötürün. Tərtibatçıya həmçinin [arxitektura](ARCHITECTURE.md), [giriş hüquqları](RBAC_GUIDE.md) və [yoxlamalar](TESTING.md) sənədləri lazımdır.

## 1. Bu nə sistemdir

Bu veb-tətbiqdir: müəllimlər, inspektorlar və rəhbərlik brauzer vasitəsilə işləyir. Hər kompüterə ayrıca proqram quraşdırmaq tələb olunmur.

| Hissə | Sadə dildə | Harada yerləşir |
| --- | --- | --- |
| Frontend | Ekranlar, düymələr, cədvəllər, formalar | `src/app/`, React 18 + TypeScript, Vite yığımı |
| Backend | Girişi, hüquqları və məlumatları yoxlayır, dəyişiklikləri yadda saxlayır | `backend/src/`, Node.js + Express + TypeScript |
| Verilənlər bazası | Həqiqi quraşdırılmış sistemin daimi yaddaşı | PostgreSQL; cədvəllərin yaradılması — `backend/src/database/schema.ts` |
| HTTPS-proxy | Brauzer bağlantılarının qəbulu və sayta/API-yə yönləndirilməsi | Docker-də Nginx, `deploy/docker/` |
| Demo | Həqiqi server olmadan nümayiş üçün sınaq akademiyası | `src/demo-backend/` və brauzer yaddaşı IndexedDB |

Demoda eyni backend marşrutları və biznes qaydalarının kodu adapterlər vasitəsilə brauzerin daxilində işləyir. Şəbəkə bağlantıları, baza, giriş kriptoqrafiyası və istismar məhdudiyyətləri demoda həqiqi quraşdırmadan fərqlənir. Məsələn, demo tokeni server açarı ilə imzalanmır.

Server quraşdırılması üçün Node.js 24 seçilib: bu versiya Docker və CI-da istifadə olunur. JavaScript asılılıqlarının versiyaları iki `package-lock.json` faylı ilə sabitlənir; onları `npm ci` ilə quraşdırın.

## 2. Demonu necə açmaq olar

Terminalı kök `package.json` faylının yerləşdiyi **layihə qovluğunda** açın:

```bash
npm ci
npm run dev
```

`npm ci` ilk quraşdırmada və asılılıqlar dəyişdikdən sonra lazımdır. Adi təkrar işəsalmada `npm run dev` kifayətdir. Susmaya görə bu, demo rejimidir; ona PostgreSQL və API açarları lazım deyil. Əgər `.env` faylında artıq `VITE_USE_MOCK_API=false` qeyd olunubsa, həqiqi API rejimi seçilib.

Adi ünvan — <http://localhost:5174/>. Əmr terminalda işləməyə davam edir: bu normaldır. `Ctrl+C`, prosesin dayandırılması və ya kompüterin söndürülməsi bu lokal saytı dayandırır. Brauzerin bağlanması serveri dayandırmır. Akademiya serverində tətbiq ayrıca xidmət kimi işləyir və VS Code-dan asılı deyil.

Brauzer `localhost` adını tapmazsa, açıq ünvanla işə salın:

```bash
npm run dev:frontend -- --host 127.0.0.1 --port 5174
```

<http://127.0.0.1:5174/> ünvanını açın. `localhost` və `127.0.0.1` eyni serverə apara bilər, lakin brauzer üçün bunlar fərqli yaddaşlardır. Buna görə demo dəyişiklikləri və giriş sessiyası onlar arasında avtomatik köçürülmür. Nümayiş üçün daim bir ünvandan istifadə edin.

| Demo istifadəçi | Giriş adı (login) | Şifrə |
| --- | --- | --- |
| Rəhbərlik | `AZ00001` | `admin123` |
| 1–4-cü kurs inspektorları | `AZ00002`–`AZ00005` | `demo1234` |
| Müəllim | `AZ00006` | `demo1234` |
| Digər demo müəllimləri | `AZ00007`–`AZ00010` | `demo1234` |

Bunlar açıq demo hesablarıdır. Quraşdırılmış sistemin öz bazası və öz şifrələri olur. Yadda saxlanılmış demo dəyişiklikləri konkret brauzerin IndexedDB yaddaşında yerləşir. Sayt məlumatlarının təmizlənməsi və ünvanın `?demoReset=1` parametri ilə açılması bu dəyişiklikləri sıfırlayır: onları saxlamaq istəyirsinizsə, bunu etməyin.

### Portlar nə deməkdir

| Ünvan/port | Təyinatı |
| --- | --- |
| `5174` | Jurnalın lokal frontend hissəsi |
| `5000` | Həqiqi backend; lokal tərtibat zamanı frontend `/api` sorğularını buraya yönləndirir |
| `5544`, HTTPS | Bu layihənin ayrıca Docker quraşdırılmasının standart ünvanı |
| `5194`, `5196` | Avtomatik brauzer testlərinin ayrıca serverləri |

`5175` və ya `5443` başqa layihəyə və ya başqa konfiqurasiyaya aid ola bilər. Port nömrəsi özlüyündə orada eyni bazanın açıldığı demək deyil. Dərs cədvəli layihəsi ayrıca tətbiqdir. `localhost` həmişə brauzerin açıldığı kompüteri bildirir; həmkarınızda bu ünvan sizin kompüterinizi açmayacaq.

## 3. API — nədir və haradadır

API — ekranın məlumat almaq və ya dəyişiklik göndərmək üçün serverə müraciət etdiyi ünvanlardır. Məsələn: giriş ekranı login və şifrəni `POST /api/auth/login` ünvanına göndərir, server giriş nəticəsini qaytarır. Bu, layihənin öz API-sidir; onun üçün ayrıca ödənişli abunəlik tələb olunmur.

Əsas format HTTP/HTTPS üzərindən JSON-dur; fayl yükləmələri və endirilən hesabatlar müvafiq formatlardan istifadə edir. Qorunan sorğular `Authorization: Bearer <token>` başlığını daşıyır.

| Marşrut nümunəsi | Təyinatı |
| --- | --- |
| `GET /api/health` | API-nin əlçatanlığını yoxlamaq; giriş tələb olunmur |
| `POST /api/auth/login` | Giriş: `userNumber` və `password` sahələri olan JSON |
| `GET /api/auth/profile` | Daxil olmuş istifadəçinin profili |
| `POST /api/auth/logout` | Cari sessiyadan çıxış |
| `GET /api/auth/session` | Sessiyanın vəziyyəti |
| `POST /api/auth/session/keepalive` | Token müddəti daxilində sessiyanın aktivliyini uzatmaq |
| `POST /api/auth/password` | Öz şifrəsini dəyişmək |
| `POST /api/journal/lesson` | Hüquqlar yoxlanılmaqla dərsin qiymətlərini/davamiyyətini yadda saxlamaq |
| `/api/students`, `/api/schedule`, `/api/exams` | Kursantlar, dərs cədvəli, imtahanlar |
| `/api/admin`, `/api/system` | İdarəetmə və texniki parametrlər |
| `/api/statistics`, `/api/alerts`, `/api/audit` | Hesabatlar, xəbərdarlıqlar, əməliyyat jurnalı |

Tam marşrutlar və sahə yoxlamaları `backend/src/routes/` və `backend/src/middleware/validation.ts` daxilindədir. Bu cədvəl icmaldır, tam API spesifikasiyası deyil. Qrup və sahələrin texniki adları xidmətidir; onları sorğu kodunda Azərbaycan dilinə tərcümə etmək lazım deyil.

Həqiqi lokal rejimdə əlçatanlığı belə yoxlamaq olar:

```bash
curl http://127.0.0.1:5000/api/health
```

`5174` portundakı demoda həqiqi HTTP API sorğuları demo bazasına xidmət göstərmir: adapter müraciətləri tətbiqin daxilində tutur. Buna görə demo portuna `curl` göndərmək demo girişini yoxlamır.

API ünvanını `src/app/lib/api.ts` seçir: əvvəlcə açıq `config.js` faylındakı `window.__APP_CONFIG__.API_BASE_URL`, sonra yığım dəyişəni `VITE_API_BASE_URL`, daha sonra isə eyni saytın `/api` yolu. Adi quraşdırma `/api` yolundan istifadə edir, buna görə brauzer üçün bir HTTPS ünvanı kifayətdir.

## 4. Şifrələr, tokenlər, refresh və açarlar

| Termin | Burada nə deməkdir | Kimə əlçatandır |
| --- | --- | --- |
| İstifadəçi şifrəsi | Giriş zamanı daxil edilir | İstifadəçiyə; ötürülmə zamanı HTTPS ilə qorunur |
| Şifrə heşi | Duz (salt) və 10 çətinlik dəyəri ilə bcrypt nəticəsi; server onu daxil edilmiş şifrə ilə müqayisə edir | Bazada saxlanılır; bu da həssas məlumatdır |
| Access token / JWT | Serverdən alınmış müvəqqəti giriş təsdiqi | Həmin istifadəçinin brauzerinə |
| `JWT_SECRET` | Serverin JWT-ni imzaladığı və yoxladığı gizli açar, HS256 alqoritmi | Yalnız serverə/məsul inzibatçıya |
| Refresh token | Yeni access token almaq üçün ayrıca token | **Bu layihədə belə mexanizm yoxdur** |
| `DATABASE_URL` / PostgreSQL şifrəsi | Backend-in bazaya çıxışı | Yalnız serverə |
| `GEMINI_API_KEY` | Hazırlanmış Gemini inteqrasiyası üçün məcburi olmayan parametr | Yalnız serverə; jurnal üçün tələb olunmur |

Şifrə sonradan deşifrə edilmək üçün şifrələnmir, heşlənir. Unudulmuş şifrəni inzibatçı yenisi ilə əvəz edir. Cari siyasətdə tətbiq 72 bayta qədər boş olmayan şifrə qəbul edir; məcburi mürəkkəblik, minimum 8 simvol uzunluq və ya ikinci faktor (MFA) yoxdur. Yoxlayıcılara bu tələblərin artıq tətbiq olunduğunu demək olmaz. Akademiya öz şifrə təyin etmə siyasətini müəyyənləşdirməlidir.

Girişdən sonra həqiqi backend imzalanmış JWT verir. Brauzer onu `sessionStorage` yaddaşında `auth_token` açarı altında saxlayır və sorğu başlığında göndərir. Bu, **HttpOnly-cookie deyil**. JWT-nin məzmununu oxumaq olar; imza onu saxtalaşdırmadan qoruyur, amma şifrələmir. Tokeni diaqnostik ekran görüntüləri ilə birlikdə paylaşmaq və ya dərc etmək olmaz. JavaScript-in tokenə çıxışı olduğu üçün XSS-dən müdafiə mühüm olaraq qalır.

Susmaya görə JWT-nin maksimal müddəti **8 saatdır**; akademiyanın texniki parametri bunu dəyişə bilər. Fəaliyyətsizlik sessiyanı daha tez bitirir: susmaya görə **inzibatçı/inspektor üçün 30 dəqiqə, müəllim üçün 60 dəqiqə**. Keepalive aktivliyi qeyd edir, lakin refresh token vermir və JWT-nin mütləq bitmə vaxtını ləğv etmir. Müddət bitdikdən sonra istifadəçi yenidən daxil olur. Öz şifrəsini dəyişərkən cari istifadəçiyə yeni JWT verilir; digər sessiyalar dayandırılır. Bu, ayrıca əməliyyatdır, refresh token ilə avtomatik yeniləmə deyil.

Server imzanı, müddəti, sessiya vəziyyətini, hesabın və onun hüquqlarının aktuallığını yoxlayır. Çıxış cari sessiyanı bitirir; `authVersion` hesabda dəyişiklik olduqda tokenləri ləğv etməyə imkan verir. Müəllim özünə aid dərslərə, inspektor təyin olunmuş kurslara, inzibatçı isə öz inzibati hüquqlarına uyğun çıxış alır. Brauzerdə gizlədilmiş düymə özlüyündə giriş yoxlaması sayılmır.

Əsas kod: `backend/src/utils/jwt.ts`, `backend/src/utils/passwords.ts`, `backend/src/services/auth.ts`, `backend/src/services/sessions.ts`, `backend/src/middleware/auth.ts`, `backend/src/services/permissions.ts`, `src/app/lib/api.ts`.

## 5. Parametrlər və gizli məlumatlar

`.env.example` — işlək açarlar deyil, dəyişən adlarının nümunəsidir. `.env` — Git-dən çıxarılmış həqiqi parametrlərin lokal faylıdır. Backend kök `.env` faylını, ehtiyat variant kimi isə köhnə `backend/.env` faylını oxuyur; artıq təyin olunmuş proses dəyişənləri üstünlüyə malikdir. İki faylda bir-birinə zidd parametrlər saxlamayın.

**`VITE_` prefiksi ilə başlayan hər şey açıq sayılır:** o, brauzer JavaScript koduna düşə bilər. Orada API ünvanı və ya rejim açarı ola bilər; orada baza şifrəsini, JWT imza açarını və üçüncü tərəf xidmət açarını saxlamaq olmaz. Açıq `config.js` faylı da gizli məlumat anbarı deyil.

Həqiqi backend üçün minimum tələb — `JWT_SECRET` və sazlanmış PostgreSQL bağlantısıdır: `DATABASE_URL` və ya standart `PGHOST`, `PGPORT`, `PGDATABASE`, `PGUSER`, `PGPASSWORD`. Server nümunə `JWT_SECRET` dəyərini rədd edir. Təsadüfi açar konkret quraşdırma üçün bir dəfə yaradılır; onun dəyişdirilməsi əvvəlki JWT-ləri etibarsız edir.

Docker-də gizli məlumatları `npm run deploy:init` yaradır. Susmaya görə onlar **repozitoriyadan kənarda**, `~/.local/share/elektron-jurnal/` qovluğunda yerləşir:

- `deployment.env` — şifrəsiz quraşdırma parametrləri;
- `secrets/` — imza açarı və baza şifrələri;
- `credentials.txt` — ilkin inzibatçı şifrəsi;
- `tls/` — sertifikat və gizli açar;
- `backups/` — ehtiyat nüsxələr və monitorinq nəticələri.

Bu faylların məzmununu mənbə koduna və ya açıq yazışmalara əlavə etməyin. Giriş məlumatlarını ötürmək üçün razılaşdırılmış qapalı kanaldan istifadə edin. Baza ehtiyat nüsxələri də şəxsi məlumatları və şifrə heşlərini ehtiva edir.

## 6. Tərtibatçı üçün həqiqi rejimi necə işə salmaq olar

Bu yol öz sınaq PostgreSQL bazası ilə tərtibat üçündür. Serverdə quraşdırma üçün 7-ci bölməyə keçin.

1. Node.js 24 və PostgreSQL quraşdırın, [DEPLOYMENT.md](DEPLOYMENT.md) sənədinə uyğun olaraq ayrıca baza və tətbiq rolu yaradın.
2. Layihənin kök qovluğunda `npm ci` və `npm ci --prefix backend` icra edin.
3. `.env` hələ yoxdursa, onu `.env.example` əsasında yaradın; mövcud faylın üzərinə yazmayın. Həqiqi `JWT_SECRET`, baza bağlantısı və `VITE_USE_MOCK_API=false` təyin edin.
4. `npm run db:init --prefix backend`, sonra `npm run db:test --prefix backend` icra edin.
5. Yeni bazada aşağıdakı əmrlə inzibatçı yaradın. Şifrə terminalda gizli şəkildə soruşulur. Bu anda backend dayandırılmış olmalıdır: utilit baza kilidini götürür.
6. `npm run dev:full` işə salın və `http://localhost:5174/` ünvanını açın.

```bash
npm run db:create-admin --prefix backend -- --login AZ12345 --name Ad --surname Soyad
```

`AZ12345`, ad və soyadı ilkin inzibatçınızın məlumatları ilə əvəz edin. Əmr mövcud hesabın şifrəsini sıfırlamır, yeni hesab yaradır. Demo loginləri bu bazaya avtomatik əlavə olunmur. Frontend `.env` dəyişdirilməzdən əvvəl işləyirdisə, onu yenidən başladın.

## 7. Akademiyanın işi üçün quraşdırma

Server inzibatçısına Docker Compose, idarəetmə skriptləri üçün Node.js və OpenSSL lazımdır. Yerləşdirmə hədəf serverdə [deploy/docker/README.md](deploy/docker/README.md) təlimatına uyğun aparılır. İlkin işəsalma nümunəsi:

```bash
npm ci
npm run deploy:init -- --backup-copy /mnt/backup/elektron-jurnal
npm run deploy:up
npm run deploy:status
npm run deploy:check
```

`/mnt/backup/elektron-jurnal` yolu qoşulmuş ayrıca yaddaş nümunəsidir; inzibatçı həqiqi yolu seçir. Susmaya görə lokal ünvan — `https://localhost:5544`. Akademiya istifadəçiləri üçün server ünvanı/domen, şəbəkə və HTTPS sazlanır. Docker təlimatında domen sertifikatı üçün `--cert` və `--key` parametrləri var. Sertifikatın gizli açarı inzibatçıda qalır.

İlkin Docker inzibatçısı — `AZ90000`; yaradılmış şifrə məxfi `credentials.txt` faylında yerləşir. Təkrar `deploy:init` və ya `deploy:up` mövcud şifrəni sıfırlamır.

Sertifikat HTTPS ünvanının mənsubiyyətini təsdiqləyir və brauzerə qorunan bağlantı qurmağa imkan verir. Lokal quraşdırma brauzerin hələ etibar etmədiyi özü-imzalanmış sertifikatdan istifadə edə bilər; işçi ünvan üçün inzibatçı etibarlı zəncir və sertifikat yenilənməsini sazlayır. Sertifikat şifrə və hüquq yoxlamasını əvəz etmir.

`deploy:up` frontend, backend və obrazları yığır. `npm run dev` əmrini akademiyanın işçi serveri kimi işə salmayın. Docker-də xidmətlərin yenidən başlanması artıq sazlanıb; quraşdırmadan sonra hədəf serverin özünün yenidən yüklənməsindən sonra işə düşməsini yoxlamaq tələb olunur. Əl ilə quraşdırma zamanı [DEPLOYMENT.md](DEPLOYMENT.md) sənədindən istifadə edin.

**Arxitektura məhdudiyyəti:** bir baza — bir backend prosesi. Vəziyyət yaddaşa oxunur və PostgreSQL-də saxlanılır; eyni baza üçün ikinci backend kilidlənir. Bir neçə replikanın işə salınması arxitektura dəyişikliyi tələb edir. `app_state` əsas anlıq görüntünü, `journal_records` isə qiymət/davamiyyət/audit üzrə ayrıca qeydləri saxlayır. Bu, hər obyekt üçün ayrıca normallaşdırılmış SQL cədvəlləri toplusu deyil.

Ayrıca işçi frontend yığımı üçün `npm run build:prod` mövcuddur: o, demo backend-in və onun hesablarının nəticəyə düşmədiyini yoxlayır. `dist/` yaradılmış yığımdır; backend və baza olmadan o, tam işləyən jurnala çevrilmir.

## 8. Ehtiyat nüsxələr, yeniləmə və nasazlıqlar

Docker-də `ops` xidməti API/baza əlçatanlığını, diski və ehtiyat nüsxələri yoxlayır. Standart sazlamaya görə nüsxə hər gün Bakı vaxtı ilə 02:30-da yaradılır, ayrıca bazaya sınaq bərpası isə bazar günləri 03:30-da aparılır. Əl ilə icra olunan əmrlər mövcuddur:

```bash
npm run deploy:backup
npm run deploy:verify
npm run deploy:check
```

Eyni fiziki diskdəki nüsxə, qovluq başqa bölmədə olsa belə, diskin sıradan çıxmasından qorumur. Müstəqil nüsxə və bərpa yoxlaması lazımdır. Məlumat itkisi və bərpa müddəti üzrə konkret yol verilən hədlər akademiya ilə razılaşdırılır və onun avadanlığında yoxlanılır.

Yeniləmədən əvvəl: yoxlanılmış ehtiyat nüsxəni saxlayın, işlək kommiti və konfiqurasiyanı qeydə alın, əvvəlcə yeni versiyanı ayrıca quraşdırmada sınaqdan keçirin. Yeniləmə zamanı bazanın Docker volume-unu və vəziyyət qovluğunu qoruyun. `deploy:down` volume-u saxlayır; volume-un əl ilə silinməsi bazanın silinməsi deməkdir. İşçi bazanın bərpası ona qarşı testlər işə salmaqla deyil, [DEPLOYMENT.md](DEPLOYMENT.md) təlimatına uyğun edilir.

Texniki xəbərdarlıqlar sistemin daxilində göstərilir. Avtomatik xarici SMS/e-poçt/mesencer göndərişi bu Docker konfiqurasiyası ilə sazlanmayıb. İnzibatçı vəziyyətə və ehtiyat nüsxələrə kimin nəzarət etdiyini müəyyənləşdirməlidir.

| Simptom | Nəyi yoxlamaq lazımdır |
| --- | --- |
| `npm ... ENOENT ... package.json` | Terminal layihənin kök qovluğunda açılmayıb |
| `localhost` tapılmır | Ünvanı və prosesin bağlanmasını; lokal demo üçün 2-ci bölmədəki `127.0.0.1` əmrindən istifadə edin |
| Port məşğuldur | Onu hansı prosesin istifadə etdiyinə baxın. `npm run dev` bu layihənin əvvəlki Vite prosesini dayandıra bilir; başqa saytı təxmini olaraq dayandırmayın |
| «Yanlış login/şifrə» | Doğru layihə, ünvan və rejimin açıldığını; demo və işçi baza fərqli hesablardan istifadə edir |
| `401` | Giriş tələb olunur, token etibarsızdır və ya sessiya bitib |
| `403` | İstifadəçiyə əməliyyat qadağandır |
| `423` | Qeyd/əməliyyat kilidlənib; API mesajına və jurnalın təsdiq vəziyyətinə baxın |
| `429` | Çox tez-tez sorğular/giriş cəhdləri; göstərilən gözləmə müddətinə əməl edin |
| `500` və ya API ilə əlaqə yoxdur | Backend/baza vəziyyətini, xidmət jurnallarını və konfiqurasiyanı; bunu demonu sıfırlamaqla düzəltməyə çalışmayın |

## 9. OCR və «AI»

OCR cədvəlləri/skanları brauzerdə Tesseract vasitəsilə tanıyır; Azərbaycan dili modeli saytla birlikdə gəlir. Bu, Gemini deyil və ödənişli API avtorizasiyası tələb etmir.

«AI Hesabat» ekranı hazırda hesabat və tövsiyələri jurnal məlumatları əsasında lokal qaydalarla formalaşdırır. `backend/src/services/ai.ts` faylında Gemini kontekstinin/paketinin hazırlanması və `GEMINI_API_KEY` mövcudluğunun qeydi var, **lakin orada xarici Gemini HTTP çağırışı yoxdur**. Təkcə açar daxil etmək generativ modeli işə salmır. Yoxlayıcılara artıq işləyən xarici neyron şəbəkə inteqrasiyası vəd etməyin. Əsas qiymətlər, davamiyyət və hesabatlar bu açarı tələb etmir.

## 10. Git-də nə saxlamaq və dəyişiklikləri necə yoxlamaq olar

Git-də mənbə kodları, testlər, konfiqurasiyalar, sənədlər və hər iki `package-lock.json` faylı lazımdır. Yaradılan `node_modules/`, `dist/`, `backend/dist/`, `coverage/`, `playwright-report/`, `test-results/`, `release/out/` qovluqları Git-dən çıxarılıb. Onlar quraşdırma, yığım və ya yoxlamalarla bərpa olunur. `npm run dev` üçün `dist/` qovluğu lazım deyil; frontend-i dərc etmək üçün yığım lazımdır.

Quraşdırmanın vəziyyət qovluğunu, PostgreSQL volume-unu və ya brauzer məlumatlarını «kod keşi» kimi silməyin: orada lazımi qeydlər ola bilər. `src/demo-backend/` və onun adapterləri də zibil deyil — onlar nümayiş rejimini təmin edir.

Dəyişikliklərdən sonra əsas yoxlamalar:

```bash
npm run lint
npm run typecheck
npm run test:demo
npm run test:coverage
npm run build:prod
npm run test:api-client
npm run test:ui
```

Yoxlamalar üçün hər iki paketin asılılıqları lazımdır: `npm ci` və `npm ci --prefix backend`. Brauzer testləri Chromium tələb edir: `npx playwright install chromium` və ya `PLAYWRIGHT_CHROMIUM_EXECUTABLE` vasitəsilə quraşdırılmış brauzer. PostgreSQL yoxlamaları — `npm run test:integration --prefix backend`; onlar ayrıca Docker konteyneri yaradır. Onları backend coverage ilə eyni vaxtda deyil, **sonra** işə salın: hər iki əmr `backend/dist/` qovluğunu yenidən yığır.

Backend sətirlərinin `100%` örtülməsi nəzərə alınan bütün sətirlərin testlərlə icra edilməsi deməkdir. Bu, mümkün məlumat kombinasiyalarının 100%-i, frontend-in tam örtülməsi və ya xətaların olmamasına zəmanət deyil. Asılılıq yoxlamaları (`npm run audit:production`) və Docker obrazlarının skan edilməsi ayrı tapşırıqları həll edir; köhnə auditin nəticələri cari versiyanın yoxlamasını əvəz etmir.

## 11. Qəbul edən tərəf üçün hazır cavablar

| Sual | Cari layihə üzrə cavab |
| --- | --- |
| Nə üzərində yazılıb? | React/TypeScript/Vite; backend Node.js/Express/TypeScript; PostgreSQL. Quraşdırma üçün Docker Compose var. |
| API haradadır? | `/api` altında öz HTTP/JSON API-si, marşrutlar `backend/src/routes/` qovluğundadır. |
| Tokenlər və refresh nədir? | Bearer JWT HS256, `sessionStorage` yaddaşında saxlanılır; refresh token tətbiq edilməyib. Yenidən girişlə vaxt və fəaliyyətsizlik məhdudiyyəti var. |
| Şifrələr haradadır? | PostgreSQL-də bcrypt heşləri saxlanılır. İstifadəçi şifrələri heşdən bərpa edilmir, yenisi ilə əvəz olunur. |
| Ödənişli API açarı lazımdırmı? | Jurnalın əsas işi üçün — xeyr. Xarici Gemini çağırışı hələ tətbiq edilməyib. |
| Həqiqi məlumatlar haradadır? | Quraşdırılmış serverin PostgreSQL bazasında; brauzerdəki demo IndexedDB ondan ayrıdır. |
| İnzibatçıya nə ötürülməlidir? | Seçilmiş kommitlə repozitoriya, quraşdırma təlimatları, razılaşdırılmış ünvan/domen və ehtiyat nüsxələrin yerləşdirilməsi. Giriş məlumatları/gizli açarlar ayrıca qapalı kanalla ötürülür. |
| Bir neçə backend ilə miqyaslandırmaq olarmı? | Cari arxitektura bir baza üçün bir backend-ə icazə verir. Əlavə işləmə olmadan bir neçə replika işə salmaq olmaz. |
| Bütün kollektiv artıq istifadə edə bilərmi? | Konkret quraşdırma, istifadəçilər və rollar, ehtiyat bərpası və akademiya nümayəndələri ilə pilot yoxlanıldıqdan sonra. Meyarlar — [deploy/PILOT_ACCEPTANCE.md](deploy/PILOT_ACCEPTANCE.md). |
| Daha nəyi razılaşdırmaq lazımdır? | Məsul inzibatçı, hesablar və şifrə siyasəti, şəbəkə/HTTPS, məlumatların həcmi və saxlama müddəti, müstəqil ehtiyat nüsxələr, yeniləmə və dəstək qaydası. |

Burada olmayan inteqrasiya, yük və ya funksiya barədə soruşularsa, dəqiq sualı tərtibatçıya ötürmək daha yaxşıdır. Refresh, SSO, MFA, çoxserverli rejim və ya xarici neyron şəbəkəni artıq tətbiq olunmuş kimi təqdim etməyin: kod bunu təsdiqləmir.
