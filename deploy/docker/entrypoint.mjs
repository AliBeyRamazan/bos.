import fs from 'node:fs';
import { spawn } from 'node:child_process';

const secret = (name) => fs.readFileSync(`/run/secrets/${name}`, 'utf8').trim();
process.env.PGPASSWORD = secret('app_database_password');
process.env.JWT_SECRET = secret('jwt_secret');
if (fs.existsSync('/run/secrets/initial_admin_password')) process.env.NEW_ADMIN_PASSWORD = secret('initial_admin_password');
if (process.env.RESTORE_CHECK_DATABASE) {
  process.env.RESTORE_CHECK_DATABASE_URL = `postgres://${encodeURIComponent(process.env.PGUSER)}:${encodeURIComponent(process.env.PGPASSWORD)}@${process.env.PGHOST}:${process.env.PGPORT}/${process.env.RESTORE_CHECK_DATABASE}`;
}
const child = spawn(process.execPath, process.argv.slice(2), { env: process.env, stdio: 'inherit' });
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal));
child.on('error', (error) => { console.error(error.message); process.exitCode = 1; });
child.on('exit', (code, signal) => { process.exitCode = code ?? (signal === 'SIGTERM' ? 0 : 1); });
