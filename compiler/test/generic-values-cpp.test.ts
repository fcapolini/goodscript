/**
 * Given to map, kept, returned, and told their types with f<number>
 */

import { describe, it, expect, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import ts from 'typescript';
import { CppHarness, hasCompiler, type Mode } from './helpers/cpp.js';

const CASES: Record<string, string> = {
  'where a function of some type is wanted': `
function id<T>(x: T): T { return x; }
const twice = <T,>(x: T): T[] => [x, x];
function isDefined<T>(x: T | undefined | null): x is T { return x !== undefined && x !== null; }
function wrap<T>(value: T): { value: T } { return { value }; }
function swap<A, B>(p: [A, B]): [B, A] { return [p[1], p[0]]; }
function first<T>(xs: T[]): T { return xs[0]; }
console.log([1, 2].map(id), ['a', 'b'].map(id), [1, 2].map(twice), [true].map(wrap));
console.log([1, undefined, 3].filter(isDefined), ['x', null].filter(isDefined).length);
const pairs: [string, number][] = [['a', 1], ['b', 2]];
console.log(pairs.map(swap), [[3, 4], [5]].map(first));
const f: (n: number) => number = id; const g: (s: string) => string = id; console.log(f(1), g('s'));
const h = id<number>; console.log(h(7), [1].map(id<number>));
const table: { [k: string]: (n: number) => number } = { id }; console.log(table.id(4));
const o: { make: (s: string) => { value: string } } = { make: wrap }; console.log(o.make('q'));
class P { constructor(public n: number) {} } console.log([new P(1), new P(2)].map(id).map(p => p.n));
function apply<A, B>(f: (a: A) => B, a: A): B { return f(a); } console.log(apply(id, 3), apply(wrap, 'w'), apply(id<string>, 'z'));
function all<T>(xs: T[]): T[] { return xs.map(id); } console.log(all([1, 2]), all(['p']));
console.log([3, 4].map((id)), typeof id);`,
  'declared inside others': `
function outer(n: number): number[] {
  function same<T>(x: T): T { return x; }
  const pair = <T,>(x: T): T[] => [x, x];
  const add = <T,>(x: T): string => String(x) + n;
  console.log(['a'].map(same), [1].map(pair), [1, 2].map(add), ['q'].map(add));
  const kept: (x: number) => number = same; return [n, n + 1].map(kept);
}
console.log(outer(1));
function made(n: number): (x: string) => string { function tag<T>(x: T): string { return n + ':' + x; } return tag; }
console.log(made(3)('x'), ['a', 'b'].map(made(4)));
{ function block<T>(x: T): T { return x; } const f: (n: number) => number = block; console.log(f(1)); }
function choose(c: boolean): (x: number) => number { const neg = (x: number): number => -x; return c ? neg : idd; }
function idd<T>(x: T): T { return x; } console.log(choose(true)(1), choose(false)(1));`,
  'with optional and rest parameters, async, or giving nothing': `
function many<T>(...xs: T[]): number { return xs.length; }
function opt<T>(x: T, times?: number): string { return \`\${x}*\${times ?? 'none'}\`; }
function def<T>(x: T, n = 5): string { return \`\${x}+\${n}\`; }
function tell<T>(x: T): void { console.log('log', x); }
function max<T>(a: T, b: T): T { return a > b ? a : b; }
function by<T, K>(xs: T[], key: (x: T) => K): K[] { return xs.map(key); }
async function later<T>(x: T): Promise<T> { return x; }
console.log([7, 8].map(opt), [7, 8].map(def), [7, 8].reduce(max), [1, 5, 2].reduce(max, 0)); [1, 2].forEach(tell);
const m: (...ns: number[]) => number = many; console.log(m(1, 2, 3));
const k: (xs: string[], key: (x: string) => number) => number[] = by; console.log(k(['a', 'bcd'], s => s.length));
const lone: (a: number) => string = opt; console.log(lone(1));
const cb: (a: string, b: number, c: boolean) => string = def; console.log(cb('x', 1, true));
const maybe: ((n: number) => void) | undefined = tell; maybe?.(3); if (maybe) maybe(4);
Promise.resolve(5).then(later).then(tell); (async () => { console.log(await Promise.all([1, 2].map(later))); })();
const e = new Map<string, (a: number, b: number) => number>([['max', max]]); console.log(e.get('max')!(4, 9));
interface N<T> { v: T; next: N<T> | null } function val<T>(n: N<T>): T { return n.v; } const n1: N<number> = { v: 1, next: null }; const n2: N<number> = { v: 2, next: n1 }; console.log([n1, n2].map(val));
class Box<T> { constructor(public held: T) {} } function box<T>(x: T): Box<T> { return new Box(x); } console.log([1, 2].map(box), ['s'].map(box)[0].held);`,
  'static methods': `
class Q { static of<T>(x: T): T[] { return [x]; } static plain(x: number): number { return x + 1; } }
class Box<T> { constructor(public held: T) {} static make<T>(x: T): Box<T> { return new Box(x); } }
console.log([1, 2].map(Q.plain), [1, 2].map(Q.of), ['a'].map(Q.of)); const q: (s: string) => string[] = Q.of; console.log(q('s'), Q.of(3), Q.of<string>('t'));
const e = Q.of<number>; console.log(e(1)); const bs = [1, 2].map(Box.make); console.log(bs, bs[1].held);`,
  'of a namespace': `
namespace A { export function same<T>(x: T): T { return x; } } console.log([1, 2].map(A.same), ['s'].map(A.same));`,
  'in fields, defaults and lists': `
const o = { v: 1 }; function same<T>(x: T): T { return x; }
const f: (p: { v: number }) => { v: number } = same; const p = f(o); p.v = 5; console.log(o, p === o);
const { a, b = same }: { a: number; b?: (n: number) => number } = { a: 1 }; console.log(b(a));
function pick(c: boolean, g: (n: number) => number = same): number { return c ? g(1) : 0; } console.log(pick(true), pick(true, n => n + 1));
class H { f: (s: string) => string = same; run(s: string): string { return this.f(s); } } console.log(new H().run('h'));
const either = (o.v > 1 ? same : (n: number): number => -n) as (n: number) => number; console.log(either(3));
const list: ((n: number) => number)[] = [same, n => n * 2]; console.log(list.map(g => g(4))); list.push(same); console.log(list[2](6));
function sum<T extends { n: number }>(x: T): number { return x.n; } console.log([{ n: 1, m: 2 }, { n: 3, m: 4 }].map(sum));`,
  'given instances of a class': `
class Dog { constructor(public name: string) {} }
function keep<T>(x: T): T { return x; } function named<T extends { name: string }>(x: T): string { return x.name; }
function run(): void { const dogs = [new Dog('a'), new Dog('b')]; const again = dogs.map(keep); console.log(again === dogs, again[0] === dogs[0], dogs.map(named));
  const byName: Map<string, (d: Dog) => Dog> = new Map(); byName.set('k', keep); console.log(byName.get('k')!(dogs[1]).name);
  function local<T>(x: T): [T, Dog] { return [x, dogs[0]]; } const kept: ((n: number) => [number, Dog])[] = []; kept.push(local); console.log(kept[0](3)[1].name); }
run();`,
};

const options: ts.CompilerOptions = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 };

describe.skipIf(!hasCompiler())('Generic functions as values', () => {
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
