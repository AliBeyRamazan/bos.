# Buraxılış manifesti

Paket `release/make-package.sh` vasitəsilə seçilmiş Git commit-dən hazırlanır. İşçi ağac dəyişikliklidirsə skript dayanır; yoxlanacaq mənbə commit-ə daxil edilməlidir. Dəqiq commit və hazırlanma vaxtı paketdəki `PACKAGE_INFO.txt`-dədir.

Paketə həmin commit-in mənbə arxivi, bu sənədlər və `SHA256SUMS` daxildir. `node_modules`, server `.env` faylları, qurulmuş `dist/`, baza, ehtiyat nüsxələr və loglar daxil edilmir. Quraşdırma kilid faylları ilə `npm ci` istifadə edir. Şəxsi məlumatlar mənbə paketinə qoyulmur; avtomatik ad yoxlaması yalnız `REAL_NAMES_FILE` verildikdə aparılır və şəxsi məlumatların olmamasına ümumi zəmanət vermir.

Cari backend PostgreSQL istifadə edir. İlk administrator `db:create-admin` ilə yaradılır, ehtiyat nüsxə `db:backup` və `db:verify-backup` ilə yoxlanılır. Köhnə paket və köhnə verilənlər bazası versiyasının nəticələri bu commit-in sınaq sübutu sayılmır. Düzəlişlər və yoxlamalar `REMEDIATION_REPORT_2026-11-11.md` sənədindədir.
