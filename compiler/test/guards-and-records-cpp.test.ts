import { describe, it, expect, afterAll } from 'vitest';
import { CppHarness } from './helpers/cpp.js';

/** Ordinary programs that did not compile, or ran otherwise than under Node; the lines expected are Node's */
describe.each(['gc', 'ownership'] as const)('type guards, records and interface literals (%s)', mode => {
  const harness = new CppHarness();
  afterAll(() => harness.dispose());

  it("filter and find with a type guard give what the guard says", () => {
    expect(harness.run(`class Animal { constructor(public name: string) {} }
class Dog extends Animal { bark() { return 'woof ' + this.name; } }
const zoo: Animal[] = [new Animal('cat'), new Dog('rex')];
const dogs = zoo.filter((a): a is Dog => a instanceof Dog);
console.log(dogs.map(d => d.bark()), zoo.find((a): a is Dog => a instanceof Dog)?.bark());
const xs: (string | undefined)[] = ['a', undefined, 'b'];
console.log(xs.filter(x => x !== undefined).map(y => y.toUpperCase()));
const mixed: (string | number)[] = ['a', 1, 'b', 2];
function isStr(x: string | number): x is string { return typeof x === 'string'; }
console.log(mixed.filter(isStr).join('+'), mixed.find((x): x is number => typeof x === 'number'));
type U = { kind: 'a'; v: number } | { kind: 'b'; w: string };
const us: U[] = [{ kind: 'a', v: 1 }, { kind: 'b', w: 'x' }];
console.log(us.filter((u): u is Extract<U, { kind: 'b' }> => u.kind === 'b').map(b => b.w));
`, mode)).toEqual([
      `[ 'woof rex' ] woof rex`,
      `[ 'A', 'B' ]`,
      `a+b 1`,
      `[ 'x' ]`,
    ]);
  });

  it("a Record over literals or an enum is a record", () => {
    expect(harness.run(`type K = 'a' | 'b'; const r: Record<K, number> = { a: 1, b: 2 }; const k: K = 'b'; r[k] += 5; console.log(r, r[k], r.a);
enum S { X = 'x', Y = 'y' } const by: Record<S, number[]> = { [S.X]: [], [S.Y]: [] };
[S.X, S.Y, S.X].forEach((s, i) => by[s].push(i)); console.log(by, Object.keys(by));
enum N { P, Q } const n: Record<N, string> = { [N.P]: 'p', [N.Q]: 'q' }; const q: N = N.Q; console.log(n[q], n[N.P]);
type C = 'red' | 'green'; const names: { [c in C]: string } = { red: 'R', green: 'G' };
for (const c of ['red', 'green'] as C[]) console.log(names[c]);
`, mode)).toEqual([
      `{ a: 1, b: 7 } 7 1`,
      `{ x: [ 0, 2 ], y: [ 1 ] } [ 'x', 'y' ]`,
      `q p`,
      `R`,
      `G`,
    ]);
  });

  it("an object literal implements an interface that classes implement", () => {
    expect(harness.run(`interface Observer<T> { next(v: T): void; }
class Logger implements Observer<string> { lines: string[] = []; next(v: string) { this.lines.push(v); } }
function run() {
  const all: Observer<string>[] = []; const l = new Logger(); let n = 0; const seen: string[] = [];
  all.push(l, { next: v => { n += v.length; } }, { next(v) { seen.push(v + n); } });
  for (const v of ['xyz', 'ab']) all.forEach(o => o.next(v));
  console.log(n, seen, l.lines);
}
run();
interface Shape { name: string; area(): number; }
class Sq implements Shape { name = 'sq'; constructor(private s: number) {} area() { return this.s * this.s; } }
function circle(r: number): Shape { return { name: 'circle', area: () => 3 * r * r }; }
for (const s of [new Sq(2), circle(1)]) console.log(s.name, s.area());
`, mode)).toEqual([
      `5 [ 'xyz3', 'ab5' ] [ 'xyz', 'ab' ]`,
      `sq 4`,
      `circle 3`,
    ]);
  });

  it("what may be nothing is nothing when returned", () => {
    expect(harness.run(`class Stack<T> { private a: T[] = []; push(x: T) { this.a.push(x); return this; }
  peek(): T | undefined { return this.a[this.a.length - 1]; } pop(): T | undefined { return this.a.pop(); } }
const s = new Stack<string>(); console.log(s.peek(), s.pop()); s.push('y').push('z'); console.log(s.peek(), s.pop(), s.pop(), s.pop());
const q = new Stack<number>().push(1).push(2); let x: number | undefined; while ((x = q.pop()) !== undefined) console.log(x);
function first(xs: string[]): string | undefined { return xs[0]; }
const head = (xs: number[]): number | undefined => xs[0];
console.log(first([]), head([]), head([4]));
`, mode)).toEqual([
      `undefined undefined`,
      `z z y undefined`,
      `2`,
      `1`,
      `undefined undefined 4`,
    ]);
  });

  it("defaults in patterns, reads after ?. and spreads of readonly properties", () => {
    expect(harness.run(`interface Task { readonly id: number; title: string; meta?: { tags: string[] } }
const tasks: Task[] = [{ id: 1, title: 'a' }, { id: 2, title: 'b', meta: { tags: ['x'] } }];
for (const { id, meta: { tags } = { tags: [] } } of tasks) console.log(id, tags.length, tags);
console.log(tasks[0].meta?.tags[0], tasks[1].meta?.tags[0]);
console.log(tasks.map(t => ({ ...t, title: t.title.toUpperCase() }))[0].id);
const [a = 10, b = 20] = [1]; console.log(a, b);
console.log('a-b-c'.split('-', 2), Number.parseFloat('3.5px'), Number.parseInt('ff', 16));
`, mode)).toEqual([
      `1 0 []`,
      `2 1 [ 'x' ]`,
      `undefined x`,
      `1`,
      `1 20`,
      `[ 'a', 'b' ] 3.5 255`,
    ]);
  });
});
