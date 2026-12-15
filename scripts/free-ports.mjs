// Frees this project's dev ports before `npm run dev`.
// A leftover process from THIS project (e.g. a dev server whose terminal was
// closed) is killed. A process from another project is left alone and reported,
// so the developer knows which app is sitting on the port.
//
// Usage: node scripts/free-ports.mjs 5173 5003
//        node scripts/free-ports.mjs --warn-only 4000   (do not fail on another app's port)
import { execFileSync } from 'node:child_process';
import { readFileSync, readlinkSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const warnOnly = process.argv.includes('--warn-only');
const ports = process.argv.slice(2).filter((arg) => !arg.startsWith('--')).map(Number).filter((p) => Number.isInteger(p) && p > 0);
const isWindows = process.platform === 'win32';

const run = (cmd, args) => {
  try {
    return execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  } catch (error) {
    return error.stdout || '';
  }
};

function listeningPids(port) {
  if (isWindows) {
    const out = run('powershell', ['-NoProfile', '-Command',
      `Get-NetTCPConnection -State Listen -LocalPort ${port} -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess | Where-Object { $_ -gt 0 }`]);
    return [...new Set(out.split(/\s+/).filter(Boolean).map(Number).filter((n) => Number.isInteger(n) && n > 0))];
  }
  const out = run('lsof', ['-nP', '-t', `-iTCP:${port}`, '-sTCP:LISTEN']);
  return [...new Set(out.split(/\s+/).filter(Boolean).map(Number).filter((n) => Number.isInteger(n) && n > 0))];
}

const windowsProcessCache = new Map();

function inspectWindowsProcess(pid) {
  if (windowsProcessCache.has(pid)) return windowsProcessCache.get(pid);
  const psScript = [
    `$p = Get-Process -Id ${pid} -ErrorAction SilentlyContinue`,
    `$c = Get-CimInstance Win32_Process -Filter 'ProcessId=${pid}' -ErrorAction SilentlyContinue`,
    `if (-not $p -and -not $c) {`,
    `  '{"exists":false}'`,
    `} else {`,
    `  $exe = if ($c -and $c.ExecutablePath) { $c.ExecutablePath } elseif ($p -and $p.Path) { $p.Path } else { '' }`,
    `  [pscustomobject]@{`,
    `    exists = $true`,
    `    parentPid = if ($c -and $c.ParentProcessId) { [int]$c.ParentProcessId } else { 0 }`,
    `    name = if ($p -and $p.ProcessName) { [string]$p.ProcessName } elseif ($c -and $c.Name) { [string]$c.Name } else { '' }`,
    `    commandLine = if ($c -and $c.CommandLine) { [string]$c.CommandLine } else { '' }`,
    `    executablePath = [string]$exe`,
    `  } | ConvertTo-Json -Compress`,
    `}`,
  ].join('\n');
  const encoded = Buffer.from(psScript, 'utf16le').toString('base64');
  const raw = run('powershell', ['-NoProfile', '-EncodedCommand', encoded]).trim();
  let info = { exists: true, parentPid: 0, name: '', commandLine: '', executablePath: '' };
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      info = {
        exists: Boolean(parsed?.exists),
        parentPid: Number(parsed?.parentPid) || 0,
        name: String(parsed?.name || '').trim(),
        commandLine: String(parsed?.commandLine || '').trim(),
        executablePath: String(parsed?.executablePath || '').trim(),
      };
    } catch {
      // Fall back to keeping the unknown marker if PowerShell output was malformed.
    }
  }
  windowsProcessCache.set(pid, info);
  return info;
}

// Where the process lives: its working directory (Unix) or command line/path (Windows).
function processLocation(pid) {
  if (isWindows) {
    const info = inspectWindowsProcess(pid);
    return [info.commandLine, info.executablePath].filter(Boolean).join(' ');
  }
  try {
    return readlinkSync(`/proc/${pid}/cwd`);
  } catch {
    const out = run('lsof', ['-a', '-p', String(pid), '-d', 'cwd', '-Fn']);
    return (out.split('\n').find((line) => line.startsWith('n')) || '').slice(1);
  }
}

function processLabel(pid, location) {
  if (location) return location;
  if (isWindows) return inspectWindowsProcess(pid).name || 'unknown location';
  return 'unknown location';
}

const belongsToProject = (location) => {
  if (!location) return false;
  const normalize = (value) => (isWindows ? value.toLowerCase().replace(/\//g, '\\') : value);
  const root = normalize(projectRoot);
  const loc = normalize(location);
  return loc === root || loc.startsWith(root + path.sep) || (isWindows && loc.includes(root));
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function kill(pid, _force) {
  if (isWindows) {
    run('taskkill', ['/pid', String(pid), '/T', '/F']);
    return;
  }
  try {
    process.kill(pid, _force ? 'SIGKILL' : 'SIGTERM');
  } catch {
    // already gone
  }
}

const parentPid = (pid) => {
  if (isWindows) {
    return inspectWindowsProcess(pid).parentPid;
  }
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
    return Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[1]);
  } catch {
    return 0;
  }
};

// Our own ancestors (npm, the shell) must never be killed.
const ownAncestors = new Set();
for (let pid = process.pid, depth = 0; pid > 1 && depth < 16 && !ownAncestors.has(pid); pid = parentPid(pid), depth += 1) {
  ownAncestors.add(pid);
}

// Watchers like `tsx watch` or `concurrently` keep a parent process alive; stop it too
// when it is part of the same stale run.
function staleParent(pid) {
  const ppid = parentPid(pid);
  if (ppid <= 1 || ownAncestors.has(ppid)) return 0;
  return belongsToProject(processLocation(ppid)) ? ppid : 0;
}

let blocked = false;

for (const port of ports) {
  for (const pid of listeningPids(port)) {
    if (isWindows && !inspectWindowsProcess(pid).exists) continue;
    const location = processLocation(pid);
    if (!belongsToProject(location)) {
      console.error(`[free-ports] Port ${port} is used by another app (PID ${pid}, ${processLabel(pid, location)}).${warnOnly ? '' : ' Stop it first.'}`);
      blocked = true;
      continue;
    }
    console.log(`[free-ports] Stopping leftover process of this project on port ${port} (PID ${pid}).`);
    const ppid = staleParent(pid);
    if (ppid) kill(ppid, false);
    kill(pid, false);
    for (let i = 0; i < 20 && listeningPids(port).includes(pid); i += 1) await sleep(100);
    if (listeningPids(port).includes(pid)) kill(pid, true);
  }
}

if (blocked && !warnOnly) process.exit(1);
