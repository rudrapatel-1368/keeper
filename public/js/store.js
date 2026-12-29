// Every item is one record in localStorage: { id, kind, data, updatedAt, deleted }.
// Records work offline; sync.js copies the changed ones to and from the server.
const R = 'lh:r:', D = 'lh:d:';
const records = new Map();
const listeners = new Set();

function load() {
  records.clear();
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k.startsWith(R)) try { const r = JSON.parse(localStorage.getItem(k)); records.set(r.id, r); } catch { /* skip a damaged entry */ }
  }
}
load();
addEventListener('storage', e => {
  if (e.key === null) load();
  else if (e.key.startsWith(R)) {
    if (e.newValue) { const r = JSON.parse(e.newValue); records.set(r.id, r); } else records.delete(e.key.slice(R.length));
  } else return;
  emit(false);
});

const emit = local => listeners.forEach(f => f(local));
export const onChange = f => listeners.add(f);
export const newId = () => crypto.randomUUID?.() || Date.now().toString(36) + Math.random().toString(36).slice(2);

export const all = kind => [...records.values()].filter(r => r.kind === kind && !r.deleted).map(r => ({ id: r.id, ...r.data }));
export const get = id => { const r = records.get(id); return r && !r.deleted ? { id, ...r.data } : null; };

function write(r, dirty) {
  localStorage.setItem(R + r.id, JSON.stringify(r)); // throws when storage is full; the page reports it
  if (dirty) localStorage.setItem(D + r.id, '1');
  records.set(r.id, r);
}
export function put(kind, id, patch) {
  const old = records.get(id);
  const { id: _, ...data } = { ...(old && !old.deleted ? old.data : {}), ...patch };
  write({ id, kind, data, updatedAt: Math.max(Date.now(), (old?.updatedAt || 0) + 1), deleted: false }, true);
  emit(true);
}
export function remove(id) {
  const old = records.get(id);
  if (!old) return;
  write({ ...old, data: {}, deleted: true, updatedAt: Math.max(Date.now(), old.updatedAt + 1) }, true);
  emit(true);
}

// ---- used by sync.js
export const dirty = () => [...records.values()].filter(r => localStorage.getItem(D + r.id));
export function clean(sent) {
  for (const r of sent) if (records.get(r.id)?.updatedAt === r.updatedAt) localStorage.removeItem(D + r.id);
}
export function merge(rows) {
  let changed = false;
  for (const r of rows) {
    const mine = records.get(r.id);
    if (mine && mine.updatedAt >= r.updatedAt) continue;
    write(r, false);
    localStorage.removeItem(D + r.id);
    changed = true;
  }
  if (changed) emit(false);
}
export const isEmpty = () => records.size === 0;
export function wipe() {
  for (const k of Object.keys(localStorage)) if (k.startsWith(R) || k.startsWith(D)) localStorage.removeItem(k);
  records.clear();
  emit(false);
}
