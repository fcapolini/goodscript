/**
 * Declaration lists, function expressions, methods in object literals, labeled blocks,
 * statements in namespaces and static accessors in generated C++
 */

import { describe, it, expect, afterAll } from 'vitest';
import { CppHarness, hasCompiler } from './helpers/cpp.js';

describe.skipIf(!hasCompiler())('More syntax in generated C++', () => {
  const cpp = new CppHarness();
  afterAll(() => cpp.dispose());

  describe.each(['gc', 'ownership'] as const)('%s mode', mode => {
    it('should declare several variables in one statement', () => {
      expect(cpp.run(`
const a = 1, b = 2;
let c = 3, d = 'x';
function f(): number { const p = 10, q = 20; return p + q; }
c += a + b;
console.log(c); console.log(d); console.log(f());
`, mode)).toEqual(['6', 'x', '30']);
    });

    it('should compile a function expression', () => {
      expect(cpp.run(`
const twice = function (x: number): number { return x * 2; };
const xs = [1, 2, 3].map(function (x: number): number { return x + 1; });
console.log(twice(4)); console.log(xs.join(','));
`, mode)).toEqual(['8', '2,3,4']);
    });

    it('should compile a method in an object literal', () => {
      expect(cpp.run(`
const o = { base: 10, add(a: number, b: number): number { return a + b; }, hello(): string { return 'hi'; } };
console.log(o.add(2, 3)); console.log(o.hello());
`, mode)).toEqual(['5', 'hi']);
    });

    it('should leave a labeled block with break', () => {
      expect(cpp.run(`
function f(n: number): string {
  let r = 'start';
  found: {
    if (n > 5) { r = 'big'; break found; }
    r = 'small';
  }
  return r;
}
console.log(f(9)); console.log(f(1));
`, mode)).toEqual(['big', 'small']);
    });

    it('should run the statements of a namespace in order', () => {
      expect(cpp.run(`
console.log('before');
namespace N {
  export const a = 5;
  console.log('inside ' + a);
}
console.log('after ' + N.a);
`, mode)).toEqual(['before', 'inside 5', 'after 5']);
    });

    it('should spread a set, a string and a generator into an array', () => {
      expect(cpp.run(`
function* g(): Generator<number> { yield 7; yield 8; }
const s = new Set<number>(); s.add(3); s.add(4);
const a = [0, ...s, 9];
const b = [...'a😀b'];
const c = [...g(), 1];
console.log(a.join(',')); console.log(b.length); console.log(b[1]); console.log(c.join(','));
`, mode)).toEqual(['0,3,4,9', '3', '😀', '7,8,1']);
    });

    it('should call a function that may be absent with ?.()', () => {
      expect(cpp.run(`
class Button { onClick?: (n: number) => number; }
const b = new Button();
function fire(f: ((n: number) => number) | undefined): number { const r = f?.(4); return r === undefined ? -1 : r; }
console.log(fire(undefined));
console.log(fire((n: number): number => n * 3));
b.onClick = (n: number): number => n + 100;
console.log(b.onClick?.(1));
`, mode)).toEqual(['-1', '12', '101']);
    });

    it('should call a function that gives nothing with ?.()', () => {
      expect(cpp.run(`
class H {
  cb: (() => void) | null = null;
  fire(): void { this.cb?.(); console.log('fired'); }
}
const h = new H();
h.fire();
h.cb = (): void => { console.log('called'); };
h.fire();
`, mode)).toEqual(['fired', 'called', 'fired']);
    });

    it('should read and write a static accessor', () => {
      expect(cpp.run(`
class Counter {
  static count: number = 0;
  static get next(): number { Counter.count = Counter.count + 1; return Counter.count; }
  static set start(v: number) { Counter.count = v; }
}
console.log(Counter.next); console.log(Counter.next);
Counter.start = 10;
console.log(Counter.next);
`, mode)).toEqual(['1', '2', '11']);
    });
  });
});
