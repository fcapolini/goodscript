/**
 * Ownership mode: collections changed while they are gone through, and functions let go of
 * while they run
 */

import { memoryTests } from './helpers/ownership-memory.js';

const PRELUDE = `
class P {
  n: number; name: string;
  constructor(n: number) { this.n = n; this.name = 'the object with number ' + n; }
}
class L { xs: own<P>[] = []; ys: share<P>[] = []; fill(count: number): void { for (let i = 0; i < count; i++) this.xs.push(new P(i)); } }
class M { m: Map<string, own<P>> = new Map<string, own<P>>(); s: Set<own<P>> = new Set<own<P>>(); }
const l = new L(); const m = new M();
`;

memoryTests('Collections changed while they are gone through', PRELUDE, [
  { name: 'an array replaced in a for...of',
    source: `l.fill(3); for (const p of l.xs) { l.xs = []; console.log(p.name); } console.log(l.xs.length);`,
    prints: ['the object with number 0', 'the object with number 1', 'the object with number 2', '0'] },
  { name: 'an array emptied in a for...of',
    source: `l.fill(3); for (const p of l.xs) { l.xs.splice(0, l.xs.length); console.log(p.name); } console.log(l.xs.length);`,
    prints: ['the object with number 0', '0'] },
  { name: 'an array that grows in a for...of',
    source: `l.fill(3); let c = 0; for (const p of l.xs) { if (l.xs.length < 500) l.fill(100); c += p.name.length > 0 ? 1 : 0; } console.log(c);`,
    prints: ['503'] },
  { name: 'an array replaced in forEach',
    source: `l.fill(2); l.xs.forEach(p => { l.xs = []; console.log(p.name); });`,
    prints: ['the object with number 0', 'the object with number 1'] },
  { name: 'an array emptied in map',
    source: `l.fill(3); const names = l.xs.map(p => { l.xs = []; return p.name; }); console.log(names.length, names[2]);`,
    prints: ['3 the object with number 2'] },
  { name: 'an array shortened in forEach',
    source: `l.fill(4); l.xs.forEach(p => { l.xs.pop(); console.log(p.name); });`,
    prints: ['the object with number 0', 'the object with number 1'] },
  { name: 'an array that grows in forEach',
    source: `l.fill(2); l.xs.forEach(p => { l.fill(500); console.log(p.name); }); console.log(l.xs.length);`,
    prints: ['the object with number 0', 'the object with number 1', '1002'] },
  { name: 'an array emptied in some, every, find and reduce',
    source: `l.fill(3); console.log(l.xs.some(p => { l.xs = []; return p.n === 2; }));
l.fill(3); console.log(l.xs.every(p => { l.xs = []; return p.name.length > 5; }));
l.fill(3); console.log(l.xs.findIndex(p => { l.xs = []; return p.n === 2; }));
l.fill(3); console.log(l.xs.reduce((a, p) => { l.xs = []; return a + p.n; }, 0));`,
    prints: ['true', 'true', '2', '3'] },
  { name: 'an array replaced while it is sorted',
    source: `for (let i = 0; i < 20; i++) l.ys.push(new P(19 - i)); const ys = l.ys; l.ys.sort((a, b) => { l.ys = []; return a.n - b.n; }); console.log(ys[0].name, ys[19].n, l.ys.length);`,
    prints: ['the object with number 0 19 0'] },
  { name: 'an array put into itself',
    source: `l.ys.push(new P(1)); for (let i = 0; i < 100; i++) l.ys.push(l.ys[0]); l.ys = l.ys.concat(l.ys); console.log(l.ys.length, l.ys[201].name);`,
    prints: ['202 the object with number 1'] },
  { name: 'a map whose entries are deleted in a for...of',
    source: `for (let i = 0; i < 4; i++) m.m.set('k' + i, new P(i)); for (const [k, p] of m.m) { m.m.delete(k); m.m.delete('k2'); console.log(k, p.name); } console.log(m.m.size);`,
    prints: ['k0 the object with number 0', 'k1 the object with number 1', 'k3 the object with number 3', '0'] },
  { name: 'a map replaced in a for...of',
    source: `for (let i = 0; i < 2; i++) m.m.set('k' + i, new P(i)); for (const [k, p] of m.m) { m.m = new Map<string, own<P>>(); console.log(k, p.name); } console.log(m.m.size);`,
    prints: ['k0 the object with number 0', 'k1 the object with number 1', '0'] },
  { name: 'a map cleared in forEach',
    source: `for (let i = 0; i < 3; i++) m.m.set('k' + i, new P(i)); m.m.forEach((p, k) => { m.m.clear(); console.log(k, p.name); }); console.log(m.m.size);`,
    prints: ['k0 the object with number 0', '0'] },
  { name: 'a map that grows in a for...of',
    source: `m.m.set('k', new P(0)); let c = 0; for (const [k, p] of m.m) { if (m.m.size < 300) m.m.set('n' + c, new P(c)); c += p.name.length > 0 && k.length > 0 ? 1 : 0; } console.log(c);`,
    prints: ['300'] },
  { name: 'the values of a map, taken before it is cleared',
    source: `m.m.set('a', new P(1)); m.m.set('b', new P(2)); for (const p of m.m.values()) { m.m.clear(); console.log(p.name); }`,
    // (values() is an array of its own here, and not a view of the map)
    prints: ['the object with number 1', 'the object with number 2'], notNode: true },
  { name: 'a set cleared in a for...of',
    source: `m.s.add(new P(1)); m.s.add(new P(2)); for (const p of m.s) { m.s.clear(); console.log(p.name); } console.log(m.s.size);`,
    prints: ['the object with number 1', '0'] },
  { name: 'a key that is the text of an object that goes',
    source: `const p = new P(1); m.m.set(p.name, new P(2)); for (const k of m.m.keys()) { m.m.clear(); console.log(k); }`,
    prints: ['the object with number 1'] },
  { name: 'an array walked by an index, its elements replaced',
    source: `l.fill(3); for (let i = 0; i < l.xs.length; i++) { const p = l.xs[i]; l.xs[i] = new P(p.n + 10); console.log(p.n, l.xs[i].n); }`,
    prints: ['0 10', '1 11', '2 12'] },
]);

const FUNCTIONS = `
class P { n: number; name: string; constructor(n: number) { this.n = n; this.name = 'the object with number ' + n; } }
class C { f: (() => void) | null = null; fs: (() => void)[] = []; m: Map<string, () => void> = new Map<string, () => void>(); }
const c = new C();
`;

memoryTests('Functions let go of while they run', FUNCTIONS, [
  { name: 'a field that clears itself',
    source: `function put(): void { const p = new P(1); c.f = (): void => { c.f = null; console.log(p.name); }; } put(); if (c.f !== null) c.f(); console.log(c.f === null);`,
    prints: ['the object with number 1', 'true'] },
  { name: 'a field that replaces itself',
    source: `function put(n: number): void { const p = new P(n); c.f = (): void => { put(n + 1); console.log(p.name); }; } put(1); c.f?.(); c.f?.();`,
    prints: ['the object with number 1', 'the object with number 2'] },
  { name: 'a variable that replaces itself',
    source: `const p = new P(1); let f = (): string => { f = (): string => 'other'; return p.name; }; console.log(f(), f());`,
    prints: ['the object with number 1 other'] },
  { name: 'a local variable that replaces itself',
    source: `function go(): void { const p = new P(1); let f = (): string => 'none'; f = (): string => { f = (): string => 'other'; return p.name; }; console.log(f(), f()); } go();`,
    prints: ['the object with number 1 other'] },
  { name: 'none, but a function with the name of a variable that is replaced',
    source: `function write(n: number): string { return 'n' + n; } function go(): string { let write = 'a'; write = write + 'b'; return write; } console.log(write(1), go());`,
    prints: ['n1 ab'] },
  { name: 'an element that empties its array',
    source: `function put(n: number): void { const p = new P(n); c.fs.push((): void => { c.fs = []; console.log(p.name); }); } put(1); c.fs[0](); console.log(c.fs.length);`,
    prints: ['the object with number 1', '0'] },
  { name: 'an element that takes itself out',
    source: `function put(n: number): void { const p = new P(n); c.fs.push((): void => { c.fs.splice(0, 1); console.log(p.name); }); } put(1); put(2); c.fs[0](); console.log(c.fs.length);`,
    prints: ['the object with number 1', '1'] },
  { name: 'an element that adds many more',
    source: `function put(n: number): void { const p = new P(n); c.fs.push((): void => { for (let i = 0; i < 100; i++) put(i); console.log(p.name); }); } put(1); c.fs[0](); console.log(c.fs.length);`,
    prints: ['the object with number 1', '101'] },
  { name: 'listeners that remove themselves as they are called',
    source: `function put(k: string, n: number): void { const p = new P(n); c.m.set(k, (): void => { c.m.delete(k); console.log(p.name); }); }
put('a', 1); put('b', 2); for (const [k, f] of c.m) f(); console.log(c.m.size);`,
    prints: ['the object with number 1', 'the object with number 2', '0'] },
  { name: 'a value of a map that deletes itself',
    source: `function put(n: number): void { const p = new P(n); c.m.set('a', (): void => { c.m.delete('a'); console.log(p.name, c.m.size); }); } put(1); const f = c.m.get('a'); if (f !== undefined) f();`,
    prints: ['the object with number 1 0'] },
  { name: 'a function given to another, its place taken',
    source: `function put(n: number): void { const p = new P(n); c.f = (): void => { console.log(p.name); }; } function call(f: () => void): void { c.f = null; f(); } put(1); if (c.f !== null) call(c.f);`,
    prints: ['the object with number 1'] },
  { name: 'a timer that starts the next one',
    source: `let left = 3; function next(): void { const p = new P(left); setTimeout(() => { left--; if (left > 0) next(); console.log(p.name); }, 1); } next();`,
    prints: ['the object with number 3', 'the object with number 2', 'the object with number 1'] },
  { name: 'an interval that stops itself',
    source: `function go(): void { const p = new P(1); const id = setInterval(() => { clearInterval(id); console.log(p.name); }, 1); } go();`,
    prints: ['the object with number 1'] },
  { name: 'a function that calls itself after its variable is given another',
    source: `function go(): void { const p = new P(3); let f = (n: number): number => 0; const g = (n: number): number => n === 0 ? p.n : f(n - 1); f = g; console.log(f(5)); f = (n: number): number => -1; console.log(g(5)); } go();`,
    prints: ['3', '-1'], left: 0 },
]);
