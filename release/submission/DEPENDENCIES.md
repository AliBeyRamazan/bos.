# Asılılıqlar və lisenziyalar

Dəqiq versiyalar kilid fayllarında saxlanılır: kök və `backend/package-lock.json`. Aşağıdakı siyahı birbaşa paketlərin quraşdırılmış versiyalarından yaradılıb; lisenziya paketin öz bəyanıdır. Hüquqi uyğunluq qiymətləndirməsi deyil.

İşləmə mühiti: Node.js, PostgreSQL (izolə edilmiş sınaqlarda 18), Apache 2.4.

## Frontend və alətlər

| Paket | Versiya | Lisenziya | Növ |
| --- | --- | --- | --- |
| `@radix-ui/react-alert-dialog` | 1.1.6 | MIT | işləmə |
| `@radix-ui/react-dialog` | 1.1.6 | MIT | işləmə |
| `@radix-ui/react-select` | 2.1.6 | MIT | işləmə |
| `@radix-ui/react-slot` | 1.1.2 | MIT | işləmə |
| `@tesseract.js-data/aze` | 1.0.0 | MIT | işləmə |
| `bcryptjs` | 2.4.3 | MIT | işləmə |
| `class-variance-authority` | 0.7.1 | Apache-2.0 | işləmə |
| `clsx` | 2.1.1 | MIT | işləmə |
| `jspdf` | 4.2.1 | MIT | işləmə |
| `jspdf-autotable` | 5.0.8 | MIT | işləmə |
| `lucide-react` | 0.487.0 | ISC | işləmə |
| `mammoth` | 1.13.0 | BSD-2-Clause | işləmə |
| `next-themes` | 0.4.6 | MIT | işləmə |
| `pdfjs-dist` | 4.10.38 | Apache-2.0 | işləmə |
| `react` | 18.3.1 | MIT | işləmə |
| `react-dom` | 18.3.1 | MIT | işləmə |
| `sonner` | 2.0.3 | MIT | işləmə |
| `tailwind-merge` | 3.2.0 | MIT | işləmə |
| `tesseract.js` | 7.0.0 | Apache-2.0 | işləmə |
| `tw-animate-css` | 1.3.8 | MIT | işləmə |
| `@eslint/js` | 9.39.5 | MIT | tərtibat |
| `@playwright/test` | 1.59.1 | Apache-2.0 | tərtibat |
| `@tailwindcss/vite` | 4.3.3 | MIT | tərtibat |
| `@types/bcryptjs` | 2.4.6 | MIT | tərtibat |
| `@types/node` | 20.19.43 | MIT | tərtibat |
| `@types/react` | 18.3.31 | MIT | tərtibat |
| `@types/react-dom` | 18.3.7 | MIT | tərtibat |
| `@vitejs/plugin-react` | 4.7.0 | MIT | tərtibat |
| `concurrently` | 9.2.5 | MIT | tərtibat |
| `eslint` | 9.39.5 | MIT | tərtibat |
| `eslint-plugin-react-hooks` | 5.2.0 | MIT | tərtibat |
| `globals` | 16.5.0 | MIT | tərtibat |
| `tailwindcss` | 4.3.3 | MIT | tərtibat |
| `typescript` | 5.9.3 | Apache-2.0 | tərtibat |
| `typescript-eslint` | 8.72.0 | MIT | tərtibat |
| `vite` | 6.4.6 | MIT | tərtibat |

## Backend

| Paket | Versiya | Lisenziya | Növ |
| --- | --- | --- | --- |
| `bcryptjs` | 2.4.3 | MIT | işləmə |
| `cors` | 2.8.6 | MIT | işləmə |
| `dotenv` | 16.6.1 | BSD-2-Clause | işləmə |
| `express` | 4.22.3 | MIT | işləmə |
| `express-rate-limit` | 8.7.1 | MIT | işləmə |
| `helmet` | 7.2.0 | MIT | işləmə |
| `jsonwebtoken` | 9.0.3 | MIT | işləmə |
| `jspdf` | 4.2.1 | MIT | işləmə |
| `jspdf-autotable` | 5.0.8 | MIT | işləmə |
| `mammoth` | 1.13.0 | BSD-2-Clause | işləmə |
| `multer` | 2.5.0 | MIT | işləmə |
| `pg` | 8.23.1 | MIT | işləmə |
| `@types/bcryptjs` | 2.4.6 | MIT | tərtibat |
| `@types/cors` | 2.8.19 | MIT | tərtibat |
| `@types/express` | 4.17.25 | MIT | tərtibat |
| `@types/jsonwebtoken` | 9.0.10 | MIT | tərtibat |
| `@types/multer` | 2.3.0 | MIT | tərtibat |
| `@types/node` | 20.19.43 | MIT | tərtibat |
| `@types/pg` | 8.23.1 | MIT | tərtibat |
| `tsx` | 4.23.15 | MIT | tərtibat |
| `typescript` | 5.9.3 | Apache-2.0 | tərtibat |

## Şriftlər və zəiflik yoxlaması

PDF şrifti Noto Sans (SIL Open Font License 1.1).

Zəiflik yoxlaması: kök və backend-də `npm audit`; istismar paketləri üçün əlavə `--omit=dev`. Son nəticələr düzəliş hesabatındadır.
