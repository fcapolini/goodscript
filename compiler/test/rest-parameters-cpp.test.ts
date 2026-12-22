/**
 * Rest parameters: the arguments from that position on arrive as one array
 */

import { describe, it, expect, afterAll } from 'vitest';
import { CppHarness, hasCompiler } from './helpers/cpp.js';

describe.skipIf(!hasCompiler())('Rest parameters in generated C++', () => {
  const cpp = new CppHarness();
  afterAll(() => cpp.dispose());

  describe.each(['gc', 'ownership'] as const)('%s mode', mode => {
    it('should collect the arguments into an array', () => {
      expect(cpp.run(`
function sum(...xs: number[]): number {
  let total = 0;
  for (const x of xs) { total += x; }
  return total;
}
console.log(sum(1, 2, 3));
console.log(sum());
console.log(sum(5));
`, mode)).toEqual(['6', '0', '5']);
    });

    it('should leave the arguments before the rest parameter alone', () => {
      expect(cpp.run(`
function join(sep: string, ...parts: string[]): string {
  let out = '';
  for (let i = 0; i < parts.length; i++) {
    if (i > 0) { out += sep; }
    out += parts[i];
  }
  return out;
}
console.log(join('-', 'a', 'b', 'c'));
console.log(join('-').length);
`, mode)).toEqual(['a-b-c', '0']);
    });

    it('should work for methods and constructors', () => {
      expect(cpp.run(`
class Bag {
  count: number;
  constructor(...items: number[]) { this.count = items.length; }
  add(...more: number[]): number { return this.count + more.length; }
}
const b = new Bag(1, 2, 3);
console.log(b.count);
console.log(b.add(4, 5));
`, mode)).toEqual(['3', '5']);
    });

    it('should leave library calls as they are', () => {
      expect(cpp.run(`
const xs: number[] = [];
xs.push(1);
console.log(Math.max(3, 9));
console.log(xs.length);
`, mode)).toEqual(['9', '1']);
    });

    it('should take several arguments in the library functions that allow them', () => {
      expect(cpp.run(`
const xs: number[] = [];
console.log(xs.push(1, 2, 3));
console.log(xs.unshift(7, 8));
console.log(xs.join(','));
console.log(Math.max(3, 9, 4));
console.log(Math.min(3, 9, 4, 1, 8));
console.log(Math.max(2));
console.log(Math.max(1, 5));
`, mode)).toEqual(['3', '5', '7,8,1,2,3', '9', '1', '2', '5']);
    });

    it('should push several values onto arrays of other types', () => {
      expect(cpp.run(`
const names: string[] = [];
names.push('a', 'b');
const flags: boolean[] = [];
flags.push(true, false, true);
console.log(names.join('+'));
console.log(flags.length);
`, mode)).toEqual(['a+b', '3']);
    });

    it('should pack the arguments of a super call', () => {
      expect(cpp.run(`
class A {
  n: number;
  constructor(...xs: number[]) { this.n = xs.length; }
}
class B extends A {
  constructor(a: number, b: number) { super(a, b, 3); }
}
class C extends A {
  constructor() { super(); }
}
const b = new B(1, 2);
const c = new C();
console.log(b.n);
console.log(c.n);
`, mode)).toEqual(['3', '0']);
    });

    it('should work for arrow functions, callbacks and async functions', () => {
      expect(cpp.run(`
const count = (...xs: number[]): number => xs.length;
function apply(cb: (...xs: number[]) => number): number { return cb(1, 2, 3); }
async function later(...xs: number[]): Promise<number> { return xs.length; }
async function main(): Promise<void> { console.log(await later(1, 2, 3, 4)); }
console.log(count(1, 2));
console.log(apply((...xs: number[]) => xs.length));
main();
`, mode)).toEqual(['2', '3', '4']);
    });

    it('should collect objects and strings', () => {
      expect(cpp.run(`
class Item { n: number = 1; }
function items(...xs: Item[]): number { return xs.length; }
function label(prefix: string, ...names: string[]): string { return prefix + names.join('/'); }
console.log(items(new Item(), new Item()));
console.log(label('n:', 'a', 'b'));
`, mode)).toEqual(['2', 'n:a/b']);
    });

    it('should join several arrays and build a string from several codes', () => {
      expect(cpp.run(`
const a: number[] = [1];
const b: number[] = [2];
const c: number[] = [3];
console.log(a.concat(b, c).join(','));
console.log(String.fromCharCode(72, 105));
`, mode)).toEqual(['1,2,3', 'Hi']);
    });

    it('should join several strings and splice items in', () => {
      expect(cpp.run(`
const s: string = 'a';
console.log(s.concat('b', 'c'));
console.log(s.concat('z'));
const xs: number[] = [1, 2, 3, 4];
const gone = xs.splice(1, 2, 7, 8, 9);
console.log(gone.join(','));
console.log(xs.join(','));
const ys: number[] = [1, 2, 3];
ys.splice(1, 1);
console.log(ys.join(','));
`, mode)).toEqual(['abc', 'az', '2,3', '1,7,8,9,4', '1,3']);
    });

    it('should read a member straight off a new expression', () => {
      expect(cpp.run(`
class A { n: number = 5; get2(): number { return this.n + 2; } }
console.log(new A().n);
console.log(new A().get2());
`, mode)).toEqual(['5', '7']);
    });
  });
});
