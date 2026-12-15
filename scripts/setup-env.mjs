import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import { fileURLToPath } from 'node:url';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const envPath = path.join(projectRoot, '.env');
const examplePath = path.join(projectRoot, '.env.example');

const NEON_DATABASE_URL =
  'postgresql://neondb_owner:npg_2TNcJQquO9bj@ep-dawn-haze-bhem4fgf.c-10.eu-central-1.aws.neon.tech/neondb?sslmode=require&channel_binding=require';

const DEFAULT_ENV_TEMPLATE = [
  'JWT_SECRET=',
  'HOST=127.0.0.1',
  'PORT=5000',
  'TRUST_PROXY=loopback',
  'BACKEND_INSTANCE_COUNT=1',
  'DATABASE_URL=',
  '',
  'BACKUP_DIR=',
  '',
  'VITE_USE_MOCK_API=false',
  '',
].join('\r\n');

function setEnvValue(content, key, value) {
  const escapedKey = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(`^${escapedKey}=.*$`, 'm');
  const line = `${key}=${value}`;
  if (pattern.test(content)) {
    return content.replace(pattern, () => line);
  }
  const trimmed = content.replace(/[\r\n]+$/, '');
  return `${trimmed}\r\n${line}\r\n`;
}

function generateJwtSecret() {
  return crypto.randomBytes(48).toString('hex');
}

async function configureDatabaseChoice(rl, content) {
  console.log('');
  console.log('Hansi verilenler bazasina qosulmaq isteyirsiniz?');
  console.log('  [1] Neon   - Avtomatik Neon bulud PostgreSQL bazasi (standart)');
  console.log('  [2] Local  - Lokal PostgreSQL ve ya lokal Demo rejimi');
  const choice = (await rl.question('Seciminiz [1/2] (Enter = 1 - Neon): ')).trim().toLowerCase();

  if (choice === '2' || choice === 'local') {
    const localUrl = (
      await rl.question('Lokal PostgreSQL DATABASE_URL daxil edin (lokal Demo rejimi ucun bos buraxib Enter basin): ')
    ).trim();
    if (localUrl) {
      let next = setEnvValue(content, 'DATABASE_URL', localUrl);
      next = setEnvValue(next, 'VITE_USE_MOCK_API', 'false');
      console.log('Secilen baza: Local PostgreSQL (VITE_USE_MOCK_API=false).');
      return next;
    }
    let next = setEnvValue(content, 'DATABASE_URL', '');
    next = setEnvValue(next, 'VITE_USE_MOCK_API', 'true');
    console.log('Secilen baza: Local Demo rejimi (VITE_USE_MOCK_API=true, xarici baza teleb olunmur).');
    return next;
  }

  let next = setEnvValue(content, 'DATABASE_URL', NEON_DATABASE_URL);
  next = setEnvValue(next, 'VITE_USE_MOCK_API', 'false');
  console.log('Secilen baza: Neon PostgreSQL (DATABASE_URL avtomatik yazildi, VITE_USE_MOCK_API=false).');
  return next;
}

const rl = readline.createInterface({ input: process.stdin, output: process.stdout });

try {
  if (!fs.existsSync(envPath)) {
    console.log('[4/4] .env fayli yaradilir...');
    let content = fs.existsSync(examplePath) ? fs.readFileSync(examplePath, 'utf8') : DEFAULT_ENV_TEMPLATE;
    content = setEnvValue(content, 'JWT_SECRET', generateJwtSecret());
    content = await configureDatabaseChoice(rl, content);
    fs.writeFileSync(envPath, content, 'utf8');
  } else {
    console.log('[4/4] Movcud .env fayli tapildi.');
    let content = fs.readFileSync(envPath, 'utf8');
    let updated = false;
    if (/^JWT_SECRET=(|replace-with-at-least-32-random-bytes)\s*$/m.test(content)) {
      content = setEnvValue(content, 'JWT_SECRET', generateJwtSecret());
      updated = true;
      console.log('JWT_SECRET avtomatik tehlukesiz acarla yenilendi.');
    }
    const answer = (
      await rl.question('Verilenler bazasi secimini (Neon / Local) deyismek isteyirsiniz? [y/N]: ')
    )
      .trim()
      .toLowerCase();
    if (answer === 'y' || answer === 'yes' || answer === 'b' || answer === 'beli') {
      content = await configureDatabaseChoice(rl, content);
      updated = true;
    }
    if (updated) {
      fs.writeFileSync(envPath, content, 'utf8');
    }
  }
} finally {
  rl.close();
}
