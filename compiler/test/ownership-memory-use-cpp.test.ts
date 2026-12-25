/**
 * Ownership mode: a use<T> knows when its target is gone, whichever way it went
 */

import { memoryTests } from './helpers/ownership-memory.js';

const PRELUDE = `
class P { n: number; constructor(n: number) { this.n = n; } }
class H { o: own<P> | null; constructor(n: number) { this.o = new P(n); } }
class V { u: use<P> | null = null; us: use<P>[] = []; }
class L { xs: own<P>[] = []; m: Map<string, own<P>> = new Map<string, own<P>>(); }
const h = new H(1); const v = new V(); const l = new L();
`;

memoryTests('A use<T> whose target goes', PRELUDE, [
  { name: 'by its owner being cleared', source: `v.u = h.o; console.log(v.u?.n ?? -1); h.o = null; console.log(v.u?.n ?? -1, v.u === null);`,
    prints: ['1', '-1 true'], notNode: true },
  { name: 'by its owner being given another', source: `v.u = h.o; h.o = new P(2); console.log(v.u?.n ?? -1, h.o.n);`, prints: ['-1 2'], notNode: true },
  { name: 'and another object takes its place in memory',
    source: `v.u = h.o; h.o = null; for (let i = 0; i < 100; i++) l.xs.push(new P(i)); console.log(v.u?.n ?? -1);`, prints: ['-1'], notNode: true, pooled: true },
  { name: 'by leaving an array', source: `l.xs.push(new P(1)); v.u = l.xs[0]; l.xs.pop(); console.log(v.u?.n ?? -1);`, prints: ['-1'], notNode: true },
  { name: 'by leaving a map', source: `l.m.set('a', new P(1)); v.u = l.m.get('a') ?? null; console.log(v.u?.n ?? -1); l.m.delete('a'); console.log(v.u?.n ?? -1);`, prints: ['1', '-1'], notNode: true },
  { name: 'with the owner of its owner', source: `class W { h: own<H> | null = new H(4); } const w = new W(); v.u = w.h?.o ?? null; console.log(v.u?.n ?? -1); w.h = null; console.log(v.u?.n ?? -1);`, prints: ['4', '-1'], notNode: true },
  { name: 'at the end of a block', source: `{ const p = new P(1); v.u = p; console.log(v.u?.n ?? -1); } console.log(v.u?.n ?? -1);`, prints: ['1', '-1'], notNode: true },
  { name: 'some of them, in an array of use<T>',
    source: `for (let i = 0; i < 4; i++) { l.xs.push(new P(i)); v.us.push(l.xs[i]); } l.xs.splice(1, 2); console.log(v.us.map(u => u?.n ?? -1).join(' '));`, prints: ['0 -1 -1 3'], notNode: true },
  { name: 'before a closure reads it',
    source: `function f(u: use<P> | null): () => number { return (): number => u?.n ?? -1; } const g = f(h.o); console.log(g()); h.o = null; console.log(g());`, prints: ['1', '-1'], notNode: true },
  { name: 'while a function waits',
    source: `async function f(u: use<P> | null): Promise<void> { console.log(u?.n ?? -1); await new Promise<void>(d => setTimeout(() => d(), 1)); console.log(u?.n ?? -1); } const q = f(h.o); h.o = null; await q;`, prints: ['1', '-1'], notNode: true },
  { name: 'only after the block that tested it',
    source: `v.u = h.o; if (v.u !== null) { h.o = null; console.log(v.u.n, alive()); } console.log(v.u === null, alive());`, prints: ['1 4', 'true 3'], notNode: true },
  { name: 'only after a throw out of the block that tested it',
    source: `v.u = h.o; function f(): void { if (v.u !== null) { h.o = null; throw new Error('n ' + v.u.n); } } try { f(); } catch (e) { if (e instanceof Error) console.log(e.message); } console.log(v.u === null, alive());`, prints: ['n 1', 'true 3'], notNode: true },
]);

memoryTests('A use<T> whose target stays', PRELUDE, [
  { name: 'though one of two that share it lets go',
    source: `class S { s: share<P> | null = null; } const a = new S(); const b = new S(); a.s = new P(1); b.s = a.s; v.u = a.s; a.s = null; console.log(v.u?.n ?? -1); b.s = null; console.log(v.u?.n ?? -1);`, prints: ['1', '-1'], notNode: true },
  { name: 'though the array that owns it moves', source: `l.xs.push(new P(1)); v.u = l.xs[0]; for (let i = 0; i < 1000; i++) l.xs.push(new P(i)); console.log(v.u?.n ?? -1);`, prints: ['1'] },
  { name: 'while a borrow of it is held', source: `v.u = h.o; function f(p: P): void { h.o = null; console.log(v.u?.n ?? -1, p.n); } if (h.o !== null) f(h.o); console.log(v.u?.n ?? -1);`, prints: ['1 1', '-1'], notNode: true },
  { name: 'and is compared with others', source: `v.u = h.o; const w = new V(); w.u = h.o; console.log(v.u === w.u, v.u === h.o); w.u = l.xs.length > 0 ? l.xs[0] : null; console.log(v.u === w.u);`, prints: ['true true', 'false'] },
  { name: 'and is seen through its base class',
    source: `class D extends P { extra: number = 7; } class O { d: own<D> | null = new D(3); } const o = new O(); v.u = o.d; console.log(v.u?.n ?? -1); o.d = null; console.log(v.u?.n ?? -1);`, prints: ['3', '-1'], notNode: true },
  { name: 'as this, stored by a method',
    source: `class R { last: use<R> | null = null; n: number = 5; keep(r: R): void { r.last = this; } } class O { r: own<R> | null = new R(); } const o = new O(); const r = new R(); o.r?.keep(r); r.keep(r); console.log(r.last?.n ?? -1); o.r?.keep(r); o.r = null; console.log(r.last?.n ?? -1);`, prints: ['5', '-1'], notNode: true },
  { name: 'longer than the use<T> itself', source: `function f(): void { const w = new V(); w.u = h.o; console.log(alive()); } f(); console.log(alive(), h.o?.n ?? -1);`, prints: ['5', '4 1'] },
]);
