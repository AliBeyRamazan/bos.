# Elektron Jurnal — Code Standards (`kod standartları`)

Mandatory engineering, typing, layering, security, and verification rules for all new and refactored code in this repository.

## 1. Architecture & Layering

Backend code under `backend/src/` MUST follow strict unidirectional layering:

```
routes/ -> middleware/ -> controllers/ & services/ -> database/repositories/ -> database/ (PostgreSQL / memory)
```

- **Routes (`backend/src/routes/`)**: Bind HTTP method + path to middleware and handlers only. No raw SQL or business logic.
- **Middleware (`backend/src/middleware/`)**: Apply cross-cutting guards in deterministic order:
  1. `authMiddleware` (proprietary token verification, DB session check, live `roleTokenId` match, idle/maintenance check)
  2. Role & Data Category guards (`requireDataCategory`, `requireAdmin`, `requireAdminOrInspector`, `requireSystemAdmin`)
  3. Section rights (`requireRight`, `requireAnyRight`)
  4. Input validation (`validateRequestParams`, `validateRequestQuery`, `validateRequestBody`, `protectAdminFields`)
  5. Unified request logging (`apiRequestLog`) and mutation audit trail (`auditTrail`)
- **Security (`backend/src/security/`)**: Single source of truth for Data Classification (`dataClassification.ts`), immutable Role Token IDs (`roleTokens.ts`), and the server-only proprietary session token engine (`tokenEngine.ts`).
- **Controllers & Services (`backend/src/controllers/`, `backend/src/services/`)**: Domain rules, resource-scope authorization (`ViewerAccess`), DTO projection/redaction, and orchestration.
- **Data Access Layer (`backend/src/database/repositories/`)**: Parameterized SQL (`$1, $2, ...`) and category-scoped persistence only. Never interpolate user input into SQL strings.

## 2. TypeScript, ESLint & Demo-Backend Isolation

- **Strict TypeScript**: Both root (`npm run typecheck`) and backend (`npm run build --prefix backend`) must pass with zero errors.
- **No `any` in new modules**: Newly created files under `backend/src/security/`, `backend/src/database/repositories/`, `backend/src/middleware/`, and `backend/src/routes/categories.ts` MUST avoid explicit `any` and use explicit interfaces/types.
- **ESLint**: `npm run lint` must pass with zero errors and zero new warnings.
- **Server-only module isolation**: Any backend module using server secrets, Node `crypto` token mechanics, or PostgreSQL MUST be shimmed in `vite.config.ts` -> `src/demo-backend/shims/` so demo mode keeps working and proprietary server logic is never bundled into frontend `dist/`. Verify with `npm run check:bundle`.

## 3. Formatting & Naming

- Enforced by `.editorconfig`: UTF-8, LF line endings, 2-space indentation, trimmed trailing whitespace, final newline.
- ES Modules (`"type": "module"`): internal relative imports in `backend/src/` MUST use `.js` extensions (e.g., `'./roleTokens.js'`).
- File naming: `camelCase.ts` for backend modules, `kebab-case.ts`/`tsx` for frontend files and test files (`*.test.mjs`, `*.it.mjs`).
- Keep root docs limited to active living guides (`README.md`, `ARCHITECTURE.md`, `CODE_STANDARDS.md`, `DATA_CLASSIFICATION.md`, `SECURITY.md`, `RBAC_GUIDE.md`, `DEPLOYMENT.md`, `TESTING.md`, `QUICK_START.md`, `PENTEST_REPORT.md`). Historical dated reports belong in `docs/archive/`.

## 4. API Design, Validation & Error Handling

- **Category isolation**: Every API endpoint MUST declare exactly one `DataCategoryId` via `requireDataCategory(...)` and read/write only data permitted for that category.
- **Input validation**: Reject unexpected or server-owned fields on all mutations (`isAdmin`, `isInspector`, `systemAdmin`, `roleTokenId`, `authVersion`, `passwordResetToken`, `__proto__`, `constructor`, `prototype`).
- **DTO filtering**: Strip password hashes, reset tokens, internal auth versions, and out-of-category sensitive fields before returning JSON.
- **Error envelope**: All 4xx/5xx responses flow through `errorResponseFormatter` (`{ error: { message, code?, details? }, requestId }`). Never expose stack traces, SQL internals, or token algorithm details.

## 5. Unified Database & Persistence Rules

- **Single unified database**: Application state, journal rows, sessions (`auth_sessions`), and all API request logs (`api_request_logs`) live in one PostgreSQL database.
- **Additive schema only**: `backend/src/database/schema.ts` MUST remain idempotent and additive (`CREATE TABLE IF NOT EXISTS`, `CREATE INDEX IF NOT EXISTS`, `CREATE OR REPLACE VIEW` appending columns only).
- **Change tracking**: Any in-place edit of `grades`, `attendance`, or `auditLog` rows MUST call `touchRecord(db, collection, record)`.

## 6. Security & Log Hygiene

- **No hardcoded secrets**: Read all signing keys, peppers, and database credentials strictly from environment variables.
- **Log hygiene**: Never log passwords, raw tokens, `Authorization` headers, query strings, or sensitive family PII.
- **Crypto hygiene**: Use constant-time comparisons (`crypto.timingSafeEqual`) for MAC/hash verification and store only SHA-256 token hashes in `auth_sessions`.

## 7. Required Verification Gates

1. `npm run typecheck`
2. `npm run lint`
3. `npm run test:backend`
4. `npm run test:coverage` (**100% compiled backend line coverage** — never exclude runtime files)
5. `npm run test:demo`
6. `npm run build:prod && npm run check:bundle` (whenever touching frontend, shared, or security shim code)
