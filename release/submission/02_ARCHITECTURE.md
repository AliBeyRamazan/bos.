# 02 — Arxitektura və məlumat axını

```text
Brauzer: React / Vite
        | HTTPS, eyni mənşədən /api
Apache: statik frontend, TLS, təhlükəsizlik başlıqları
        | HTTP, yalnız loopback
Node.js / Express backend — bir nüsxə
        | PostgreSQL bağlantısı
PostgreSQL: app_state, journal_records, auth_sessions, api_request_logs, security_audit_logs
```

Frontend `npm run build:prod` ilə yaradılır. Backend `npm run build --prefix backend` ilə `backend/dist/` qovluğuna yığılır. İstismar frontend-inə nümayiş backend-i və nümunə şifrələr düşmür; qurma skripti nəticəni yoxlayır.

## Saxlanma

- `app_state`: hesablar, kursantlar, fənlər, cədvəl, sorğular, imtahanlar və tənzimləmələr üzrə JSON vəziyyəti və reviziya.
- `journal_records`: hər qiymət, davamiyyət və audit qeydi ayrıca sətirdə; dəyişən sətirlər yazılır.
- `journal_grades`, `journal_attendance`, `journal_students`, `journal_teachers`: hesabat üçün görünüşlər; yalnız oxuyan inteqrasiya hesabına bu görünüşlərə ayrıca SELECT verilir.

İşləyən vəziyyət prosesin yaddaşında da saxlanılır. Bir bazaya yalnız bir backend işləyə bilər: ayrıca PostgreSQL bağlantısının advisory lock-u ikinci nüsxəni rədd edir. Reviziya müqayisəsi köhnə vəziyyətin üzərinə yazılmasına qarşı əlavə qoruyucudur. Yazılar tranzaksiyada ardıcıl saxlanılır.

Dərslər `teacherIds` ilə hesab ID-lərinə bağlanır. Köhnə və idxal edilmiş adlar bir dəfə dəqiq uyğunlaşdırılır; müəllimin adı dəyişəndə ID qalır. İdxalda qeyri-müəyyənliyi azaltmaq üçün eyni adlı müəllim hesabları yaradılmır. Kursların illik keçirilməsi eyni vaxtda və eyni ildə təkrar icra olunmur. Səlahiyyətlər yalnız menyuda deyil, serverin hər sorğusunda yoxlanılır.

Gemini inteqrasiyası yalnız serverdə açar olduqda işləyir. OCR brauzerdə, model saytın özündən yüklənməklə aparılır; idxal faylı xarici OCR xidmətinə göndərilmir.
