// Unified dev launcher for `npm run dev`:
// - When VITE_USE_MOCK_API=false (real backend mode), frees frontend + backend ports, starts the
//   backend and waits for /api/health before launching Vite so the login page never runs against a dead backend.
// - Otherwise (demo mode), frees only the frontend port and runs Vite in-browser demo mode.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadEnv } from 'vite';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const extraArgs = process.argv.slice(2);
const env = loadEnv('development', projectRoot, '');
const useMockApi = env.VITE_USE_MOCK_API === 'true' || env.VITE_USE_MOCK_API !== 'false';

function resolvePortArg(args, fallback) {
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--port' && args[i + 1]) {
      const parsed = Number(args[i + 1]);
      if (Number.isInteger(parsed) && parsed > 0) return parsed;
    }
    if (arg.startsWith('--port=')) {
      const parsed = Number(arg.slice('--port='.length));
      if (Number.isInteger(parsed) && parsed > 0) return parsed;
    }
  }
  return fallback;
}

const frontendPort = resolvePortArg(extraArgs, 5174);
const parsedBackendPort = Number(env.PORT);
const backendPort = Number.isInteger(parsedBackendPort) && parsedBackendPort > 0 ? parsedBackendPort : 5000;
const portsToFree = useMockApi ? [frontendPort] : [frontendPort, backendPort];

const freePortsResult = spawnSync(
  process.execPath,
  [path.join(projectRoot, 'scripts', 'free-ports.mjs'), ...portsToFree.map(String)],
  { cwd: projectRoot, stdio: 'inherit' }
);
if (freePortsResult.error) {
  console.error(freePortsResult.error.message);
  process.exit(1);
}
if (freePortsResult.status !== 0) {
  process.exit(freePortsResult.status ?? 1);
}

const viteBin = path.join(projectRoot, 'node_modules', 'vite', 'bin', 'vite.js');

if (useMockApi) {
  const child = spawn(process.execPath, [viteBin, ...extraArgs], {
    cwd: projectRoot,
    stdio: 'inherit',
  });
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.on(signal, () => child.kill(signal));
  }
  child.on('error', (error) => {
    console.error(error.message);
    process.exit(1);
  });
  child.on('exit', (code) => process.exit(code ?? 0));
} else {
  const tsxBin = path.join(projectRoot, 'backend', 'node_modules', 'tsx', 'dist', 'cli.mjs');
  if (!existsSync(tsxBin)) {
    console.error('Backend dependencies are missing. Run: npm install --prefix backend');
    process.exit(1);
  }

  const rawHost = (env.HOST || '').trim();
  const backendHost = !rawHost || rawHost === '0.0.0.0' ? '127.0.0.1' : rawHost === '::' ? '[::1]' : rawHost;
  const backendHealthUrl = `http://${backendHost}:${backendPort}/api/health`;
  const isWindows = process.platform === 'win32';
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  const killTree = (child) => {
    if (!child || !child.pid || child.exitCode !== null) return;
    if (isWindows) {
      spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
      return;
    }
    try {
      child.kill('SIGTERM');
    } catch {
      // already exited
    }
  };

  const pipePrefixed = (stream, target, prefix, onLine) => {
    let buffer = '';
    stream.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() || '';
      for (const line of lines) {
        target.write(`${prefix} ${line}\n`);
        onLine?.(line);
      }
    });
    stream.on('end', () => {
      if (buffer) {
        target.write(`${prefix} ${buffer}\n`);
        onLine?.(buffer);
        buffer = '';
      }
    });
  };

  let shuttingDown = false;
  let backendReady = false;
  let backendStartupError = '';
  let backendNetworkError = false;
  let frontendChild = null;

  const backendChild = spawn(process.execPath, [tsxBin, 'watch', 'src/server.ts'], {
    cwd: path.join(projectRoot, 'backend'),
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  const shutdown = (code = 0) => {
    if (shuttingDown) return;
    shuttingDown = true;
    killTree(frontendChild);
    killTree(backendChild);
    process.exit(code);
  };

  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.on(signal, () => shutdown(0));
  }

  pipePrefixed(backendChild.stdout, process.stdout, '[BACKEND]');
  pipePrefixed(backendChild.stderr, process.stderr, '[BACKEND]', (line) => {
    if (!backendReady && /ECONNRESET|timeout expired|ETIMEDOUT/i.test(line)) {
      backendNetworkError = true;
    }
    if (!backendReady && !backendStartupError && /Failed to initialize database:|Another backend already holds|Missing required env:/i.test(line)) {
      backendStartupError = line;
    }
  });

  backendChild.on('error', (error) => {
    console.error(`[dev] Failed to launch backend: ${error.message}`);
    shutdown(1);
  });
  backendChild.on('exit', (code) => {
    if (!shuttingDown) shutdown(code ?? 1);
  });

  console.log(`[dev] Backend işə salınır (${backendHealthUrl})...`);

  const startedAt = Date.now();
  const deadline = startedAt + 300_000;
  let lastProgressLog = startedAt;
  while (!backendReady && !shuttingDown && Date.now() < deadline) {
    if (backendStartupError) {
      await sleep(600);
      console.error(`[dev] Backend verilənlər bazasına qoşula bilmədiyi üçün frontend (${frontendPort}) açılmadı.`);
      if (backendNetworkError) {
        console.error('[dev] QEYD: TCP 5432 açıq olsa da, cari şəbəkə/firewall Neon PostgreSQL bağlantısını kəsir (ECONNRESET/timeout).');
        console.error('[dev] Mobil hotspot / başqa şəbəkə / VPN ilə yoxlayın və ya demo rejimi üçün .env-də VITE_USE_MOCK_API=true seçin.');
      }
      console.error('[dev] Yuxarıdakı xətanı yoxlayıb yenidən "npm run dev" yazın.');
      shutdown(1);
    }
    try {
      const response = await fetch(backendHealthUrl, { signal: AbortSignal.timeout(2000) });
      if (response.ok) {
        backendReady = true;
        break;
      }
    } catch {
      // Backend is still starting or loading records from Neon PostgreSQL.
    }
    if (Date.now() - lastProgressLog >= 15_000) {
      const elapsedSec = Math.round((Date.now() - startedAt) / 1000);
      console.log(`[dev] Backend hələ də verilənlər bazasını yükləyir (${elapsedSec}s)...`);
      lastProgressLog = Date.now();
    }
    await sleep(400);
  }

  if (!backendReady && !shuttingDown) {
    console.error(`[dev] Backend ${backendHealthUrl} ünvanında vaxtında cavab vermədi.`);
    shutdown(1);
  }

  if (!shuttingDown) {
    console.log(`[dev] Backend hazırdır! Frontend (http://localhost:${frontendPort}) işə salınır...`);
    frontendChild = spawn(process.execPath, [viteBin, ...extraArgs], {
      cwd: projectRoot,
      stdio: ['inherit', 'pipe', 'pipe'],
    });
    pipePrefixed(frontendChild.stdout, process.stdout, '[FRONTEND]');
    pipePrefixed(frontendChild.stderr, process.stderr, '[FRONTEND]');
    frontendChild.on('error', (error) => {
      console.error(`[dev] Failed to launch frontend: ${error.message}`);
      shutdown(1);
    });
    frontendChild.on('exit', (code) => {
      if (!shuttingDown) shutdown(code ?? 0);
    });
  }
}
