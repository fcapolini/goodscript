import { describe, it, expect, afterAll } from 'vitest';
import { CppHarness } from './helpers/cpp.js';

/** Ordinary programs that did not compile, or ran otherwise than under Node; the lines expected are Node's */
describe.each(['gc', 'ownership'] as const)('this, generics and optionals (%s)', mode => {
  const harness = new CppHarness();
  afterAll(() => harness.dispose());

  it("a method that returns this, taken from a base class", () => {
    expect(harness.run(`class A { n = 0; add() { this.n++; return this; } }
class B extends A { b() { return 'b' + this.n; } add() { return super.add(); } }
class C extends A { c() { return this.n; } }
console.log(new B().add().add().b(), new C().add().c());
abstract class Vehicle { protected speed = 0; accelerate(by: number): this { this.speed += by; return this; } get now() { return this.speed; } }
class Bike extends Vehicle { gear = 1; override accelerate(by: number): this { return super.accelerate(by / 2); } }
console.log(new Bike().accelerate(10).gear, new Bike().accelerate(30).now);
`, mode)).toEqual([
      `b2 1`,
      `1 15`,
    ]);
  });

  it("optional parameters of object and generic types, and T | undefined locals", () => {
    expect(harness.run(`type P = { a: number };
const g = (p?: P): number => p ? p.a : -2;
console.log(g(), g({ a: 2 }));
function last<T>(xs: T[], d?: T): T | undefined { let r: T | undefined; for (const x of xs) r = x; if (r !== undefined) { const n: T = r; return n; } if (d !== undefined) return d; return r; }
console.log(last([1, 2]), last<string>([]), last<string>([], 'z'));
function maxBy<T>(xs: T[], f: (x: T) => number): T | undefined { let best: T | undefined; for (const x of xs) if (best === undefined || f(x) > f(best)) best = x; return best; }
console.log(maxBy([3, 9, 2], x => x), maxBy<number>([], x => x));
`, mode)).toEqual([
      `-2 2`,
      `2 undefined z`,
      `9 undefined`,
    ]);
  });

  it("reduce without a first value, a date as a number, and names C++ has", () => {
    expect(harness.run(`console.log([1, 2, 3].reduce((a, c) => a + c), ['a', 'b'].reduceRight((a, c) => a + c));
try { console.log(([] as number[]).reduce((a, c) => a + c)); } catch (e) { console.log((e as Error).name, (e as Error).message); }
const log = 'x'; const exp = 2; const time = 4; const index = 5; const remove = 6;
function f() { return log + exp + time + index + remove; }
console.log(f(), log);
const d = new Date(1000); console.log(+d, +d - 500, -d < 0, Number(d));
`, mode)).toEqual([
      `6 ba`,
      `TypeError Reduce of empty array with no initial value`,
      `x2456 x`,
      `1000 500 true 1000`,
    ]);
  });

  it("a Record with a type parameter for its keys, and a choice between unlike values", () => {
    expect(harness.run(`function groupBy<T, K extends string>(xs: T[], key: (x: T) => K): Record<K, T[]> { const out = {} as Record<K, T[]>; for (const x of xs) { const k = key(x); (out[k] ??= []).push(x); } return out; }
console.log(groupBy([1, 2, 3], n => n % 2 ? 'odd' : 'even'));
async function load(k: string): Promise<number> { if (k === 'x') throw new Error('no ' + k); return k.length; }
async function main() { for (const s of await Promise.allSettled([load('abc'), load('x')])) console.log(s.status, s.status === 'fulfilled' ? s.value : s.reason.message); }
main();
`, mode)).toEqual([
      `{ odd: [ 1, 3 ], even: [ 2 ] }`,
      `fulfilled 3`,
      `rejected no x`,
    ]);
  });
});
