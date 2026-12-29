import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createHash, randomUUID } from 'node:crypto';

export function revisionOf(raw) {
  return '"' + createHash('sha256').update(raw).digest('hex') + '"';
}

export function openStorage(directory, validateRegistry) {
  mkdirSync(directory, { recursive: true });
  const db = new DatabaseSync(join(directory, 'migration-qa.sqlite'));
  db.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  try {
    db.exec('BEGIN IMMEDIATE');
    const { user_version } = db.prepare('PRAGMA user_version').get();
    if (user_version > 1) throw new Error('Unsupported database schema');
    if (user_version === 0) {
      db.exec(`
        CREATE TABLE projects (
          id TEXT PRIMARY KEY, name TEXT NOT NULL, hosts TEXT, registry TEXT NOT NULL, revision TEXT NOT NULL
        );
        CREATE TABLE runs (
          id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id),
          name TEXT NOT NULL, created_at TEXT NOT NULL, total INTEGER NOT NULL, rows TEXT NOT NULL
        );
        CREATE INDEX runs_project_created ON runs(project_id, created_at DESC);
      `);
      let raw = '[]';
      try {
        raw = JSON.stringify(validateRegistry(JSON.parse(readFileSync(join(directory, 'registry.json'), 'utf8'))));
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
      db.prepare('INSERT INTO projects VALUES (?, ?, ?, ?, ?)').run('default', 'Основной проект', null, raw, revisionOf(raw));
      db.exec('PRAGMA user_version = 1');
    }
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    db.close();
    throw error;
  }

  return {
    close: () => db.close(),
    projects: () => db.prepare('SELECT id, name, hosts FROM projects ORDER BY id <> ?, name, id').all('default')
      .map(row => ({ ...row, hosts: row.hosts === null ? null : JSON.parse(row.hosts) })),
    createProject(name, hosts) {
      const project = { id: randomUUID(), name, hosts };
      db.prepare('INSERT INTO projects VALUES (?, ?, ?, ?, ?)').run(project.id, name, JSON.stringify(hosts), '[]', revisionOf('[]'));
      return project;
    },
    configureProject(id, name, hosts) {
      return db.prepare('UPDATE projects SET name = ?, hosts = ? WHERE id = ?').run(name, JSON.stringify(hosts), id).changes > 0;
    },
    readRegistry(id) {
      const row = db.prepare('SELECT registry, revision, hosts FROM projects WHERE id = ?').get(id);
      return row && { entries: validateRegistry(JSON.parse(row.registry)), revision: row.revision, hosts: row.hosts === null ? null : JSON.parse(row.hosts) };
    },
    saveRegistry(id, expected, entries) {
      const raw = JSON.stringify(entries);
      const revision = revisionOf(raw);
      const saved = db.prepare('UPDATE projects SET registry = ?, revision = ? WHERE id = ? AND revision = ?')
        .run(raw, revision, id, expected);
      return saved.changes ? revision : null;
    },
    runs(id) {
      return db.prepare('SELECT id, name, created_at AS createdAt, total FROM runs WHERE project_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 100')
        .all(id);
    },
    run(project, id) {
      const row = db.prepare('SELECT id, name, created_at AS createdAt, total, rows FROM runs WHERE project_id = ? AND id = ?')
        .get(project, id);
      return row && { ...row, rows: JSON.parse(row.rows) };
    },
    createRun(project, name, rows, expected) {
      const run = { id: randomUUID(), name, createdAt: new Date().toISOString(), total: rows.length };
      const result = db.prepare(`
        INSERT INTO runs (id, project_id, name, created_at, total, rows)
        SELECT ?, id, ?, ?, ?, ? FROM projects WHERE id = ? AND revision = ?
      `).run(run.id, name, run.createdAt, run.total, JSON.stringify(rows), project, expected);
      return result.changes ? run : null;
    },
  };
}
