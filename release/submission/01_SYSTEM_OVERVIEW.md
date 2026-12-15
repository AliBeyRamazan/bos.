# 01 — Sistemin təyinatı

Elektron jurnal müəllimlərin dərs jurnalı, qiymətlər və davamiyyət, sərbəst işlər, imtahan nəticələri, həftəlik məlumat, müəllim sorğuları, arxiv və idarəetmə üçün nəzərdə tutulub. İnterfeys Azərbaycan dilindədir.

- **Rəhbərlik:** akademiya üzrə məlumatlara baxır; verilən səlahiyyətlər daxilində hesabları, kursantları, taqımları, kafedraları, fənləri və təqvimi idarə edir.
- **İnspektor:** yalnız ona bağlanmış kurs və taqımların nəticələrini oxuyur, cədvəl və müəllim sorğuları ilə işləyir. İdarəetmə bölməsi rəhbərlik üçündür.
- **Müəllim:** dərs cədvəlində hesab ID-si ilə bağlanmış dərslərin jurnalını doldurur və düzəliş üçün sorğu göndərir.
- **Texniki administrator:** saytın görünüşünü, giriş qaydalarını, vəzifə şablonlarını, texniki iş rejimini və ehtiyat nüsxələri idarə edir.

Nümayiş rejimi süni məlumatları brauzerdə saxlayır. İstismar rejimində bütün əsas məlumatlar backend vasitəsilə PostgreSQL-də saxlanılır. Nümayiş hesabları real istifadə üçün nəzərdə tutulmayıb.

Brauzer Excel, Word, CSV/JSON, PDF və şəkil siyahılarını oxuya, skanları yerli OCR ilə tanıya bilər. Nəticələr saxlanmazdan əvvəl istifadəçi tərəfindən yoxlanılır; backend strukturlaşdırılmış məlumatı yenidən yoxlayır. Cədvəl yükləmə API-si DOCX/JSON qəbul edir. İxraclar PDF, Excel, bəzi hesabatlarda Word və təqvim üçün ICS formatındadır.
