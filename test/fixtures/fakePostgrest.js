// Minimal in-memory PostgREST used by the scrape job tests (runJob against a fake DB).
// ── Minimal in-memory PostgREST: eq / neq / is / in filters, or=(…), limit, upsert.
// neq/eq on NULL are false, like SQL.
export function fakeDb(tables) {
  let seq = 0;
  const T = (t) => (tables[t] ||= []);
  const unq = (s) => s.replace(/^"(.*)"$/, '$1');
  const splitTop = (s) => {
    const out = []; let cur = ''; let q = false;
    for (const ch of s) {
      if (ch === '"') q = !q;
      if (ch === ',' && !q) { out.push(cur); cur = ''; } else cur += ch;
    }
    return [...out, cur];
  };
  const test = (row, col, op, val) => {
    const v = row[col];
    if (op === 'eq') return v != null && String(v) === unq(val);
    if (op === 'neq') return v != null && String(v) !== unq(val);
    if (op === 'is') return val === 'null' ? v == null : String(v) === val;
    if (op === 'in') return v != null && splitTop(val.slice(1, -1)).map(unq).includes(String(v));
    throw new Error(`fake db: unsupported op ${op}`);
  };
  const cond = (s) => { const i = s.indexOf('.'); const j = s.indexOf('.', i + 1); return [s.slice(0, i), s.slice(i + 1, j), s.slice(j + 1)]; };
  const where = (query) => {
    const preds = []; let limit = Infinity;
    for (const [k, raw] of new URLSearchParams(query)) {
      if (k === 'select' || k === 'order') continue;
      if (k === 'limit') { limit = Number(raw); continue; }
      if (k === 'or') {
        const parts = splitTop(raw.slice(1, -1)).map(cond);
        preds.push((r) => parts.some(([c, o, v]) => test(r, c, o, v)));
        continue;
      }
      const i = raw.indexOf('.');
      preds.push((r) => test(r, k, raw.slice(0, i), raw.slice(i + 1)));
    }
    return { match: (r) => preds.every((f) => f(r)), limit };
  };
  return {
    async select(t, query = '') { const w = where(query); return T(t).filter(w.match).slice(0, w.limit).map((r) => ({ ...r })); },
    async insert(t, rows, opts = {}) {
      return rows.map((r) => {
        const keys = opts.upsert && opts.onConflict ? opts.onConflict.split(',') : null;
        const hit = keys && T(t).find((x) => keys.every((k) => x[k] === r[k]));
        if (hit) return Object.assign(hit, r);
        const row = { id: `${t}-${++seq}`, ...r };
        T(t).push(row);
        return { ...row };
      });
    },
    async update(t, filter, patch) { const w = where(filter); T(t).filter(w.match).forEach((r) => Object.assign(r, patch)); return []; },
    async remove(t, filter) { const w = where(filter); tables[t] = T(t).filter((r) => !w.match(r)); return null; },
  };
}

