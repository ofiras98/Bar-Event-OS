import test from 'node:test'; import assert from 'node:assert/strict';
import { Local } from '../public/shared/local.js';
const mem = () => { const m = new Map(); return { get length() { return m.size; }, key: i => [...m.keys()][i], getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k) }; };
test('A01 five good entries survive one damaged entry, which is kept for inspection', () => { const s = mem(), l = new Local(s, 'b', 'm'); for (let i = 0; i < 6; i++) l.put('d', 'e' + i, { i }); s.setItem('orc:b:m:d:e3', '{"v":{"i":3'); assert.equal(l.list('d').length, 5); assert.equal(new Local(s, 'b', 'm').list('d').length, 5); assert.deepEqual(l.damaged().map(x => x.raw), ['{"v":{"i":3']); });
test('23 drafts are separated by business and member', () => { const s = mem(); new Local(s, 'b', 'm1').put('d', 'x', 1); assert.equal(new Local(s, 'b', 'm2').get('d', 'x'), null); assert.equal(new Local(s, 'c', 'm1').get('d', 'x'), null); });
