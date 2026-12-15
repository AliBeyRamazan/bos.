# Sistem Tələbləri və Quraşdırma (`requirements.md`)

Bu bələdçi **Elektron Jurnal** layihəsini sıfır (sadə) kompüterdə quraşdırıb sadəcə `npm run dev` əmri ilə problemsiz işə salmaq üçün bütün tələbləri və ardıcıl addımları izah edir.

---

## 1. Kompüter və Proqram Tələbləri

| Tələb | Minimum / Tövsiyə | Qeyd |
| --- | --- | --- |
| **Əməliyyat sistemi** | Windows 10/11, macOS və ya Linux | Windows-da PowerShell istifadə olunur |
| **Node.js** | v20+ LTS *(tövsiyə: v24 LTS)* | `npm` paketi Node.js ilə birlikdə quraşdırılır |
| **Git** | İstənilən aktual versiya | Yalnız layihəni GitHub-dan klonlamaq üçün (ZIP-dən açılırsa vacib deyil) |
| **Veb brauzer** | Chrome, Edge və ya Firefox (aktual) | Tətbiq brauzerdə açılır |
| **PostgreSQL** | v16+ *(tövsiyə: v18)* və ya bulud DB (məs. Neon) | **Yalnız real baza rejimində lazımdır.** Demo rejimində tələb olunmur |
| **RAM / Disk** | 4 GB RAM, ~1 GB boş disk sahəsi | `node_modules` paketləri və lokal işləmə üçün |
| **Lokal portlar** | `5174` (frontend), `5000` (backend) | Boş olmalıdır (layihənin köhnə proseslərini `npm run dev` özü təmizləyir) |

---

## 2. Tək Komanda ilə Avtomatik Quraşdırma (Windows / VS Code)

Sıfır Windows kompüterdə VS Code terminalını (Command Prompt və ya PowerShell) layihə qovluğunda açıb tək əmr icra etmək kifayətdir:

```cmd
.\setup.cmd
```

*(Bu fayl PowerShell `.ps1` imza siyasətinə — `AllSigned` — ilişmədən bütün Windows kompüterlərdə işləyir.)*

[setup.cmd](setup.cmd) skripti avtomatik olaraq:
1. Node.js yoxdursa `winget` ilə Node.js LTS quraşdırır,
2. Frontend (`npm.cmd install`) və backend (`npm.cmd install --prefix backend`) paketlərini yükləyir,
3. `.env` faylını yaradır (əlavə fayl tələb etmir), təhlükəsiz `JWT_SECRET` generasiya edir və iki verilənlər bazası seçimi təqdim edir:
   - **`[1] Neon`** *(standart — `Enter`)*: `DATABASE_URL` avtomatik Neon bulud PostgreSQL bazasına yazılır (`VITE_USE_MOCK_API=false`).
   - **`[2] Local`**: lokal PostgreSQL URL daxil edə bilərsiniz, yaxud boş buraxıb `Enter` basdıqda lokal Demo rejimi (`VITE_USE_MOCK_API=true`) aktiv olur.

> **Neon hesabına Gmail ilə daxil olursunuzsa:** Gmail şifrəniz lazım deyil. [Neon Console](https://console.neon.tech/) → layihəniz → **Connect** düyməsini sıxıb hazır **`postgresql://...` Connection string** sətirini kopyalayın (Neon hər baza üçün öz PostgreSQL istifadəçisi və şifrəsi — məsələn `neondb_owner` — avtomatik yaradır). Şifrəni yeniləmək istəsəniz **Roles** bölməsindən sıfırlaya bilərsiniz; bu, Gmail girişinizə təsir etmir.

Quraşdırma bitdikdən sonra layihəni işə salın:

```cmd
npm.cmd run dev
```

*(Command Prompt terminalında adi `npm run dev` də işləyir; PowerShell-də `AllSigned` siyasəti olan kompüterlərdə `npm.cmd run dev` yazmaq imza xətasının qarşısını alır.)*

---

## 3. Əl ilə Addım-addım Quraşdırma (Windows PowerShell)

### Addım 1 — Node.js (və Git) quraşdırın
PowerShell-i açın və icra edin:

```powershell
winget install OpenJS.NodeJS.LTS
winget install Git.Git
```

> Quraşdırmadan sonra **PowerShell pəncərəsini bağlayıb yenidən açın** və versiyaları yoxlayın:

```powershell
node -v
npm -v
```

*(Əgər Windows-da `npm` işləyərkən skript icrası xətası — `ExecutionPolicy` çıxarsa, bir dəfə bunu icra edin: `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`.)*

---

### Addım 2 — Layihə paketlərini quraşdırın
Layihənin kök qovluğuna keçin (`package.json` faylının olduğu yer) və həm frontend, həm backend asılılıqlarını yükləyin:

```powershell
cd "<layihe-qovlugu>"
npm install
npm install --prefix backend
```

*(Asılılıqlar [package.json](package.json) və [backend/package.json](backend/package.json) fayllarından avtomatik oxunur.)*

---

### Addım 3 — `.env` konfiqurasiya faylını yaradın
Nümunə fayldan `.env` yaradın:

```powershell
Copy-Item .env.example .env
```

Aşağıdakı **iki rejimdən birini** seçib `.env` faylını redaktə edin (`notepad .env`):

#### Variant A — Demo rejimi (PostgreSQL olmadan, ən sürətli işə salma)
Verilənlər bazası quraşdırmadan layihəni sınaqdan keçirmək üçün `.env` faylında bunu təyin edin:

```env
VITE_USE_MOCK_API=true
```

Bu rejimdə bütün məlumatlar brauzerdə (IndexedDB) saxlanılır və hazır demo hesablar aktiv olur:
- **Rəhbərlik (Admin):** `AZ00001` / `admin123`
- **İnspektorlar (1–4-cü kurs):** `AZ00002`–`AZ00005` / `demo1234`
- **Müəllimlər:** `AZ00006`–`AZ00010` / `demo1234`

#### Variant B — Real Verilənlər Bazası rejimi (PostgreSQL / Neon)
Real backend və PostgreSQL (lokal və ya Neon) ilə işləmək üçün:

1. Təhlükəsiz `JWT_SECRET` açarı yaradın (ən azı 32 bayt):
   ```powershell
   node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
   ```
2. `.env` faylını bu şəkildə doldurun:
   ```env
   JWT_SECRET=<yuxarıda yaradılan uzun açar>
   HOST=127.0.0.1
   PORT=5000
   TRUST_PROXY=loopback
   BACKEND_INSTANCE_COUNT=1
   DATABASE_URL=postgres://<istifadeci>:<parol>@<host>:5432/<baza_adi>
   VITE_USE_MOCK_API=false
   ```
3. *(Yalnız baza tam boşdursa)* İlk administrator hesabını yaradın:
   ```powershell
   npm run db:create-admin --prefix backend -- --login AZ00001 --name Admin --surname System
   ```

---

### Addım 4 — Layihəni işə salın

```powershell
npm run dev
```

- **Demo rejimində (`VITE_USE_MOCK_API=true`):** frontend dərhal `http://localhost:5174` ünvanında açılır.
- **Real backend rejimində (`VITE_USE_MOCK_API=false`):** `npm run dev` əvvəlcə backend-i (`http://127.0.0.1:5000`) işə salır, verilənlər bazasına qoşulmasını gözləyir və hazır olduqdan sonra frontend-i (`http://localhost:5174`) avtomatik başladır.

Brauzerdə **`http://localhost:5174`** ünvanını açın.

---

## 4. Tez-tez Rast Gəlinən Hallar

- **`JWT_SECRET` xətası:** `.env.example` faylındakı nümunə dəyər (`replace-with-at-least-32-random-bytes`) təhlükəsizlik səbəbilə qəbul edilmir — Addım 3-dəki əmr ilə yeni açar yaradıb `.env`-ə yazın.
- **Port məşğuldur (`5174` və ya `5000`):** Başqa proqram həmin portu tutubsa onu bağlayın, yaxud frontend üçün fərqli port seçin: `npm run dev -- --port 5175`.
- **Uzaq (Neon) bazasında ilk açılışın bir qədər çəkməsi:** Böyük baza ilk dəfə yüklənərkən backend hazır olana qədər terminalda status göstərilir; `Backend hazırdır!` yazıldıqdan sonra brauzerdən daxil olun.
- **Tək backend qaydası:** Real bazada eyni anda yalnız **1** backend prosesi işləyə bilər (`BACKEND_INSTANCE_COUNT=1`).

---

## 5. Əlaqəli Sənədlər

- [README.md](README.md) — Layihənin ümumi icmalı, demo hesablar və əsas əmrlər
- [backend/README.md](backend/README.md) — Backend konfiqurasiyası, API qrupları və testlər
- [DEPLOYMENT.md](DEPLOYMENT.md) — Serverdə quraşdırma, PostgreSQL, HTTPS və ehtiyat nüsxələr
- [.env.example](.env.example) — Mühit dəyişənlərinin nümunə faylı
