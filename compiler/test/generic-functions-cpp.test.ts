/**
 * Generic functions become C++ templates, called with the types the program gives them
 */

import { describe, it, expect, afterAll } from 'vitest';
import { CppHarness, hasCompiler } from './helpers/cpp.js';

describe.skipIf(!hasCompiler())('Generic functions in generated C++', () => {
  const cpp = new CppHarness();
  afterAll(() => cpp.dispose());

  describe.each(['gc', 'ownership'] as const)('%s mode', mode => {
    it('should call a generic function with several types', () => {
      expect(cpp.run(`
function id<T>(x: T): T { return x; }
console.log(id(5));
console.log(id('a'));
console.log(id(true));
`, mode)).toEqual(['5', 'a', 'true']);
    });

    it('should keep number arithmetic, as a literal 5 is not an int', () => {
      expect(cpp.run(`
function half<T>(x: T, n: number): number { return n / 2; }
function twice<T>(x: T): T { return x; }
console.log(half('a', 5));
console.log(twice(5) / 2);
`, mode)).toEqual(['2.5', '2.5']);
    });

    it('should work on arrays of T', () => {
      expect(cpp.run(`
function first<T>(xs: T[]): T { return xs[0]; }
function count<T>(xs: T[]): number { return xs.length; }
const a: number[] = [4, 5];
const b: string[] = ['x', 'y', 'z'];
console.log(first(a));
console.log(first(b));
console.log(count(b));
`, mode)).toEqual(['4', 'x', '3']);
    });

    it('should work with a rest parameter of T', () => {
      expect(cpp.run(`
function pick<T>(...xs: T[]): T { return xs[1]; }
console.log(pick(5, 6, 7));
console.log(pick('a', 'b'));
`, mode)).toEqual(['6', 'b']);
    });

    it('should work with several type parameters and objects', () => {
      expect(cpp.run(`
class Item { n: number = 7; }
function second<A, B>(a: A, b: B): B { return b; }
function same<T>(x: T): T { return x; }
const item = same(new Item());
console.log(item.n);
console.log(second('a', 3));
`, mode)).toEqual(['7', '3']);
    });

    it('should call one generic function from another', () => {
      expect(cpp.run(`
function id<T>(x: T): T { return x; }
function twice<T>(x: T): T { return id(id(x)); }
console.log(twice('z'));
`, mode)).toEqual(['z']);
    });

    it('should take a callback over T and give an array of U', () => {
      expect(cpp.run(`
function mapAll<T, U>(xs: T[], f: (x: T) => U): U[] {
  const out: U[] = [];
  for (const x of xs) { out.push(f(x)); }
  return out;
}
const lengths = mapAll(['a', 'bb', 'ccc'], (s: string): number => s.length);
console.log(lengths.join(','));
`, mode)).toEqual(['1,2,3']);
    });

    it('should accept a constraint on T', () => {
      expect(cpp.run(`
class Named { name: string = 'n'; }
function nameOf<T extends Named>(x: T): string { return x.name; }
console.log(nameOf(new Named()));
`, mode)).toEqual(['n']);
    });
  });
});
