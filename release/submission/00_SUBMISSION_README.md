# Elektron jurnal — texniki yoxlama sənədləri

Bu toplu cari PostgreSQL versiyasına aiddir. Paketin dəqiq commit-i, hazırlanma tarixi və faylların yoxlama cəmləri `PACKAGE_INFO.txt` və `SHA256SUMS` fayllarındadır. Sınaq nəticələri yalnız göstərilən mühitə aiddir; Akademiyanın serverində qəbul sınağı ayrıca aparılmalıdır.

| Sənəd | Məzmun |
| --- | --- |
| [Sistem](01_SYSTEM_OVERVIEW.md) | Funksiyalar və istifadəçilər |
| [Arxitektura](02_ARCHITECTURE.md) | Məlumat axını və saxlanma |
| [Təhlükəsizlik](03_SECURITY_OVERVIEW.md) | Giriş, hüquqlar, sessiyalar |
| [Quraşdırma](04_DEPLOYMENT_GUIDE.md) | PostgreSQL, ilk administrator, ehtiyat nüsxə |
| [Sınaqlar](05_TEST_REPORT.md) | Əmrlər, nəticələr və yoxlanılmayanlar |
| [İstifadəçi təlimatı](06_USER_GUIDE.md) | Müəllimin gündəlik işi |
| [Administrator təlimatı](07_ADMIN_GUIDE.md) | Hesablar və məlumatların idarəsi |
| [Məhdudiyyətlər](08_KNOWN_LIMITATIONS.md) | İşləmə şərtləri |
| [Qəbul planı](09_ACCEPTANCE_TEST_PLAN.md) | Hədəf mühitdə sınaqlar |
| [Buraxılış manifesti](RELEASE_MANIFEST.md) | Paket və təkrarlanma |
| [Asılılıqlar](DEPENDENCIES.md) | Versiyaların mənbəyi |
| [Dəyişikliklər](CHANGELOG.md) | Bu versiyada düzəlişlər |

Əsas istismar təlimatı mənbə arxivindəki `DEPLOYMENT.md`, backend üzrə `backend/README.md` fayllarıdır. Cari tətbiq PostgreSQL istifadə edir; başqa verilənlər bazasının hesab və cədvəl şablonları bu buraxılışın quraşdırma yolu deyil.

Yoxlamalar: `npm ci`, `npm ci --prefix backend`, `npm run typecheck`, `npm run lint`, `npm run test:backend`, `npm run test:ui`, `npm run build:prod`. UI testləri ayrıca portda nümayiş rejimində işləyir. PostgreSQL inteqrasiya testi yalnız boş sınaq bazasında işlədilir.
