/**
 * The standard library's packages compiled natively, from the source they name
 * in `goodscript.native`. What the programs print is what Node prints for them,
 * but that null and undefined are one value here.
 */

import { afterAll, describe, expect, it } from 'vitest';
import { CppHarness } from './helpers/cpp.js';

const TOOLS = `
import { SetTools, StringTools, ArrayTools, MapTools } from '@goodscript/core';
const a = new Set([1, 2, 3]); const b = new Set([2, 3, 4]);
console.log(SetTools.symmetricDifference(a, b), SetTools.isSubset(a, b), SetTools.isSuperset(a, a), SetTools.isDisjoint(a, b));
console.log(SetTools.toArray(a), SetTools.fromArray([1, 1, 2]), SetTools.filter(a, x => x > 1), SetTools.map(a, x => \`n\${x}\`));
console.log(StringTools.parseInt(' 42 '), StringTools.tryParseInt('x') === null, StringTools.parseFloat('2.5e1'), StringTools.tryParseFloat('.'));
try { StringTools.parseInt('zz'); } catch (e) { console.log((e as Error).message); }
console.log(StringTools.contains('hello', 'ell'), StringTools.startsWith('hello', 'he'), StringTools.endsWith('hello', 'lo'), StringTools.repeat('ab', 3), StringTools.reverse('héllo😀'));
console.log(StringTools.padLeft('7', 3, '0'), StringTools.padRight('7', 3), StringTools.split('a,b', ','), StringTools.join(['x', 'y'], '-'), StringTools.join(['x', 'y']));
console.log(StringTools.toUpperCase('ab'), StringTools.toLowerCase('AB'), \`[\${StringTools.trim('  t  ')}|\${StringTools.trimLeft('  t ')}|\${StringTools.trimRight('  t ')}]\`);
type P = { name: string; age: number };
const people: P[] = [{ name: 'a', age: 3 }, { name: 'b', age: 5 }];
console.log(ArrayTools.first(people).name, ArrayTools.tryAt(people, 7)?.age, ArrayTools.partition(people, p => p.age > 4), ArrayTools.unique(['a', 'a']), ArrayTools.range(5, 0, -2), ArrayTools.zip(people, [true]));
const m = new Map<string, P>([['a', people[0]]]);
console.log(MapTools.get(m, 'a'), MapTools.tryGet(m, 'q')?.age, MapTools.mapValues(m, (p, k) => k + p.age));
const got: P | null = ArrayTools.tryLast(people);
if (got !== null) console.log(got.age + 1);
console.log(ArrayTools.tryFirst([0]), ArrayTools.tryFirst(['']), ArrayTools.tryFirst([false]), MapTools.getOrDefault(new Map<string, number>([['z', 0]]), 'z', 9));
`;

const ARRAYS_AND_MAPS = `
import { ArrayTools, MapTools, SetTools, StringTools } from '@goodscript/core';
const xs = [3, 1, 2, 3];
console.log(ArrayTools.at(xs, 1), ArrayTools.tryAt(xs, 9), ArrayTools.first(xs), ArrayTools.tryFirst<number>([]), ArrayTools.last(xs), ArrayTools.tryLast<string>([]));
console.log(ArrayTools.chunk(xs, 2), ArrayTools.zip([1, 2], ['a', 'b']), ArrayTools.range(0, 6, 2), ArrayTools.flatten([[1], [2, 3]]), ArrayTools.unique(xs), ArrayTools.partition(xs, x => x > 1));
try { ArrayTools.at(xs, 9); } catch (e) { console.log((e as Error).message); }
const m = new Map<string, number>([['a', 1], ['b', 2]]);
console.log(MapTools.getOrDefault(m, 'z', 7), MapTools.tryGet(m, 'z'), MapTools.get(m, 'a'), MapTools.keys(m), MapTools.values(m), MapTools.entries(m));
console.log(MapTools.fromEntries<string, number>([['x', 1]]), MapTools.mapValues(m, v => v * 10), MapTools.filter(m, v => v > 1), MapTools.merge(m, new Map<string, number>([['c', 3]])));
const a = new Set([1, 2, 3]); const b = new Set([2, 3, 4]);
console.log(SetTools.union(a, b), SetTools.intersection(a, b), SetTools.difference(a, b));
`;

// Generic static methods, and callbacks that take less than they are given
const GENERICS = `
class A {
  static maybe<T>(a: T[]): T | null { return a.length > 0 ? a[0] : null; }
  static sure<T>(a: T[]): T {
    const r = A.maybe(a);
    if (r === null) { throw new Error('none'); }
    return r;
  }
  static each<T>(a: T[], f: (v: T, i: number) => string): string { return a.map((x, i) => f(x, i)).join(); }
}
function sure<T>(a: T[]): T {
  const r = A.maybe<T>(a);
  if (r === null) { throw new Error('none'); }
  return r;
}
function each<T>(a: T[], f: (v: T, i: number) => string): string { return A.each(a, f); }
console.log(A.sure([1]), sure(['a']), A.each([1, 2], v => 'x' + v), each([3], v => 'y' + v));
const g = (f: (a: number, b: number) => number) => f(1, 2);
console.log(g(a => a + 1));
const h: (a: number, b: string) => string = () => 'none';
console.log(h(1, 'b'), [1, 2].map(x => x * 2));
`;

describe.each(['gc', 'ownership'] as const)('standard library: core (%s)', mode => {
  const harness = new CppHarness();
  afterAll(() => harness.dispose());

  it('has SetTools, StringTools and tools of objects', () => {
    expect(harness.run({ 'main.ts': TOOLS }, mode)).toEqual([
      "Set(2) { 1, 4 } false true false",
      "[ 1, 2, 3 ] Set(2) { 1, 2 } Set(2) { 2, 3 } Set(3) { 'n1', 'n2', 'n3' }",
      "42 true 25 undefined",
      "Invalid integer: \"zz\"",
      "true true true ababab ��olléh",
      "007 7   [ 'a', 'b' ] x-y xy",
      "AB ab [t|t |  t]",
      "a undefined [ [ { name: 'b', age: 5 } ], [ { name: 'a', age: 3 } ] ] [ 'a' ] [ 5, 3, 1 ] [ [ { name: 'a', age: 3 }, true ] ]",
      "{ name: 'a', age: 3 } undefined Map(1) { 'a' => 'a3' }",
      "6",
      "0  false 0",
    ]);
  }, 120000);

  it('has ArrayTools and MapTools', () => {
    expect(harness.run({ 'main.ts': ARRAYS_AND_MAPS }, mode)).toEqual([
      "1 undefined 3 undefined 3 undefined",
      "[ [ 3, 1 ], [ 2, 3 ] ] [ [ 1, 'a' ], [ 2, 'b' ] ] [ 0, 2, 4 ] [ 1, 2, 3 ] [ 3, 1, 2 ] [ [ 3, 2, 3 ], [ 1 ] ]",
      "Array index out of bounds: 9 (length: 4)",
      "7 undefined 1 [ 'a', 'b' ] [ 1, 2 ] [ [ 'a', 1 ], [ 'b', 2 ] ]",
      "Map(1) { 'x' => 1 } Map(2) { 'a' => 10, 'b' => 20 } Map(1) { 'b' => 2 } Map(3) { 'a' => 1, 'b' => 2, 'c' => 3 }",
      "Set(4) { 1, 2, 3, 4 } Set(2) { 2, 3 } Set(1) { 1 }",
    ]);
  }, 120000);

  it('calls generic methods with callbacks', () => {
    expect(harness.run({ 'main.ts': GENERICS }, mode)).toEqual([
      "1 a x1,x2 y3",
      "2",
      "none [ 2, 4 ]",
    ]);
  }, 120000);
});
