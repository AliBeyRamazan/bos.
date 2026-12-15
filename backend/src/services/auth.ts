import { Request, Response } from 'express';
import { checkPassword, hashPassword } from '../utils/passwords.js';
import { passwordProblem } from '../utils/passwordPolicy.js';
import { getDatabase, updateDatabase } from '../database/init.js';
import { sanitizeCategoryRecord } from '../security/dataClassification.js';
import {
  accountRights,
  isSystemAdmin,
  maintenanceNoticeFor,
  resolveCanonicalRole,
  resolveDepartmentScope,
  resolveRoleTokenId,
} from '../security/accessControl.js';
import { sessionStore, type IssuedSession } from '../security/sessionStore.js';
import { LoginRequest, LoginResponse } from '../models/index.js';
import { recordSuspicious } from '../utils/suspicious.js';
import { recordSecurityEvent } from './auditLog.js';
import { noteSignInLater } from './accountActivity.js';
import { academySettings } from './academySettings.js';

// Login throttling. Failures are counted per (client IP, username) pair, so somebody guessing
// passwords from one machine is stopped without locking the real user (or an admin) out from theirs,
// which the old account-wide lock allowed anyone to do. Unknown and existing usernames get exactly
// the same answers and timing, so the login form no longer tells which usernames exist.
const PAIR_FAILURE_LIMIT = 5;
const FAILURE_WINDOW_MS = 15 * 60 * 1000;
const PAIR_BLOCK_MS = 15 * 60 * 1000;
// Many failures for one username, from whatever addresses, space its logins out instead of locking
// it: after ACCOUNT_FREE_FAILURES the next attempt must wait 1, 2, 4, 8 s and then 10 s at most. A
// request that comes too early is answered at once (429 + Retry-After): nothing sleeps in a handler,
// and such a request is not counted as a failure, so the wait never grows past the cap. An address
// that signed in to the account in the last TRUSTED_ADDRESS_MS is not held by this gate (it is still
// held by its own pair limit), so somebody spamming a colleague's username cannot keep the colleague
// out from the colleague's usual computer. Nothing here locks an account for good.
const ACCOUNT_FREE_FAILURES = 10;
const ACCOUNT_MAX_DELAY_MS = 10 * 1000;
const TRUSTED_ADDRESS_MS = 30 * 24 * 60 * 60 * 1000;
const TRUSTED_ADDRESSES_PER_ACCOUNT = 20;
// A second note to the leadership when the failures of one window reach this (the first is the campaign signal).
// Held at the 10 s cap an address-spreading attacker cannot make more than about ninety attempts per window.
const ACCOUNT_ESCALATION = 50;
// Failures of one account from this many addresses are a guessing campaign, not a forgotten password:
// the leadership's log says so (nothing is blocked: a lock anyone can trigger would stop the school).
const CAMPAIGN_FAILURES = 10;
const CAMPAIGN_ADDRESSES = 3;
const INVALID_CREDENTIALS = 'İstifadəçi adı və ya şifrə yanlışdır';
// bcrypt hash of a random string: unknown usernames are checked against it so they take as long as real ones.
const DUMMY_PASSWORD_HASH = '$2a$10$CwTycUXWue0Thq9StjUM0uJ8.UYnQ4E8Pc1n0iC1oOgaxk8rG4lO6';

// ips: the addresses the failures of an account came from (accounts only); alerted: the leadership
// was told about this window already.
type FailureCounter = { count: number; firstAt: number; blockedUntil: number; ips?: Set<string>; alerted?: boolean; escalated?: boolean; nextAllowedAt?: number };
const pairFailures = new Map<string, FailureCounter>();
const accountFailures = new Map<string, FailureCounter>();
// userId -> address -> when it last signed in with the right password (memory only: after a restart
// the gate is simply the same for everybody until the next sign-in).
const trustedAddresses = new Map<string, Map<string, number>>();

function accountDelayMs(failures: number) {
  if (failures < ACCOUNT_FREE_FAILURES) return 0;
  return Math.min(ACCOUNT_MAX_DELAY_MS, 1000 * 2 ** (failures - ACCOUNT_FREE_FAILURES));
}

function isTrustedAddress(userId: string, ip: string, now: number) {
  const seen = trustedAddresses.get(userId)?.get(ip);
  return seen !== undefined && now - seen < TRUSTED_ADDRESS_MS;
}

function trustAddress(userId: string, ip: string, now: number) {
  const known = trustedAddresses.get(userId) || new Map<string, number>();
  known.delete(ip);
  known.set(ip, now);
  while (known.size > TRUSTED_ADDRESSES_PER_ACCOUNT) known.delete(known.keys().next().value as string);
  trustedAddresses.set(userId, known);
}

function counterFor(map: Map<string, FailureCounter>, key: string, now: number) {
  const current = map.get(key);
  if (!current || (now - current.firstAt > FAILURE_WINDOW_MS && current.blockedUntil <= now)) {
    const fresh: FailureCounter = { count: 0, firstAt: now, blockedUntil: 0 };
    map.set(key, fresh);
    return fresh;
  }
  return current;
}

function pruneCounters(now: number) {
  if (pairFailures.size + accountFailures.size < 5000) return;
  for (const map of [pairFailures, accountFailures]) {
    for (const [key, value] of map) {
      if (now - value.firstAt > FAILURE_WINDOW_MS && value.blockedUntil <= now) map.delete(key);
    }
  }
}

export function clientAddress(req: Request) {
  return String(req.ip || req.socket?.remoteAddress || 'unknown');
}

// For tests: forget every counted failure.
export function resetLoginThrottle() {
  pairFailures.clear();
  accountFailures.clear();
  trustedAddresses.clear();
}

export function serializeAccountProfile(
  db: ReturnType<typeof getDatabase>,
  teacher: Record<string, unknown>,
  sessionMeta?: Pick<IssuedSession, 'roleTokenId' | 'canonicalRole' | 'departmentId' | 'scope'>
) {
  const sanitized = sanitizeCategoryRecord('ACCOUNTS', teacher);
  const derived = sessionMeta ?? {
    roleTokenId: resolveRoleTokenId(db, teacher) || 'RT_TEACHER',
    canonicalRole: resolveCanonicalRole(db, teacher) || 'teacher',
    ...resolveDepartmentScope(db, teacher),
  };
  return {
    ...sanitized,
    roleTokenId: derived.roleTokenId,
    canonicalRole: derived.canonicalRole,
    departmentId: derived.departmentId,
    scope: derived.scope,
    systemAdmin: isSystemAdmin(db, teacher),
    rights: accountRights(db, teacher),
  };
}

function formatAuthResponse(teacher: Record<string, unknown>, issued: IssuedSession): LoginResponse {
  const db = getDatabase();
  return {
    token: issued.token,
    // Whether the technical panel is theirs and the sections they may open and change (security/accessControl.ts).
    teacher: serializeAccountProfile(db, teacher, issued) as unknown as LoginResponse['teacher'],
    session: issued.summary,
  };
}

export async function buildAuthResponse(teacher: any, clientIp: string | null = null): Promise<LoginResponse> {
  const issued = await sessionStore.issue(teacher, { clientIp });
  return formatAuthResponse(teacher, issued);
}

export async function login(req: Request, res: Response) {
  try {
    const { userNumber, password } = req.body as LoginRequest;

    // A password is any non-empty text (spaces too): the password rule is the leadership's.
    if (!userNumber || typeof password !== 'string' || !userNumber.trim() || !password) {
      return res.status(400).json({ error: 'Zəhmət olmasa, bütün xanaları doldurun' });
    }

    const now = Date.now();
    pruneCounters(now);
    const username = userNumber.trim();
    const usernameKey = username.toLowerCase();
    const ip = clientAddress(req);
    const pair = counterFor(pairFailures, `${ip}|${usernameKey}`, now);

    if (pair.blockedUntil > now) {
      const remainingMinutes = Math.ceil((pair.blockedUntil - now) / 60000);
      recordSuspicious('login_throttled', { ip });
      return res.status(429).json({
        error: `Çox sayda uğursuz cəhd. ${remainingMinutes} dəqiqədən sonra yenidən cəhd edin.`,
      });
    }

    const account = counterFor(accountFailures, usernameKey, now);
    const db = getDatabase();
    // Logins are passport IDs (AZ00001); letter case does not matter, an exact match wins. The
    // account's internal id is not a login name: it would be a second name with a failure counter
    // of its own, and other users' ids are not secret.
    const accounts = Object.values(db.teachers) as any[];
    const teacher = accounts.find((t: any) => String(t.username || '') === username)
      || accounts.find((t: any) => String(t.username || '').trim().toLowerCase() === usernameKey);

    // The account's gate. Unknown usernames pass through it too, so the answer does not tell whether
    // the account exists; an address that signed in to this account before is not held by it.
    if (account.nextAllowedAt && account.nextAllowedAt > now && !(teacher && isTrustedAddress(teacher.id, ip, now))) {
      const seconds = Math.max(1, Math.ceil((account.nextAllowedAt - now) / 1000));
      recordSuspicious('login_account_paced', { ip });
      res.setHeader('Retry-After', String(seconds));
      return res.status(429).json({ error: `Çox sayda uğursuz cəhd. ${seconds} saniyədən sonra yenidən cəhd edin.` });
    }

    const isPasswordValid = await checkPassword(password, teacher?.password || DUMMY_PASSWORD_HASH);

    if (!teacher || !isPasswordValid) {
      pair.count += 1;
      account.count += 1;
      (account.ips ||= new Set()).add(ip);
      const delay = accountDelayMs(account.count);
      if (delay) account.nextAllowedAt = now + delay;
      if (teacher && !account.alerted && account.count >= CAMPAIGN_FAILURES && account.ips.size >= CAMPAIGN_ADDRESSES) {
        account.alerted = true;
        recordSuspicious('login_campaign', { userId: teacher.id, attempts: account.count, addresses: account.ips.size });
        void recordSecurityEvent('Bir hesaba çox ünvandan uğursuz giriş cəhdləri', `Pasport ID: ${String(teacher.username || '').slice(0, 40)}`, [
          { label: 'Uğursuz cəhd', value: String(account.count) },
          { label: 'Fərqli ünvan', value: String(account.ips.size) },
          { label: 'Pəncərə', value: `${Math.round(FAILURE_WINDOW_MS / 60000)} dəq` },
        ]).catch((error) => console.error('Security event error:', error));
      }
      if (teacher && !account.escalated && account.count >= ACCOUNT_ESCALATION) {
        account.escalated = true;
        void recordSecurityEvent('Hesaba uğursuz giriş cəhdləri davam edir', `Pasport ID: ${String(teacher.username || '').slice(0, 40)}`, [
          { label: 'Uğursuz cəhd', value: String(account.count) },
          { label: 'Fərqli ünvan', value: String(account.ips.size) },
        ]).catch((error) => console.error('Security event error:', error));
      }
      if (pair.count >= PAIR_FAILURE_LIMIT) {
        pair.blockedUntil = now + PAIR_BLOCK_MS;
      }
      console.warn('[auth] login failed', { ip, knownUser: Boolean(teacher), attempts: pair.count });
      recordSuspicious(teacher ? 'login_invalid_password' : 'login_user_not_found', {
        ip,
        userId: teacher?.id,
        attempts: pair.count,
      });
      return res.status(401).json({ error: INVALID_CREDENTIALS });
    }

    pairFailures.delete(`${ip}|${usernameKey}`);
    // The right password: normal mode again for this account, and this address is known to it.
    accountFailures.delete(usernameKey);
    if (teacher.isActive !== false) trustAddress(teacher.id, ip, now);
    // The right password of an account that was deactivated: told so (only someone who knows the
    // password learns it exists), and no token is issued.
    if (teacher.isActive === false) {
      console.warn('[auth] login refused: account deactivated', { userId: teacher.id, ip });
      return res.status(403).json({ error: { message: 'Hesab deaktiv edilib. Rəhbərliklə əlaqə saxlayın.', code: 'account_disabled' } });
    }
    if (teacher.failedLoginAttempts || teacher.lockedUntil) {
      await updateDatabase((draft) => {
        if (draft.teachers[teacher.id]) {
          draft.teachers[teacher.id].failedLoginAttempts = 0;
          draft.teachers[teacher.id].lockedUntil = null;
        }
      });
    }

    // Texniki iş rejimi: the right password, but only technical administrators come in now.
    const maintenance = maintenanceNoticeFor(db, teacher, academySettings().notice);
    if (maintenance) return res.status(503).json({ error: { message: maintenance, code: 'maintenance' } });

    teacher.authVersion = Number(teacher.authVersion || 1);
    const response = await buildAuthResponse(teacher, ip);
    noteSignInLater(teacher.id);

    console.info('[auth] login success', {
      userId: teacher.id,
      ip,
    });
    return res.json(response);
  } catch (error) {
    console.error('Login error:', error);
    return res.status(500).json({ error: 'Sistemə giriş zamanı xəta baş verdi' });
  }
}

export async function logout(req: Request, res: Response) {
  try {
    if (req.teacher) {
      await sessionStore.revoke(
        { id: req.teacher.id, tokenId: req.teacher.tokenId, iat: req.teacher.iat, exp: req.teacher.exp },
        'logout'
      );
    }
    return res.status(204).send();
  } catch (error) {
    console.error('Logout error:', error);
    return res.status(500).json({ error: 'Çıxış zamanı xəta baş verdi' });
  }
}

// POST /auth/session/keepalive: the page tells the server the user is working (it sends this while
// they click and type, not from a background timer). GET /auth/session answers how much time is left.
function sessionStatus(req: Request) {
  const db = getDatabase();
  const teacher = db.teachers?.[req.teacher!.id];
  const snapshot = sessionStore.status({
    id: req.teacher!.id,
    tokenId: req.teacher!.tokenId,
    iat: req.teacher!.iat,
    exp: req.teacher!.exp,
  });
  return {
    idleLimitSeconds: snapshot.idleLimitSeconds,
    // What ends the session first: inactivity, or the absolute limit.
    remainingSeconds: snapshot.remainingSeconds,
    expiresAt: snapshot.expiresAt,
    roleTokenId: snapshot.roleTokenId,
    tokenId: snapshot.tokenId,
    // The sections may have been narrowed or opened meanwhile: the page follows without a new sign-in.
    rights: accountRights(db, teacher),
  };
}

export async function keepSessionAlive(req: Request, res: Response) {
  try {
    if (!req.teacher) return res.status(401).json({ error: 'Giriş icazəsi tələb olunur' });
    await sessionStore.touch({ id: req.teacher.id, tokenId: req.teacher.tokenId, iat: req.teacher.iat });
    return res.json(sessionStatus(req));
  } catch (error) {
    console.error('Keep session alive error:', error);
    return res.status(500).json({ error: 'Sessiya yenilənmədi' });
  }
}

export function getSessionStatus(req: Request, res: Response) {
  if (!req.teacher) return res.status(401).json({ error: 'Giriş icazəsi tələb olunur' });
  return res.json(sessionStatus(req));
}

// POST /api/auth/session/rotate: revokes the current tokenId immediately and issues a fresh
// proprietary session token via SessionStore.
export async function rotateSession(req: Request, res: Response) {
  try {
    if (!req.teacher?.id) return res.status(401).json({ error: 'Giriş icazəsi tələb olunur' });
    const db = getDatabase();
    const teacher = db.teachers[req.teacher.id];
    if (!teacher || teacher.isActive === false) {
      return res.status(401).json({ error: 'Sessiya etibarsızdır' });
    }
    const rotated = await sessionStore.rotate(
      { id: req.teacher.id, tokenId: req.teacher.tokenId, iat: req.teacher.iat, exp: req.teacher.exp },
      teacher,
      { clientIp: clientAddress(req) }
    );
    return res.json(formatAuthResponse(teacher, rotated));
  } catch (error) {
    console.error('Rotate session error:', error);
    return res.status(500).json({ error: 'Sessiya tokeni yenilənmədi' });
  }
}

export function getProfile(req: Request, res: Response) {
  try {
    if (!req.teacher) {
      return res.status(401).json({ error: 'Giriş icazəsi tələb olunur' });
    }

    const db = getDatabase();
    const teacher = db.teachers[req.teacher.id] as any;

    if (!teacher) {
      return res.status(404).json({ error: 'Müəllim tapılmadı' });
    }

    return res.json(serializeAccountProfile(db, teacher));
  } catch (error) {
    console.error('Get profile error:', error);
    return res.status(500).json({ error: 'Profil yüklənərkən xəta baş verdi' });
  }
}

// POST /api/auth/password { currentPassword, newPassword }: the owner changes their own password (the
// one leadership gave them, say). The account's other sessions end; this one goes on with a new token.
export async function changeOwnPassword(req: Request, res: Response) {
  try {
    const id = req.teacher?.id;
    const teacher = id ? (getDatabase().teachers[id] as any) : null;
    if (!id || !teacher) return res.status(401).json({ error: 'Giriş icazəsi tələb olunur' });
    const currentPassword = String(req.body?.currentPassword ?? '');
    const newPassword = req.body?.newPassword;
    if (!(await checkPassword(currentPassword, teacher.password || DUMMY_PASSWORD_HASH))) {
      return res.status(400).json({ error: 'Hazırkı şifrə düz deyil' });
    }
    const problem = passwordProblem(newPassword);
    if (problem) return res.status(400).json({ error: problem });
    if (newPassword === currentPassword) return res.status(400).json({ error: 'Yeni şifrə hazırkı ilə eynidir' });
    const hash = await hashPassword(newPassword);
    await updateDatabase((draft) => {
      const target = draft.teachers[id];
      if (!target) return;
      target.password = hash;
      target.authVersion = Number(target.authVersion || 1) + 1;
      target.updatedAt = new Date().toISOString();
    });
    await sessionStore.revokeUser(id, 'password_changed');
    return res.json(await buildAuthResponse(getDatabase().teachers[id], clientAddress(req)));
  } catch (error) {
    console.error('Change password error:', error);
    return res.status(500).json({ error: 'Şifrə dəyişdirilmədi' });
  }
}
