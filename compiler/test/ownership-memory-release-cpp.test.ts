/**
 * Ownership mode: an object goes as soon as nothing owns it, and none is left behind
 */

import { memoryTests } from './helpers/ownership-memory.js';

const PRELUDE = `
class P { n: number; constructor(n: number) { this.n = n; } }
class H { o: own<P> | null = null; s: share<P> | null = null; }
class L { xs: own<P>[] = []; ys: share<P>[] = []; fill(count: number): void { for (let i = 0; i < count; i++) this.xs.push(new P(i)); } }
`;

memoryTests('When an object goes', PRELUDE, [
  { name: 'at the end of a block, a loop\'s turn and a function',
    source: `{ const p = new P(1); console.log(alive(), p.n); } console.log(alive());
for (let i = 0; i < 3; i++) { const p = new P(i); console.log(alive(), p.n); } console.log(alive());
function f(): void { const p = new P(1); console.log(alive(), p.n); } f(); console.log(alive());`,
    prints: ['1 1', '0', '1 0', '1 1', '1 2', '0', '1 1', '0'] },
  { name: 'at an early return, a break and a continue',
    source: `function f(b: boolean): number { const p = new P(1); if (b) return p.n; const q = new P(2); return q.n; } console.log(f(true), f(false), alive());
for (let i = 0; i < 5; i++) { const p = new P(i); if (p.n === 1) continue; if (p.n === 3) break; } console.log(alive());`,
    prints: ['1 2 0', '0'] },
  { name: 'when a variable or a field is given another',
    source: `let p = new P(1); p = new P(2); console.log(alive(), p.n); const h = new H(); h.o = new P(3); h.o = new P(4); console.log(alive()); h.o = null; console.log(alive());`,
    prints: ['1 2', '3', '2'] },
  { name: 'when the last to share it lets go, not before',
    source: `const a = new H(); const b = new H(); const ys: share<P>[] = []; a.s = new P(1); b.s = a.s; ys.push(a.s); console.log(alive());
a.s = null; console.log(alive()); b.s = null; console.log(alive()); ys.pop(); console.log(alive());`,
    prints: ['3', '3', '3', '2'] },
  { name: 'when an array is made shorter',
    source: `const l = new L(); l.fill(5); l.xs.length = 3; console.log(alive()); l.xs.length--; console.log(alive()); l.xs.length = 4; console.log(alive()); l.xs.length = 0; console.log(alive(), l.xs.length);`,
    prints: ['4', '3', '3', '1 0'] },
  { name: 'when what find gave of it is let go too',
    source: `const l = new L(); l.fill(3); function f(): void { const p = l.xs.find(x => x.n === 1); const q = l.xs.findLast(x => x.n === 9); l.xs.length = 0; if (p !== undefined) console.log(p.n, q === undefined, alive()); } f(); console.log(alive());`,
    prints: ['1 true 2', '1'] },
  // (alive() does not count the Slot, which is of a generic class)
  { name: 'when a generic class or function has handed it on, or nothing',
    source: `class Slot<T> { private v: T | null = null; private xs: T[] = []; put(v: own<T>): void { this.v = v; } add(x: own<T>): void { this.xs.push(x); } has(): boolean { return this.v !== null; } clear(): void { this.v = null; } pop(): own<T> | undefined { return this.xs.pop(); } }
const s = new Slot<P>(); console.log(s.has(), s.pop() === undefined, alive()); s.put(new P(1)); console.log(s.has(), alive()); s.put(new P(2)); console.log(alive()); s.clear(); console.log(s.has(), alive());
s.add(new P(3)); { const p = s.pop(); console.log(p === undefined ? 0 : p.n, alive()); } console.log(alive());
function take<T>(xs: own<T>[]): own<T> | undefined { return xs.pop(); } const l = new L(); l.fill(2); console.log(take(l.xs)?.n, alive()); { const q = take(l.xs); console.log(q?.n, alive()); } console.log(take(l.xs) === undefined, alive());`,
    prints: ['false true 0', 'true 1', '1', 'false 0', '3 1', '0', '1 2', '0 2', 'true 1'] },
  { name: 'when a field shared is given itself',
    source: `const a = new H(); a.s = new P(1); a.s = a.s; console.log(alive(), a.s !== null ? a.s.n : -1);`,
    prints: ['2 1'] },
  { name: 'with what owns it, however far down',
    source: `class C { h: own<H> = new H(); } class D { c: own<C> | null = new C(); } const d = new D(); if (d.c !== null) d.c.h.o = new P(1); console.log(alive()); d.c = null; console.log(alive());`,
    prints: ['4', '1'] },
  { name: 'when an array gives it up',
    source: `const l = new L(); l.fill(10); console.log(alive()); l.xs.pop(); l.xs.shift(); console.log(alive()); l.xs.splice(1, 2); console.log(alive()); l.xs.splice(3); console.log(alive()); l.xs[0] = new P(1); console.log(alive()); l.xs = []; console.log(alive());`,
    prints: ['11', '9', '7', '4', '4', '1'] },
  { name: 'when an array that others were copied to gives it up',
    source: `const l = new L(); for (let i = 0; i < 4; i++) l.ys.push(new P(i)); let some = l.ys.filter(p => p.n > 1); let part = l.ys.slice(0, 1); l.ys = []; console.log(alive()); some = []; console.log(alive()); part = []; console.log(alive());`,
    prints: ['4', '2', '1'] },
  { name: 'when a map or set gives it up',
    source: `class M { m: Map<string, own<P>> = new Map<string, own<P>>(); s: Set<own<P>> = new Set<own<P>>(); } const m = new M();
for (let i = 0; i < 5; i++) { m.m.set('k' + i, new P(i)); m.s.add(new P(i)); } console.log(alive()); m.m.delete('k1'); m.m.set('k2', new P(9)); console.log(alive()); m.m.clear(); console.log(alive()); for (const p of m.s) { if (p.n === 0) m.s.delete(p); } console.log(alive()); m.s.clear(); console.log(alive());`,
    prints: ['11', '10', '6', '5', '1'] },
  { name: 'when the key of a map gives it up',
    source: `class K { m: Map<share<P>, number> = new Map<share<P>, number>(); } const k = new K(); function put(): void { const p: share<P> = new P(1); k.m.set(p, 1); console.log(k.m.get(p) ?? -1); } put(); console.log(alive()); k.m.clear(); console.log(alive());`,
    prints: ['1', '2', '1'] },
  { name: 'when the closure that keeps it goes',
    source: `function f(): () => number { const p = new P(1); return (): number => p.n; } function g(): void { const c = f(); console.log(c(), alive()); } g(); console.log(alive());`,
    prints: ['1 1', '0'] },
  { name: 'when a variable that closures share is given another',
    source: `function g(): void { let p: P | null = new P(1); const clear = (): void => { p = null; }; const has = (): boolean => p !== null; console.log(has(), alive()); clear(); console.log(has(), alive()); } g();`,
    prints: ['true 1', 'false 0'] },
  { name: 'when a timer has run, or is cancelled',
    source: `function a(): void { const p = new P(1); setTimeout(() => { console.log(p.n); }, 1); } function b(): void { const p = new P(2); const id = setTimeout(() => { console.log(p.n); }, 5); clearTimeout(id); }
a(); b(); setTimeout(() => { console.log(alive()); }, 30);`,
    prints: ['1', '0'] },
  { name: 'when a generator ends, or is left halfway',
    source: `function* f(): Generator<number> { const p = new P(1); yield p.n; yield alive(); const q = new P(2); yield q.n; } function whole(): void { for (const v of f()) console.log(v); } whole(); console.log(alive());
function half(): void { for (const v of f()) { console.log(v); break; } } half(); console.log(alive());`,
    prints: ['1', '1', '2', '0', '1', '0'] },
  { name: 'when an exception passes it',
    source: `function f(n: number): void { const p = new P(n); if (n === 0) throw new Error('at ' + alive()); f(n - 1); console.log(p.n); } try { f(3); } catch (e) { if (e instanceof Error) console.log(e.message, alive()); }`,
    prints: ['at 4 0'] },
  { name: 'when the constructor that was making it throws',
    source: `class B { a: own<P> = new P(1); b: own<P>; constructor(bad: boolean) { this.b = new P(2); if (bad) throw new Error('bad'); } } try { const b = new B(true); console.log(b.a.n); } catch (e) { if (e instanceof Error) console.log(e.message); } console.log(alive());`,
    prints: ['bad', '0'] },
  { name: 'when the error that holds it has been handled',
    source: `class E extends Error { p: own<P>; constructor() { super('mine'); this.p = new P(5); } } function f(): void { try { throw new E(); } catch (e) { if (e instanceof E) console.log(e.message, e.p.n); } finally { console.log('finally'); } } f(); console.log(alive());`,
    prints: ['mine 5', 'finally', '0'] },
  { name: 'when an awaited function has ended or failed',
    source: `async function f(bad: boolean): Promise<number> { const p = new P(1); await new Promise<void>(d => setTimeout(() => d(), 1)); if (bad) throw new Error('bad'); return p.n; }
async function g(): Promise<void> { console.log(await f(false)); console.log(alive()); try { await f(true); } catch (e) { console.log('caught'); } console.log(alive()); } await g();`,
    prints: ['1', '0', 'caught', '0'] },
  { name: 'when the promise that holds it goes',
    source: `async function make(n: number): Promise<P> { return new P(n); } async function g(): Promise<void> { const p = await make(1); console.log(p.n, alive()); } await g(); console.log(alive());
async function h(): Promise<void> { const ps = await Promise.all([make(1), make(2)]); console.log(ps[0].n + ps[1].n, alive()); } await h(); console.log(alive());`,
    prints: ['1 1', '0', '3 2', '0'] },
  { name: 'as part of an object of a subclass held as its base class or interface',
    source: `class B { x: number = 0; } class D extends B { p: own<P> = new P(1); q: own<P> = new P(2); } interface I { x: number; } class J implements I { x: number = 1; p: own<P> = new P(3); }
class A { bs: own<B>[] = []; i: own<I> | null = null; } const a = new A(); a.bs.push(new D()); a.i = new J(); console.log(alive()); a.bs.pop(); console.log(alive()); a.i = null; console.log(alive());`,
    prints: ['6', '3', '1'] },
  { name: 'as part of a value that may be several things',
    source: `class U { v: own<P> | string | number = new P(1); } const u = new U(); console.log(alive()); u.v = 'text'; console.log(alive()); u.v = new P(2); u.v = 3; console.log(alive());`,
    prints: ['2', '1', '1'] },
  { name: 'a temporary, once the statement is over',
    source: `console.log(new P(1).n, alive()); console.log(alive()); new P(2); console.log(alive());`,
    prints: ['1 1', '0', '0'] },
]);

memoryTests('Nothing left at the end', PRELUDE, [
  { name: 'of a tree with links to the parent',
    source: `class T { up?: use<T>; below: own<T>[] = []; add(): void { const n = this.below.length; this.below.push(new T()); const b = this.below[n]; b.up = this; } } const top = new T(); for (let i = 0; i < 5; i++) { top.add(); top.below[i].add(); } console.log(top.below.length);`,
    prints: ['5'] },
  { name: 'of nodes linked both ways',
    source: `class D { n: number; next: own<D> | null = null; back: use<D> | null = null; constructor(n: number) { this.n = n; } } const a = new D(1); a.next = new D(2); a.next.back = a; a.next.next = new D(3); a.next.next.back = a.next; a.next = null; console.log(a.n);`,
    prints: ['1'] },
  { name: 'of objects that share one another across a swap',
    source: `const a = new H(); const b = new H(); a.s = new P(1); b.s = new P(2); const t: share<P> | null = a.s; a.s = b.s; b.s = t; console.log(a.s !== null ? a.s.n : 0, b.s !== null ? b.s.n : 0);`,
    prints: ['2 1'] },
  // (the function waits in the promise it waits for: a cycle, noted in JS-INCOMPATIBILITIES.md)
  { name: 'but a function that waits for a promise nobody settles',
    source: `async function f(): Promise<void> { const p = new P(1); await new Promise<void>(d => {}); console.log(p.n); } f(); console.log('end');`,
    prints: ['end'], left: 1 },
  { name: 'of a program that rejects with an object it handles later',
    source: `class E extends Error { p: own<P> = new P(1); } async function f(): Promise<void> { throw new E('mine'); } f().catch(e => { console.log('caught'); }).finally(() => { console.log('finally'); });`,
    prints: ['caught', 'finally'] },
  { name: 'of a function that calls itself by its own name',
    source: `function g(): number { const p = new P(2); const f = (n: number): number => n === 0 ? p.n : f(n - 1); return f(3); } console.log(g(), alive());`,
    prints: ['2 0'] },
  { name: 'of functions that use what is declared after them',
    source: `function g(): () => number { const f = (): number => p.n + h(); const h = (): number => q.n; const p = new P(2); const q = new P(3); return f; } function u(): void { const f = g(); console.log(f(), alive()); } u(); console.log(alive());
function two(): number { const a = (n: number): number => n === 0 ? p.n : b(n - 1); const b = (n: number): number => n === 0 ? 0 : a(n - 1); const p = new P(4); return a(2); } console.log(two(), alive());`,
    prints: ['5 2', '0', '4 0'] },
  { name: 'of module variables of every kind',
    source: `const xs: own<P>[] = [new P(1), new P(2)]; const m = new Map<string, share<P>>(); const s: share<P> = new P(3); m.set('a', s); const f = (): number => s.n; class S { static p: own<P> = new P(4); } console.log(xs.length, m.size, f(), S.p.n);`,
    prints: ['2 1 3 4'] },
  { name: 'of many objects made and let go of in turn',
    source: `const l = new L(); let sum = 0; for (let i = 0; i < 200; i++) { l.fill(50); sum += l.xs[49].n; if (i % 3 === 0) l.xs = []; else l.xs.splice(0, 25); } console.log(sum);`,
    prints: ['8150'] },
]);

const DEEP = 300000;

memoryTests('Structures deeper than the stack', '', [false, true].flatMap(pooled => [
  { name: `a long list${pooled ? ', in the pool' : ''}`, pooled,
    source: `class N { next: own<N> | null; constructor() { this.next = null; } } class Top { first: own<N> | null = null; } const top = new Top();
top.first = new N(); let at = top.first; for (let i = 0; i < ${DEEP}; i++) { at.next = new N(); at = at.next; } at = new N(); console.log(alive()); top.first = null; console.log(alive());`,
    prints: [String(DEEP + 3), '2'] },
  { name: `a deep tree with its children in arrays${pooled ? ', in the pool' : ''}`, pooled,
    source: `class N { below: own<N>[] = []; } class Top { first: own<N> | null = new N(); } const top = new Top();
let at: N | null = top.first; for (let i = 0; i < ${DEEP / 3}; i++) { if (at !== null) { at.below.push(new N()); at.below.push(new N()); at = at.below[1]; } } at = null; console.log(alive()); top.first = null; console.log(alive());`,
    prints: [String(DEEP / 3 * 2 + 2), '1'] },
  { name: `a long list that goes when the program ends${pooled ? ', in the pool' : ''}`, pooled,
    source: `class N { next: own<N> | null; constructor() { this.next = null; } } const first = new N(); let at = first; for (let i = 0; i < ${DEEP}; i++) { at.next = new N(); at = at.next; } console.log('end');`,
    prints: ['end'] },
  { name: `a long list whose use<T> still answers${pooled ? ', in the pool' : ''}`, pooled, notNode: true,
    source: `class N { next: own<N> | null = null; back: use<N> | null = null; n: number = 1; } class Top { first: own<N> | null = new N(); last: use<N> | null = null; } const top = new Top();
let at: N | null = top.first; for (let i = 0; i < 20000; i++) { if (at !== null) { at.next = new N(); at.next.back = at; at = at.next; } } top.last = at; at = null; console.log(top.last?.n ?? -1); top.first = null; console.log(top.last?.n ?? -1);`,
    prints: ['1', '-1'] },
]));

// Objects of several sizes, held and dropped in an order that looks random, each checked when read
const CHURN = `
class A { n: number; constructor(n: number) { this.n = n; } ok(n: number): boolean { return this.n === n; } }
class B extends A { text: string; constructor(n: number) { super(n); this.text = 'text of number ' + n; } ok(n: number): boolean { return this.n === n && this.text === 'text of number ' + n; } }
class C { n: number; more: share<A>; others: share<A>[] = []; constructor(n: number, more: share<A>) { this.n = n; this.more = more; } ok(): boolean { return this.more.ok(this.n) && this.others.every(x => x.ok(x.n)); } }
let seed = 12345;
function random(below: number): number { seed = (seed * 16807) % 2147483647; return Math.floor(seed / 256) % below; }
class Slots { slots: Map<number, share<A>> = new Map<number, share<A>>(); extra: share<A>[] = []; groups: own<C>[] = []; }
const all = new Slots(); let bad = 0; let made = 0;
function make(): share<A> { const n = made++; return random(2) === 0 ? new A(n) : new B(n); }
for (let step = 0; step < 60000; step++) {
  const at = random(200); const what = random(9);
  if (what <= 2) all.slots.set(at, make());
  else if (what === 3) all.slots.delete(at);
  else if (what <= 5) { const x = all.slots.get(at); if (x !== undefined) { all.extra.push(x); if (!x.ok(x.n)) bad++; } }
  else if (what === 6) { const x = all.extra.shift(); if (x !== undefined && !x.ok(x.n)) bad++; }
  else if (what === 7) { all.groups.push(new C(made, new B(made))); made++; for (let i = random(4); i > 0; i--) { const x = all.slots.get(random(200)); if (x !== undefined) all.groups[all.groups.length - 1].others.push(x); } }
  else if (all.groups.length > 20) { const at = random(all.groups.length); if (!all.groups[at].ok()) bad++; all.groups.splice(at, 1 + random(3)); }
  if (all.extra.length > 300) all.extra = all.extra.filter(x => x.n % 2 === 0);
}
let sum = 0; for (const x of all.slots.values()) sum += x.n;
console.log(bad, made, all.slots.size, all.extra.length, all.groups.length, sum);`;

memoryTests('Many objects that come and go', '', [
  { name: 'each block freed', source: CHURN, prints: ['0 26838 138 183 23 3678389'] },
  { name: 'blocks used again', source: CHURN, prints: ['0 26838 138 183 23 3678389'], pooled: true },
]);
