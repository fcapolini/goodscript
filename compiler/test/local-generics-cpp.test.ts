/**
 * Generic functions that are declared inside a function, a method or a block
 */

import { describe, it, expect, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import ts from 'typescript';
import { CppHarness, hasCompiler, type Mode } from './helpers/cpp.js';

const CASES: Record<string, string> = {
  'in a block': `
{ function id<T>(x: T): T { return x; } console.log(id(1), id('a')); }`,
  'in a function, and as an arrow': `
function outer(): void { function id<T>(x: T): T { return x; } console.log(id(1), id('a')); const k = <T>(f: () => T): T => f(); console.log(k(() => 5), k(() => 'q')); } outer();`,
  'with callbacks and what they share': `
function outer(n: number): number { let calls = 0; function twice<T>(f: (n: number) => T): T[] { calls++; return [f(n), f(n + 1)]; } const s = twice(x => x * 2).concat(twice(x => x + 1)); return s.length + calls + twice(x => 'v' + x).join().length; } console.log(outer(3));`,
  'with defaults, several types and calling themselves': `
{ function last<T>(xs: T[], n = 1): T | undefined { return n > xs.length ? undefined : xs[xs.length - n]; } console.log(last([1, 2, 3]), last(['a', 'b'], 2)); function pair<A, B>(a: A, b: B): [A, B] { return [a, b]; } console.log(pair(1, 'x')); function rev<T>(xs: T[], at: number = 0): T[] { return at >= xs.length ? [] : [...rev(xs, at + 1), xs[at]]; } console.log(rev([1, 2, 3])); }`,
  'in loops and conditions': `
for (const n of [1, 2]) { function wrap<T>(x: T): T[] { return [x]; } console.log(wrap(n).length, wrap('a' + n)[0]); } if (true) { const keep = <T,>(xs: T[], p: (x: T) => boolean): T[] => xs.filter(p); console.log(keep([1, 2, 3], x => x > 1), keep(['a', 'bb'], x => x.length > 1)); }`,
  'with types that extend others': `
class A { v = 1; } class B extends A { w = 2; } class H { go(): string { const most = <T extends A>(xs: T[]): T => xs.reduce((a, b) => a.v > b.v ? a : b); function named<T extends { v: number }>(x: T): number { return x.v; } return most([new B()]).w + '/' + named(new A()); } } console.log(new H().go()); async function run(): Promise<void> { const later = async <T>(x: T): Promise<T> => { await Promise.resolve(); return x; }; console.log(await later(4), await later('s')); async function l2<T>(x: T): Promise<T[]> { return [x]; } console.log(await l2(7)); } await run();`,
  'in a generic class, with names that hide its own': `
class Box<T> { constructor(public v: T) {} map<U>(f: (v: T) => U): Box<U> { const go = <T,>(x: T): T => x; function same<U>(u: U): U { return go(u); } return new Box(same(f(this.v))); } } console.log(new Box(3).map(x => 'n' + x).v); function outer<T>(xs: T[]): number { const count = <T,>(ys: T[]): number => { const len = <T,>(z: T[]): number => z.length; return len(ys); }; return count(xs) + count(['q']); } console.log(outer([1, 2]));`,
  'used before they are declared, and by closures that outlive them': `
function outer(): string { const r = first([3, 4]); function first<T>(xs: T[]): T { return xs[0]; } const inner = (): string => first(['z']) + r; return inner(); } console.log(outer()); function mk(): () => number { const id = <T,>(x: T): T => x; let n = 0; const up = <T,>(x: T): T => { n++; return x; }; return () => { up('a'); up(2); return id(n); }; } const m = mk(); m(); console.log(m()); function* walk(): Generator<number> { function* each<T>(xs: T[]): Generator<T> { for (const x of xs) yield x; } yield* each([1, 2]); for (const s of each(['a', 'bb'])) yield s.length; } console.log([...walk()].join()); { const zip = <A, B>(a: A[], b: B[]): [A, B][] => a.map((x, i): [A, B] => [x, b[i]]); console.log(zip([1, 2], ['a', 'b'])); function cached<K, V>(make: (k: K) => V): (k: K) => V { const m = new Map<K, V>(); return k => { let v = m.get(k); if (v === undefined) { v = make(k); m.set(k, v); } return v; }; } const sq = cached((n: number) => n * n); console.log(sq(4), sq(4)); }`,
  'in the methods of a generic class': `
class Shop<K> { items: K[] = []; add(k: K): this { const put = <T,>(xs: T[], x: T): number => xs.push(x); put(this.items, k); put(['a'], 'b'); return this; }
  pairs<V>(v: V): Array<[K, V]> { function two<A, B>(a: A, b: B): [A, B] { return [a, b]; } return this.items.map(k => two(k, v)); } }
console.log(new Shop<number>().add(1).add(2).pairs('x'));
{ const show = (): number => pick([1]); function pick<T>(xs: T[]): T { return xs[0]; } console.log(show()); }
for (const n of [1, 2]) { const wrap = <T,>(x: T): [T, number] => [x, n]; console.log(wrap('s'), wrap([n])); }`,
};

const options: ts.CompilerOptions = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 };

describe.skipIf(!hasCompiler())('Generic functions declared inside others', () => {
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
