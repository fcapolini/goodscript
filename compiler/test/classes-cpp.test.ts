/**
 * Static properties, static method calls, enums and instanceof
 */

import { describe, it, expect, afterAll } from 'vitest';
import { CppHarness, hasCompiler } from './helpers/cpp.js';

describe.skipIf(!hasCompiler())('Static members, enums and instanceof in generated C++', () => {
  const cpp = new CppHarness();
  afterAll(() => cpp.dispose());

  describe.each(['gc', 'ownership'] as const)('%s mode', mode => {
    it('should call static methods and share static properties', () => {
      expect(cpp.run(`
class Counter {
  static count: number = 0;
  static label: string = 'c';
  static make(): number { Counter.count++; return Counter.count; }
  static twice(): number { return Counter.make() * 2; }
}
console.log(Counter.make());
console.log(Counter.twice());
Counter.count += 10;
console.log(Counter.count);
console.log(Counter.label);
`, mode)).toEqual(['1', '4', '12', 'c']);
    });

    it('should use static properties inside functions and keep objects in them', () => {
      expect(cpp.run(`
class Item { n: number = 5; }
class Registry {
  static first: Item = new Item();
  static names: string[] = ['a', 'b'];
}
function total(): number { return Registry.first.n + Registry.names.length; }
console.log(total());
Registry.names.push('c');
console.log(total());
`, mode)).toEqual(['7', '8']);
    });

    it('should use number and string enums', () => {
      expect(cpp.run(`
enum Color { Red, Green = 5, Blue }
enum Mode { Fast = 'fast', Slow = 'slow' }
function name(c: Color): string { return c === Color.Green ? 'green' : 'other'; }
const m: Mode = Mode.Slow;
console.log(Color.Blue);
console.log(name(Color.Green));
console.log(name(Color.Red));
console.log(m);
console.log(m === Mode.Slow);
`, mode)).toEqual(['6', 'green', 'other', 'slow', 'true']);
    });

    it('should test the class of an object and narrow it', () => {
      expect(cpp.run(`
class Animal { name: string = 'a'; }
class Dog extends Animal { bark(): string { return 'woof'; } }
class Cat extends Animal { }
function speak(a: Animal): string {
  if (a instanceof Dog) { return a.bark(); }
  return 'silent';
}
const d: Animal = new Dog();
const c: Animal = new Cat();
console.log(speak(d));
console.log(speak(c));
console.log(d instanceof Dog);
console.log(c instanceof Dog);
console.log(c instanceof Animal);
`, mode)).toEqual(['woof', 'silent', 'true', 'false', 'true']);
    });

    it('should read and write through get and set', () => {
      expect(cpp.run(`
class Temp {
  private c: number = 0;
  get celsius(): number { return this.c; }
  set celsius(v: number) { this.c = v; }
  get fahrenheit(): number { return this.c * 9 / 5 + 32; }
}
const t = new Temp();
t.celsius = 100;
console.log(t.fahrenheit);
t.celsius += 5;
console.log(t.celsius);
`, mode)).toEqual(['212', '105']);
    });

    it('should use accessors from the inside and across a hierarchy', () => {
      expect(cpp.run(`
class Base {
  protected n: number = 2;
  get size(): number { return this.n; }
  double(): number { return this.size * 2; }
}
class Derived extends Base {
  get size(): number { return this.n + 1; }
}
const b: Base = new Derived();
console.log(b.size);
console.log(b.double());
`, mode)).toEqual(['3', '6']);
    });

    it('should use an interface as the type of an object literal', () => {
      expect(cpp.run(`
interface Point { x: number; y: number; }
function sum(p: Point): number { return p.x + p.y; }
function origin(): Point { return { x: 0, y: 1 }; }
const p: Point = { x: 1, y: 2 };
const q: Point = { ...p, y: 5 };
console.log(p.x);
console.log(sum(p));
console.log(sum({ x: 3, y: 4 }));
console.log(origin().y);
console.log(q.y);
const all: Point[] = [p, q];
console.log(all.length);
`, mode)).toEqual(['1', '3', '7', '1', '5', '2']);
    });
  });
});
