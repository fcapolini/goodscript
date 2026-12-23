/**
 * `??` on what TypeScript takes to be there, and strings read a character at a
 * time. The expected lines are those Node prints for the same program.
 */

import { describe, it, expect, afterAll } from 'vitest';
import { CppHarness, hasCompiler, type Mode } from './helpers/cpp.js';

const programs: Array<[string, string, string[]]> = [
  ['keep a present 0, "" or false over the default', `
const n = 0, s = '', b = false;
console.log(n ?? 5, s ?? 'd', b ?? true);
function f(x: number): number { return x ?? 9; }
console.log(f(0));
`, ['0  false', '0']],
  ['take the default for an element or key that is not there', `
const xs = [0, 1];
console.log(xs[0] ?? 7, xs[9] ?? 7, xs[-1] ?? 7);
const names = ['', 'b'];
console.log(names[0] ?? 'd', names[5] ?? 'd');
const rec: { [k: string]: number } = { a: 0 };
console.log(rec['a'] ?? 3, rec['z'] ?? 3);
const s = 'ab';
console.log(s[0] ?? '-', s[9] ?? '-');
const holes: (number | null)[] = [null, 2];
console.log(holes[0] ?? 8, holes[1] ?? 8, holes[5] ?? 8);
const grid = [[1]];
console.log((grid[3] ?? []).length, grid[0][0] ?? 4);
`, ['0 7 7', ' d', '0 3', 'a -', '8 2 8', '0 1']],
  ['take the default along a chain of ??', `
const m = new Map<string, number>([['b', 0]]);
console.log(m.get('a') ?? m.get('b') ?? 5, m.get('a') ?? m.get('c') ?? 5);
const xs = [0]; const ys = [1, 2];
console.log(xs[3] ?? ys[1] ?? 9, xs[3] ?? ys[7] ?? 9, xs[0] ?? ys[0]);
`, ['0 5', '2 9 0']],
  ['take the default for an absent value after a narrowed one', `
const xs: number[] = [0]; const m = new Map<string, number>();
const n: number | null = null; const o: number | null = 0;
console.log(n ?? xs[9] ?? 4, o ?? xs[9] ?? 4, (xs[9] ?? xs[8]) ?? 3);
const a = n ?? o ?? 2; console.log(a, m.get('x') ?? m.get('y') ?? xs[0]);
function f(p?: number, q?: number) { return p ?? q; }
console.log(f(), f(0), f(undefined, 0));
let s: string | null = null; s ??= 'z'; console.log(s);
`, ['4 0 3', '0 0', 'undefined 0 0', 'z']],
  ['count and fill in with ??', `
const counts: { [k: string]: number } = {};
for (const w of ['a', 'b', 'a']) counts[w] = (counts[w] ?? 0) + 1;
console.log(counts['a'], counts['b']);
const r: { [k: string]: string } = {};
r['x'] ??= 'first'; r['x'] ??= 'second';
console.log(r['x']);
const xs = [1, 2, 3];
let i = 0; let total = 0;
while (i < 5) { total += xs[i] ?? 0; i++; }
console.log(total);
`, ['2 1', 'first', '6']],
  ['destructure a string', `
const [a, b] = 'hi';
console.log(a, b);
const [first, ...rest] = 'abc';
console.log(first, rest);
function f(s: string): string { const [x, , z = '?'] = s; return x + z; }
console.log(f('12'), f('123'));
`, ['h i', 'a [ \'b\', \'c\' ]', '1? 13']],
  ['go through the characters of a string', `
for (const c of 'hi') console.log(c);
const s = 'ok';
for (const c of s) console.log(c.toUpperCase());
function count(w: string): number { let n = 0; for (const _ of w) n++; return n; }
console.log(count('héllo'), count('a😀b'));
for (const c of 'a😀') console.log(c, c.length);
const m = new Map<string, number>(); for (const c of 'abca') m.set(c, (m.get(c) ?? 0) + 1);
console.log(m.get('a'), m.size);
`, ['h', 'i', 'O', 'K', '5 3', 'a 1', '😀 2', '2 3']],
  ['answer whether a variable given an element got one', `
const xs = [0, 1];
const x = xs[9];
console.log(x === undefined, x !== undefined, x ?? 7);
const y = xs[0];
console.log(y === undefined, y ?? 7);
const [p, q, r] = xs;
console.log(p === undefined, q ?? 5, r === undefined, r ?? 5);
const s: string = 'ab';
const c = s[5]; console.log(c ?? '-', undefined === c);
const rec: { [k: string]: number } = { a: 0 };
const v = rec['z'], w = rec['a'];
console.log(v === undefined, w === undefined, w ?? 4);
function f(list: string[], i: number): string {
  const item = list[i]
  if (item === undefined) return 'none';
  return item.toUpperCase();
}
console.log(f(['a', ''], 0), f(['a', ''], 1) === '', f([], 0));
const typed: number = xs[4]; console.log(typed ?? 'typed');
`, ['true false 7', 'false 0', 'false 1 true 5', '- true', 'true false 0', 'A true none', 'typed']],
  ['evaluate what an element is read with only once', `
let calls = 0;
function make(): number[] { calls++; return [1, 2]; }
const a = make()[1];
const b = make()[5];
console.log(a === undefined, b ?? 'no', calls);
let i = 0;
const xs = [3];
const c = xs[i++], d = 1;
console.log(c, i);
function g(): void {
  let j = 0;
  const e = xs[j++];
  const [h] = make();
  console.log(e === undefined, j, h ?? 9, calls);
}
g();
class Item { constructor(public n: number) {} }
const items: Item[] = [new Item(1)];
const it0 = items[0]; const it1 = items[1];
console.log(it0 === undefined, it1 === undefined, (it1 ?? new Item(5)).n);
function h(n: number[]): number { const k = n[2]; const get = () => k ?? -1; return get(); }
console.log(h([1]), h([1, 2, 0]));
switch (calls) { default: const z = xs[7]; console.log(z === undefined); }
for (let k = 0; k < 3; k++) { const e = xs[k]; if (e !== undefined) console.log('got', e); }
`, ['false no 2', '3 1', 'false 1 1 3', 'false true 5', '-1 0', 'true', 'got 3']],
  ['answer it for module variables, and along a chain of them', `
export const xs = [1];
export const x = xs[9];
const y = xs[0]
const z = xs[5];
function f(): boolean { return x === undefined; }
class C { m(): number { return x ?? y ?? 3; } n(): number { return z ?? x ?? xs[7] ?? 4; } }
console.log(f(), new C().m(), new C().n());
`, ['true 1 4']],
  ['print undefined for an element that is not there', `
const xs = [0, 1]; const names = ['', 'b']; const s: string = 'ab';
console.log(xs[9], xs[0], xs[-1], names[5], names[0], s[9], s[0]);
const rec: { [k: string]: number } = { a: 0 };
console.log(rec['z'], rec['a'], [true][3]);
console.log('v:', xs[9]); console.error(xs[9]); console.log((xs[9]));
const flags = [false]; console.log(flags[0], flags[1]);
`, ['undefined 0 undefined undefined  undefined a', 'undefined 0 undefined', 'v: undefined', 'undefined', 'false undefined']],
  ['print undefined for a variable that got no element', `
const xs = [0, 1];
const x = xs[9]; const y = xs[0];
console.log(x, y);
const [a, , c] = xs; console.log(a, c);
const n: number | undefined = xs[9]; console.log(n);
function f(list: string[]): void { const item = list[3]; console.log('item', item, item === undefined); }
f(['a']);
for (let i = 0; i < 3; i++) { const e = xs[i]; console.log(e); }
`, ['undefined 0', '0 undefined', 'undefined', 'item undefined true', '0', '1', 'undefined']],
  ['print undefined for an object or an array that is not there', `
class P { constructor(public n: number) {} }
const ps: P[] = []; const p = ps[0];
console.log(ps[1], p);
const grid: number[][] = []; console.log(grid[0]);
const big = [1n]; console.log(big[2]);
const opt: (number | null)[] = [null]; console.log(opt[5]);
const m = new Map<string, number>(); console.log(m.get('q'));
let q: number | undefined; console.log(q);
function g(v?: string): void { console.log(v); } g();
`, ['undefined undefined', 'undefined', 'undefined', 'undefined', 'undefined', 'undefined', 'undefined']],
  ['keep undefined in a variable declared to hold it', `
const strs: string[] = ['a']; const s1 = strs[4], s0 = strs[0];
console.log(s1, s0);
const n: number | undefined = strs.length > 0 ? undefined : 1; console.log(n);
let t: string | undefined = strs[2]; console.log(t, t === undefined, t ?? 'd'); t = 'z'; console.log(t);
const u: string | undefined = strs[0]; console.log(u);
`, ['undefined a', 'undefined', 'undefined true d', 'z', 'a']],
  ['write undefined into text for an element that is not there', `
const xs = [0, 1]; const names = ['', 'b']; const s: string = 'ab';
console.log(\`\${xs[9]}|\${xs[0]}|\${names[5]}|\${s[9]}|\${s[0]}\`);
console.log(String(xs[9]), String(xs[1]), String(names[9]));
console.log('a' + xs[9], xs[9] + 'b', 'c' + names[0] + names[9]);
let t = 'x'; t += xs[9]; console.log(t);
const flags = [true]; console.log(\`\${flags[5]} \${flags[0]}\`);
`, ['undefined|0|undefined|undefined|a', 'undefined 1 undefined', 'aundefined undefinedb cundefined', 'xundefined', 'undefined true']],
  ['write undefined into text for a variable that got no element', `
const xs = [0, 1]; const w = ['q'];
const x = xs[9]; const y = xs[0]; const z = w[3];
console.log(\`\${x} \${y} \${z}\`);
console.log(String(x), String(y), 'n=' + x, z + '!');
let t = ''; t += z; console.log(t);
`, ['undefined 0 undefined', 'undefined 0 n=undefined undefined!', 'undefined']],
  ['write undefined into text for any value that may be absent', `
function f(v?: number, s?: string): void { console.log(\`\${v} \${s}\`); console.log(String(v), 'a' + s, v + 'b'); }
f(); f(0, '');
const m = new Map<string, number>(); console.log(\`\${m.get('k')}\`, String(m.get('k')), 'v' + m.get('k'));
let t = ':'; t += m.get('k'); console.log(t);
`, ['undefined undefined', 'undefined aundefined undefinedb', '0 ', '0 a 0b', 'undefined undefined vundefined', ':undefined']],
  ['write undefined into text for an object or a key that is not there', `
class P { toString(): string { return 'P'; } }
const ps: P[] = [new P()]; console.log(\`\${ps[0]} \${ps[3]}\`, String(ps[3]), 'is ' + String(ps[0]));
const p = ps[9]; console.log(\`\${p}\`);
let out = ''; const word = 'abc'; for (let i = 0; i <= word.length; i++) out += word[i]; console.log(out);
const m = new Map<string, number>([['a', 1]]); console.log('n' + m.get('a') + m.get('b'));
`, ['P undefined undefined is P', 'undefined', 'abcundefined', 'n1undefined']],
  ['write an array as its elements with commas', `
const n = [1, 2.5, -0, 1e21]; const s = ['a', '', 'c']; const b = [true, false];
console.log(\`\${n}|\${s}|\${b}\`);
console.log(String(n), 'x:' + s, b + '!');
let t = ''; t += n; console.log(t);
const empty: number[] = []; console.log(\`[\${empty}]\`, String([5]));
`, ['1,2.5,0,1e+21|a,,c|true,false', '1,2.5,0,1e+21 x:a,,c true,false!', '1,2.5,0,1e+21', '[] 5']],
  ['write nested arrays, and nothing for empty elements', `
const g = [[1, 2], [3], []]; console.log(\`\${g}\`, String(g));
const holes: (number | null)[] = [1, null, 3]; console.log(\`\${holes}\`, holes.join('-'));
const os: (string | undefined)[] = [undefined, 'b']; console.log('' + os);
const big = [1n, 2n]; console.log(\`\${big}\`, big.join());
console.log(g.join(';'));
`, ['1,2,3, 1,2,3,', '1,,3 1--3', ',b', '1,2 1,2', '1,2;3;']],
  ['write an array of objects or of a union', `
class P { toString(): string { return 'P'; } }
class Q { n = 1; }
console.log(\`\${[new P(), new P()]}\`, String([new Q()]));
console.log([new P()].join('+'));
const u: (number | string)[] = [1, 'two']; console.log(String(u), u.join(' '));
`, ['P,P [object Object]', 'P', '1,two 1 two']],
  ['write an array that may be absent', `
function f(xs?: number[]): void { console.log(\`\${xs}\`, 'v=' + xs); }
f(); f([1, 2]);
const grid: number[][] = [[1]]; console.log(\`\${grid[0]}|\${grid[5]}\`, String(grid[5]));
const m = new Map<string, string[]>(); console.log(\`\${m.get('k')}\`);
`, ['undefined v=undefined', '1,2 v=1,2', '1|undefined undefined', 'undefined']],
  ['write a tuple as its elements', `
const t: [number, string] = [1, 'a']; console.log(\`\${t}\`, String(t), 'x' + t);
const r: [string, ...number[]] = ['q', 1, 2]; const e: [string, ...number[]] = ['q']; console.log(\`\${r} \${e}\`);
const p: [number, string?] = [1, 'b']; console.log(\`\${p}\`);
const n: [number, [boolean, string]] = [1, [true, '']]; console.log(String(n));
const es: [string, number][] = [['a', 1], ['b', 2]]; console.log(\`\${es}\`);
const u: [number, string | null] = [1, null]; console.log(\`\${u}\`);
`, ['1,a 1,a x1,a', 'q,1,2 q', '1,b', '1,true,', 'a,1,b,2', '1,']],
  ['name a Map and a Set as JavaScript does', `
const m = new Map<string, number>(); const s = new Set<number>([1]);
console.log(\`\${m} \${s}\`, String(m), 'x' + s);
console.log(\`\${[m]}\`, String([s, s]));
function f(v?: Map<string, number>): void { console.log(\`\${v}\`); } f(); f(m);
`, ['[object Map] [object Set] [object Map] x[object Set]', '[object Map] [object Set],[object Set]', 'undefined', '[object Map]']],
  ['name a plain object and a record as JavaScript does', `
interface I { a: number } const i: I = { a: 1 };
console.log(\`\${i}\`, String({ b: 2 }), 'x' + i);
const o = { c: 'd' }; console.log(String(o), \`\${[o, o]}\`);
function f(v?: I): void { console.log(\`\${v}\`); } f(); f(i);
const rec: { [k: string]: number } = { a: 1 }; console.log(\`\${rec}\`);
`, ['[object Object] [object Object] x[object Object]', '[object Object] [object Object],[object Object]', 'undefined', '[object Object]', '[object Object]']],
  ['write what a union holds', `
const u: (number | [number, number])[] = [1, [2, 3]]; console.log(\`\${u}\`, String(u[1]));
let v: string | number[] = [1, 2]; console.log(\`\${v}\`); v = 's'; console.log(\`\${v}\`);
`, ['1,2,3 2,3', '1,2', 's']],
  ['take {} as an object with nothing in it', `
const empty = {}; console.log(empty, String(empty), \`\${empty}\`, JSON.stringify(empty), Object.keys(empty).length);
`, ['{} [object Object] [object Object] {} 0']],
  ['pass {} around as any other object', `
let a = {}; a = {}; console.log(a, [a, {}]);
const list = [{}, {}]; console.log(list.length, list);
function f(o: {}): string { return String(o); } console.log(f({}));
interface E {} const e: E = {}; const es: E[] = [e, {}]; console.log(e, es.length);
function g(): {} { return {}; } console.log(g());
const n = { inner: {} }; console.log(n, JSON.stringify(n));
if (empty()) console.log('truthy'); function empty() { return {}; }
`, ['{} [ {}, {} ]', '2 [ {}, {} ]', '[object Object]', '{} 2', '{}', '{ inner: {} } {"inner":{}}', 'truthy']],
  ['fill an empty object type from {}', `
interface O { a?: number; b?: string }
const o: O = {}; console.log(o.a, o.b, String(o));
const r: { [k: string]: number } = {}; r['x'] = 1; console.log(r['x'], Object.keys(r).length);
`, ['undefined undefined [object Object]', '1 1']],
];

describe.skipIf(!hasCompiler()).each<Mode>(['gc', 'ownership'])('Coalescing and characters (%s)', mode => {
  const cpp = new CppHarness();
  afterAll(() => cpp.dispose());

  it.each(programs)('should %s', (_, source, expected) => {
    expect(cpp.run(source, mode)).toEqual(expected);
  }, 120000);

  it.each([
    ['??', 'x = 3; console.log(x ?? 2);'],
    ['===', 'x = 3; console.log(x === undefined);'],
    ['??=', 'x ??= 2; console.log(x);'],
  ])('should refuse %s on an element variable that is given another value', (_, use) => {
    const source = `const xs = [1]; let x = xs[9]; ${use}`;
    expect(() => cpp.generate(source, mode)).toThrow(/was read from an element/);
  });
});
