import pg from 'pg';
import { spawnSync } from 'node:child_process';
const client = new pg.Client();
let exists = false;
await client.connect();
try {
  const table = await client.query("SELECT to_regclass('public.app_state') AS name");
  if (table.rows[0].name) {
    const result = await client.query("SELECT state_json FROM app_state WHERE state_key='journal'");
    const state = JSON.parse(result.rows[0]?.state_json || '{}');
    exists = Object.values(state.teachers || {}).some((account) => account.isAdmin && account.isActive !== false);
  }
} finally { await client.end(); }
if (exists) console.log('An active administrator already exists; no accounts changed.');
else {
  const result = spawnSync(process.execPath, ['dist/database/createAdmin.js', ...process.argv.slice(2)], { stdio: 'inherit', env: process.env });
  process.exitCode = result.status ?? 1;
}
