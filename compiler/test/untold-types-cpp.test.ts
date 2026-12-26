/**
 * let x;, let x = null; and const xs = []
 * What they are given, and where they go, says so: see frontend/untold-types.ts.
 */

import { describe, it, expect, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import ts from 'typescript';
import { CppHarness, hasCompiler, type Mode } from './helpers/cpp.js';

const CASES: Record<string, string> = {
  'arrays that are empty at first': `
{ const graph = []; for (let i = 0; i < 2; i++) { const arr = []; for (let j = 0; j < 2; j++) arr.push(i * j); graph.push(arr); } console.log(graph); }
{ const xs = []; xs.push(1); xs.push('a'); console.log(xs); const ys = []; ys[0] = 5; ys[1] = 6; console.log(ys); }
{ const xs = []; for (const n of [1, 2, 3]) if (n > 1) xs.push({ n, s: 'a' }); console.log(xs, xs.map(x => x.n), xs[0].s); for (const x of xs) console.log(x.n); }
{ const a = []; a.unshift(2); a.push(3); const b = []; b.push(9); console.log(a, b); const m = []; m[2] = 'z'; console.log(m.length, m[2]); const nn = []; nn.push(null); nn.push(3); console.log(nn); }`,
  'arrays that go somewhere': `
{ class E { constructor(public a: number) {} } function f(): [E[], number] { const m = []; let t = 0; for (let i = 0; i < 3; i++) { m.push(new E(i)); t += i; } return [m, t]; } console.log(f()[0].length, f()[1]); }
{ function g(a: number[]): number { return a.length; } const xs = []; xs.push(4); console.log(g(xs)); const add = (n: number): void => { xs.push(n); }; add(3); console.log(xs); }
{ let row = []; const out = []; for (let i = 0; i < 4; i++) { row.push(i); if (row.length === 2) { out.push(row); row = []; } } console.log(out, row); }
{ const q = []; q.push([0, 1]); q.push([2, 3]); while (q.length > 0) { const [a, b] = q.shift()!; console.log(a + b); } const st = []; st.push('x'); console.log(st.pop(), st.pop(), st.length); }
{ const o = { list: [], n: 1 }; console.log(o.list.length, o.n); const e = []; console.log(e, e.length); const c = [].concat([1, 2] as never[]); console.log(c); }`,
  'given a value later': `
{ let s; s = 'a'; console.log(s + 'b'); }
{ let i, t = 0; for (i = 0; i < 3; i++) t += i; console.log(i, t); }
{ let xs = []; xs = [1, 2]; console.log(xs); let m = null; m = 3; console.log(m); let u = undefined; u = 'q'; console.log(u); }`,
  'lists, searches and choices': `
class Node { next: Node | null = null; constructor(public v: number) {} } let head = null; for (let i = 0; i < 3; i++) { const n = new Node(i); n.next = head; head = n; } let cur = head; while (cur) { console.log(cur.v); cur = cur.next; }
let best = null; for (const x of [3, 9, 4]) if (best === null || x > best) best = x; console.log(best);
let found; for (const x of ['a', 'bb']) if (x.length > 1) found = x; console.log(found); let none; for (const x of ['a']) if (x.length > 1) none = x; console.log(none, none === undefined, none ?? 'z');
let msg; if (best! > 5) { msg = 'big'; } else { msg = 'small'; } console.log(msg.length, \`\${msg}\`);
let mixed; mixed = 1; console.log(mixed + 1); mixed = 'one'; console.log(mixed.length, mixed);`,
  'closures and several at once': `
let timer; let count = 0; const start = (): void => { timer = 5; count++; }; const show = (): void => { console.log(timer, count); }; show(); start(); show(); const use = (): number => timer * 2 + 1; console.log(use());
let cb; cb = (n: number): number => n + 1; console.log(cb(2)); let fact; fact = (n: number): number => n < 2 ? 1 : n * fact(n - 1); console.log(fact(5));
let a, b, c; a = 1; b = 'x'; c = [1, 2]; console.log(a, b, c, c.length); let i1, j1; if (a > 0) { i1 = 1; j1 = 0; } else { i1 = 0; j1 = 1; } console.log(i1 - j1);
let grid; grid = Array(2); for (let i = 0; i < 2; i++) { grid[i] = []; for (let j = 0; j < 2; j++) grid[i].push(i + j); } console.log(grid); let empty; empty = []; empty.push('k'); console.log(empty);
let k; for (const x of [1, 2, 3]) { k = x; if (k === 2) break; } console.log(k); let m; m = new Map<string, number>(); m.set('a', 1); console.log(m.get('a')); let e; try { throw new Error('boom'); } catch (x) { e = x as Error; } console.log(e.message);
let t; switch (a) { case 1: t = 'one'; break; default: t = 'other'; } console.log(t); let s = undefined; const later = (): string => s ?? 'unset'; console.log(later()); s = 'set'; console.log(later());`,
  'objects, classes and generic functions': `
class Shape { constructor(public n: string) {} area(): number { return 0; } } class Sq extends Shape { constructor(public s: number) { super('sq'); } area(): number { return this.s * this.s; } } class Ci extends Shape { constructor() { super('ci'); } area(): number { return 3; } }
const shapes = []; shapes.push(new Sq(2)); shapes.push(new Ci()); console.log(shapes.map(s => s.area()), shapes[0].n); for (const s of shapes) console.log(s.n);
function total(list: Shape[]): number { let t = 0; for (const s of list) t += s.area(); return t; } const mine = []; mine.push(new Sq(3)); console.log(total(mine)); let pick; if (shapes.length > 5) pick = new Sq(1); else pick = new Ci(); console.log(pick.n);
class Bag { items = []; tag = 'b'; add(s: string): this { this.items.push(s); return this; } get size(): number { return this.items.length; } } console.log(new Bag().add('x').add('y').items, new Bag().size);
const pairs = []; for (const [k, v] of Object.entries({ a: 1, b: 2 })) pairs.push([k, v]); console.log(pairs); const objs = []; objs.push({ id: 1, tags: ['a'] }); objs.push({ id: 2, tags: [] }); console.log(objs, objs.filter(o => o.tags.length).length);
function group(xs: number[]): number[][] { const out = []; let cur = []; for (const x of xs) { if (cur.length && x < cur[cur.length - 1]) { out.push(cur); cur = []; } cur.push(x); } if (cur.length > 0) out.push(cur); return out; } console.log(group([1, 2, 1, 5, 3]));
function gen<T>(xs: T[]): T[] { const out = []; for (const x of xs) out.unshift(x); return out; } console.log(gen([1, 2]), gen(['a', 'b'])); const nn = []; nn.push(null); nn.push(3); console.log(nn); const sorted = []; for (const x of [3, 1, 2]) sorted.push(x); sorted.sort((a, b) => a - b); console.log(sorted, sorted.indexOf(2), sorted.join('+'));
const st = []; st.push('x'); const top = st.pop(); console.log(top, st.pop(), st.length); const q = []; q.push(1, 2, 3); let sum = 0; while (q.length) sum += q.shift()!; console.log(sum); const nested = []; nested.push([]); nested[0].push(4); console.log(nested);`,
};

const options: ts.CompilerOptions = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 };

describe.skipIf(!hasCompiler())('Variables that do not say what they hold', () => {
  const cpp = new CppHarness();
  afterAll(() => cpp.dispose());

  for (const mode of ['gc', 'ownership'] as Mode[]) {
    it.each(Object.entries(CASES))(`%s (${mode})`, (_, code) => {
      const source = `${code}\nexport {};\n`;
      const js = ts.transpileModule(source, { compilerOptions: options }).outputText;
      const node = execFileSync('node', ['--input-type=module', '-e', js]).toString().trim().split('\n');
      expect(cpp.run(source, mode)).toEqual(node);
    }, 60000);
  }
});
