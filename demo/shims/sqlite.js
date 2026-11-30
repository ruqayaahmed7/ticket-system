// node:sqlite DatabaseSync API on top of sql.js (SQLite compiled to WebAssembly).
const norm = params => params.map(v => (v === undefined ? null : typeof v === 'boolean' ? (v ? 1 : 0) : v));
class DatabaseSync {
  constructor() { this.db = globalThis.__HD_SQL_DB; }
  exec(sql) { this.db.exec(sql); }
  prepare(sql) {
    const db = this.db;
    const withStmt = (params, fn) => {
      const s = db.prepare(sql);
      try { if (params.length) s.bind(norm(params)); return fn(s); } finally { s.free(); }
    };
    return {
      get: (...p) => withStmt(p, s => (s.step() ? s.getAsObject() : undefined)),
      all: (...p) => withStmt(p, s => { const out = []; while (s.step()) out.push(s.getAsObject()); return out; }),
      run: (...p) => {
        withStmt(p, s => s.step());
        const changes = db.getRowsModified();
        const id = db.exec('SELECT last_insert_rowid()')[0].values[0][0];
        globalThis.__HD_DIRTY = true;
        return { changes, lastInsertRowid: id };
      },
    };
  }
}
export { DatabaseSync };
