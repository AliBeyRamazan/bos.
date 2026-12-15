# MongoDB to Oracle Migration Map (Internal)

## Runtime DB layer

| File | MongoDB operation | Oracle equivalent | Route impact | Expected response shape |
|---|---|---|---|---|
| `backend/src/database/init.ts` | `collection.findOne({ _id })` | `SELECT STATE_JSON FROM APP_STATE WHERE STATE_KEY = :stateKey` | All routes using `getDatabase()` | Unchanged in-memory app state object |
| `backend/src/database/init.ts` | `collection.updateOne(..., { upsert: true })` | `MERGE INTO APP_STATE ...` | All routes using `updateDatabase()` | Unchanged |
| `backend/src/database/init.ts` | Mongo collections for core domain entities | `MERGE` against `STUDENTS`, `TEACHERS`, `SUBJECTS`, `GRADES`, `ATTENDANCE` | Core student/teacher/subject/grade/attendance features | Existing JSON contracts preserved in services |
| `backend/src/database/init.ts`, `journalRecords.ts`, `changeTracking.ts` | `grades` / `attendance` arrays inside the state document | One row per record in `JOURNAL_RECORDS` (`COLLECTION`, `RECORD_ID`, `RECORD_JSON`); a flush writes only the rows that changed (inserts/deletes seen from the arrays, in-place edits reported with `touchRecord`), a periodic reconciliation catches the rest; `GRADES`/`ATTENDANCE` mirrors are written from the same change set | `/api/grades*`, `/api/attendance*`, requests approval, archive/promotion | Unchanged; `APP_STATE` no longer carries the rows after the first start |
| `backend/src/database/init.ts` | `db.teachers` document map in Mongo state | `SELECT/MERGE USERS` with bind variables | `/api/auth/*`, `/api/admin/teachers*`, role checks | Existing teacher JSON shape preserved (`id`, `username`, `isAdmin`, `isInspector`, etc.) |

## Service-level behavior (unchanged contracts, Oracle-backed persistence)

| File | Mongo-like operation in service | Oracle persistence path | Route(s) |
|---|---|---|---|
| `backend/src/services/students.ts` | array `find/filter/push` in `db.students` | `updateDatabase` -> `APP_STATE` + `STUDENTS` merge | `/api/students*` |
| `backend/src/services/grades.ts` | array CRUD in `db.grades` | `updateDatabase` -> changed `JOURNAL_RECORDS` rows + `GRADES` mirror rows (`touchRecord` for in-place edits) | `/api/grades*`, statistics |
| `backend/src/services/attendance.ts` | array CRUD in `db.attendance` | `updateDatabase` -> changed `JOURNAL_RECORDS` rows + `ATTENDANCE` mirror rows (`touchRecord` for in-place edits) | `/api/attendance*` |
| `backend/src/services/admin.ts` | teacher/subject in state | `updateDatabase` -> `APP_STATE` + `TEACHERS/SUBJECTS` merge | `/api/admin/*` |
| `backend/src/services/auth.ts` | teacher lookup + updates in state | `getDatabase/updateDatabase` backed by Oracle `APP_STATE` | `/api/auth/*` |

## Notes

- Core frontend response shapes remain unchanged (camelCase JSON keys).
- `/api/health/db` validates Oracle connectivity and reports current Oracle user.
- Legacy MongoDB runtime dependency is removed from active initialization path.
