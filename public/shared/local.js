// Drafts and unsent actions, one storage key per item so a damaged entry never harms its neighbours.
export class Local {
  constructor(storage, biz, member) { this.s = storage; this.p = `orc:${biz}:${member}:`; }
  put(kind, id, value) { try { this.s.setItem(this.p + kind + ':' + id, JSON.stringify({ v: value, at: Date.now() })); return true; } catch { return false; } }
  get(kind, id) { return this.read(this.p + kind + ':' + id)?.v ?? null; }
  del(kind, id) { this.s.removeItem(this.p + kind + ':' + id); }
  read(key) {
    const raw = this.s.getItem(key); if (raw == null) return null;
    try { const o = JSON.parse(raw); if (!o || typeof o !== 'object' || !('v' in o)) throw 0; return o; }
    catch { try { this.s.setItem(key.replace(/^orc:/, 'orc-bad:'), raw); this.s.removeItem(key); } catch { /* keep the original in place */ } return null; }
  }
  keys(prefix) { const k = []; for (let i = 0; i < this.s.length; i++) { const x = this.s.key(i); if (x.startsWith(prefix)) k.push(x); } return k; }
  list(kind) { const pre = this.p + kind + ':'; return this.keys(pre).map(k => { const o = this.read(k); return o && { id: k.slice(pre.length), ...o }; }).filter(Boolean).sort((a, b) => a.at - b.at); }
  damaged() { return this.keys(this.p.replace(/^orc:/, 'orc-bad:')).map(k => ({ key: k, raw: this.s.getItem(k) })); }
  drop(key) { if (key.startsWith('orc-bad:')) this.s.removeItem(key); }
}
