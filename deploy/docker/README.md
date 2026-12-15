# PostgreSQL və HTTPS ilə ayrıca iş mühiti

Bu quruluş brauzerdəki demonun məlumatını dəyişmir. Frontend production rejimində yığılır,
API həqiqi PostgreSQL-ə yazır. Baza və backend host portuna çıxarılmır; yalnız HTTPS açılır.
Bir baza üçün bir backend işləyir. Üz ilə giriş standart söndürülüb.

## Lokal başlama

Docker Compose, Node və `openssl` tələb olunur. Layihənin kökündən:

```bash
npm run deploy:init -- --backup-copy /mnt/backup/elektron-jurnal
npm run deploy:up
npm run deploy:status
npm run deploy:check
```

`--backup-copy` üçün mövcud, qoşulmuş ehtiyat diskin qovluğunu seçin. Buraxılarsa ikinci nüsxə
eyni iş qovluğuna yazılır; bu yalnız lokal sınaq üçündür. Müxtəlif bölmələr eyni fiziki diskdə
ola bilər. Fiziki disk itkisinə qarşı ikinci daşıyıcı və ya ayrıca server lazımdır.

Lokal ünvan **https://localhost:5544** olur. İlk konfiqurasiya
`~/.local/share/elektron-jurnal/` daxilində yaranır:

- `deployment.env`: port, qovluqlar, Compose layihəsinin adı; parollar yoxdur.
- `credentials.txt`: ilk administratorun təsadüfi şifrəsi; faylı yalnız sahibi oxuyur.
- `secrets/`: ayrıca baza parolları və imza açarı; host qovluğu `0700` rejimindədir.
- `tls/`: sertifikat və məxfi açar. Lokal sertifikat öz imzalıdır, brauzerdə etibar ayrıca verilir.
- `backups/`: nüsxələr, manifestlər, monitorinqin vəziyyəti və hadisələr.

Təkrar `init` parolları və məlumatı dəyişmir. `up` mövcud administratorun şifrəsini sıfırlamır.
Adi `up` zamanı baza şəkilləri `--pull` ilə yenilənir və hər üç iş şəkli yenidən yığılır.
`--no-build` yalnız əvvəlcədən yoxlanmış hazır şəkillərlə işləmək üçündür.
İşləyən backend varkən yeni ilkin administrator yaratmaq cəhdi baza kilidi ilə dayanır.
İlk hesab `AZ90000`-dır; demo hesabları iş bazasına köçürülmür.

Başqa mühit yaratmaq üçün bütün əmrlərə `--state-dir /ayri/qovluq` əlavə edin. `init` üçün
`--project jurnal-pilot --port 5545` seçmək olar. Qovluqları və məxfi faylları Git-ə əlavə etməyin.

## Akademiyanın serverinə keçid

Eyni mənbə və Dockerfile-lar hədəf serverə köçürülür. İlk `init` zamanı domenə aid etibarlı
sertifikatın faylları `--cert /secure/fullchain.pem --key /secure/privkey.pem` ilə verilir.
`deployment.env` daxilində bind ünvanı və port nəzərdə tutulan şəbəkəyə uyğun seçilir;
standart yalnız `127.0.0.1`-dir. Firewall-da yalnız nəzərdə tutulan HTTPS girişi açılır.

Sertifikat yenilənəndə faylları təhlükəsiz şəkildə dəyişdirib `web` konteynerini yenidən yaradın:

```bash
docker compose --env-file ~/.local/share/elektron-jurnal/deployment.env \
  -f deploy/docker/compose.yaml up -d --force-recreate web
```

Avtomatik yeniləmənin necə qurulması domenin sertifikat mənbəyindən asılıdır. Məxfi açarın sahibi
`RUN_UID` ilə uyğun olmalıdır. Docker xidməti əməliyyat sistemi ilə avtomatik başlamalıdır.
Konteynerlərin `unless-stopped` siyasəti işləyən xidmətləri proses qəzasından sonra qaldırır;
operatorun qəsdən saxladığı xidmət özbaşına açılmır. Hədəf serverin reboot sınağı ayrıca aparılır.

## Nüsxələr və monitorinq

`ops` hər dəqiqə API-ni, bazanı, boş disk yerini, son nüsxəni və bərpa yoxlamasını yoxlayır.
İlk startda, sonra hər gecə Bakı vaxtı ilə 02:30-da nüsxə, bazar günləri 03:30-da ayrıca bazada bərpa
yoxlaması aparılır. Buraxılmış iş restartdan sonra tutulur; uğursuz iş bir saatdan sonra təkrarlanır.
Bu quruluşun cədvəli əvvəlki systemd timer-lərindən ayrıdır: hər ikisini bir mühitdə aktiv etməyin.
Əl ilə və planlı işlər PostgreSQL kilidi ilə ardıcıl yerinə yetirilir.
Manifest, SHA-256 və arxivin oxunması əvvəlcədən yoxlanılır. Uğursuz bərpa bazanı təkrar yoxlamadan
məhrum etmir; yeni boş bazaya bərpa bir tranzaksiyada aparılır və SQL xətasında geri qaytarılır.

```bash
npm run deploy:backup
npm run deploy:verify
npm run deploy:check
```

Nüsxə `pg_dump` ilə alınır, SHA-256 ilə ikinci yerə köçürülür. `jurnal_restore_check` iş bazası
deyil; yalnız avtomatik bərpa sınağı üçündür. Eyni serverdə texniki sınaq bazasının olması
müstəqil ehtiyat nüsxəni əvəz etmir. İş bazasına bərpa yalnız [DEPLOYMENT.md](../../DEPLOYMENT.md)
üzrə boş bazaya edilir. Saxlama müddəti standart 14 gün və 12 aylıq nüsxədir.

Problem və bərpa hadisələri `operations-events.jsonl`-da, cari nəticə `operations.json`-da qalır.
Xətalar və dayanmış monitor administratorun mövcud xəbərdarlıq panelində görünür. Xarici
e-poçt, SMS və ya messencerə heç nə göndərilmir; belə kanal üçün ayrıca ünvan və quruluş lazımdır.

`npm run deploy:down` konteynerləri saxlayır/silir, **baza volume-unu silmir**. Yenidən `up`
eyni bazanı açır. Qovluqları və volume-u silməzdən əvvəl yoxlanmış nüsxə olmalıdır.

## Təkrarlanan qəbul sınağı

```bash
npm ci
PLAYWRIGHT_CHROMIUM_EXECUTABLE=/usr/bin/chromium npm run test:deployment
```

Sınaq cari mənbəni yığır, öz təsadüfi portunu və ayrıca `journal-acceptance-*` layihəsini yaradır.
93 süni müəllim, 1 860 kursant, eyni vaxtda dərs jurnallarının yazılması, rol sərhədləri,
ad dəyişikliyi, brauzerdən giriş, restart/qəza, nüsxə/bərpa və monitorinqin xəta/bərpa dövrü
yoxlanır. Yük sınağında yalnız həmin müvəqqəti layihənin API sorğu limiti qaldırılır.
Sınaq sonda yalnız öz bazasını və konteynerlərini silir; iş mühitinə toxunmur.

Nəticə və ekran şəkilləri `release/out/deployment-acceptance/`-də qalır. Bu kiçik tarixçəli
süni bazadır: çoxillik real həcm və real müəllimlərin [pilot qəbulu](../PILOT_ACCEPTANCE.md)
ayrıca təsdiqlənməlidir. Eyni mənbə üçün şəkillər artıq yığılıbsa inkişaf zamanı
`DEPLOY_TEST_SKIP_BUILD=1` seçilə bilər; normal qəbulda bu dəyişəni verməyin.

Texniki əsas: [Compose başlanma ardıcıllığı](https://docs.docker.com/compose/how-tos/startup-order/),
[restart siyasəti](https://docs.docker.com/engine/containers/start-containers-automatically/),
[PostgreSQL 18 alətləri](https://pkgs.alpinelinux.org/package/v3.23/main/x86_64/postgresql18-client).

## Şəkillərin təhlükəsizlik yoxlaması

`npm audit` sistem paketlərini yoxlamır. CI `app`, `web` və `postgres` şəkillərini yığır,
Trivy ilə skan edir və High/Critical tapıntı olduqda dayanır. JSON hesabatları GitHub Actions-da
`runtime-image-security` artefaktında saxlanılır. Lokal yığımdan sonra eyni yoxlama:

```bash
trivy image --scanners vuln --severity HIGH,CRITICAL --exit-code 1 elektron-jurnal-app:local
trivy image --scanners vuln --severity HIGH,CRITICAL --exit-code 1 elektron-jurnal-web:local
trivy image --scanners vuln --severity HIGH,CRITICAL --exit-code 1 elektron-jurnal-postgres:local
```

Backend-in iş şəklində npm/yarn yoxdur. PostgreSQL şəkli rəsmi 18-ci versiya əsasında qalır;
köhnə Go runtime daşıyan `gosu` əvəzinə Alpine-in `su-exec` paketi eyni istifadəçiyə keçir.
Yığım zamanı UID/GID yoxlanılır və upstream başlanma əmri dəyişərsə yığım dayanır.
