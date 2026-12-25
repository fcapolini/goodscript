/**
 * Ownership mode: a parameter or an element read is not counted where nothing can let go of the
 * object meanwhile. These are programs that do let go of it, each in a way of its own, so the
 * object has to be kept; and some that do not, which have to go on working without
 */

import { memoryTests } from './helpers/ownership-memory.js';

const PRELUDE = `
class P {
  n: number; name: string; kid: own<P> | null = null;
  constructor(n: number) { this.n = n; this.name = 'the object with number ' + n; }
}
class H { o: own<P> | null; constructor(n: number) { this.o = new P(n); } }
class L { xs: own<P>[] = []; constructor(count: number) { for (let i = 0; i < count; i++) this.xs.push(new P(i)); } }
const h = new H(1); const k = new H(2); const l = new L(3);
function clear(): number { h.o = null; k.o = null; return 7; }
function empty(): number { while (l.xs.length > 0) l.xs.pop(); return 8; }
function show(p: P | null, n: number): string { return p === null ? 'none' : p.name + ' and ' + n; }
`;

memoryTests('Parameters that have to be counted', PRELUDE, [
  { name: 'let go of by what the function calls',
    source: `function f(p: P): void { clear(); console.log(p.name); } if (h.o !== null) f(h.o);`,
    prints: ['the object with number 1'] },
  { name: 'let go of by one of two functions that call each other',
    source: `function f(p: P, n: number): string { return n > 0 ? g(p, n - 1) + p.n : p.name; }
function g(p: P, n: number): string { if (n === 1) clear(); return f(p, n) + '-' + p.name.length + '-'; } if (h.o !== null) console.log(f(h.o, 3));`,
    prints: ['the object with number 1-24-1-24-1-24-1'] },
  { name: 'let go of by a later argument',
    source: `console.log(show(h.o, clear()));`,
    prints: ['the object with number 1 and 7'] },
  { name: 'let go of by a later argument, one of two objects being given',
    source: `const first = l.xs.length > 2; console.log(show(first ? h.o : k.o, clear()));`,
    prints: ['the object with number 1 and 7'] },
  { name: 'let go of by a later argument, an element being given',
    source: `console.log(show(l.xs[1], empty()), l.xs.length);`,
    prints: ['the object with number 1 and 8 0'] },
  { name: 'let go of by a later argument, inside another call',
    source: `console.log(show(h.o, Math.max(1, clear() + 1)));`,
    prints: ['the object with number 1 and 8'] },
  { name: 'let go of by a later argument of a method',
    source: `class V { told(p: P | null, n: number): string { return show(p, n); } } console.log(new V().told(h.o, clear()));`,
    prints: ['the object with number 1 and 7'] },
  { name: 'let go of by a later argument, an interface being given',
    source: `interface Named { name: string; say(): string; } class N implements Named { name: string = 'the text of a named one'; say(): string { return this.name; } }
class HN { o: own<Named> | null = new N(); } const hn = new HN(); function drop(): number { hn.o = null; return 3; }
function f(x: Named | null, n: number): string { return x === null ? 'none' : x.say() + n; } console.log(f(hn.o, drop()));`,
    prints: ['the text of a named one3'] },
  { name: 'let go of by a function that is a parameter',
    source: `function f(p: P, then: () => void): void { then(); console.log(p.name); } if (h.o !== null) f(h.o, () => { h.o = null; });`,
    prints: ['the object with number 1'] },
  { name: 'let go of by an object asked for its text',
    source: `class T { toString(): string { clear(); return 'text'; } } const t = new T();
function f(p: P): string { return \`\${t} of \${p.name}\`; } function g(p: P): string { return '' + t + p.name; }
if (h.o !== null) console.log(f(h.o)); h.o = new P(4); console.log(g(h.o));`,
    prints: ['text of the object with number 1', 'textthe object with number 4'] },
  { name: 'let go of by a setter',
    source: `class T { n: number = 0; set to(n: number) { this.n = n; clear(); } } const t = new T();
function f(p: P): void { t.to = 5; console.log(p.name, t.n); } if (h.o !== null) f(h.o);`,
    prints: ['the object with number 1 5'] },
  { name: 'let go of by a getter',
    source: `class T { get it(): number { return clear(); } } const t = new T();
function f(p: P): void { const n = t.it; console.log(p.name, n); } if (h.o !== null) f(h.o);`,
    prints: ['the object with number 1 7'] },
  { name: 'let go of by a constructor',
    source: `class T { n: number; constructor() { this.n = clear(); } } function f(p: P): void { const t = new T(); console.log(p.name, t.n); } if (h.o !== null) f(h.o);`,
    prints: ['the object with number 1 7'] },
  { name: 'let go of by the first value of a field',
    source: `class T { n: number = clear(); } function f(p: P): void { const t = new T(); console.log(p.name, t.n); } if (h.o !== null) f(h.o);`,
    prints: ['the object with number 1 7'] },
  { name: 'let go of by a constructor further up',
    source: `class T { n: number; constructor() { this.n = clear(); } } class U extends T { m: number = 1; }
function f(p: P): void { const t = new U(); console.log(p.name, t.n + t.m); } if (h.o !== null) f(h.o);`,
    prints: ['the object with number 1 8'] },
  { name: 'let go of by a static method',
    source: `class T { static go(): number { return clear(); } } function f(p: P): void { const n = T.go(); console.log(p.name, n); } if (h.o !== null) f(h.o);`,
    prints: ['the object with number 1 7'] },
  { name: 'let go of by the method of only one of the classes',
    source: `class A { go(p: P): string { return p.name; } } class B extends A { go(p: P): string { clear(); return p.name + '!'; } }
function f(a: A, p: P): string { return a.go(p) + p.n; } h.o = new P(3); console.log(f(new A(), h.o), f(new B(), h.o));`,
    prints: ['the object with number 33 the object with number 3!3'] },
  { name: 'let go of by an interface\'s method',
    source: `interface Go { go(p: P): string; } class A implements Go { go(p: P): string { clear(); return p.name; } } class B implements Go { go(p: P): string { return p.name; } }
function f(a: Go, p: P): string { return a.go(p) + p.n; } if (h.o !== null) console.log(f(new A(), h.o), f(new B(), new P(5)));`,
    prints: ['the object with number 11 the object with number 55'] },
  { name: 'let go of by super',
    source: `class A { go(p: P): string { clear(); return p.name; } } class B extends A { twice(p: P): string { return super.go(p) + p.n; } } if (h.o !== null) console.log(new B().twice(h.o));`,
    prints: ['the object with number 11'] },
  { name: 'let go of in a catch and in a finally',
    source: `function f(p: P): void { try { throw new Error('x'); } catch (e) { h.o = null; } console.log(p.name); }
function g(p: P): void { try { console.log(p.n); } finally { k.o = null; } console.log(p.name); } if (h.o !== null) f(h.o); if (k.o !== null) g(k.o);`,
    prints: ['the object with number 1', '2', 'the object with number 2'] },
  { name: 'let go of by a sequence made as it is read',
    source: `function* seq(): Generator<number> { yield 1; clear(); yield 2; } function f(p: P): void { for (const v of seq()) console.log(p.name, v); } if (h.o !== null) f(h.o);`,
    prints: ['the object with number 1 1', 'the object with number 1 2'] },
  { name: 'let go of by a change to the array it is in',
    source: `function pop(p: P): void { l.xs.pop(); console.log(p.name); } function put(p: P): void { l.xs[0] = new P(9); console.log(p.name); }
function cut(p: P): void { l.xs.splice(0, 5); console.log(p.name); } pop(l.xs[2]); put(l.xs[0]); cut(l.xs[1]); console.log(l.xs.length);`,
    prints: ['the object with number 2', 'the object with number 0', 'the object with number 1', '0'] },
  { name: 'let go of by a change to the map or set it is in',
    source: `const m = new Map<string, own<P>>(); m.set('a', new P(5)); m.set('b', new P(6));
function put(p: P): void { m.set('a', new P(7)); console.log(p.name); } function del(p: P): void { m.delete('b'); console.log(p.name); }
const a = m.get('a'); if (a) put(a); const b = m.get('b'); if (b) del(b); console.log(m.size);`,
    prints: ['the object with number 5', 'the object with number 6', '1'] },
  { name: 'let go of by an array method that calls back',
    source: `function f(p: P): void { [1].forEach(() => { clear(); }); console.log(p.name); } if (h.o !== null) f(h.o);`,
    prints: ['the object with number 1'] },
  { name: 'let go of with what holds it',
    source: `class Top { h: own<H> | null = new H(3); } const top = new Top(); function f(p: P): void { top.h = null; console.log(p.name); } if (top.h !== null && top.h.o !== null) f(top.h.o);`,
    prints: ['the object with number 3'] },
  { name: 'let go of by giving a module variable another object',
    source: `let v: own<P> = new P(3); function f(p: P): void { v = new P(4); console.log(p.name); } f(v); console.log(v.n);`,
    prints: ['the object with number 3', '4'] },
  { name: 'let go of by giving a module variable of several types a number',
    source: `let v: P | number = new P(3); function f(p: P): void { v = 4; console.log(p.name); } function kind(): string { return typeof v; } if (typeof v !== 'number') f(v); console.log(kind());`,
    prints: ['the object with number 3', 'number'] },
  { name: 'given another object by the function',
    source: `function f(p: P): string { let s = p.name; p = new P(8); s += p.n; return s; } if (h.o !== null) console.log(f(h.o), h.o.n);`,
    prints: ['the object with number 18 1'] },
  { name: 'in a function used as a value',
    source: `function f(p: P): string { return p.name; } const g: (p: P) => string = f; const pick = l.xs.length > 5 ? f : (p: P): string => 'n' + p.n;
if (h.o !== null) console.log(g(h.o), pick(h.o), l.xs.map(f).length);`,
    prints: ['the object with number 1 n1 3'] },
  { name: 'kept by a function that is returned',
    source: `function f(p: P): () => string { return () => p.name; } const g = h.o === null ? null : f(h.o); clear(); if (g !== null) console.log(g());`,
    prints: ['the object with number 1'] },
  { name: 'of a function with the name of a local one',
    source: `function look(p: P): string { return p.name; } function f(p: P): string { const look = (q: P): string => { clear(); return q.name; }; return look(p) + p.n; }
if (h.o !== null) console.log(look(h.o), f(h.o));`,
    prints: ['the object with number 1 the object with number 11'] },
]);

memoryTests('Elements that have to be counted', PRELUDE, [
  { name: 'let go of by the rest of a sum',
    source: `console.log(l.xs[1].n + empty(), l.xs.length);`,
    prints: ['9 0'] },
  { name: 'let go of by the rest of a text',
    source: `const yes = l.xs.length > 0; console.log((yes ? l.xs[1].name : '') + empty()); console.log(l.xs.length);`,
    prints: ['the object with number 18', '0'] },
  { name: 'let go of by the arguments of a method of its text',
    source: `console.log(l.xs[1].name.padEnd(empty() + 20, '.'));`,
    prints: ['the object with number 1....'] },
  { name: 'let go of by its own method',
    source: `class Q { name: string = 'the text of an element'; go(): string { while (qs.length > 0) qs.pop(); return this.name; } } const qs: own<Q>[] = [new Q()]; console.log(qs[0].go(), qs.length);`,
    prints: ['the text of an element 0'] },
  { name: 'let go of by a method of what it holds',
    source: `class Q { name: string = 'the text of a part'; go(): string { while (l.xs.length > 0) l.xs.pop(); ws.pop(); return this.name; } } class W { q: own<Q> = new Q(); }
const ws: own<W>[] = [new W()]; console.log(ws[0].q.go(), ws.length);`,
    prints: ['the text of a part 0'] },
  { name: 'let go of when the variable that leads to it is given its value',
    source: `class T { n: number; name: string; xs: own<T>[] = []; constructor(n: number) { this.n = n; this.name = 'node number ' + n; } }
function tree(n: number): own<T> { const t = new T(n); if (n > 0) { t.xs.push(tree(n - 1)); t.xs.push(tree(n - 1)); } return t; }
let t: T = tree(4); while (t.xs.length > 0) { t = t.xs[1]; console.log(t.name); }`,
    prints: ['node number 3', 'node number 2', 'node number 1', 'node number 0'] },
  { name: 'let go of when the variable that leads to it is given its number',
    source: `class T { n: number = 5; xs: own<T>[] = []; } function make(): own<T> { const t = new T(); t.xs.push(new T()); return t; }
let v: T | number = make(); if (typeof v !== 'number') v = v.xs[0].n; console.log(v);`,
    prints: ['5'] },
  { name: 'kept in a variable, the array emptied',
    source: `const p = l.xs[2]; empty(); console.log(p.name); function f(): string { const q = l.xs[0]; empty(); return q.name; } l.xs.push(new P(6)); console.log(f());`,
    prints: ['the object with number 2', 'the object with number 6'] },
  { name: 'given back by a function, the array emptied',
    source: `const ss: share<P>[] = [new P(0), new P(1)]; function f(i: number): share<P> { return ss[i]; } const p = f(1); while (ss.length > 0) ss.pop(); console.log(p.name);`,
    prints: ['the object with number 1'] },
  { name: 'walked over, the array emptied',
    source: `class T { kids: own<P>[] = [new P(1), new P(2)]; } const ts: own<T>[] = [new T()]; for (const p of ts[0].kids) { ts.pop(); console.log(p.name); }`,
    prints: ['the object with number 1', 'the object with number 2'] },
  { name: 'tested, and let go of by the other side of the test',
    source: `if (l.xs[1].n === 1 && empty() === 8) console.log('both'); console.log(l.xs.length);`,
    prints: ['both', '0'] },
]);

memoryTests('Objects that need no counting', PRELUDE, [
  { name: 'walked down a tree and a list',
    source: `class T { n: number; a: own<T> | null = null; b: own<T> | null = null; constructor(n: number) { this.n = n; } }
function make(d: number): own<T> { const t = new T(d); if (d > 0) { t.a = make(d - 1); t.b = make(d - 1); } return t; }
function sum(t: T | null): number { if (t === null) return 0; return t.n + sum(t.a) + sum(t.b); }
function depth(t: T): number { let d = 0; let at: T | null = t; while (at !== null) { d += 1; at = at.a; } return d; }
const t = make(6); console.log(sum(t), sum(make(3)), depth(t));`,
    prints: ['120 11 7'] },
  { name: 'read past the end of an array',
    source: `function name(p: P | undefined): string { return p === undefined ? 'nothing' : p.name; } console.log(name(l.xs[1]), name(l.xs[3]), name(l.xs[-1]));`,
    prints: ['the object with number 1 nothing nothing'] },
  { name: 'made into another object by a function and by a method',
    source: `class V { x: number; y: number; constructor(x: number, y: number) { this.x = x; this.y = y; } plus(o: V): own<V> { return new V(this.x + o.x, this.y + o.y); } static dot(a: V, b: V): number { return a.x * b.x + a.y * b.y; } }
function add(a: V, b: V): own<V> { return new V(a.x + b.x, a.y + b.y); } const vs: own<V>[] = [new V(1, 2), new V(3, 4)];
console.log(add(vs[0], add(vs[0], vs[1])).y, vs[0].plus(vs[1]).plus(vs[1]).x, V.dot(vs[0], vs[1]));`,
    prints: ['8 7 11'] },
  { name: 'given to a method that a class and its subclass have',
    source: `class A { k: number = 1; like(o: A): boolean { return this.k === o.k; } } class B extends A { like(o: A): boolean { return super.like(o) || o.k === 2; } }
function f(a: A, b: A): boolean { return a.like(b); } console.log(f(new A(), new B()), f(new B(), new A()));`,
    prints: ['true true'] },
  { name: 'given back, and kept by what is made of them',
    source: `class S { p: share<P>; constructor(p: share<P>) { this.p = p; } } function older(a: share<P>, b: share<P>): share<P> { return a.n > b.n ? a : b; } function wrap(p: share<P>): own<S> { return new S(p); }
const ss: share<P>[] = [new P(1), new P(2)]; const p = older(ss[0], ss[1]); let q: share<P> | null = new P(12); const s = wrap(q); q = null; while (ss.length > 0) ss.pop(); console.log(p.name, s.p.name);`,
    prints: ['the object with number 2 the object with number 12'] },
  { name: 'changed where they are',
    source: `function up(p: P, by: number): void { p.n = p.n + by; p.name = p.name + '!'; } up(l.xs[1], 5); l.xs[2].n = l.xs[1].n * 2; l.xs[2].n++; console.log(l.xs[1].n, l.xs[1].name, l.xs[2].n);`,
    prints: ['6 the object with number 1! 13'] },
  { name: 'left out by the caller',
    source: `function f(n: number, p?: P): string { return p === undefined ? 'none ' + n : p.name; } console.log(f(1), f(2, l.xs[0]), f(3, new P(4)));`,
    prints: ['none 1 the object with number 0 the object with number 4'] },
  { name: 'given to a generic function and a generic class',
    source: `class B<T> { v: T; constructor(v: T) { this.v = v; } same(o: B<T>): boolean { return this.v === o.v; } } function first<T>(p: P, xs: T[]): string { return p.name + xs.length; }
const b = new B<number>(1); console.log(b.same(new B<number>(1)), first(l.xs[0], [1, 2]));`,
    prints: ['true the object with number 02'] },
]);
