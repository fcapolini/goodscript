/**
 * Ownership mode: what is borrowed stays for as long as it is used, though its owner has let
 * go of it in the meantime
 */

import { memoryTests } from './helpers/ownership-memory.js';

const PRELUDE = `
class P {
  n: number; name: string;
  constructor(n: number) { this.n = n; this.name = 'the object with number ' + n; }
}
class H { o: own<P> | null; constructor(n: number) { this.o = new P(n); } }
class R { o: own<P>; constructor(n: number) { this.o = new P(n); } }
class L { xs: own<P>[] = []; fill(count: number): void { for (let i = 0; i < count; i++) this.xs.push(new P(i)); } }
class M { m: Map<string, own<P>> = new Map<string, own<P>>(); }
const h = new H(1); const r = new R(1); const l = new L(); const m = new M();
`;

memoryTests('Borrows that outlive their owner\'s hold', PRELUDE, [
  { name: 'a parameter, its owner replaced',
    source: `function f(p: P): void { r.o = new P(2); console.log(p.n, p.name); } f(r.o); console.log(r.o.n);`,
    prints: ['1 the object with number 1', '2'] },
  { name: 'a parameter, its owner cleared',
    source: `function f(p: P): void { h.o = null; console.log(p.name); } if (h.o !== null) f(h.o); console.log(h.o === null);`,
    prints: ['the object with number 1', 'true'] },
  { name: 'a parameter, its owner cleared two calls further down',
    source: `function drop(): void { h.o = null; } function g(p: P): void { drop(); console.log(p.n); } function f(p: P): void { g(p); console.log(p.name); }
if (h.o !== null) f(h.o);`,
    prints: ['1', 'the object with number 1'] },
  { name: 'an element given to a function that empties the array',
    source: `l.fill(3); function f(p: P): void { l.xs.length = 0; console.log(p.name, l.xs.length); } f(l.xs[1]); l.fill(2); function g(p: P): void { l.xs.length--; console.log(p.name); } g(l.xs[1]);`,
    prints: ['the object with number 1 0', 'the object with number 1'] },
  { name: 'an element that was found, its array emptied',
    source: `l.fill(3); const p = l.xs.find(x => x.n === 2); l.xs.length = 0; if (p !== undefined) console.log(p.name);`,
    prints: ['the object with number 2'] },
  { name: 'a local, its owner replaced',
    source: `function f(): void { const p = r.o; r.o = new P(2); console.log(p.name, r.o.n); } f();`,
    prints: ['the object with number 1 2'] },
  { name: 'a local at the top level, its owner replaced',
    source: `const p = r.o; r.o = new P(2); console.log(p.name, r.o.n);`,
    prints: ['the object with number 1 2'] },
  { name: 'a local that is assigned another borrow',
    source: `const q = new R(5); let p = r.o; r.o = new P(2); console.log(p.n); p = q.o; q.o = new P(6); console.log(p.n);`,
    prints: ['1', '5'] },
  { name: 'a text read from an object that is gone',
    source: `const s = r.o.name; r.o = new P(2); console.log(s);`,
    prints: ['the object with number 1'] },
  { name: 'a pattern that takes a field, its owner replaced',
    source: `const { o } = r; r.o = new P(2); console.log(o.name);`,
    prints: ['the object with number 1'] },
  { name: 'a parameter that a closure keeps',
    source: `function f(p: P): () => string { return (): string => p.name; } const g = f(r.o); r.o = new P(2); console.log(g(), r.o.n);`,
    prints: ['the object with number 1 2'] },
  { name: 'a parameter of an async function, after an await',
    source: `async function f(p: P): Promise<void> { await new Promise<void>(d => setTimeout(() => d(), 1)); console.log(p.name); }
const q = f(r.o); r.o = new P(2); await q; console.log(r.o.n);`,
    prints: ['the object with number 1', '2'] },
  { name: 'a parameter of a generator, between its values',
    source: `function* f(p: P): Generator<number> { yield p.n; r.o = new P(2); yield p.n; yield r.o.n; } for (const v of f(r.o)) console.log(v);`,
    prints: ['1', '1', '2'] },
  { name: 'a temporary object given to a function',
    source: `function f(p: P): string { return p.name; } console.log(f(new P(3)), new P(4).name);`,
    prints: ['the object with number 3 the object with number 4'] },
  { name: 'a temporary object given to an async function nobody waits for',
    source: `async function f(p: P): Promise<void> { await new Promise<void>(d => setTimeout(() => d(), 1)); console.log(p.name); } f(new P(3)); console.log('on');`,
    prints: ['on', 'the object with number 3'] },
  { name: 'arguments, the first of which the second lets go of',
    source: `function drop(): number { r.o = new P(2); return r.o.n; } function f(p: P, n: number): void { console.log(p.n, n); } f(r.o, drop());`,
    prints: ['1 2'] },
  { name: 'an object written to, its owner replaced by the value written',
    source: `function drop(): number { r.o = new P(2); return 9; } const p = r.o; r.o.n = drop(); console.log(p.name.length, r.o.name.length);`,
    prints: ['24 24'] },
  { name: 'an object added to, its owner replaced by the amount',
    source: `function drop(): number { r.o = new P(2); return 9; } const p = r.o; r.o.n += drop(); console.log(p.name.length, r.o.name.length);`,
    prints: ['24 24'] },
  { name: 'both sides of an addition, the first let go of by the second',
    source: `function drop(): string { r.o = new P(2); return '!'; } console.log(r.o.name + drop());`,
    prints: ['the object with number 1!'] },
  { name: 'an array element, taken out by pop, shift and splice',
    source: `function f(p: P, how: number): void { if (how === 0) l.xs.pop(); else if (how === 1) l.xs.shift(); else l.xs.splice(0, 1); console.log(p.name, l.xs.length); }
l.fill(4); f(l.xs[3], 0); f(l.xs[0], 1); f(l.xs[0], 2);`,
    prints: ['the object with number 3 3', 'the object with number 0 2', 'the object with number 1 1'] },
  { name: 'an array element, its place given to another',
    source: `l.fill(1); const p = l.xs[0]; l.xs[0] = new P(7); console.log(p.name, l.xs[0].n);`,
    prints: ['the object with number 0 7'] },
  { name: 'an array element, while the array grows',
    source: `l.fill(1); const p = l.xs[0]; l.fill(1000); console.log(p.name, l.xs.length);`,
    prints: ['the object with number 0 1001'] },
  { name: 'an array element, the array replaced or emptied',
    source: `l.fill(2); const p = l.xs[0]; const q = l.xs[1]; l.xs.splice(1); console.log(q.name); l.xs = []; console.log(p.name, l.xs.length);`,
    prints: ['the object with number 1', 'the object with number 0 0'] },
  { name: 'an array, its owner given another',
    source: `l.fill(3); const xs = l.xs; l.xs = []; console.log(xs.length, xs[2].name, l.xs.length);`,
    prints: ['3 the object with number 2 0'] },
  { name: 'what filter gives, the array emptied',
    source: `l.fill(3); const ps = l.xs.filter(x => x.n === 1); l.xs = []; console.log(ps[0].name);`,
    prints: ['the object with number 1'] },
  { name: 'a value of a map, deleted, replaced and cleared',
    source: `m.m.set('a', new P(1)); m.m.set('b', new P(2)); m.m.set('c', new P(3));
const a = m.m.get('a'); const b = m.m.get('b'); const c = m.m.get('c');
m.m.delete('a'); m.m.set('b', new P(9)); console.log(m.m.size); m.m.clear();
if (a !== undefined && b !== undefined && c !== undefined) console.log(a.name, b.n, c.n, m.m.size);`,
    prints: ['2', 'the object with number 1 2 3 0'] },
  { name: 'a value of a map, while the map grows',
    source: `m.m.set('a', new P(1)); const a = m.m.get('a'); for (let i = 0; i < 1000; i++) m.m.set('k' + i, new P(i)); m.m.delete('a'); if (a !== undefined) console.log(a.name, m.m.size);`,
    prints: ['the object with number 1 1000'] },
  { name: 'an object of a set, deleted',
    source: `class S { s: Set<own<P>> = new Set<own<P>>(); } const s = new S(); s.s.add(new P(1)); for (const p of s.s) { s.s.delete(p); console.log(p.name, s.s.size); }`,
    prints: ['the object with number 1 0'] },
  { name: 'an object walked to through others that go',
    source: `class T { n: number; next: own<T> | null = null; constructor(n: number) { this.n = n; } }
class Top { t: own<T> | null = new T(0); } const top = new Top();
if (top.t !== null) { top.t.next = new T(1); top.t.next.next = new T(2); }
let at: T | null = top.t; top.t = null; let sum = 0; while (at !== null) { sum += at.n; at = at.next; } console.log(sum);`,
    prints: ['3'] },
  { name: 'an object in a value that may be a text',
    source: `class U { v: own<P> | string = new P(1); } const u = new U(); const v = u.v; u.v = 'text'; console.log(typeof v === 'string' ? v : v.name, u.v);`,
    prints: ['the object with number 1 text'] },
  { name: 'an object held as an object of any type',
    source: `const o: object = r.o; r.o = new P(2); console.log(Object.keys(o).length, r.o.n);`,
    prints: ['2 2'] },
]);

const SELF = `
class N {
  v: number; name: string;
  constructor(v: number) { this.v = v; this.name = 'the node with number ' + v; }
  replace(): void { t.n = new N(this.v + 1); console.log(this.name); }
  clear(): void { t.m = null; console.log(this.name); }
  twice(): void { this.replace(); this.say(); }
  say(): void { console.log(this.name, this.v); }
  get gone(): string { t.n = new N(8); return this.name; }
  set value(v: number) { t.n = new N(7); this.v = v; console.log(this.name, this.v); }
  run(f: () => void): void { f(); console.log(this.name); }
  with(n: number): void { console.log(this.name, n); }
  later(): () => string { return (): string => this.name; }
  async wait(): Promise<void> { await new Promise<void>(d => setTimeout(() => d(), 1)); console.log(this.name); }
  *each(): Generator<number> { yield this.v; t.n = new N(9); yield this.v; }
  leave(): void { all.xs.pop(); console.log(this.name, all.xs.length); }
  leaveMap(): void { all.m.delete('a'); console.log(this.name, all.m.size); }
  fail(): void { t.n = new N(6); throw new Error(this.name); }
  recurse(depth: number): number { if (depth === 0) { t.n = new N(5); return this.v; } return this.recurse(depth - 1) + this.v; }
}
class T { n: own<N> = new N(1); m: own<N> | null = new N(1); }
class A { xs: own<N>[] = []; m: Map<string, own<N>> = new Map<string, own<N>>(); }
const t = new T(); const all = new A();
`;

memoryTests('Methods whose object is let go of while they run', SELF, [
  { name: 'by the method', source: `t.n.replace(); console.log(t.n.v);`, prints: ['the node with number 1', '2'] },
  { name: 'by the method, called with ?.', source: `t.m?.clear(); console.log(t.m === null);`, prints: ['the node with number 1', 'true'] },
  { name: 'by the method, called after a check', source: `if (t.m !== null) t.m.clear(); console.log(t.m === null);`, prints: ['the node with number 1', 'true'] },
  { name: 'by another method it calls', source: `t.n.twice();`, prints: ['the node with number 1', 'the node with number 1 1'] },
  { name: 'by a function it is given', source: `t.n.run(() => { t.n = new N(2); }); console.log(t.n.v);`, prints: ['the node with number 1', '2'] },
  { name: 'by its argument', source: `function drop(): number { t.n = new N(2); return 3; } t.n.with(drop());`, prints: ['the node with number 1 3'] },
  { name: 'by a getter', source: `console.log(t.n.gone, t.n.v);`, prints: ['the node with number 1 8'] },
  { name: 'by a setter', source: `t.n.value = 4; console.log(t.n.v);`, prints: ['the node with number 1 4', '7'] },
  { name: 'before an arrow function it returned runs', source: `const f = t.n.later(); t.n = new N(2); console.log(f());`, prints: ['the node with number 1'] },
  { name: 'while it waits', source: `const q = t.n.wait(); t.n = new N(2); await q;`, prints: ['the node with number 1'] },
  { name: 'while it waits, on a temporary object', source: `new N(3).wait(); console.log('on');`, prints: ['on', 'the node with number 3'] },
  { name: 'between the values it yields', source: `for (const v of t.n.each()) console.log(v); console.log(t.n.v);`, prints: ['1', '1', '9'] },
  { name: 'by taking itself out of an array', source: `all.xs.push(new N(4)); all.xs[0].leave();`, prints: ['the node with number 4 0'] },
  { name: 'by taking itself out of a map', source: `all.m.set('a', new N(4)); all.m.get('a')?.leaveMap();`, prints: ['the node with number 4 0'] },
  { name: 'before it throws', source: `try { t.n.fail(); } catch (e) { if (e instanceof Error) console.log(e.message, t.n.v); }`, prints: ['the node with number 1 6'] },
  { name: 'at the bottom of a recursion', source: `console.log(t.n.recurse(3), t.n.v);`, prints: ['4 5'] },
  { name: 'on a borrowed local', source: `const n = t.n; n.replace(); console.log(n.v, t.n.v);`, prints: ['the node with number 1', '1 2'] },
  { name: 'on a module variable',
    source: `let k: N | null = null; class Z { v = 'the text of an object of class Z'; end(): void { z = null; console.log(this.v); } } let z: Z | null = new Z(); z.end(); console.log(z === null, k === null);`,
    prints: ['the text of an object of class Z', 'true true'] },
]);

const KINDS = `
interface Runs { run(): void; }
class Base { name: string; constructor(name: string) { this.name = 'the text of ' + name; } say(): void { console.log(this.name); } go(): void { s.b = null; this.say(); } }
class Sub extends Base { go(): void { super.go(); console.log(this.name, 'again'); } }
class Impl implements Runs { name: string = 'the text of an implementation'; run(): void { s.r = null; console.log(this.name); } }
class Box<T> { item: T; name: string = 'the text of a generic box'; constructor(item: T) { this.item = item; } drop(f: () => void): T { f(); console.log(this.name); return this.item; } }
class Timer { name: string = 'the text of a timer'; start(): void { setTimeout(() => { s.t = null; console.log(this.name); this.done(); }, 1); } done(): void { console.log('done', this.name.length); } }
class Chain { name: string; constructor(n: number) { this.name = 'the text of link ' + n; } first(): Chain { s.c = new Chain(2); return new Chain(3); } last(): void { console.log(this.name); } }
class Outer { inner: own<Inner> = new Inner(); name: string = 'the text of the outer object'; act(): void { this.inner.act(); console.log(this.name); } }
class Inner { name: string = 'the text of the inner object'; act(): void { s.o = null; console.log(this.name); } }
class Hook { name: string = 'the text of a hook'; f: (() => void) | null = null; fire(): void { if (this.f !== null) this.f(); console.log(this.name); } }
class S {
  b: own<Base> | null = null; r: own<Runs> | null = null; box: own<Box<number>> | null = null;
  t: own<Timer> | null = new Timer(); c: own<Chain> = new Chain(1); o: own<Outer> | null = new Outer(); h: own<Hook> | null = new Hook();
}
const s = new S();
`;

memoryTests('Methods of every kind whose object is let go of', KINDS, [
  { name: 'an inherited one', source: `s.b = new Base('a base'); s.b?.go();`, prints: ['the text of a base'] },
  { name: 'one that overrides, and calls super', source: `s.b = new Sub('a sub'); s.b?.go();`, prints: ['the text of a sub', 'the text of a sub again'] },
  { name: 'one of an interface', source: `s.r = new Impl(); s.r?.run(); console.log(s.r === null);`, prints: ['the text of an implementation', 'true'] },
  { name: 'one of a generic class', source: `s.box = new Box<number>(7); if (s.box !== null) console.log(s.box.drop(() => { s.box = null; }));`, prints: ['the text of a generic box', '7'] },
  { name: 'one that a timer calls back', source: `s.t?.start();`, prints: ['the text of a timer', 'done 19'] },
  { name: 'one in a chain of calls', source: `s.c.first().last(); s.c.last();`, prints: ['the text of link 3', 'the text of link 2'] },
  { name: 'one of a part, which lets go of the whole', source: `s.o?.act(); console.log(s.o === null);`, prints: ['the text of the inner object', 'the text of the outer object', 'true'] },
  { name: 'one whose function field lets go of the object and of itself',
    source: `if (s.h !== null) { s.h.f = (): void => { s.h = null; console.log('fired'); }; s.h.fire(); } console.log(s.h === null);`,
    prints: ['fired', 'the text of a hook', 'true'] },
  { name: 'one of a parameter that is given another object',
    source: `function f(b: Base): void { const other = new Base('another'); b.say(); b = other; b.say(); } f(new Base('the first'));`,
    prints: ['the text of the first', 'the text of another'] },
]);
