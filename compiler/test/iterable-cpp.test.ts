/**
 * Iterable<T>: an array, set, map, string, generator or object with [Symbol.iterator]
 */

import { describe, it, expect, afterAll } from 'vitest';
import { CppHarness, hasCompiler } from './helpers/cpp.js';

describe.skipIf(!hasCompiler())('Iterable in generated C++', () => {
  const cpp = new CppHarness();
  afterAll(() => cpp.dispose());

  describe.each(['gc', 'ownership'] as const)('%s mode', mode => {
    // the lines are what Node prints for the same program
    it('should be walked whatever it is', () => {
      expect(cpp.run(`
function join(xs: Iterable<string>): string { let out = ''; for (const x of xs) out += '<' + x + '>'; return out; }
function sum(xs: Iterable<number>): number { let t = 0; for (const x of xs) t += x; return t; }
function twice(xs: Iterable<number>): string { return sum(xs) + '/' + sum(xs); }
function first<T>(xs: Iterable<T>): T | undefined { for (const x of xs) return x; return undefined; }
function list<T>(xs: Iterable<T>): T[] { return [...xs]; }
function* count(n: number): Generator<number> { for (let i = 1; i <= n; i++) yield i; }
function* forever(): Iterable<number> { let i = 0; while (true) { console.log('make', i); yield i++; } }
class Range { n: number; constructor(n: number) { this.n = n; } *[Symbol.iterator](): Generator<number> { for (let i = 0; i < this.n; i++) yield i; } }
class Bag { items: Iterable<string>; constructor(items: Iterable<string>) { this.items = items; } show(): string { return join(this.items); } }
function words(): Iterable<string> { return ['r', 's']; }
function outer(xs: Iterable<number>): number { return sum(xs); }
function maybe(xs?: Iterable<number>): number { return xs ? sum(xs) : -1; }

console.log(join(['a', 'b']), join(new Set(['c', 'c', 'd'])), join('e€😀'));
const m = new Map<string, number>([['k', 1], ['l', 2]]);
console.log(join(m.keys()), sum(m.values()));
for (const [k, v] of list<[string, number]>(m)) console.log(k, v);
console.log(sum(count(3)), sum([1, 2]), sum(new Range(4)));
console.log(twice([1, 2]), twice(count(3)), twice(new Range(4)), twice(new Set([5])));
console.log(first([7]), first(new Set<number>()), first('zz'));
for (const x of forever()) { if (x === 2) break; console.log('got', x); }
console.log(new Bag(['p']).show(), new Bag(new Set(['q'])).show(), join(words()));
const it: Iterable<number> = [1, 2, 3];
console.log(sum(it), list(it).join(','), [...it, 9].length, Array.from(it).length, new Set(it).size);
console.log(outer(it), maybe(), maybe(it), maybe([4]));
const live = [1];
for (const x of it) { if (live.length < 3) live.push(x); }
const seen: Iterable<number> = live;
live.push(100);
console.log(sum(seen));
const gen = count(2);
console.log(sum(gen), sum(gen));
`, mode)).toEqual([
        '<a><b> <c><d> <e><€><😀>',
        '<k><l> 3',
        'k 1',
        'l 2',
        '6 3 6',
        '3/3 6/0 6/6 5/5',
        '7 undefined z',
        'make 0',
        'got 0',
        'make 1',
        'got 1',
        'make 2',
        '<p> <q> <r><s>',
        '6 1,2,3 4 3 3',
        '6 -1 6 4',
        '104',
        '3 0',
      ]);
    });

    it('should allow for one that is missing', () => {
      expect(cpp.run(`
function sum(xs: Iterable<number>): number { let t = 0; for (const x of xs) t += x; return t; }
function maybe(xs?: Iterable<number>): number { return xs === undefined ? -1 : sum(xs); }
function held(xs?: number[], set?: Set<number>): void { console.log(maybe(xs), maybe(set)); }
held();
held([1, 2], new Set([3]));
const groups: Iterable<number>[] = [[1], new Set([2])];
groups.push([3]);
let t = 0; for (const g of groups) t += sum(g);
console.log(t);
`, mode)).toEqual(['-1 -1', '3 3', '6']);
    });
  });

  it('should refuse what cannot be walked', () => {
    expect(() => cpp.run(`
function size(xs: Iterable<number>): number { let n = 0; for (const _ of xs) n++; return n; }
const pair: [number, number] = [1, 2];
console.log(size(pair));
`, 'gc')).toThrow('can be given as an Iterable');
  });
});
