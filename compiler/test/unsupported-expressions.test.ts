/**
 * An expression the compiler cannot translate is an error, never another value
 */

import { describe, it, expect, afterAll } from 'vitest';
import { CppHarness, hasCompiler } from './helpers/cpp.js';

describe('Expressions the compiler cannot translate', () => {
  const cpp = new CppHarness();
  afterAll(() => cpp.dispose());
  const generate = (source: string) => () => cpp.generate(source, 'gc');

  it.each([
    ['a tuple with a rest element that is not the last', 'const t: [...string[], number] = [1];', '[...string[], number]'],
    ['a spread of a number', 'const n = 5; const b = [...(n as any)];', '...'],
    ['a method using this in an object literal of a declared type', 'interface I { n: number; f(): number } const o: I = { n: 1, f() { return this.n; } };', 'f()'],
    ['yield* inside an expression', 'function* g(): Generator<number> { const r = yield* h(); } function* h(): Generator<number> { yield 1; }', 'yield* h()'],
    ['what a generator returns, with no type for it', 'function* g(): Generator<number> { yield 1; return 2; }', 'say what the generator returns'],
    ['what next() sends, with no type for it', 'function* g(): Generator<number> { yield 1; } const it = g(); it.next(5);', 'say what next() sends the generator'],
    ['next() of an async generator', 'async function* g(): AsyncGenerator<number> { yield 1; } g().next();', 'read it with for await'],
    ['next() of what a map gives', 'const m = new Map([[1, 2]]); m.keys().next();', 'read this with for...of'],
    ['this.name in a static method of a class that others extend', 'class A { static own(): string { return this.name; } } class B extends A {} console.log(B.own());', 'write the name of the class'],
    ['a class that uses a variable of the block it is in', '{ const k = 2; class A { m(): number { return k; } } console.log(new A().m()); }', 'a class in a block cannot use the variables or functions of that block'],
    ['await in a finally block of an async generator', 'async function* g(): AsyncGenerator<number> { try { yield 1; } finally { await Promise.resolve(); } }', 'await in a finally block of an async generator'],
    ['yield in a finally block of an async generator', 'async function* g(): AsyncGenerator<number> { try { yield 1; } finally { yield 2; } }', 'yield in a finally block of an async generator'],
    ['return in a finally block of an async generator', 'async function* g(): AsyncGenerator<number> { try { yield 1; } finally { return; } }', 'return in a finally block of an async generator'],
    ['a union that holds itself through arrays only', 'type Json = number | string | Json[];', 'write it as a class'],
    ['an interface that extends another and holds itself', 'interface A { a: number } interface N extends A { next?: N }', 'write it as a class'],
    ['hasOwn of the name of an error', 'const e = new Error("x"); console.log(Object.hasOwn(e, "name"));', 'whether an error has a name of its own is not known'],
    ['hasOwn of a method of an interface', 'interface I { m(): void } function f(i: I): boolean { return Object.hasOwn(i, "m"); }', 'whether a method is its own'],
    ['hasOwn of one of several types, by a name only known when it runs', 'function f(v: { a: number } | number[], k: string): boolean { return Object.hasOwn(v, k); }', 'needs the property name written as a string'],
    ['a list written to one of several records that hold it differently', 'function f(r: Record<string, string[]> | Record<string, (string | number)[]>, k: string): void { r[k] = ["a"]; }', 'of the same type in each'],
    ['an element of one of several types, one of them a tuple', 'function f(v: [number, string] | string[]): void { console.log(v[0]); }', 'needs each to be an array, a record or a string'],
    ['super after another statement', 'class B { constructor(public a: number) {} } class D extends B { constructor(x: number) { const y = x + 1; super(y); } } console.log(new D(1).a);', 'super(...) has to be the first statement of a constructor'],
    ['a function whose rest parameter starts before that of the one wanted', 'const f: (tag: string, ...n: string[]) => number = (...all: string[]) => all.length;', 'a function whose rest parameter starts before that of the function wanted'],
    ['a class where one that makes something else is wanted', 'class A { v = 1; } class B { v = 2; } const C: new () => A = B; console.log(new C().v);', 'B does not extend or implement what the class wanted here makes'],
    ['a class with several constructors as a value', 'class A { constructor(a: number); constructor(a: string); constructor(a: number | string) {} } const o = { A }; console.log(new o.A(1));', 'a class with several constructors cannot be used as a value yet'],
    ['a generic class as a value, with nothing said of what it holds', 'class Box<T> { constructor(public v: T) {} } const o = { Box }; console.log(new o.Box(1).v);', 'a generic class can only be a value where it is said what it holds'],
    ['a function in a variable that takes a generic class', 'class Box<T> { constructor(public v: T) {} } type M = new <T>(v: T) => Box<T>; const f = (B: M): number => new B(3).v; console.log(f(Box));', 'only a function declared at the top of a module'],
    ['a generic class that was given, kept in a variable', 'class Box<T> { constructor(public v: T) {} } type M = new <T>(v: T) => Box<T>; function f(B: M): number { const C = B; return new C(3).v; } console.log(f(Box));', 'can only be made instances of, or given to another function'],
    ['a generic class with its type parameters in another order', 'interface Two<A, B> { a: A; b: B } class Pair<X, Y> implements Two<Y, X> { constructor(public b: X, public a: Y) {} } function f(P: new <A, B>(b: B, a: A) => Two<A, B>): void { console.log(new P(1, "a").b); } f(Pair);', 'it takes other type parameters than are wanted'],
    ['a pattern with a default value that super(...) needs', 'class A { constructor(public n: number) {} } class B extends A { constructor({ by = 2 } = {}) { super(by); } } console.log(new B().n);', 'a pattern with a default value'],
    ['a static member read from a value, where a derived class has its own', 'class A { static k = 1; } class B extends A { static k = 2; } function f(C: typeof A): number { return C.k; } console.log(f(B));', 'which k is meant is not known'],
    ['the prototype of a class held as a value', 'class A { } const o = { A }; console.log(o.A.prototype);', 'only the name and the static members of a class can be read'],
    ['a class of the language\'s as a value', 'const M = Map; const m = new M<string, number>(); console.log(m.size);', 'Map cannot be used as a value'],
    ['a generic function as a value, with nothing said of what it is given', 'function id<T>(x: T): T { return x; } const f = id; console.log(f(1));', 'a generic function can only be a value where it is said what it is given'],
    ['a generic static method as a value, with nothing said of what it is given', 'class Q { static of<T>(x: T): T[] { return [x]; } } const f = Q.of; console.log(f(1));', 'or Q.of<number>'],
    ['generic functions of a block that call each other', '{ function ev<T>(n: number, x: T): T { return n === 0 ? x : od(n - 1, x); } function od<T>(n: number, x: T): T { return n === 0 ? x : ev(n - 1, x); } console.log(ev(3, 1)); }', 'cannot call each other'],
    ['a generic arrow held by a let', '{ let f = <T,>(x: T): T => x; console.log(f(1)); }', 'a generic function can only be declared with `function`'],
    ['a generic arrow given to a function', 'function one(f: (n: number) => number): number { return f(1); } console.log(one(<T,>(x: T): T => x));', 'a generic function can only be declared with `function`'],
    ['an object of more properties given to what changes it', 'function inc(c: { n: number }): void { c.n++; } const o = { n: 1, name: "x" }; inc(o); console.log(o.n);', 'an object of more properties is copied where { n } is wanted'],
    ['a spread of one of several types', 'type S = { kind: "c"; r: number } | { kind: "s"; side: number }; function f(s: S) { return { ...s, on: 1 }; } console.log(f({ kind: "c", r: 1 }));', 'what is spread is one of several types with different fields'],
    ['Intl', 'const f = new Intl.NumberFormat("en-US");', 'there is no Intl'],
  ])('should reject %s', (_, source, text) => {
    expect(generate(source)).toThrow(/main-gs\.ts:1:\d+: cannot compile/);
    expect(generate(source)).toThrow(text);
  });
});

describe.skipIf(!hasCompiler())('Increment and decrement in generated C++', () => {
  const cpp = new CppHarness();
  afterAll(() => cpp.dispose());

  describe.each(['gc', 'ownership'] as const)('%s mode', mode => {
    it('should step a for loop', () => {
      expect(cpp.run(`
for (let i = 0; i < 3; i++) { console.log(i); }
for (let j = 2; j > 0; --j) { console.log(j); }
`, mode)).toEqual(['0', '1', '2', '2', '1']);
    });

    it('should give the old value after and the new value before', () => {
      expect(cpp.run(`
let k = 5;
const after = k++;
const before = ++k;
console.log(after);
console.log(before);
const down = k--;
console.log(down);
console.log(--k);
`, mode)).toEqual(['5', '7', '7', '5']);
    });

    it('should increment a field', () => {
      expect(cpp.run(`
class Counter {
  count: number = 0;
  add(): void { this.count++; ++this.count; }
}
const c = new Counter();
c.add();
console.log(c.count);
`, mode)).toEqual(['2']);
    });

    it('should accept shorthand properties', () => {
      expect(cpp.run(`
const x: number = 4;
const o = { x };
console.log(o.x);
`, mode)).toEqual(['4']);
    });
  });
});
