// The ranks and positions the account forms choose from, cached in the session store
// (the Texniki panel refreshes them when it saves its lists; signing out resets them).
import { loadPersonnel, refreshPersonnel, setPersonnel, usePersonnel } from '@/app/lib/session-store';
import { personnelKey, type Personnel } from '@backend/services/personnel';
import type { UserRole } from '@backend/services/accessRights';

/** The lists as the Texniki panel saved them (shown at once to every form open). */
export function personnelChanged(personnel: Personnel) {
  setPersonnel(personnel);
}

export { loadPersonnel, refreshPersonnel, usePersonnel };

/** The position an account of this role holds by its vəzifə, as the server finds it. */
export function positionFor(personnel: Personnel, title: string, role: UserRole) {
  const key = personnelKey(title);
  return personnel.positions.find((item) => item.role === role && personnelKey(item.name) === key) || null;
}
