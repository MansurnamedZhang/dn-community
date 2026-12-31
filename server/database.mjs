import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { schema, insertMember, insertEntry, insertComment, insertNotice } from './repository.mjs'
export * from './repository.mjs'

export function openDatabase(dbPath, seed) {
  if (dbPath !== ':memory:') mkdirSync(dirname(dbPath), { recursive: true })
  const db = new DatabaseSync(dbPath, { timeout: 5000, enableForeignKeyConstraints: true })
  const sql = {
    get: (query, ...args) => db.prepare(query).get(...args),
    all: (query, ...args) => db.prepare(query).all(...args),
    run: (query, ...args) => db.prepare(query).run(...args),
    close: () => db.close(),
    // Write transactions acquire the lock before checking membership or available seats.
    transaction(write, fn) {
      db.exec(write ? 'BEGIN IMMEDIATE' : 'BEGIN')
      try {
        const result = fn()
        db.exec('COMMIT')
        return result
      } catch (error) {
        db.exec('ROLLBACK')
        throw error
      }
    },
  }
  try {
    db.exec(schema)
    sql.transaction(true, () => {
      const hasColumn = (table, name) =>
        sql.all(`PRAGMA table_info(${table})`).some((column) => column.name === name)
      // Existing signup codes stay valid. A non-null memberId identifies a recovery code.
      if (!hasColumn('invites', 'memberId')) {
        db.exec('ALTER TABLE invites ADD COLUMN memberId TEXT REFERENCES members')
      }
      db.exec('CREATE UNIQUE INDEX IF NOT EXISTS invite_by_member ON invites(memberId)')
      if (!hasColumn('sessions', 'imageKey')) {
        db.exec('ALTER TABLE sessions ADD COLUMN imageKey BLOB')
        db.exec('UPDATE sessions SET imageKey=randomblob(32)')
      }
      if (!hasColumn('comments', 'parentRemoved')) {
        db.exec('ALTER TABLE comments ADD COLUMN parentRemoved INTEGER NOT NULL DEFAULT 0')
      }
      if (!hasColumn('notices', 'removed')) {
        db.exec('ALTER TABLE notices ADD COLUMN removed INTEGER NOT NULL DEFAULT 0')
      }
      if (!hasColumn('entries', 'hostName')) {
        db.exec('ALTER TABLE entries ADD COLUMN hostName TEXT')
      }
      if (sql.get('SELECT id FROM settings')) return
      const initial = seed(Date.now())
      sql.run('INSERT INTO settings VALUES(1, ?)', initial.announcement)
      for (const user of initial.members) insertMember(sql, user)
      for (const entry of initial.entries) insertEntry(sql, entry)
      for (const reply of initial.comments) insertComment(sql, reply)
      for (const notice of initial.notices) insertNotice(sql, notice)
    })
    return sql
  } catch (error) {
    db.close()
    throw error
  }
}
