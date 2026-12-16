/** node:sqlite - the platform database, behind an injectable provider.
 *
 * Android ships SQLite and iOS links it, so this is a genuine capability rather than
 * a stub; what is missing is the bridge binding, not the feature. Until the provider
 * is installed, opening a database fails with ENOTSUP naming the seam.
 */

export interface SqliteStatement {
  run(...params: unknown[]): { changes: number; lastInsertRowid: number | bigint }
  get(...params: unknown[]): Record<string, unknown> | undefined
  all(...params: unknown[]): Record<string, unknown>[]
}

export interface SqliteDatabase {
  prepare(sql: string): SqliteStatement
  exec(sql: string): void
  close(): void
}

export interface SqliteProvider {
  open(path: string): SqliteDatabase
}

let provider: SqliteProvider | undefined

export function setSqliteProvider(next: SqliteProvider | undefined): void { provider = next }

/** Open a database through the platform provider. */
export class DatabaseSync {
  #db: SqliteDatabase
  constructor(path: string, _options?: unknown) {
    if (!provider) {
      const err = new Error('node:sqlite has no provider: call setSqliteProvider() during boot') as Error & { code: string }
      err.code = 'ENOTSUP'
      throw err
    }
    this.#db = provider.open(String(path))
  }
  prepare(sql: string): SqliteStatement { return this.#db.prepare(sql) }
  exec(sql: string): void { this.#db.exec(sql) }
  close(): void { this.#db.close() }
}

export default { DatabaseSync, setSqliteProvider }
