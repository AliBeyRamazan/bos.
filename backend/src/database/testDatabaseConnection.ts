// `npm run db:test`: connects with the configured settings and lists what the database holds.
import { closePool, getConnection } from './postgres.js';

async function main() {
  const connection = await getConnection();
  try {
    const about = await connection.query(
      `SELECT current_user AS "user", current_database() AS "database", current_schema() AS "schema", current_setting('server_version') AS "version"`
    );
    const tables = await connection.query(
      `SELECT table_name AS "name" FROM information_schema.tables WHERE table_schema = current_schema() ORDER BY table_name`
    );
    const names = tables.rows.map((row) => String(row.name || ''));
    const { user, database, schema, version } = about.rows[0] || {};
    console.log('PostgreSQL connection test');
    console.log(`Server: PostgreSQL ${version}`);
    console.log(`Database: ${database}, schema: ${schema}, user: ${user}`);
    console.log('Tables:', names.join(', ') || '(none yet: they are created at the first start or by `npm run db:init`)');
  } finally {
    connection.release();
    await closePool();
  }
}

main().catch(async (error) => {
  console.error('PostgreSQL test failed:', error);
  await closePool();
  process.exit(1);
});
