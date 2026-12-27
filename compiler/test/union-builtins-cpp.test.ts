/**
 * `x.slice(1)` of a `string | number[]`, and other methods that each of several built-in types has, are called on the one
 * that is held
 */

import { describe, it, expect, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import ts from 'typescript';
import { CppHarness, hasCompiler, type Mode } from './helpers/cpp.js';

const CASES: Record<string, string> = {
  'slice, look for text and items, and read by position': `
// string | number[]: slice, at, indexOf by position, length; string | string[]: includes, indexOf, lastIndexOf, concat
const mix = (c: number): string | number[] => c === 0 ? 'text' : [1, 2, 3];
for (const i of [0, 1]) {
  const x = mix(i);
  console.log(x.slice(1)); console.log(x.slice(-2, -1)); console.log(x.slice()); console.log(x.length, x.slice(1).length);
  console.log(x.at(-1)); console.log(x.at(9)); console.log(mix(i).slice(1));
}
function has(where: string | string[], what: string): string { return \`\${where.includes(what)} \${where.indexOf(what)} \${where.lastIndexOf(what)}\`; }
console.log(has('abcb', 'b')); console.log(has(['a', 'b', 'c', 'b'], 'b')); console.log(has('xyz', 'b')); console.log(has([], 'b'));`,
  'write numbers, strings, booleans, bigints and arrays as text': `
// toString and the like of numbers, strings, booleans, bigints
function text(v: string | number): string { return v.toString() + '|' + v.toString().length; }
console.log(text('abc')); console.log(text(12.5)); console.log(text(-0)); console.log(text(1e21));
function all(v: string | number | boolean): string { return v.toString(); }
console.log(all('a')); console.log(all(1)); console.log(all(true)); console.log(all(false));
function big(v: number | bigint): string { return v.toString() + ' ' + v.toLocaleString(); }
console.log(big(5)); console.log(big(12345678901234567890n)); console.log(big(1234567.5));
function maybe(v: string | number | undefined): string { return v?.toString() ?? 'none'; }
console.log(maybe('s')); console.log(maybe(3)); console.log(maybe(undefined));
function arr(v: number | number[]): string { return v.toString(); }
console.log(arr(4)); console.log(arr([1, 2])); console.log(arr([]));`,
  'join, map and search arrays of two types': `
// arrays of two types: join, map, forEach, some, every, filter, find, findIndex, reverse, slice
function f(xs: string[] | number[]): void {
  console.log(xs.join('-')); console.log(xs.map(x => \`<\${x}>\`)); xs.forEach((x, i) => console.log(i, x));
  console.log(xs.some(x => x === 2)); console.log(xs.every(x => typeof x === 'string')); console.log(xs.findIndex(x => x === 'b'));
  console.log(xs.slice(1)); console.log(xs.length); console.log(xs.at(0));
}
f(['a', 'b']); f([1, 2, 3]); f([]);`,
  'filter, sort and change arrays of two types': `
// arrays of two types: filter, find, and what changes them
function f(xs: string[] | number[]): void {
  console.log(xs.filter(x => x !== 'b' && x !== 2)); console.log(xs.find(x => x === 'b' || x === 3));
  console.log(xs.pop()); console.log(xs.shift()); console.log(xs); xs.reverse(); console.log(xs); xs.sort(); console.log(xs);
  console.log(xs.splice(0, 1)); console.log(xs);
}
const s = ['c', 'b', 'a', 'z']; const n = [5, 4, 3, 2, 1];
f(s); f(n); f([]);
console.log(s, n);
function p(xs: number[] | Array<number | string>): number { return xs.push(7, 8); }
console.log(p(n), n);`,
  'read and change a map or a set': `
// Map | Set: has, delete, clear, size, forEach; two maps
function f(c: Map<string, number> | Set<string>): void {
  console.log(c.has('a'), c.size); console.log(c.delete('a'), c.delete('a')); console.log(c.size); c.clear(); console.log(c.size);
}
f(new Map([['a', 1], ['b', 2]])); f(new Set(['a', 'c', 'd']));
function g(m: Map<string, number> | Map<string, string>, k: string): string { const v = m.get(k); return v === undefined ? 'none' : \`\${v} \${typeof v}\`; }
console.log(g(new Map([['x', 1]]), 'x')); console.log(g(new Map([['x', 'one']]), 'x')); console.log(g(new Map([['x', 1]]), 'y'));
function h(m: Map<string, number> | Map<string, string>): void { m.forEach((v, k) => console.log(k, v)); }
h(new Map([['x', 1]])); h(new Map([['y', 'one']]));`,
  'call classes of the program along with built-in ones': `
// classes and built-in ones together; a Date
class Cat { constructor(public n: string) {} toString(): string { return 'cat ' + this.n; } at(i: number): string { return this.n[i]; } slice(a: number): string { return 'cut ' + a; } }
function f(v: Cat | number): string { return v.toString(); }
console.log(f(new Cat('Tom'))); console.log(f(8));
function g(v: number | Cat | string): string { return v.toString(); }
console.log(g(new Cat('Kit'))); console.log(g(8)); console.log(g('s'));
function h(v: Cat | string | number[]): void { console.log(v.slice(1)); }
h(new Cat('Kit')); h('word'); h([1, 2, 3]);
function d(v: Date | string): number { return v.toString().length; }
console.log(d('Sunday'), d(new Date(5)) > 20);`,
  'evaluate the object and the arguments once, in order': `
// evaluated once and in order; optional chaining; fields; narrowing to some; await in the arguments
let made = 0;
function make(): string | number[] { made++; return made % 2 ? 'hello' : [1, 2, 3, 4]; }
function one(): number { console.log('one'); return 1; }
console.log(make().slice(one(), one() + 2)); console.log(make().slice(one())); console.log(made);
interface Box { value?: string | number[]; }
const boxes: Box[] = [{ value: 'abc' }, { value: [7, 8] }, {}];
for (const b of boxes) { console.log(b.value?.slice(1)); console.log(b.value?.slice(1)?.length); console.log((b.value ?? 'zz').slice(0, 1)); if (b.value) console.log(b.value.slice(0, 1)); }
function few(v: string | number[] | boolean | null): string | number[] { if (typeof v === 'boolean' || v === null) return 'no'; return v.slice(1); }
console.log(few('ab')); console.log(few([1, 2])); console.log(few(true)); console.log(few(null));
async function later(n: number): Promise<number> { return n; }
async function main(): Promise<void> { console.log(make().slice(await later(1), await later(3))); console.log(make().slice(await later(1))); }
main();`,
  'work in classes and generators, and on nested arrays': `
// in a class, a generic and a generator; nested arrays; tuples
class Buffer2 { constructor(private held: string | number[]) {} head(n: number): string | number[] { return this.held.slice(0, n); } get last(): string | number | undefined { return this.held.at(-1); } }
console.log(new Buffer2('abc').head(2), new Buffer2([1, 2, 3]).head(2)); console.log(new Buffer2('abc').last, new Buffer2([1]).last, new Buffer2([]).last);
function* parts(v: string | number[]): Generator<string | number[]> { for (let i = 0; i < v.length; i += 2) yield v.slice(i, i + 2); }
console.log([...parts('abcde')]); console.log([...parts([1, 2, 3])]);
const list: Array<string | number[]> = ['one', [1, 2]];
console.log(list.map(v => v.slice(1))); console.log(list.map(v => v.toString()));
function j(v: number[] | number[][]): string { return v.join('/'); }
console.log(j([1, 2])); console.log(j([[1, 2], [3]]));`,
  'make array literals of the type that is wanted': `
// [] and array literals where one of several types is wanted
function n(v: string | string[]): string { return typeof v === 'string' ? 'text' : 'list of ' + v.length; }
console.log(n([])); console.log(n(['a'])); console.log(n('a'));
function m(v: number | Array<string | number>): number { return typeof v === 'number' ? v : v.length; }
console.log(m([])); console.log(m([1])); console.log(m(['a'])); console.log(m([1, 'a'])); console.log(m(5));
let held: string | number[] = []; console.log(held); held = 'x'; console.log(held); held = [1]; console.log(held);
interface O { v: string | string[]; } const o: O = { v: [] }; console.log(o); o.v = ['q']; console.log(o.v.length, o);
const made = (b: boolean): string | number[] => b ? [] : 'none'; console.log(made(true), made(false));
function g(v: string[] | number[] | undefined): string { return v === undefined ? '-' : \`\${v.length}\`; }
console.log(g([]), g([1]), g(['a', 'b']), g(undefined));`,
  'give callbacks the elements of either array': `
// callbacks over arrays of two types: what they are given and give, with an index, a named function, a block, reduce, flatMap
type Few = string[] | number[];
function f(xs: Few): void {
  console.log(xs.map(x => x)); console.log(xs.map((x, i) => typeof x === 'number' ? x * i : x.length)); console.log(xs.map(x => typeof x));
  console.log(xs.map(x => { const t = x.toString(); return t + t; })); xs.forEach(x => { if (typeof x === 'string') console.log(x.toUpperCase()); else console.log(x + 1); });
  console.log(xs.reduce((a: string, x) => a + x, '')); const show = (x: string | number): string => \`[\${x}]\`; console.log(xs.map(show));
  console.log(xs.some(x => x === 'b' || x === 2), xs.every(x => x !== 'q')); let count = 0; xs.forEach(() => { count++; }); console.log(count);
}
f(['a', 'b']); f([1, 2, 3]);
class P { constructor(public n: string) {} } class Q { constructor(public n: string, public k: number) {} }
function names(xs: P[] | Q[]): string { return xs.map(x => x.n).join('+') + xs.length; }
console.log(names([new P('a'), new P('b')])); console.log(names([new Q('c', 1)]));`,
  'chain, and read from a map of several types': `
// text methods with patterns, numbers with formats, on what a union holds; calls in a chain
function f(v: string | string[]): string { return v.concat('z').toString(); }
console.log(f('ab')); console.log(f(['a', 'b']));
function chain(v: string | number[]): string { return v.slice(1).slice(1).toString(); }
console.log(chain('abcd')); console.log(chain([1, 2, 3, 4]));
function num(v: number | bigint): string { return v.toString() + '/' + v.toLocaleString(); }
console.log(num(1234567)); console.log(num(-1234567n)); console.log(num(-123n)); console.log(num(0n));
function first(v: string | number[] | boolean[]): string | number | boolean | undefined { return v.at(0); }
console.log(first('q'), first([4]), first([true]), first([]), first(''));
const m = new Map<string, string | string[]>([['one', 'x'], ['two', ['y', 'z']]]);
for (const [k, v] of m) console.log(k, v.includes('y'), v.length, v.slice(0, 1)); console.log(m.get('one')?.includes('x'), m.get('no')?.includes('x'), m.get('two')!.indexOf('z'));
function last(v: string[] | number[]): string | number { return v.pop()!; } console.log(last(['a', 'b']), last([1, 2]));`,
};

const options: ts.CompilerOptions = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 };

describe.skipIf(!hasCompiler())('Built-in methods of one of several types', () => {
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
