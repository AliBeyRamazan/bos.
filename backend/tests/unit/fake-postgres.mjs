// A stand-in for PostgreSQL connections, for the storage tests: it records every statement with its
// values, keeps app_state and journal_records in memory with
// BEGIN/COMMIT/ROLLBACK semantics, plays the application lock's session, and can fail on demand.
// It is deliberately literal about the SQL the backend sends: an unknown statement throws.

export function createFakePostgres({ storeRows = true, recordCalls = true } = {}) {
  // Committed data.
  const committed = {
    appState: null, // { stateJson, revision }
    journal: new Map(), // `${collection}|${id}` -> json
    sessions: new Map(), // tokenId -> auth_sessions row
    apiRequestLogs: [], // api_request_logs rows
    securityAuditLogs: [], // security_audit_logs rows
  };
  const calls = [];
  const counters = { commits: 0, rollbacks: 0, connections: 0, released: 0 };
  let failWhen = null;
  const normalized = new Map();
  const normalize = (sql) => {
    let text = normalized.get(sql);
    if (text === undefined) {
      text = String(sql).replace(/\s+/g, ' ').trim();
      normalized.set(sql, text);
    }
    return text;
  };

  const fake = {
    calls,
    counters,
    committed,
    // Awaited before a commit is applied: lets a test act while a flush is still in the database.
    commitGate: null,
    // Whether the lock is free for the next backend, and whether the held one is still held.
    lockTaken: false,
    lockHeld: true,
    lockErrorListener: null,
    // Make the next matching statement (or COMMIT) throw; `when(sql)` decides.
    failOn(when) {
      failWhen = typeof when === 'function' ? when : (sql) => sql.includes(when);
    },
    clearFailure() {
      failWhen = null;
    },
    seedAppState(stateObject, revision = 3) {
      committed.appState = { stateJson: JSON.stringify(stateObject), revision };
    },
    seedJournal(collection, records) {
      for (const record of records) committed.journal.set(`${collection}|${record.id}`, JSON.stringify(record));
    },
    journalRows(collection) {
      const rows = [];
      for (const [key, json] of committed.journal) {
        if (key.startsWith(`${collection}|`)) rows.push(JSON.parse(json));
      }
      return rows;
    },
    appStateObject() {
      return committed.appState ? JSON.parse(committed.appState.stateJson) : null;
    },
    statements(pattern) {
      return calls.filter((call) => call.sql.includes(pattern));
    },
    // The rows each statement wrote, in order: [{ id, json }] for upserts, ids for deletes.
    upserts(collection, from = calls) {
      return from
        .filter((call) => call.sql.startsWith('INSERT INTO journal_records') && call.values[0] === collection)
        .flatMap((call) => call.values[1].map((id, index) => ({ id, json: call.values[2][index] })));
    },
    deletes(collection, from = calls) {
      return from.filter((call) => call.sql.startsWith('DELETE FROM journal_records') && call.values[0] === collection).flatMap((call) => call.values[1]);
    },
    resetCalls() {
      calls.length = 0;
    },
    async connect() {
      counters.connections += 1;
      return createConnection();
    },
    async lockSession() {
      return createLockSession();
    },
  };

  function createConnection() {
    // Writes made inside BEGIN … COMMIT, applied at COMMIT; outside a transaction they apply at once.
    let pending = null;
    const write = (op) => {
      if (pending) pending.push(op);
      else op();
    };

    const query = async (sql, values = []) => {
      const text = normalize(sql);
      if (recordCalls) calls.push({ sql: text, values });
      if (text === 'BEGIN') {
        pending = [];
        return { rows: [], rowCount: null };
      }
      if (text === 'ROLLBACK') {
        counters.rollbacks += 1;
        pending = null;
        return { rows: [], rowCount: null };
      }
      if (text === 'COMMIT') {
        if (fake.commitGate) await fake.commitGate();
        if (failWhen && failWhen('COMMIT')) throw new Error('fake postgres failure: COMMIT');
        counters.commits += 1;
        for (const op of pending || []) op();
        pending = null;
        return { rows: [], rowCount: null };
      }
      if (failWhen && failWhen(text)) throw new Error(`fake postgres failure: ${text.slice(0, 60)}`);

      if (text === 'SELECT 1 AS ok') return { rows: [{ ok: 1 }], rowCount: 1 };
      if (/^CREATE (TABLE|INDEX|OR REPLACE VIEW)/.test(text)) return { rows: [], rowCount: null };

      // app_state
      if (text.startsWith('SELECT state_json AS "stateJson", revision AS "revision" FROM app_state')) {
        if (!committed.appState) return { rows: [], rowCount: 0 };
        // A bigint comes back as text from the real driver.
        return { rows: [{ stateJson: committed.appState.stateJson, revision: String(committed.appState.revision) }], rowCount: 1 };
      }
      if (text.startsWith('SELECT state_key FROM app_state')) {
        return { rows: committed.appState ? [{ state_key: 'journal' }] : [], rowCount: committed.appState ? 1 : 0 };
      }
      if (text.startsWith('UPDATE app_state SET updated_at = $2, revision = revision + 1')) {
        if (!committed.appState || committed.appState.revision !== values[2]) return { rows: [], rowCount: 0 };
        write(() => {
          committed.appState = { stateJson: committed.appState.stateJson, revision: committed.appState.revision + 1 };
        });
        return { rows: [], rowCount: 1 };
      }
      if (text.startsWith('UPDATE app_state SET state_json = $2')) {
        if (!committed.appState || committed.appState.revision !== values[3]) return { rows: [], rowCount: 0 };
        const json = values[1];
        write(() => {
          committed.appState = { stateJson: json, revision: committed.appState.revision + 1 };
        });
        return { rows: [], rowCount: 1 };
      }
      if (text.startsWith('INSERT INTO app_state')) {
        const json = values[1];
        write(() => {
          committed.appState = { stateJson: json, revision: 1 };
        });
        return { rows: [], rowCount: 1 };
      }

      // journal_records
      if (text.startsWith('SELECT collection AS "collection", record_id AS "recordId", record_json AS "recordJson" FROM journal_records')) {
        const rows = [];
        for (const [key, json] of committed.journal) {
          const [collection, recordId] = key.split('|');
          rows.push({ collection, recordId, recordJson: json });
        }
        return { rows, rowCount: rows.length };
      }
      if (text.startsWith('SELECT record_json AS "recordJson" FROM journal_records WHERE')) {
        const json = committed.journal.get(`${values[0]}|${values[1]}`);
        return { rows: json === undefined ? [] : [{ recordJson: json }], rowCount: json === undefined ? 0 : 1 };
      }
      if (text.startsWith('INSERT INTO journal_records')) {
        const [collection, ids, jsons] = values;
        if (new Set(ids).size !== ids.length) throw new Error('ON CONFLICT DO UPDATE command cannot affect row a second time');
        if (storeRows) write(() => ids.forEach((id, index) => committed.journal.set(`${collection}|${id}`, jsons[index])));
        return { rows: [], rowCount: ids.length };
      }
      if (text.startsWith('DELETE FROM journal_records')) {
        const [collection, ids] = values;
        write(() => ids.forEach((id) => committed.journal.delete(`${collection}|${id}`)));
        return { rows: [], rowCount: ids.length };
      }

      // auth_sessions
      if (text.startsWith('INSERT INTO auth_sessions')) {
        const [tokenId, tokenHash, userId, roleTokenId, authVersion, algorithmVersion, issuedAt, lastActiveAt, expiresAt, revokedAt, revokedReason, clientIp] = values;
        write(() => {
          committed.sessions.set(tokenId, {
            tokenId, tokenHash, userId, roleTokenId, authVersion, algorithmVersion,
            issuedAt, lastActiveAt, expiresAt, revokedAt, revokedReason, clientIp,
          });
        });
        return { rows: [], rowCount: 1 };
      }
      if (text.includes('FROM auth_sessions WHERE token_id = $1')) {
        const found = committed.sessions.get(values[0]);
        return { rows: found ? [{ ...found }] : [], rowCount: found ? 1 : 0 };
      }
      if (text.startsWith('UPDATE auth_sessions SET last_active_at = $2')) {
        const found = committed.sessions.get(values[0]);
        if (found && !found.revokedAt) {
          write(() => { found.lastActiveAt = values[1]; });
          return { rows: [], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      }
      if (text.startsWith('UPDATE auth_sessions SET revoked_at = $2, revoked_reason = $3 WHERE token_id = $1')) {
        const found = committed.sessions.get(values[0]);
        if (found && !found.revokedAt) {
          write(() => { found.revokedAt = values[1]; found.revokedReason = values[2]; });
          return { rows: [], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      }
      if (text.startsWith('UPDATE auth_sessions SET revoked_at = $2, revoked_reason = $3 WHERE user_id = $1')) {
        let count = 0;
        for (const session of committed.sessions.values()) {
          if (session.userId === values[0] && !session.revokedAt) {
            count += 1;
            write(() => { session.revokedAt = values[1]; session.revokedReason = values[2]; });
          }
        }
        return { rows: [], rowCount: count };
      }

      // api_request_logs
      if (text.startsWith('INSERT INTO api_request_logs')) {
        const [requestId, requestedAt, method, path, dataCategory, sensitivity, actorId, roleTokenId, tokenId, statusCode, latencyMs, clientIp] = values;
        write(() => {
          if (!committed.apiRequestLogs.some((item) => item.requestId === requestId)) {
            committed.apiRequestLogs.push({
              requestId, requestedAt, method, path, dataCategory, sensitivity,
              actorId, roleTokenId, tokenId, statusCode, latencyMs, clientIp,
            });
          }
        });
        return { rows: [], rowCount: 1 };
      }
      if (text.includes('FROM api_request_logs')) {
        let rows = [...committed.apiRequestLogs].sort((a, b) => String(b.requestedAt).localeCompare(String(a.requestedAt)));
        let idx = 0;
        if (text.includes('data_category =')) {
          const cat = values[idx++];
          rows = rows.filter((row) => row.dataCategory === cat);
        }
        if (text.includes('actor_id =')) {
          const actor = values[idx++];
          rows = rows.filter((row) => row.actorId === actor);
        }
        if (text.includes('role_token_id =')) {
          const role = values[idx++];
          rows = rows.filter((row) => row.roleTokenId === role);
        }
        if (text.startsWith('SELECT COUNT(*)')) {
          return { rows: [{ total: rows.length }], rowCount: 1 };
        }
        const limit = Number(values[idx++] ?? 100);
        const offset = Number(values[idx++] ?? 0);
        const sliced = rows.slice(offset, offset + limit).map((row) => ({ ...row }));
        return { rows: sliced, rowCount: sliced.length };
      }

      // security_audit_logs
      if (text.startsWith('INSERT INTO security_audit_logs')) {
        const [id, occurredAt, eventType, actorId, roleTokenId, dataCategory, action, method, path, statusCode, clientIp, requestId] = values;
        write(() => {
          if (!committed.securityAuditLogs.some((item) => item.id === id)) {
            committed.securityAuditLogs.push({
              id, occurredAt, eventType, actorId, roleTokenId, dataCategory,
              action, method, path, statusCode, clientIp, requestId,
            });
          }
        });
        return { rows: [], rowCount: 1 };
      }
      if (text.includes('FROM security_audit_logs')) {
        let rows = [...committed.securityAuditLogs].sort((a, b) => String(b.occurredAt).localeCompare(String(a.occurredAt)));
        let idx = 0;
        if (text.includes('event_type =')) {
          const eventType = values[idx++];
          rows = rows.filter((row) => row.eventType === eventType);
        }
        if (text.includes('actor_id =')) {
          const actor = values[idx++];
          rows = rows.filter((row) => row.actorId === actor);
        }
        if (text.includes('data_category =')) {
          const cat = values[idx++];
          rows = rows.filter((row) => row.dataCategory === cat);
        }
        if (text.startsWith('SELECT COUNT(*)')) {
          return { rows: [{ total: rows.length }], rowCount: 1 };
        }
        const limit = Number(values[idx++] ?? 100);
        const offset = Number(values[idx++] ?? 0);
        const sliced = rows.slice(offset, offset + limit).map((row) => ({ ...row }));
        return { rows: sliced, rowCount: sliced.length };
      }
      throw new Error(`fake postgres: unexpected statement ${text.slice(0, 80)}`);
    };

    return {
      query,
      release() {
        counters.released += 1;
      },
    };
  }

  function createLockSession() {
    let open = true;
    return {
      async query(sql) {
        const text = normalize(sql);
        if (recordCalls) calls.push({ sql: text, values: [] });
        if (!open) throw new Error('fake postgres: the lock session is closed');
        if (text.startsWith('SELECT pg_try_advisory_lock')) {
          if (fake.lockTaken) return { rows: [{ locked: false }] };
          fake.lockTaken = true;
          fake.lockHeld = true;
          return { rows: [{ locked: true }] };
        }
        if (text.startsWith('SELECT EXISTS (SELECT 1 FROM pg_locks')) return { rows: [{ held: fake.lockHeld }] };
        if (text.startsWith('SELECT pg_advisory_unlock')) {
          fake.lockTaken = false;
          return { rows: [{ pg_advisory_unlock: true }] };
        }
        throw new Error(`fake postgres: unexpected lock statement ${text.slice(0, 80)}`);
      },
      async end() {
        // The session's end frees its lock, as on the real server.
        if (open && fake.lockHeld) fake.lockTaken = false;
        open = false;
      },
      on(event, listener) {
        if (event === 'error') fake.lockErrorListener = listener;
      },
    };
  }

  return fake;
}
