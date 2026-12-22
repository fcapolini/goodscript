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

describe.skipIf(!hasCompiler())('Generic classes in generated C++', () => {
  const cpp = new CppHarness();
  afterAll(() => cpp.dispose());

  describe.each(['gc', 'ownership'] as const)('%s mode', mode => {
    it('should make a class of the types it is given', () => {
      expect(cpp.run(`
class Box<T> {
  value: T;
  constructor(v: T) { this.value = v; }
  get(): T { return this.value; }
  set(v: T): void { this.value = v; }
}
const b = new Box<number>(5);
console.log(b.get());
b.set(7);
console.log(b.value);
const s = new Box('hi');
console.log(s.get());
`, mode)).toEqual(['5', '7', 'hi']);
    });

    it('should hold collections and use the class as a type', () => {
      expect(cpp.run(`
class Stack<T> {
  items: T[] = [];
  push(x: T): void { this.items.push(x); }
  pop(): T { return this.items.pop()!; }
  size(): number { return this.items.length; }
}
function fill(s: Stack<string>): void { s.push('a'); s.push('b'); }
const st = new Stack<string>();
fill(st);
console.log(st.size());
console.log(st.pop());
const boxes: Stack<number>[] = [new Stack<number>()];
boxes[0].push(4);
console.log(boxes[0].size());
`, mode)).toEqual(['2', 'b', '1']);
    });

    it('should have several type parameters and return the class with them turned around', () => {
      expect(cpp.run(`
class Pair<A, B> {
  first: A;
  second: B;
  constructor(a: A, b: B) { this.first = a; this.second = b; }
  swap(): Pair<B, A> { return new Pair<B, A>(this.second, this.first); }
}
const p = new Pair<number, string>(1, 'a');
const q = p.swap();
console.log(q.first);
console.log(q.second);
`, mode)).toEqual(['a', '1']);
    });
  });
});
