# 09 — Hədəf mühitdə qəbul sınaqları

Server: ______  PostgreSQL versiyası: ______  Paket/commit: ______  Tarix: ______  Yoxlayan: ______

Sınaqlar ayrıca baza və süni məlumatlarla aparılır. Hər sətir üzrə nəticə, sübut və məsul şəxs qeyd edilir.

| Sınaq | Gözlənən nəticə | Nəticə / sübut |
| --- | --- | --- |
| Paketdən təmiz quraşdırma | Asılılıqlar, frontend/backend qurması və ilk administrator işləyir | |
| HTTPS və proxy | Sertifikat düzgündür, API yalnız nəzərdə tutulmuş proxy-dən açılır | |
| Rol və kurs əhatəsi | Müəllim yalnız öz dərslərini, inspektor yalnız öz kurslarını görür | |
| Eyni adlı müəllimin paralel yaradılması | Yalnız bir hesab yaradılır | |
| Jurnalın saxlanması | Qiymət və davamiyyət saxlanır, təsdiqdən sonra sorğusuz dəyişmir | |
| Saxlanmamış dəyişikliklər | Keçid/çıxış xəbərdarlığı və sessiyadan sonra işə qayıtma işləyir | |
| Eyni vaxtda illik keçirmə | Kursant yalnız bir pillə keçir, ikinci sorğu rədd edilir | |
| İdxal və OCR | Nəticə önizlənir, səhv sətir göstərilir, böyük fayl dayandırılır | |
| Dil | Giriş, səhvlər, hesabatlar və bütün əsas ekranlar Azərbaycan dilindədir | |
| Yenidən başlama | Məlumat və ləğv edilmiş sessiyalar düzgün qalır | |
| İkinci backend | Eyni bazaya ikinci proses başlamır | |
| Ehtiyat nüsxə və bərpa | Ayrı bazada saylar və yoxlama cəmləri eynidir, tətbiq açılır | |
| Autobaşlama və monitorinq | Server restartından sonra xidmətlər və planlı nüsxə işləyir | |
| Hədəf yük | Razılaşdırılmış istifadəçi sayı ilə gecikmələr və yaddaş ölçülür | |
