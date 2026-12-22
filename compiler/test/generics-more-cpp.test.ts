/**
 * Generic interfaces, generic methods, generic classes with a base, and defaults for type parameters
 */

import { describe, it, expect, afterAll } from 'vitest';
import { CppHarness, hasCompiler } from './helpers/cpp.js';

describe.skipIf(!hasCompiler())('Generic interfaces, methods and heritage in generated C++', () => {
  const cpp = new CppHarness();
  afterAll(() => cpp.dispose());

  describe.each(['gc', 'ownership'] as const)('%s mode', mode => {
    it('should use a generic interface as the shape of an object', () => {
      expect(cpp.run(`
interface Box<T> { value: T; label: string; }
const a: Box<number> = { value: 3, label: 'n' };
const b: Box<string> = { value: 'x', label: 's' };
console.log(a.value + 1); console.log(b.value + b.label);
`, mode)).toEqual(['4', 'xs']);
    });

    it('should implement a generic interface in a class', () => {
      expect(cpp.run(`
interface Holder<T> { get(): T; }
class NumHolder implements Holder<number> { get(): number { return 4; } }
class StrHolder implements Holder<string> { get(): string { return 'four'; } }
const h: Holder<number> = new NumHolder();
const s: Holder<string> = new StrHolder();
console.log(h.get() + 1); console.log(s.get());
`, mode)).toEqual(['5', 'four']);
    });

    it('should implement a generic interface in a generic class', () => {
      expect(cpp.run(`
interface Container<T> { first(): T; size(): number; }
class Stack<T> implements Container<T> {
  items: T[] = [];
  push(x: T): void { this.items.push(x); }
  first(): T { return this.items[0]; }
  size(): number { return this.items.length; }
}
const c: Container<string> = new Stack<string>();
const s = new Stack<number>(); s.push(7); s.push(8);
console.log(s.first()); console.log(s.size());
`, mode)).toEqual(['7', '2']);
    });

    it('should extend a generic interface', () => {
      expect(cpp.run(`
interface Source<T> { next(): T; }
interface Counter extends Source<number> { reset(): void; }
class Ticker implements Counter {
  n: number = 0;
  next(): number { this.n = this.n + 1; return this.n; }
  reset(): void { this.n = 0; }
}
const t: Counter = new Ticker(); t.next(); t.next(); console.log(t.next()); t.reset(); console.log(t.next());
`, mode)).toEqual(['3', '1']);
    });

    it('should call a generic method with inferred and explicit types', () => {
      expect(cpp.run(`
class Util {
  first<T>(xs: T[]): T { return xs[0]; }
  pair<A, B>(a: A, b: B): string { return a + ':' + b; }
}
const u = new Util();
console.log(u.first([5, 6])); console.log(u.first<string>(['a', 'b'])); console.log(u.pair<number, string>(1, 'x'));
`, mode)).toEqual(['5', 'a', '1:x']);
    });

    it('should have a generic method in a generic class', () => {
      expect(cpp.run(`
class Wrapper<T> {
  value: T;
  constructor(value: T) { this.value = value; }
  map<U>(f: (x: T) => U): Wrapper<U> { return new Wrapper<U>(f(this.value)); }
}
const w = new Wrapper<number>(20).map<string>(x => 'n' + x);
console.log(w.value);
`, mode)).toEqual(['n20']);
    });

    it('should extend a generic class from a generic class', () => {
      expect(cpp.run(`
class Base<T> {
  v: T;
  constructor(v: T) { this.v = v; }
  get(): T { return this.v; }
  describe(): string { return 'base'; }
}
class Derived<T> extends Base<T> {
  twice(): T[] { return [this.v, this.v]; }
  describe(): string { return 'derived of ' + super.describe(); }
}
const d = new Derived<number>(2);
console.log(d.get()); console.log(d.twice().length); console.log(d.describe());
`, mode)).toEqual(['2', '2', 'derived of base']);
    });

    it('should extend a generic class with given types', () => {
      expect(cpp.run(`
class Base<T> { v: T; constructor(v: T) { this.v = v; } get(): T { return this.v; } }
class Num extends Base<number> { plus(n: number): number { return this.v + n; } }
class Word extends Base<string> { constructor(w: string) { super(w + '!'); } shout(): string { return this.get(); } }
const n = new Num(2); const w = new Word('hi');
console.log(n.get()); console.log(n.plus(3)); console.log(w.shout());
`, mode)).toEqual(['2', '5', 'hi!']);
    });

    it('should leave out a type argument that has a default', () => {
      expect(cpp.run(`
class Pair<A, B = number> { a: A; b: B; constructor(a: A, b: B) { this.a = a; this.b = b; } }
const p = new Pair<string>('x', 1);
const q = new Pair<string, string>('y', 'z');
console.log(p.a + p.b); console.log(q.a + q.b);
`, mode)).toEqual(['x1', 'yz']);
    });
  });
});
