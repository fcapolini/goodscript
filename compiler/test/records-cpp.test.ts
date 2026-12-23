import { describe, it, expect, afterAll } from 'vitest';
import { CppHarness } from './helpers/cpp.js';

/** Records ({ [key: string]: T }) as JavaScript has them; the lines expected are Node's */
describe.each(['gc', 'ownership'] as const)('records (%s)', mode => {
  const harness = new CppHarness();
  afterAll(() => harness.dispose());

  it('a record prints, and is read, spread and listed, as an object is', () => {
    expect(harness.run(`const freq: Record<string, number> = { b: 2, 'a-b': 1 };
console.log(freq, [freq], \`\${freq}\`, String(freq), JSON.stringify(freq));
const nested: { [k: string]: { [k: string]: string[] } } = { x: { y: ['z'] } }; console.log(nested);
interface S { tags: Record<string, boolean> } const s: S = { tags: {} }; s.tags['on'] = true; console.log(s);
const m = new Map<string, Record<string, number>>([['k', { n: 1 }]]); console.log(m);
function make(): Record<string, number> { const r: Record<string, number> = {}; r['z'] = 1; return r; }
const made = make(); console.log(made, Object.keys(made), Object.entries(made));
const from = Object.fromEntries([['q', 1]]); console.log(from);
const spread = { ...freq, c: 3 }; console.log(spread);
const list: Record<string, number>[] = [freq, {}]; console.log(list, \`\${list}\`);
const o: object = freq; console.log(o, String(o), Object.keys(o), 'b' in o);
function show(r?: Record<string, number>): void { console.log(r, \`\${r}\`); } show(); show(made);
console.log(new Map<string, number>([['a', 1]]));
function copy(): Record<string, number> { return { ...make(), b: 1, ...freq, z: 9 }; }
console.log(copy()); const twin = { ...freq }; twin['b'] = 100; console.log(freq['b'], twin);
const more = { ...freq, c: 3 }; console.log(more.c, more['b'], Object.keys(more).length);
freq.b = 7; console.log(freq.b, freq['b']);
`, mode)).toEqual([
      `{ b: 2, 'a-b': 1 } [ { b: 2, 'a-b': 1 } ] [object Object] [object Object] {"b":2,"a-b":1}`,
      `{ x: { y: [ 'z' ] } }`,
      `{ tags: { on: true } }`,
      `Map(1) { 'k' => { n: 1 } }`,
      `{ z: 1 } [ 'z' ] [ [ 'z', 1 ] ]`,
      `{ q: 1 }`,
      `{ b: 2, 'a-b': 1, c: 3 }`,
      `[ { b: 2, 'a-b': 1 }, {} ] [object Object],[object Object]`,
      `{ b: 2, 'a-b': 1 } [object Object] [ 'b', 'a-b' ] true`,
      `undefined undefined`,
      `{ z: 1 } [object Object]`,
      `Map(1) { 'a' => 1 }`,
      `{ z: 9, b: 2, 'a-b': 1 }`,
      `2 { b: 100, 'a-b': 1 }`,
      `3 2 3`,
      `7 7`,
    ]);
  }, 120000);

  it('the dot names an entry of a record, wherever it is written', () => {
    expect(harness.run(`const r: Record<string, number> = {};
r.a = 1; r.a += 2; r.b ??= 5; r.a++; --r.b; console.log(r, r.a, r.b, r.nope, r.nope === undefined);
r.c = (r.c ?? 0) + 1; console.log(r.c);
const words: Record<string, string[]> = {};
words.x ??= []; words.x.push('q'); console.log(words, words.x.length, words.x[0]);
interface H { headers: Record<string, string>; extra?: Record<string, number> }
const h: H = { headers: { host: 'a' } };
h.headers.accept = 'b'; console.log(h.headers.host.toUpperCase(), h.extra?.z, h);
function get(m: Record<string, number>, k: string): number { return m[k] ?? m.fallback ?? -1; }
console.log(get(r, 'zz'), get(r, 'a'));
const t = r.a > 2 ? r.a : 0; console.log(\`\${r.a} \${t}\`, r.a.toFixed(2), Math.max(r.a, r.b));
const fns: Record<string, (n: number) => number> = { double: n => n * 2 }; console.log(fns.double(4), fns['double'](5));
const base: Record<string, string> = { k: 'v' };
const merged = { ...base, extra: 'e' }; console.log(merged, merged.extra, merged.k);
function opts(o: Record<string, number>) { return Object.keys({ ...o, last: 0 }).join(); }
console.log(opts(r));
const groups: Record<string, number[]> = {};
for (const n of [1, 2, 3, 4]) { const key = n % 2 ? 'odd' : 'even'; groups[key] ??= []; groups[key].push(n); }
console.log(groups, groups.odd.join(), groups['nope'] ?? [0], groups.even ?? []);
const grid: number[][] = [[1]]; console.log(grid[5] ?? [9], grid[0] ?? []);
const mm: Record<string, Set<string>> = {}; mm.s ??= new Set(); mm.s.add('a'); console.log(mm);
`, mode)).toEqual([
      `{ a: 4, b: 4 } 4 4 undefined true`,
      `1`,
      `{ x: [ 'q' ] } 1 q`,
      `A undefined { headers: { host: 'a', accept: 'b' } }`,
      `-1 4`,
      `4 4 4.00 4`,
      `8 10`,
      `{ k: 'v', extra: 'e' } e v`,
      `a,b,c,last`,
      `{ odd: [ 1, 3 ], even: [ 2, 4 ] } 1,3 [ 0 ] [ 2, 4 ]`,
      `[ 9 ] [ 1 ]`,
      `{ s: Set(1) { 'a' } }`,
    ]);
  }, 120000);

  it('a rest parameter after a default that was left out', () => {
    expect(harness.run(`class P { n = 1; }
function f(a: string, b = 2, c?: string, d: P = new P(), ...more: number[]): void { console.log(a, b, c, d.n, more); }
f('x'); f('y', 3); f('z', 4, 'c', new P(), 5, 6);
class C { m(a = 'd', ...r: string[]): string { return a + r.length; } }
console.log(new C().m(), new C().m('e', 'f'));
`, mode)).toEqual([
      `x 2 undefined 1 []`,
      `y 3 undefined 1 []`,
      `z 4 c 1 [ 5, 6 ]`,
      `d0 e1`,
    ]);
  }, 120000);
});
