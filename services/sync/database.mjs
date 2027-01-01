import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';

const migrations = new URL('../../drizzle/', import.meta.url);

export function openDatabase(filename) {
  const db = new DatabaseSync(filename);
  db.exec('PRAGMA busy_timeout=5000');
  const history = JSON.parse(readFileSync(new URL('meta/_journal.json', migrations), 'utf8'));
  const installed = db.prepare('PRAGMA user_version').get().user_version;
  if (installed > history.entries.length) throw new Error('Database is newer than this application.');
  for (const { tag, idx } of history.entries.slice(installed)) {
    const sql = readFileSync(new URL(tag + '.sql', migrations), 'utf8');
    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec(sql);
      db.exec('PRAGMA user_version=' + (idx + 1));
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
  db.exec('PRAGMA foreign_keys=ON');
  return {
    batch(statements) {
      db.exec('BEGIN IMMEDIATE');
      try {
        const results = statements.map(s => s.run());
        db.exec('COMMIT');
        return results;
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
    },
    prepare(sql) {
      const statement = db.prepare(sql);
      return {
        bind(...values) {
          return {
            all: () => ({results: statement.all(...values)}),
            first: () => statement.get(...values) || null,
            run: () => ({ meta: statement.run(...values) }),
          };
        },
      };
    },
    close: () => db.close(),
  };
}
