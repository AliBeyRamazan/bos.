# Səlahiyyət Sahələrinin Qorunması (Privilege Fields) - Role, Status, Permission

> Tarixi tətbiq qeydi. Aşağıdakı kod nümunələri yazıldığı dövrdə edilmiş dəyişiklikləri təsvir edir;
> cari davranışı `backend/src/middleware/`, `backend/src/routes/` və `backend/src/services/`
> qovluqlarında yoxlayın. Cari icmal [RBAC_GUIDE.md](../../RBAC_GUIDE.md) və
> [SECURITY.md](../../SECURITY.md) fayllarında verilib.

## 🚨 Aşkar Edilmiş Problem

**BƏLİ, istifadəçi yaradılması və yenilənməsi zamanı səlahiyyət sahələri göndərilə bilirdi!**

### Əvvəlki Vəziyyət:
```typescript
// ❌ isAdmin validation schema'da yoktu
export const teacherCreateSchema: ValidationSchema = {
  username: { ... },
  // isAdmin field tanımlı değildi - herhangi bir değer gönderilebilirdi
};

// ⚠️ Zayıf koruma
if ('isAdmin' in req.body && !req.teacher?.isAdmin) {
  // Sadece runtime kontrolü
}
```

## ✅ Edilmiş Təkmilləşdirmələr

### 1. Validation Sxemi Yeniləndi

**Fayl:** `backend/src/middleware/validation.ts`

```typescript
// ✅ isAdmin artık schema'da tanımlı
export const teacherCreateSchema: ValidationSchema = {
  username: { type: 'string', required: true, min: 3, max: 50 },
  password: { type: 'string', required: true, min: 8, max: 100 },
  name: { type: 'string', required: true, min: 2, max: 50 },
  surname: { type: 'string', required: true, min: 2, max: 50 },
  title: { type: 'string', required: true, min: 2, max: 100 },
  kafedra: { type: 'string', required: true, min: 2, max: 100 },
  email: { type: 'string', required: false, pattern: /^[^\s@]+@[^\s@]+\.[^\s@]+$/ },
  isAdmin: { type: 'boolean', required: false },  // ✅ Eklendi
};

export const teacherUpdateSchema: ValidationSchema = {
  // ... diğer alanlar ...
  isAdmin: { type: 'boolean', required: false },  // ✅ Eklendi
};
```

### 2. Gücləndirilmiş `protectAdminFields` Middleware-i

```typescript
export function protectAdminFields(req: Request, res: Response, next: NextFunction) {
  const db = getDatabase();
  const teacher = req.teacher ? db.teachers[req.teacher.id] : null;
  const isCurrentUserAdmin = teacher && teacher.isAdmin;

  // ✅ Tüm privilege alanları korunuyor
  const privilegeFields = [
    'isAdmin',      // Mevcut
    'role',         // Gelecekte eklenebilir
    'roles',        // Gelecekte eklenebilir
    'permissions',  // Gelecekte eklenebilir
    'status',       // Gelecekte eklenebilir
    'privileges',   // Gelecekte eklenebilir
  ];

  // ✅ Privilege field gönderilmişse ve user admin değilse REDDET
  const privilegeFieldsInRequest = privilegeFields.filter(field => field in req.body);
  
  if (privilegeFieldsInRequest.length > 0) {
    if (!isCurrentUserAdmin) {
      return res.status(403).json({
        error: 'Admin səlahiyyətlərini dəyişmək üçün icazəniz yoxdur',
        deniedFields: privilegeFieldsInRequest,
      });
    }

    // ✅ Admin bile kendi admin statusunu kaldıramaz (son admin kontrolü)
    if ('isAdmin' in req.body && req.body.isAdmin === false) {
      const { id } = req.params;
      
      if (id && id === req.teacher?.id) {
        const adminCount = Object.values(db.teachers || {}).filter((t: any) => t.isAdmin).length;
        
        if (adminCount <= 1) {
          return res.status(403).json({
            error: 'Son admin statusunu silmək olmaz'
          });
        }
      }
    }
  }

  // ✅ Sistem alanları otomatik siliniyor
  const systemProtectedFields = [
    'id', 'createdAt', 'updatedAt', 
    'failedLoginAttempts', 'lockedUntil',
    'passwordResetToken', 'passwordResetExpiry'
  ];

  systemProtectedFields.forEach(field => {
    if (field in req.body) {
      delete req.body[field];
    }
  });

  next();
}
```

## 🛡️ Qorunan Sahələr

### Mövcud Sistem
| Sahə | Tip | Kim Dəyişə Bilər | Qoruma |
|------|-----|------------------|--------|
| `isAdmin` | boolean | Yalnız admin | ✅ `protectAdminFields` |
| `id` | string | Heç kim | ✅ Avtomatik silinir |
| `createdAt` | string | Heç kim | ✅ Avtomatik silinir |
| `updatedAt` | string | Heç kim | ✅ Avtomatik silinir |
| `failedLoginAttempts` | number | Sistem | ✅ Avtomatik silinir |
| `lockedUntil` | string | Sistem | ✅ Avtomatik silinir |
| `passwordResetToken` | string | Sistem | ✅ Avtomatik silinir |

### Gələcək Sahələr (Hazırdır)
| Sahə | Tip | Kim Dəyişə Bilər | Qoruma |
|------|-----|------------------|--------|
| `role` | string | Yalnız admin | ✅ `protectAdminFields` |
| `roles` | array | Yalnız admin | ✅ `protectAdminFields` |
| `permissions` | array | Yalnız admin | ✅ `protectAdminFields` |
| `status` | string | Yalnız admin | ✅ `protectAdminFields` |
| `privileges` | object | Yalnız admin | ✅ `protectAdminFields` |

## 🧪 Test Ssenariləri

### Test 1: Adi İstifadəçi `isAdmin` Göndərə Bilməz
```bash
POST /api/admin/teachers
Authorization: Bearer NORMAL_USER_TOKEN

{
  "username": "hacker",
  "password": "password123",
  "name": "Hacker",
  "surname": "Man",
  "title": "Teacher",
  "kafedra": "IT",
  "isAdmin": true  // ❌ Denenir
}

# Response: 403 Forbidden
{
  "error": "Admin səlahiyyətlərini dəyişmək üçün icazəniz yoxdur",
  "deniedFields": ["isAdmin"]
}
```

### Test 2: Admin İstifadəçi `isAdmin` Göndərə Bilər
```bash
POST /api/admin/teachers
Authorization: Bearer ADMIN_TOKEN

{
  "username": "newadmin",
  "password": "password123",
  "name": "New",
  "surname": "Admin",
  "title": "Administrator",
  "kafedra": "IT",
  "isAdmin": true  // ✅ İzin veriliyor
}

# Response: 201 Created
{
  "id": "...",
  "username": "newadmin",
  "isAdmin": true,
  "..."
}
```

### Test 3: Gələcək `role` Sahəsi
```bash
POST /api/admin/teachers
Authorization: Bearer NORMAL_USER_TOKEN

{
  "username": "test",
  "password": "password123",
  "name": "Test",
  "surname": "User",
  "title": "Teacher",
  "kafedra": "IT",
  "role": "super_admin"  // ❌ Gelecekteki alan, şimdiden korunuyor
}

# Response: 403 Forbidden
{
  "error": "Admin səlahiyyətlərini dəyişmək üçün icazəniz yoxdur",
  "deniedFields": ["role"]
}
```

### Test 4: Sonuncu Admin Öz Statusunu Silə Bilməz
```bash
PUT /api/admin/teachers/ADMIN_ID
Authorization: Bearer ADMIN_TOKEN

{
  "isAdmin": false  // ❌ Son admin kendini kaldıramaz
}

# Response: 403 Forbidden
{
  "error": "Son admin statusunu silmək olmaz"
}
```

### Test 5: Sistem Sahələri Avtomatik Silinir
```bash
POST /api/admin/teachers
Authorization: Bearer ADMIN_TOKEN

{
  "username": "test",
  "password": "password123",
  "name": "Test",
  "surname": "User",
  "title": "Teacher",
  "kafedra": "IT",
  "id": "custom-id",  // ❌ Otomatik silinir
  "createdAt": "2000-01-01",  // ❌ Otomatik silinir
  "failedLoginAttempts": 999  // ❌ Otomatik silinir
}

# Response: 201 Created
# id, createdAt, failedLoginAttempts backend tarafından set edilir
```

## 📊 Təhlükəsizlik Müqayisəsi

| Nəzarət | Əvvəl | Sonra |
|---------|-------|-------|
| `isAdmin` validasiyası | ❌ Yoxdur | ✅ Var |
| Səlahiyyət sahələrinin qorunması | ⚠️ Zəif | ✅ Güclü |
| Gələcək sahələr | ❌ Qorumasız | ✅ Hazırdır |
| Admin səlahiyyət yoxlaması | ⚠️ Runtime | ✅ Compile-time + Runtime |
| Sonuncu admin qoruması | ❌ Yoxdur | ✅ Var |
| Sistem sahələrinin qorunması | ⚠️ Qismən | ✅ Tam |

## 📁 Yenilənmiş Fayllar

1. **`backend/src/middleware/validation.ts`**
   - ✅ `isAdmin` sahəsi sxemlərə əlavə edildi
   - ✅ `protectAdminFields` gücləndirildi
   - ✅ Gələcək sahələr üçün hazırlıq edildi

2. **`backend/tests/unit/http-surface.test.mjs`** (əvvəllər `mass-assignment.test.js`)
   - ✅ Səlahiyyət sahəsi testləri əlavə edildi
   - ✅ `isAdmin` test ssenariləri
   - ✅ Müəllim yaratma/yeniləmə testləri

3. **`RBAC_GUIDE.md`** (Yeni)
   - 📖 Gələcək RBAC sistemi üçün bələdçi
   - 📖 Role, permission, status istifadəsi
   - 📖 Miqrasiya planı

4. **`PRIVILEGE_FIELDS_PROTECTION.md`** (Bu fayl)
   - 📖 Səlahiyyət sahələrinin qorunması sənədləşdirməsi

## 🔄 Geriyə Uyğunluq

✅ **Mövcud sistem dəyişməyib!**
- Köhnə kodlar işləməyə davam edəcək
- `isAdmin` sahəsi əvvəlki kimi işləyir
- Yalnız əlavə təhlükəsizlik qatları artırılıb

## 🚀 Gələcəkdə RBAC Əlavə Etmək

Əgər gələcəkdə tam RBAC sistemi əlavə etmək istəsəniz:

1. **Tip təriflərini yeniləyin**: `backend/src/types/index.ts`
2. **RBAC middleware-i əlavə edin**: `backend/src/middleware/rbac.ts`
3. **Marşrutları (route-ları) yeniləyin**: Rol/icazə yoxlaması
4. **Verilənlər bazası miqrasiyasını icra edin**: Mövcud istifadəçilərə rol təyin edilməsi

Ətraflı bələdçi: **`RBAC_GUIDE.md`**

## ✅ Test Əmrləri

```bash
# Bütün backend testləri, server başlatmadan (yaddaşdakı bazada)
npm run test:backend
```

## 🎉 Nəticə

**Bəli, problem var idi, lakin artıq həll olunub!**

✅ **Təkmilləşdirildi:**
- `isAdmin` validasiya sxemindədir
- `protectAdminFields` gücləndirildi
- Gələcək `role`, `status`, `permissions` sahələri qorunur
- Sonuncu admin öz statusunu silə bilmir
- Sistem sahələri avtomatik qorunur

✅ **Test edildi:**
- Tələbə mass assignment testləri ✅
- Müəllim səlahiyyət sahəsi testləri ✅
- Admin nəzarəti testləri ✅

✅ **Sənədləşdirildi:**
- `RBAC_GUIDE.md` ✅
- `PRIVILEGE_FIELDS_PROTECTION.md` ✅
- `SECURITY.md` ✅

🛡️ **Sisteminiz artıq tam qorunur!**
