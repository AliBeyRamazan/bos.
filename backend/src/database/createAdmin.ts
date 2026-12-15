// `npm run db:create-admin -- --login AZ12345 --name Ad --surname Soyad`: an administrator account
// created from the server's console, for the first sign-in on an empty database (or when no
// administrator can sign in any more). Run it with the backend stopped: it takes the same
// application lock and refuses while a backend holds it. The password is read from
// NEW_ADMIN_PASSWORD or asked for without echo; it is stored as a bcrypt hash like any other.
import { randomUUID } from 'crypto';
import readline from 'readline';
import { hashPassword } from '../utils/passwords.js';
import { closeDatabase, getDatabase, initializeDatabase, updateDatabase } from './init.js';
import { closePool } from './postgres.js';
import { normalizeText } from '../utils/string.js';
import { passwordProblem } from '../utils/passwordPolicy.js';
import { recordSecurityEvent } from '../services/auditLog.js';

function option(name: string) {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? String(process.argv[index + 1] || '').trim() : '';
}

// Typed characters are not shown; Enter ends the line.
function askHidden(question: string) {
  return new Promise<string>((resolve) => {
    const input = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    let asked = false;
    (input as any)._writeToOutput = (text: string) => {
      if (!asked) {
        process.stdout.write(text);
        asked = true;
      }
    };
    input.question(question, (answer) => {
      input.close();
      process.stdout.write('\n');
      resolve(answer);
    });
  });
}

async function main() {
  const login = normalizeText(option('login'));
  const name = normalizeText(option('name'));
  const surname = normalizeText(option('surname'));
  if (!login || !name || !surname) {
    console.error('Usage: npm run db:create-admin -- --login <passport ID> --name <name> --surname <surname>');
    process.exit(2);
  }
  const password = process.env.NEW_ADMIN_PASSWORD ?? (process.stdin.isTTY ? await askHidden('Password: ') : '');
  const problem = passwordProblem(password);
  if (problem) {
    console.error(problem);
    process.exit(2);
  }

  await initializeDatabase();
  const taken = Object.values(getDatabase().teachers || {}).some((teacher: any) => String(teacher?.username || '').toLowerCase() === login.toLowerCase());
  if (taken) throw new Error(`The login ${login} is already in use`);
  const now = new Date().toISOString();
  const id = randomUUID();
  const passwordHash = await hashPassword(password);
  await updateDatabase((db) => {
    db.teachers[id] = {
      id,
      username: login,
      password: passwordHash,
      name,
      surname,
      title: 'Administrator',
      rank: '',
      academicDegree: '',
      kafedra: 'General',
      isAdmin: true,
      // Made on the server by whoever installs it: the technical administrator (Texniki panel).
      systemAdmin: true,
      isInspector: false,
      assignedCourses: [],
      assignedSubjectIds: [],
      failedLoginAttempts: 0,
      lockedUntil: null,
      authVersion: 1,
      createdAt: now,
      updatedAt: now,
    };
  });
  await recordSecurityEvent('Administrator hesabı server konsolundan yaradıldı', `${surname} ${name} (${login})`);
  console.log(`Administrator ${surname} ${name} (${login}) created.`);
}

main()
  .then(async () => {
    await closeDatabase();
    await closePool();
  })
  .catch(async (error) => {
    console.error('Creating the administrator failed:', error instanceof Error ? error.message : error);
    await closeDatabase();
    await closePool();
    process.exit(1);
  });
