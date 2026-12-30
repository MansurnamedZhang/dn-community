import { schema } from '../server/repository.mjs'
import { bootstrap, issueAdminRecovery } from '../server/access.mjs'

// Durable Object SQLite represents BLOBs as ArrayBuffers, Node's database uses Uint8Array.
function bind(value) {
  if (ArrayBuffer.isView(value))
    return value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength)
  return value
}
export function database(storage, code, { isolated = false } = {}) {
  if (!isolated && !code) throw new Error('Administrator activation secret is missing')
  const exec = (stmt, ...values) => storage.sql.exec(stmt, ...values.map(bind))
  const sql = {
    get(stmt, ...values) {
      return exec(stmt, ...values).toArray()[0]
    },
    all(stmt, ...values) {
      return exec(stmt, ...values).toArray()
    },
    run(stmt, ...values) {
      const cursor = exec(stmt, ...values)
      cursor.toArray()
      return { changes: cursor.rowsWritten }
    },
    transaction(fn) {
      return storage.transactionSync(fn)
    },
  }
  sql.transaction(() => {
    for (const stmt of schema.split(';')) if (stmt.trim()) exec(stmt)
    exec("INSERT OR IGNORE INTO settings(id,announcement) VALUES(1,'')")
    if (!isolated) {
      bootstrap(sql, code)
      issueAdminRecovery(sql, __OPERATOR_RECOVERY__)
    }
  })
  return sql
}
