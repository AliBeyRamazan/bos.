# Quick Start

Инструкция на русском, включая объяснение API, токенов и серверной установки:
[TECHNICAL_GUIDE_RU.md](TECHNICAL_GUIDE_RU.md).

## Presentation (demo) mode

```bash
npm install
npm run dev
```

Open **<http://localhost:5174/>**. The demo runs the real backend code from `backend/src` in the
browser on sample data: 1907 cadets (543 / 568 / 495 / 301 in courses 1–4), teachers, alumni,
grades, attendance and requests. Changes are kept in the browser (IndexedDB) after a reload;
opening <http://localhost:5174/?demoReset=1> restores the sample data.

### Login (passport ID, letter case does not matter)

- **Leadership:** `AZ00001` / `admin123`
- **Inspectors (courses 1–4):** `AZ00002`–`AZ00005` / `demo1234`
- **Teachers:** `AZ00006` (Elnur Bağırlı), `AZ00007`–`AZ00010` / `demo1234`

These accounts are demo credentials only. They are not credentials for the real deployment.

### Pages

- **Əsas səhifə:** dashboard (admins and inspectors)
- **Elektron jurnal:** grades and attendance (teachers and inspectors)
- **Kursant axtarışı**, **Arxiv:** cadets, alumni, deleted data
- **İdarəetmə:** requests, schedule, cadets, accounts, statistics, reports, AI report

### Imports and exports

- Schedule upload: JSON or Word (`.docx`). Cadet import: JSON.
- Reports: PDF and Excel (`.xlsx`); cadet profiles: Excel and a printable page.

## Real backend (PostgreSQL)

Configure the backend first (see [backend/README.md](backend/README.md)), then:

```bash
npm install --prefix backend
npm run dev:full
```

`VITE_USE_MOCK_API=false` makes the frontend use the backend on `http://localhost:5000`.
The backend must run as a single instance per database; see [DEPLOYMENT.md](DEPLOYMENT.md) for the
database, the first administrator and the backups.

## Commands

| Command | What it does |
| --- | --- |
| `npm run dev` | Demo mode on port 5174 |
| `npm run dev:full` | Backend and frontend together |
| `npm run build:prod` | Production build into `dist/`, checked to contain no demo mode |
| `npm run typecheck` | TypeScript check of the frontend |
| `npm test --prefix backend` | Backend tests |
| `npx playwright test` | UI tests (demo mode) |
