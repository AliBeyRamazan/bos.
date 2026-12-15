// GET /api/admin/overview: what leadership's "Ümumi baxış" needs from the server alone: who is
// signed in now (the live sessions), the recent failed sign-ins and the security notes of the
// audit log. The rest (accounts, platoons, catalogue) the page counts from the lists it loads.
import { Request, Response } from 'express';
import { getDatabase } from '../database/init.js';
import { getUserRole } from '../security/accessControl.js';
import { sessionStore } from '../security/sessionStore.js';

const DAY_MS = 86400000;

export function getAdminOverview(_req: Request, res: Response) {
  try {
    const db = getDatabase();
    const teachers = db.teachers || {};
    const now = Date.now();
    const online = [...sessionStore.activeUsers((id) => (teachers[id] ? getUserRole(teachers[id]) : null), now)]
      .map(([id, lastActive]) => ({
        id,
        name: `${teachers[id].surname || ''} ${teachers[id].name || ''}`.trim(),
        username: String(teachers[id].username || ''),
        role: getUserRole(teachers[id]),
        lastActive: new Date(lastActive).toISOString(),
      }))
      .sort((left, right) => right.lastActive.localeCompare(left.lastActive));

    const failedLogins: Array<{ at: string; login: string; account: string | null }> = [];
    const security: Array<{ at: string; action: string; target: string }> = [];
    let failedLast24h = 0;
    const log = Array.isArray(db.auditLog) ? db.auditLog : [];
    for (let index = log.length - 1; index >= 0; index -= 1) {
      const entry: any = log[index];
      const age = now - Date.parse(entry?.at || '');
      if (age > 30 * DAY_MS) break;
      // An entry without a readable time (or one stamped by a clock ahead of this one) is passed over.
      if (!(age >= 0)) continue;
      if (entry.action === 'Uğursuz giriş cəhdi') {
        if (age <= DAY_MS) failedLast24h += 1;
        if (failedLogins.length < 10) {
          const account = entry.actorId && teachers[entry.actorId] ? `${teachers[entry.actorId].surname} ${teachers[entry.actorId].name}` : null;
          failedLogins.push({ at: entry.at, login: String(entry.target || '').replace(/^(Login|Pasport ID):\s*/, ''), account });
        }
      } else if (entry.path === '/api/security' && security.length < 5) {
        security.push({ at: entry.at, action: String(entry.action || ''), target: String(entry.target || '') });
      }
    }
    res.json({ online, failedLogins, failedLast24h, security });
  } catch (error) {
    console.error('Admin overview error:', error);
    res.status(500).json({ error: 'Ümumi baxış yüklənmədi' });
  }
}
