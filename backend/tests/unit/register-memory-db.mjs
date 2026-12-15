// Loaded with `node --import` before the tests: in-memory database, test secrets, no rate limits.
import { register } from 'node:module';

process.env.JWT_SECRET ||= 'api-test-secret-0123456789abcdef0123456789abcdef';
process.env.API_RATE_LIMIT_MAX ||= '100000';
// Tests change the state directly between requests; remembered reports would hide that.
process.env.REPORT_CACHE ||= 'off';
// Every write is checked against a full scan: a grade or attendance record changed in place without
// touchRecord() fails the test (see database/memory.ts).
process.env.JOURNAL_STRICT_TRACKING ||= '1';
// Tests use an in-memory database; an address that answers nothing in case a pool call leaks.
process.env.DATABASE_URL ||= 'postgres://journal-tests@127.0.0.1:9/journal-tests';

register('./memory-db-hooks.mjs', import.meta.url);
