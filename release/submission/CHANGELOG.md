# Dəyişikliklər

## 2026-11-10–11

- İllik kurs keçirməsi zamanı paralel və təkrar sorğuların qarşısı alındı; dəyişiklikdən əvvəl il yenidən yoxlanılır.
- Müəllim yaradılması və dəyişdirilməsində asinxron şifrə heşindən sonra tam adın unikallığı yenidən yoxlanılır.
- OCR səhifələri ardıcıl oxuyur, canvas yaddaşı buraxılır; şəkillər də 10 MB həddinə tabedir.
- Giriş, şəbəkə, idxal, sistem kafedrası və hesabat mətnləri Azərbaycan dilinə uyğunlaşdırıldı.
- Alət asılılıqları yeniləndi; PostgreSQL inteqrasiya testi və ayrı UI serveri aktuallaşdırıldı.
- Təqdimat sənədləri, PostgreSQL və ehtiyat nüsxə şablonları cari arxitekturaya uyğunlaşdırıldı.

Dəqiq yoxlama nəticələri ayrıca düzəliş hesabatında göstərilir.

## İş mühitinin hazırlanması — 2026-11-11

- Dərslər hesab ID-lərinə keçirildi; ad dəyişikliyi, köhnə adın təkrar istifadəsi, birgə dərs, əvəzetmə və arxiv nəzərə alındı.
- Ayrı PostgreSQL bazası, production qurması, HTTPS, məxfi fayllar və avtomatik qalxma ilə Docker quruluşu əlavə edildi.
- Gecə nüsxələri, həftəlik bərpa, disk/API/baza monitorinqi və administrator xəbərdarlıqları əlavə edildi; paralel işlər kilid və atomar status yazılması ilə qorunur.
- 93 müəllimlə təkrarlanan ayrıca qəbul/yük sınağı və insan pilotu üçün protokol əlavə edildi.

## 2026-11-12

- Səkkiz server testi və real PostgreSQL-də on nasazlıq ssenarisi əlavə edildi; backend 324/324 keçdi.
- Arxiv və manifest təmizləmədən əvvəl yoxlanılır; uğursuz bərpadan sonra təkrar yoxlama bloklanmır.
- `pg_restore` bir tranzaksiyada işləyir: yarımçıq bərpa boş bazada qismən obyektlər saxlamır.
- PostgreSQL hazır olma yoxlaması ilkin müvəqqəti Unix serveri əvəzinə son TCP serverini gözləyir.
- Mövcud olmayan müəllim ID-ləri obyektin irsi xassələri kimi qəbul edilmir; sorğu dəyişiklik etmədən rədd edilir.
