// Reproducible local/academy deployment. Credentials are generated once outside the repository.
// A normal down keeps the database volume. This command never removes persistent volumes.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const command = process.argv[2];
const option = (name) => { const at = process.argv.indexOf(`--${name}`); return at < 0 ? undefined : process.argv[at + 1]; };
const state = path.resolve(option('state-dir') || process.env.JOURNAL_STATE_DIR || path.join(os.homedir(), '.local/share/elektron-jurnal'));
const envFile = path.join(state, 'deployment.env');
const composeFile = path.join(root, 'deploy/docker/compose.yaml');
const run = (bin, args, extra = {}) => {
  const result = spawnSync(bin, args, { cwd: root, stdio: 'inherit', ...extra });
  if (result.error || result.status !== 0) throw new Error(`${bin} failed (${result.status ?? result.error?.message})`);
};
const compose = (...args) => run('docker', ['compose', '--env-file', envFile, '-f', composeFile, ...args]);
const safeValue = (value) => {
  if (/[\r\n\0]/.test(value)) throw new Error('Configuration values must be on one line');
  return '"' + value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\$/g, '$$$$') + '"';
};

try {
  if (command === 'init') {
    if (fs.existsSync(envFile)) {
      console.log(`Existing configuration kept: ${envFile}`);
      process.exit(0);
    }
    fs.mkdirSync(state, { recursive: true, mode: 0o700 });
    fs.chmodSync(state, 0o700);
    for (const folder of ['secrets', 'tls', 'backups']) fs.mkdirSync(path.join(state, folder), { mode: 0o700 });
    for (const name of ['db-admin-password', 'app-database-password', 'jwt-secret', 'initial-admin-password']) {
      // The enclosing directory is 0700. Database init runs as a different UID inside its container
      // and needs to read its individually mounted secret; unrelated host users cannot traverse it.
      fs.writeFileSync(path.join(state, 'secrets', name), randomBytes(name === 'jwt-secret' ? 48 : 24).toString('hex') + '\n', { flag: 'wx', mode: 0o644 });
    }
    const copy = path.resolve(option('backup-copy') || process.env.JOURNAL_BACKUP_COPY_DIR || path.join(state, 'backup-copy'));
    fs.mkdirSync(copy, { recursive: true, mode: 0o700 });
    const certificate = path.join(state, 'tls/certificate.pem');
    const key = path.join(state, 'tls/private-key.pem');
    if (option('cert') || option('key')) {
      if (!option('cert') || !option('key')) throw new Error('Provide both --cert and --key');
      fs.copyFileSync(path.resolve(option('cert')), certificate);
      fs.copyFileSync(path.resolve(option('key')), key);
    } else {
      run('openssl', ['req', '-x509', '-newkey', 'rsa:3072', '-sha256', '-nodes', '-days', '365', '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost,IP:127.0.0.1', '-keyout', key, '-out', certificate], { stdio: 'ignore' });
    }
    fs.chmodSync(key, 0o600);
    const project = option('project') || 'elektron-jurnal';
    if (!/^[a-z0-9][a-z0-9_-]{0,62}$/.test(project)) throw new Error('Invalid Compose project name');
    const port = Number(option('port') || 5544);
    if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('HTTPS port must be between 1024 and 65535');
    const variables = {
      JOURNAL_PROJECT: project, JOURNAL_STATE_DIR: state, JOURNAL_BACKUP_COPY_DIR: copy,
      JOURNAL_BIND: '127.0.0.1', JOURNAL_HTTPS_PORT: String(port),
      JOURNAL_ADMIN_LOGIN: 'AZ90000', JOURNAL_ADMIN_NAME: 'Texniki', JOURNAL_ADMIN_SURNAME: 'Administrator',
      RUN_UID: String(process.getuid?.() || 1000), RUN_GID: String(process.getgid?.() || 1000),
    };
    fs.writeFileSync(envFile, Object.entries(variables).map(([name, value]) => `${name}=${safeValue(value)}`).join('\n') + '\n', { mode: 0o600, flag: 'wx' });
    const independent = fs.statSync(path.join(state, 'backups')).dev !== fs.statSync(copy).dev;
    fs.writeFileSync(path.join(state, 'credentials.txt'), `URL: https://localhost:${port}\nLogin: AZ90000\nPassword: ${fs.readFileSync(path.join(state, 'secrets/initial-admin-password'), 'utf8').trim()}\n\nThis password is used only for the first administrator. Existing accounts are never reset.\nCertificate: ${certificate}\nBackup copy: ${copy}\nSeparate filesystem: ${independent}\n`, { mode: 0o600 });
    console.log(`Configuration: ${envFile}\nCredentials: ${path.join(state, 'credentials.txt')}\nHTTPS: https://localhost:${port}\nSeparate backup filesystem: ${independent}`);
    if (!independent) console.log('The backup copy is on the same filesystem. Set --backup-copy to an independent mounted disk for real operation.');
  } else {
    if (!fs.existsSync(envFile)) throw new Error('Run npm run deploy:init first');
    compose('config', '--quiet');
    if (command === 'up') {
      // A successful npm audit cannot detect old OS packages cached in a base image.
      // Stay on PostgreSQL 18 while refreshing its maintenance release and the build/runtime bases.
      if (!process.argv.includes('--no-build')) {
        compose('build', '--pull', 'db', 'app', 'web');
      }
      compose('up', '-d', '--wait', 'db');
      compose('run', '--rm', '--no-deps', 'setup-admin');
      compose('up', '-d', '--wait', '--wait-timeout', '180', 'app', 'web', 'ops');
      console.log(`Deployment ready. Credentials and local certificate: ${state}`);
    } else if (command === 'status') {
      compose('ps');
      const file = path.join(state, 'backups/operations.json');
      if (fs.existsSync(file)) console.log(fs.readFileSync(file, 'utf8'));
    } else if (command === 'backup' || command === 'verify') {
      compose('exec', '-T', 'ops', 'node', 'operations/entrypoint.mjs', 'operations/operations.mjs', `--${command}`);
    } else if (command === 'check') {
      compose('exec', '-T', 'ops', 'node', 'operations/entrypoint.mjs', 'operations/operations.mjs', '--once');
    } else if (command === 'down') compose('down');
    else throw new Error('Commands: init, up, status, check, backup, verify, down');
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
