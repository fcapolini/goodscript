/**
 * Array(n) where nothing says what the array holds
 * What is put into it, and where it goes, says so: see frontend/untold-types.ts.
 */

import { describe, it, expect, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import ts from 'typescript';
import { CppHarness, hasCompiler, type Mode } from './helpers/cpp.js';

const CASES: Record<string, string> = {
  'filled by a loop': `
const transpose = (graph: number[][]): number[][] => {
  const t = Array(graph.length);
  for (let i = 0; i < graph.length; ++i) { t[i] = []; }
  for (let i = 0; i < graph.length; ++i) for (let j = 0; j < graph[i].length; ++j) t[graph[i][j]].push(i);
  return t;
};
console.log(transpose([[1, 2], [2], [0]]));
const init = (N: number): [number, number][][] => { const g = Array(N); for (let i = 0; i < N; ++i) g[i] = []; return g; };
const g = init(3); g[0].push([1, 4]); g[2].push([0, 9]); console.log(g);
const squares = new Array(5); for (let i = 0; i < 5; i++) squares[i] = i * i; console.log(squares, squares.length, squares[2] + 1);
const names = Array(2); names[0] = 'a'; names[1] = 'b'; console.log(names.join('-'), names);
const grid = new Array(2); for (let i = 0; i < 2; i++) { grid[i] = new Array(3); for (let j = 0; j < 3; j++) grid[i][j] = i * j; } console.log(grid);
const g2 = new Array(2); for (let i = 0; i < 2; i++) g2[i] = new Array(3).fill(0); g2[1][2] = 7; console.log(g2);
const adj = Array(3); for (let i = 0; i < 3; i++) adj[i] = []; adj[0].push('x'); adj[2].push('y', 'z'); console.log(adj);`,
  'without anything in it': `
console.log([...Array(5).keys()], [...Array(3).keys()].map(i => [i + 1]), Array(3).fill(null).map(() => 0), Array(3).fill(undefined).map((_, i) => i * 2));
console.log(new Array(4).join('ab'), Array(3).fill(null).length, [...Array(2)], [...new Array(3)].map((_, i) => i));
console.log(Array.from(Array(3), (_, i) => i * i), Array.from(Array(3).keys()));
for (const x of Array(2)) console.log(x);
const m = Array(2).fill(null).map(() => Array(3).fill(0)); m[1][1] = 5; console.log(m);
const m2 = new Array(2).fill(null).map(() => new Array(3).fill(false)); m2[0][2] = true; console.log(m2);
const board: string[][] = Array(2).fill(null).map(() => Array(2).fill('.')); board[0][1] = 'x'; console.log(board.map(r => r.join('')).join('/'));
Array(2).fill(undefined).forEach((_, i) => console.log('row', i));
function* gen(): Generator<number> { let i = 0; while (true) yield i++; }
const it = gen(); console.log(Array(3).fill(undefined).map(() => it.next().value));
const parent: (number | null)[] = Array(3).fill(null); parent[1] = 4; console.log(parent);
const seen: (string | undefined)[] = new Array(2).fill(undefined); seen[0] = 'q'; console.log(seen, seen[1] === undefined);`,
  'asked what is not there yet': `
function fib(n: number): number { const memo = new Array(n + 1);
  const go = (k: number): number => { if (k < 2) return k; if (memo[k] !== undefined) return memo[k]; memo[k] = go(k - 1) + go(k - 2); return memo[k]; };
  return go(n); }
console.log(fib(50));
function path(n: number): number[] { const parent = Array(n).fill(null); parent[0] = -1; for (let i = 1; i < n; i += 2) parent[i] = i - 1;
  const out: number[] = []; for (let i = 0; i < n; i++) { if (parent[i] !== null) { const u = parent[i]!; out.push(u + 1); } else out.push(-9); } console.log(parent); return out; }
console.log(path(5));
function use(p: (number | null)[]): number { let s = 0; for (let i = 0; i < p.length; i++) { if (p[i] === null) p[i] = i; else s += p[i]!; } return s; }
const q = Array(4).fill(null); console.log(use(q), use(q), q); let v = 3; while (q[v] !== null && v > 0) { const u = q[v]!; v = u - 1; } console.log(v);
const buckets = new Array(3); for (const x of [1, 5, 4, 7]) { const b = x % 3; if (!buckets[b]) buckets[b] = []; buckets[b].push(x); } console.log(buckets[1], buckets[2], buckets[0]);
const count = new Array(3); for (const x of [0, 1, 1]) count[x] = (count[x] ?? 0) + 1; console.log(count[0], count[1], count[2]);
class Node { constructor(public v: number) {} } const nodes = Array(3); nodes[1] = new Node(4); console.log(nodes[1].v, nodes[0] === undefined, nodes[2] ? 'y' : 'n');
class Table { private rows = new Array(3); set(i: number, s: string): void { this.rows[i] = s; } get(i: number): string { return this.rows[i] ?? 'none'; } }
const t = new Table(); t.set(1, 'one'); console.log(t.get(1), t.get(2));
const mixed = Array(3); mixed[0] = 1; mixed[1] = 'two'; mixed[2] = true; console.log(mixed);`,
  'in fields, tables and searches': `
const hits = new Array(4); for (const x of [1, 2, 2]) { if (!hits[x % 4]) hits[x % 4] = 0; hits[x % 4]++; hits[x % 4] += 2; } console.log(hits[1], hits[2], hits[1] + hits[2]);
const b = Array(5); const at = (n: number): number => n * 7 % 5; for (const n of [3, 8, 4]) { if (b[at(n)] === undefined) b[at(n)] = []; b[at(n)].push(n); }
for (let i = 0; i < 5; i++) if (b[i]) console.log(i, b[i], b[i].length); else console.log(i, 'empty');
function grid(n: number): number[][] { const g = new Array(n); for (let i = 0; i < n; i++) { g[i] = new Array(n); for (let j = 0; j < n; j++) g[i][j] = i === j ? 1 : 0; } return g; } console.log(grid(3));
type E = { to: number; w: number }; const edges = new Array(3); for (let i = 0; i < 3; i++) edges[i] = []; edges[0].push({ to: 1, w: 2 }); const add = (from: number, e: E): void => { edges[from].push(e); }; add(1, { to: 2, w: 5 }); console.log(edges);
for (const list of edges) for (const e of list) console.log(e.to, e.w);
const cache = Array(10).fill(undefined); const sq = (n: number): number => cache[n] ?? (cache[n] = n * n); console.log(sq(3), sq(3), cache[4]);
const words = new Array(3); words[0] = 'x'; words[1] = words[0] + 'y'; words[2] = words[1] + words[0]; console.log(words, words.map(w => w.length), words.length);
function lis(a: number[]): number { const dp = new Array(a.length).fill(1); for (let i = 1; i < a.length; i++) for (let j = 0; j < i; j++) if (a[j] < a[i]) dp[i] = Math.max(dp[i], dp[j] + 1); return Math.max(...dp); } console.log(lis([3, 1, 4, 1, 5, 9, 2, 6]));
function gen<T>(n: number, v: T): T[] { const out = new Array(n); for (let i = 0; i < n; i++) out[i] = v; return out; } console.log(gen(2, 'a'), gen(3, 1));`,
  'in classes and in each other': `
class Matrix { private cells: number[][]; private marks = new Array(4); constructor(public n: number) { this.cells = new Array(n); for (let i = 0; i < n; i++) this.cells[i] = new Array(n).fill(i); }
  mark(i: number): this { this.marks[i] = true; return this; } show(): string { return this.cells.map(r => r.join(',')).join(';') + this.marks.filter(m => m).length; } }
console.log(new Matrix(3).mark(1).mark(2).show());
class Heap<T> { private items: T[]; private n = 0; constructor(size: number) { this.items = new Array(size); } add(x: T): void { this.items[this.n++] = x; } first(): T | undefined { return this.n > 0 ? this.items[0] : undefined; } }
const h = new Heap<string>(4); console.log(h.first()); h.add('z'); console.log(h.first());
class Node { next: Node | null = null; constructor(public key: string) {} }
class HashTable { private table = new Array(5); put(k: string): void { const n = new Node(k); const i = k.length % 5; n.next = this.table[i] ?? null; this.table[i] = n; } has(k: string): boolean { let n: Node | null = this.table[k.length % 5] ?? null; while (n) { if (n.key === k) return true; n = n.next; } return false; } }
const ht = new HashTable(); ht.put('ab'); ht.put('cd'); ht.put('x'); console.log(ht.has('ab'), ht.has('zz'), ht.has('x'), ht.has('four'));
const tri = Array(4); for (let i = 0; i < 4; i++) { const row = Array(i + 1); row[0] = 1; row[i] = 1; for (let j = 1; j < i; j++) row[j] = tri[i - 1][j - 1] + tri[i - 1][j]; tri[i] = row; } console.log(tri);
const fns = Array(2); fns[0] = (x: number): number => x + 1; fns[1] = (x: number): number => x * 2; console.log(fns[0](3), fns[1](3));
const order = new Array(3); let pos = 3; for (const x of ['a', 'b', 'c']) order[--pos] = x; console.log(order.join(''), order.indexOf('b'), order.includes('q')); const [p0, p1] = order; console.log(p0 + p1);
const visited = new Array(5).fill(false); visited[2] = true; console.log(visited.filter(Boolean).length, visited); const copy = [...visited]; copy[0] = true; console.log(visited[0], copy[0]);`,
  'of objects, maps and unions': `
// names of the program's own, unions and nested functions
type Cell = 'x' | 'o' | null; const board = Array(3).fill(null); const play = (i: number, c: Cell): void => { board[i] = c; }; play(1, 'x'); console.log(board, board[0] === null);
interface Pt { x: number; y: number } const pts = new Array(2); const mk = (x: number): Pt => ({ x, y: x * 2 }); pts[0] = mk(1); pts[1] = mk(2); console.log(pts, pts[1].y); console.log(pts.map(p => p.x + p.y));
enum Color { Red, Blue } const cs = Array(2); cs[0] = Color.Blue; cs[1] = Color.Red; console.log(cs, cs[0] === Color.Blue);
const maps = new Array(2); for (let i = 0; i < 2; i++) maps[i] = new Map<string, number>(); maps[0].set('a', 1); console.log(maps[0].get('a'), maps[1].size);
const sets = Array(2).fill(null).map(() => new Set<number>()); sets[1].add(4); console.log(sets[1].has(4), sets[0].size);
function pascal(n: number): number[][] { const t = new Array(n); for (let i = 0; i < n; i++) { t[i] = new Array(i + 1).fill(1); for (let j = 1; j < i; j++) t[i][j] = t[i - 1][j - 1] + t[i - 1][j]; } return t; } console.log(pascal(5));
function knap(w: number[], v: number[], cap: number): number { const dp = Array(w.length + 1).fill(null).map(() => Array(cap + 1).fill(0)); for (let i = 1; i <= w.length; i++) for (let c = 0; c <= cap; c++) dp[i][c] = c >= w[i - 1] ? Math.max(dp[i - 1][c], dp[i - 1][c - w[i - 1]] + v[i - 1]) : dp[i - 1][c]; return dp[w.length][cap]; } console.log(knap([1, 3, 4], [15, 20, 30], 4));
function sort(a: number[]): number[] { const out = new Array(a.length); const count = new Array(10).fill(0); for (const x of a) count[x]++; for (let i = 1; i < 10; i++) count[i] += count[i - 1]; for (let i = a.length - 1; i >= 0; i--) out[--count[a[i]]] = a[i]; return out; } console.log(sort([4, 2, 9, 2]));
const memo = new Array(6); const cat = (n: number): number => { if (n <= 1) return 1; if (memo[n]) return memo[n]; let s = 0; for (let i = 0; i < n; i++) s += cat(i) * cat(n - 1 - i); return memo[n] = s; }; console.log(cat(5));
{ const slots = new Array(3); slots[1] = 'b'; for (let i = 0; i < slots.length; i++) { const s = slots[i]; console.log(i, s === undefined ? 'free' : s); } }
let total = 0; const w = new Array(3); w[0] = 1.5; w[1] = 2; w[2] = 3; for (const x of w) total += x; w.forEach((x, i) => { total += x * i; }); console.log(total, w.reduce((a, b) => a + b, 0), Math.max(...w));`,
  'asked through a copy of an element': `
const slots = new Array(3); slots[1] = 'b'; for (const s of slots) console.log(s === undefined ? 'free' : s + '!'); console.log(slots.map(s => s).length, slots.filter(s => s !== undefined).length, slots.findIndex(s => s === undefined), slots.includes(undefined));
const seats = new Array(4); seats[2] = 7; const free = (): number => { for (let i = 0; i < seats.length; i++) { const s = seats[i]; if (!s) return i; } return -1; }; seats[free()] = 1; console.log(free()); const taken = seats[2]; console.log(taken * 2);
const ps = new Array(3); ps[0] = { a: 1 }; const p1 = ps[1]; console.log(p1 ? p1.a : 'none', ps[0] ? ps[0].a : 'none');
const nums = new Array(3); nums[0] = 0; nums[2] = 5; let c = 0; nums.forEach(n => { if (n !== undefined) c += n + 1; }); console.log(c, nums[0] === undefined, nums[1] === undefined);
const lists = new Array(3); const put = (k: number, v: string): void => { const l = lists[k]; if (l) l.push(v); else lists[k] = [v]; }; put(0, 'a'); put(0, 'b'); put(2, 'c'); console.log(lists[0], lists[1], lists[2]);`,
};

const options: ts.CompilerOptions = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 };

describe.skipIf(!hasCompiler())('Arrays made by their length', () => {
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

  it('refuses one that nothing says the contents of', () => {
    expect(() => cpp.generate('const a = Array(3); console.log(a.length);\nexport {};\n', 'gc')).toThrow('say what the array holds');
  });

  it('refuses undefined in what is declared to hold only numbers', () => {
    expect(() => cpp.generate('const low: number[] = Array(3).fill(undefined); console.log(low[0] === undefined);\nexport {};\n', 'gc'))
      .toThrow('(number | undefined)[]');
  });
});
