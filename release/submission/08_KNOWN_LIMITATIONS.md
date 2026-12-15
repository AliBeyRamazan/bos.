# 08 — Məlum məhdudiyyətlər

- Bir PostgreSQL bazası üçün bir backend işləyir. Proses yaddaşında vəziyyət saxlanıldığı üçün çoxnüsxəli və fasiləsiz ehtiyat server rejimi yoxdur; ikinci nüsxə baza kilidi ilə rədd edilir.
- Dərslər hesab ID-si ilə bağlanır. İdxal zamanı dəqiq tam ad bir dəfə hesabla tutuşdurulur; uyğunlaşmayan adlar xəbərdarlıqda qalır. Adın dəyişməsi və ya köhnə adın təkrar istifadəsi mövcud dərsi başqa hesaba keçirmir. Eyni adlı hesab məhdudiyyəti idxalda qeyri-müəyyənliyin qarşısını almaq üçün saxlanılır.
- Şifrə siyasəti boş olmayan qısa və boşluq şifrələrinə icazə verir. Bu siyasət rəhbərliyin qərarıdır; təxmin cəhdləri limitlənsə də zəif şifrə riski qalır.
- Token `sessionStorage`-dadır; həmin mənşədə işləyən skript onu oxuya bilər. HTTPS və CSP düzgün qurulmalıdır.
- Brauzer idxal faylı ən çox 10 MB, məlumat cədvəli 10 000 sətir və 200 sütun, PDF/skan ən çox 100 səhifə ola bilər. OCR səhifələri ardıcıl emal edir və hər səhifənin piksel ölçüsü məhduddur. Skan nəticələri əl ilə yoxlanmalıdır.
- Ehtiyat nüsxələrin bərpası yalnız ayrıca sınaq bazasında və sonra hədəf mühitdə yoxlanmalıdır. Lokal sınaq Akademiyanın disk və şəbəkə mühitini təsdiqləmir.
- Üz girişinin videoya qarşı davamlılığı qəbul sınağı olmadan təsdiqlənmir; funksiya standart söndürülüb.
- Gemini hesabatı açar və provayderin mövcudluğundan asılıdır. Xarici xidmətə məlumat ötürülməsi yalnız həmin inteqrasiya aktiv olanda baş verir.
- Çoxillik tam məlumat və hədəf sayda eyni vaxtda istifadəçi ilə yük sınağı ayrıca aparılmalıdır.
