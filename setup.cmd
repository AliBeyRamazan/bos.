@echo off
setlocal
cd /d "%~dp0"

echo.
echo === Elektron Jurnal - Avtomatik Qurasdirma ===

rem 1. Node.js yoxlamasi ve avtomatik qurasdirma
where node >nul 2>&1
if errorlevel 1 (
  if exist "C:\Program Files\nodejs\node.exe" (
    set "PATH=C:\Program Files\nodejs;%PATH%"
  )
)

where node >nul 2>&1
if errorlevel 1 (
  echo [1/4] Node.js tapilmadi. winget ile Node.js LTS qurasdirilir...
  where winget >nul 2>&1
  if errorlevel 1 (
    echo XETA: winget tapilmadi. Node.js LTS (v20+^) yukleyin: https://nodejs.org/
    exit /b 1
  )
  winget install -e --id OpenJS.NodeJS.LTS --accept-package-agreements --accept-source-agreements
  if errorlevel 1 (
    echo XETA: Node.js qurasdirilarken problem yarandi.
    exit /b 1
  )
  if exist "C:\Program Files\nodejs\node.exe" (
    set "PATH=C:\Program Files\nodejs;%PATH%"
  )
)

where node >nul 2>&1
if errorlevel 1 (
  echo Node.js qurasdirildi, amma PATH yenilenmedi. VS Code terminalini baglayib yeniden acin ve .\setup.cmd emrini tekrar isledin.
  exit /b 1
)

for /f "delims=" %%v in ('node -v') do set "NODE_VER=%%v"
echo [1/4] Node.js hazirdir: %NODE_VER%

rem 2. Frontend paketleri (npm.cmd istifade olunur ki PowerShell AllSigned bloklamasin)
echo [2/4] Frontend paketleri yuklenir (npm.cmd install)...
call npm.cmd install
if errorlevel 1 (
  echo XETA: Frontend npm install ugursuz oldu.
  exit /b 1
)

rem 3. Backend paketleri
echo [3/4] Backend paketleri yuklenir (npm.cmd install --prefix backend)...
call npm.cmd install --prefix backend
if errorlevel 1 (
  echo XETA: Backend npm install ugursuz oldu.
  exit /b 1
)

rem 4. .env hazirlanmasi ve Neon / Local secimi (tek fayl daxilinde, elave fayl teleb etmir)
node --input-type=commonjs -e "const fs=require('fs'),s=fs.readFileSync(process.argv[process.argv.length-1],'utf8').split(':::'+'SETUP_ENV_JS'+':::').pop();new Function('require','projectRoot',s)(require,process.cwd());" "%~f0"
if errorlevel 1 (
  echo XETA: .env konfiqurasiyasi yaradila bilmedi.
  exit /b 1
)

echo.
echo === Qurasdirma tamamlandi! ===
echo Indi layiheni ise salmaq ucun yazin:
echo   npm.cmd run dev
echo (Command Prompt terminalinda adi "npm run dev" de isleyir.)
echo Brauzerde acin: http://localhost:5174
echo.
endlocal
exit /b 0

:::SETUP_ENV_JS:::
(async () => {
  const crypto = require('node:crypto');
  const fs = require('node:fs');
  const path = require('node:path');
  const readline = require('node:readline/promises');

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
    const pattern = new RegExp(`^${escapedKey}=[^\\r\\n]*`, 'm');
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
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
