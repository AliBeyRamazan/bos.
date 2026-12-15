# Rollar və Girişə Nəzarət

Rol əsaslı girişə nəzarət (RBAC) cari backend-də artıq tətbiq edilib. Bu sənəd gələcək RBAC sistemi üçün əvvəlki təklifi əvəz edir.

## Rollar

- **Admin:** Akademiya üzrə tam giriş — istifadəçi hesabları, kafedralar, fənlər və illik kurs keçidi (`Yeni tədris ili`) daxil olmaqla.
- **İnspektor:** Təyin edilmiş kurslar və ya taqımlarla məhdudlaşdırılmış inzibati jurnal və hesabat girişi. İnspektorlar öz əhatə dairələri daxilində kursantları, qiymətləri, davamiyyəti, dərs cədvəlini, sorğuları, statistikanı, ixracları və arxivi idarə edə bilirlər; akademiya üzrə hesab və kataloq dəyişiklikləri yalnız adminlərə məxsusdur.
- **Müəllim:** Dərs cədvəlində öz hesabına bağlanmış dərslərə giriş; jurnal əməliyyatları həmin dərslər və icazəli qeydlərlə məhdudlaşır.

Backend giriş hüquqlarını autentifikasiya olunmuş hesabdan müəyyən edir və route middleware qatı ilə xidmət səviyyəli əhatə dairəsi yoxlamalarını tətbiq edir. Frontend istifadə rahatlığı üçün əlçatan olmayan əməliyyatları gizlədir; lakin frontend görünürlüğü təhlükəsizlik sərhədi deyil.

## Harada saxlanılır və idarə olunur

- Route qoruyucuları (guards): `backend/src/middleware/` və `backend/src/routes/`.
- Kurs/taqım əhatə dairəsi qaydaları: `backend/src/services/permissions.ts`.
- İstifadəçi/rol idarəetməsi: `backend/src/services/admin.ts`.
- Backend testləri: `backend/tests/unit/inspector.test.mjs` və `backend/tests/unit/security.test.mjs`.

Yeni endpoint əlavə edərkən qorunan məlumatları oxumazdan və ya dəyişməzdən əvvəl autentifikasiya, rol səlahiyyəti və resurs əhatə dairəsi yoxlamalarını tətbiq edin. Cari təhlükəsizlik icmalı üçün [SECURITY.md](SECURITY.md) faylına baxın.
