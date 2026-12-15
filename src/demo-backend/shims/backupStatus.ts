// The demo mode keeps its data in the browser and has no server backups to report.
export function getBackupStatus(_req: unknown, res: { json: (body: unknown) => void }) {
  res.json({ configured: false, demo: true, lastBackupAt: null, lastRestoreCheckAt: null, problems: [] });
}

// No server backups in the demo: nothing to wait for before the courses move up.
export async function takeBackupNow() {
  return null;
}
