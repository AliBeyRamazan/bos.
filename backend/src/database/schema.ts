// The PostgreSQL schema of the journal, created (and later extended) by the backend at start-up and
// by `npm run db:init`. Statements only add: nothing here drops or rewrites data.
//
// Five tables hold everything:
// - app_state: one JSON snapshot of the application state (teachers, cadets, subjects, schedule,
//   requests, exams …), everything except the journal rows; `revision` grows with every write.
// - journal_records: one row per grade, attendance mark and audit entry, as the record's own JSON
//   (lossless), so a save writes only the rows that changed.
// - auth_sessions: hashed proprietary session tokens, idle activity, and revocations.
// - api_request_logs: unified per-request metadata tagged with DataCategoryId and RoleTokenId.
// - security_audit_logs: non-repudiation security events (auth lifecycle, 403s, mutations).
//
// The journal_* views read the same data as plain columns for reports and for other systems of the
// Academy. They show no passwords or family details; give such readers SELECT on the views
// only (see DEPLOYMENT.md). A view is replaced at every start, so it may only gain columns at its
// end: PostgreSQL refuses to rename, reorder or drop the columns of an existing view.

export const SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS app_state (
    state_key text PRIMARY KEY,
    state_json text NOT NULL,
    revision bigint NOT NULL DEFAULT 0,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
  )`,
  `CREATE TABLE IF NOT EXISTS journal_records (
    collection text NOT NULL,
    record_id text NOT NULL,
    record_json text NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (collection, record_id)
  )`,
  // A value that is not a number or a date (an old or hand-made record) reads as empty, so one odd
  // record never breaks a report.
  `CREATE OR REPLACE VIEW journal_grades AS
    SELECT
      r.record_id AS id,
      r.j->>'studentId' AS student_id,
      CASE WHEN r.j->>'courseId' ~ '^[0-9]+$' THEN (r.j->>'courseId')::int END AS course,
      CASE WHEN r.j->>'teamId' ~ '^[0-9]+$' THEN (r.j->>'teamId')::int END AS team,
      r.j->>'subject' AS subject,
      CASE WHEN r.j->>'date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN (r.j->>'date')::date END AS lesson_date,
      CASE WHEN r.j->>'grade' ~ '^-?[0-9]+(\\.[0-9]+)?$' THEN (r.j->>'grade')::numeric END AS grade,
      r.j->'note'->>'lessonType' AS lesson_type,
      r.j->'note'->>'entryType' AS entry_type,
      r.j->>'teacher' AS teacher_username,
      r.j->>'teacherName' AS teacher_name,
      r.updated_at
    FROM (SELECT record_id, record_json::jsonb AS j, updated_at FROM journal_records WHERE collection = 'grades') r`,
  `CREATE OR REPLACE VIEW journal_attendance AS
    SELECT
      r.record_id AS id,
      r.j->>'studentId' AS student_id,
      CASE WHEN r.j->>'courseId' ~ '^[0-9]+$' THEN (r.j->>'courseId')::int END AS course,
      CASE WHEN r.j->>'teamId' ~ '^[0-9]+$' THEN (r.j->>'teamId')::int END AS team,
      r.j->>'subject' AS subject,
      CASE WHEN r.j->>'date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN (r.j->>'date')::date END AS lesson_date,
      r.j->>'status' AS status,
      r.j->>'lessonType' AS lesson_type,
      r.j->>'teacher' AS teacher_username,
      r.j->>'teacherName' AS teacher_name,
      r.updated_at
    FROM (SELECT record_id, record_json::jsonb AS j, updated_at FROM journal_records WHERE collection = 'attendance') r`,
  `CREATE OR REPLACE VIEW journal_students AS
    SELECT
      s->>'id' AS id,
      s->>'surname' AS surname,
      s->>'name' AS name,
      CASE WHEN s->>'course' ~ '^[0-9]+$' THEN (s->>'course')::int END AS course,
      CASE WHEN s->>'team' ~ '^[0-9]+$' THEN (s->>'team')::int END AS team,
      s->>'studentNumber' AS student_number
    FROM app_state, jsonb_array_elements(CASE WHEN jsonb_typeof(state_json::jsonb->'students') = 'array' THEN state_json::jsonb->'students' ELSE '[]'::jsonb END) AS s
    WHERE state_key = 'journal'`,
  `CREATE OR REPLACE VIEW journal_teachers AS
    SELECT
      t.key AS id,
      t.value->>'username' AS username,
      t.value->>'surname' AS surname,
      t.value->>'name' AS name,
      CASE
        WHEN t.value->>'isAdmin' = 'true' THEN 'admin'
        WHEN t.value->>'isInspector' = 'true' THEN 'inspector'
        WHEN t.value->>'isSeniorTeacher' = 'true' OR t.value->>'role' = 'senior_teacher' THEN 'senior_teacher'
        ELSE 'teacher'
      END AS role,
      t.value->>'kafedra' AS kafedra,
      t.value->>'isActive' IS DISTINCT FROM 'false' AS active
    FROM app_state, jsonb_each(CASE WHEN jsonb_typeof(state_json::jsonb->'teachers') = 'object' THEN state_json::jsonb->'teachers' ELSE '{}'::jsonb END) AS t
    WHERE state_key = 'journal'`,
  // Unified session store: tracks proprietary server-side session tokens (SHA-256 hash only, never raw tokens)
  // bound to immutable Role Token IDs and account authVersion.
  `CREATE TABLE IF NOT EXISTS auth_sessions (
    token_id text PRIMARY KEY,
    token_hash text NOT NULL UNIQUE,
    user_id text NOT NULL,
    role_token_id text NOT NULL CHECK (role_token_id IN ('RT_SYSADMIN', 'RT_ADMIN', 'RT_INSPECTOR', 'RT_SENIOR_TEACHER', 'RT_TEACHER')),
    auth_version integer NOT NULL DEFAULT 1 CHECK (auth_version >= 1),
    algorithm_version text NOT NULL DEFAULT 'v1',
    issued_at timestamptz NOT NULL DEFAULT now(),
    last_active_at timestamptz NOT NULL DEFAULT now(),
    expires_at timestamptz NOT NULL,
    revoked_at timestamptz,
    revoked_reason text,
    client_ip text,
    CHECK (expires_at > issued_at)
  )`,
  `CREATE INDEX IF NOT EXISTS auth_sessions_user_active_idx ON auth_sessions (user_id) WHERE revoked_at IS NULL`,
  `CREATE INDEX IF NOT EXISTS auth_sessions_expires_idx ON auth_sessions (expires_at)`,
  `CREATE INDEX IF NOT EXISTS auth_sessions_role_idx ON auth_sessions (role_token_id)`,
  // Unified API request log: records every /api/* request with its resolved Data Category and Role Token ID.
  // Strictly omits query strings, request bodies, passwords, and raw session tokens.
  `CREATE TABLE IF NOT EXISTS api_request_logs (
    request_id text PRIMARY KEY,
    requested_at timestamptz NOT NULL DEFAULT now(),
    method text NOT NULL CHECK (method IN ('GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'HEAD', 'OPTIONS')),
    path text NOT NULL,
    data_category text NOT NULL,
    sensitivity text NOT NULL,
    actor_id text,
    role_token_id text,
    token_id text,
    status_code integer NOT NULL CHECK (status_code BETWEEN 100 AND 599),
    latency_ms integer NOT NULL CHECK (latency_ms >= 0),
    client_ip text
  )`,
  `CREATE INDEX IF NOT EXISTS api_request_logs_requested_at_idx ON api_request_logs (requested_at DESC)`,
  `CREATE INDEX IF NOT EXISTS api_request_logs_category_idx ON api_request_logs (data_category, requested_at DESC)`,
  `CREATE INDEX IF NOT EXISTS api_request_logs_actor_idx ON api_request_logs (actor_id, requested_at DESC)`,
  `CREATE INDEX IF NOT EXISTS api_request_logs_status_idx ON api_request_logs (status_code, requested_at DESC)`,
  `CREATE INDEX IF NOT EXISTS api_request_logs_role_idx ON api_request_logs (role_token_id, requested_at DESC)`,
  `CREATE INDEX IF NOT EXISTS journal_records_updated_at_idx ON journal_records (collection, updated_at DESC)`,
  // Structured non-repudiation security audit log: login_success, login_failed, 403 access_denied,
  // token rotation, logout, and data mutations. Never stores passwords or raw session tokens.
  `CREATE TABLE IF NOT EXISTS security_audit_logs (
    id text PRIMARY KEY,
    occurred_at timestamptz NOT NULL DEFAULT now(),
    event_type text NOT NULL CHECK (event_type IN ('login_success', 'login_failed', 'access_denied', 'token_rotated', 'logout', 'data_mutation', 'security_alert')),
    actor_id text,
    role_token_id text,
    data_category text NOT NULL,
    action text NOT NULL,
    method text NOT NULL CHECK (method IN ('GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'HEAD', 'OPTIONS')),
    path text NOT NULL,
    status_code integer NOT NULL CHECK (status_code BETWEEN 100 AND 599),
    client_ip text,
    request_id text NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS security_audit_logs_occurred_at_idx ON security_audit_logs (occurred_at DESC)`,
  `CREATE INDEX IF NOT EXISTS security_audit_logs_event_type_idx ON security_audit_logs (event_type, occurred_at DESC)`,
  `CREATE INDEX IF NOT EXISTS security_audit_logs_actor_idx ON security_audit_logs (actor_id, occurred_at DESC)`,
  // Category-scoped read-only views (safe columns only: no passwords, token hashes, family PII, or photos).
  `CREATE OR REPLACE VIEW journal_security_audit_logs AS
    SELECT id, occurred_at, event_type, actor_id, role_token_id, data_category, action, method, path, status_code, request_id
    FROM security_audit_logs`,
  `CREATE OR REPLACE VIEW journal_api_request_logs AS
    SELECT request_id, requested_at, method, path, data_category, sensitivity, actor_id, role_token_id, token_id, status_code, latency_ms
    FROM api_request_logs`,
  `CREATE OR REPLACE VIEW journal_active_sessions_summary AS
    SELECT token_id, user_id, role_token_id, auth_version, algorithm_version, issued_at, last_active_at, expires_at, revoked_at, revoked_reason
    FROM auth_sessions`,
  `CREATE OR REPLACE VIEW journal_catalog_subjects AS
    SELECT
      s->>'id' AS id,
      s->>'name' AS name,
      s->>'code' AS code,
      s->>'kafedra' AS kafedra
    FROM app_state, jsonb_array_elements(CASE WHEN jsonb_typeof(state_json::jsonb->'subjects') = 'array' THEN state_json::jsonb->'subjects' ELSE '[]'::jsonb END) AS s
    WHERE state_key = 'journal'`,
  `CREATE OR REPLACE VIEW journal_schedule AS
    SELECT
      s->>'id' AS id,
      CASE WHEN s->>'course' ~ '^[0-9]+$' THEN (s->>'course')::int END AS course,
      CASE WHEN s->>'team' ~ '^[0-9]+$' THEN (s->>'team')::int END AS team,
      s->>'subject' AS subject,
      s->>'date' AS lesson_date,
      s->>'startTime' AS start_time,
      s->>'endTime' AS end_time,
      s->>'room' AS room,
      s->>'lessonKind' AS lesson_kind
    FROM app_state, jsonb_array_elements(CASE WHEN jsonb_typeof(state_json::jsonb->'schedule') = 'array' THEN state_json::jsonb->'schedule' ELSE '[]'::jsonb END) AS s
    WHERE state_key = 'journal'`,
  `CREATE OR REPLACE VIEW journal_exams AS
    SELECT
      e->>'id' AS id,
      e->>'studentId' AS student_id,
      e->>'subject' AS subject,
      e->>'type' AS exam_type,
      e->>'semester' AS semester,
      CASE WHEN e->>'score' ~ '^-?[0-9]+(\\.[0-9]+)?$' THEN (e->>'score')::numeric END AS score,
      e->>'date' AS exam_date
    FROM app_state, jsonb_array_elements(CASE WHEN jsonb_typeof(state_json::jsonb->'examResults') = 'array' THEN state_json::jsonb->'examResults' ELSE '[]'::jsonb END) AS e
    WHERE state_key = 'journal'`,
  `CREATE OR REPLACE VIEW journal_clubs AS
    SELECT
      c->>'id' AS id,
      c->>'name' AS name,
      c->>'leaderId' AS leader_id,
      c->>'meetingTime' AS meeting_time
    FROM app_state, jsonb_array_elements(CASE WHEN jsonb_typeof(state_json::jsonb->'clubs') = 'array' THEN state_json::jsonb->'clubs' ELSE '[]'::jsonb END) AS c
    WHERE state_key = 'journal'`,
  `CREATE OR REPLACE VIEW journal_requests AS
    SELECT
      r->>'id' AS id,
      r->>'teacherName' AS teacher_name,
      r->>'course' AS course,
      r->>'team' AS team,
      r->>'subject' AS subject,
      r->>'date' AS lesson_date,
      r->>'status' AS status,
      r->>'requestType' AS request_type
    FROM app_state, jsonb_array_elements(CASE WHEN jsonb_typeof(state_json::jsonb->'requests') = 'array' THEN state_json::jsonb->'requests' ELSE '[]'::jsonb END) AS r
    WHERE state_key = 'journal'`,
];
