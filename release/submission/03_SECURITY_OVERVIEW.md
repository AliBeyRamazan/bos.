# 03 — Təhlükəsizlik

Giriş pasport ID və şifrə ilədir. Şifrələr bcrypt ilə heşlənir. JWT imzası HS256-dır; server ən azı 32 baytlıq, nümunə olmayan `JWT_SECRET` tələb edir. Tokenin standart ömrü 8 saatdır; hər sorğuda hesabın aktivliyi, səlahiyyət versiyası və tokenin ləğvi yoxlanılır.

Rəhbərlik və inspektor üçün fəaliyyətsizlik həddi standart 30, müəllim üçün 60 dəqiqədir; texniki panel bu hədləri dəyişə bilər. Çıxış tokeni serverdə ləğv edir. Brauzer tokeni cari vərəqin `sessionStorage` anbarında saxlayır; həmin mənşədə işləyən JavaScript onu oxuya bilər. Müddəti bitmiş sessiya məlumatları bulanıq ekran altında saxlayıb yenidən giriş istəyir.

Şifrə siyasəti rəhbərliyin mövcud qərarına uyğundur: boş olmayan şifrə qəbul edilir, bcrypt-in 72 bayt həddindən uzunu rədd olunur. Qısa və yalnız boşluqdan ibarət şifrə qəbul edilməsi məlum riskdir. Giriş cəhdləri IP/hesab üzrə məhdudlaşdırılır. E-poçtla şifrə bərpası yoxdur; unudulan şifrəni administrator dəyişir və köhnə sessiyalar bitir.

Rollar, kurs/taqım əhatəsi və bölmə üzrə fərdi/vəzifə hüquqları serverdə yoxlanılır. Başqasının daha geniş səlahiyyətli hesabını dəyişmək və özündə olmayan hüququ vermək məhdudlaşdırılıb. Texniki administrator hesabı ayrıca qorunur. Müəllim yalnız öz dərslərində yazır; təsdiqlənmiş jurnal üçün düzəliş sorğusu tələb olunur.

API Helmet, CORS icazə siyahısı, sorğu və fayl ölçüsü hədləri, metod məhdudiyyətləri və audit qeydlərindən istifadə edir. API cavabları `no-store` ilə verilir. Səhifənin CSP və HTTPS başlıqlarını Apache qurur. Proxy etibarı real topologiyaya uyğun olmalıdır.

Sirlər yalnız serverdə saxlanılır. Ehtiyat nüsxədə şəxsi məlumatlar və şifrə heşləri var; faylları yalnız səlahiyyətli administratorlar oxumalıdır.
