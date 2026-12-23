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

    it('should declare several variables in a for head', () => {
      expect(cpp.run(`
let out = '';
for (let i = 0, j = 10; i < j; i += 3) { out += i + ':' + j + ' '; j -= 3; }
console.log(out);
for (let a = 0, s = 'x'; a < 2; a++) { console.log(s + a); }
`, mode)).toEqual(['0:10 3:7 ', 'x0', 'x1']);
    });

    it('should update an element with ++ and with an index that is a call', () => {
      expect(cpp.run(`
let calls = 0;
function pick(): number { calls++; return 1; }
const a: number[] = [10, 20, 30];
a[0]++;
--a[2];
a[pick()] += 5;
a[pick()] *= 2;
console.log(a.join(',')); console.log(calls);
`, mode)).toEqual(['11,50,29', '2']);
    });

    it('should spread a map into an array of pairs', () => {
      expect(cpp.run(`
const m = new Map<string, number>();
m.set('a', 1); m.set('b', 2);
const pairs = [...m];
console.log(pairs.length);
for (const [k, v] of pairs) { console.log(k + '=' + v); }
`, mode)).toEqual(['2', 'a=1', 'b=2']);
    });

    it('should use ++ and += on an element as a value', () => {
      expect(cpp.run(`
const a: number[] = [10, 20, 30];
const old = a[0]++;
const now = ++a[1];
const sum = (a[2] += 5);
console.log(old); console.log(now); console.log(sum); console.log(a.join(','));
`, mode)).toEqual(['10', '21', '35', '11,21,35']);
    });

    it('should spread the result of a call into an object', () => {
      expect(cpp.run(`
interface P { x: number; y: number; }
let calls = 0;
function make(): P { calls++; return { x: 1, y: 2 }; }
const q: P = { ...make(), y: 5 };
console.log(q.x); console.log(q.y); console.log(calls);
`, mode)).toEqual(['1', '5', '1']);
    });

    it('should declare a class inside a function', () => {
      expect(cpp.run(`
function total(n: number): number {
  class Acc {
    sum: number = 0;
    add(x: number): void { this.sum += x; }
  }
  const acc = new Acc();
  for (let i = 1; i <= n; i++) { acc.add(i); }
  return acc.sum;
}
console.log(total(4));
console.log(total(10));
`, mode)).toEqual(['10', '55']);
    });

    it('should have optional elements in a tuple', () => {
      expect(cpp.run(`
function show(t: [string, number?]): string { const n = t[1]; return t[0] + ':' + (n === undefined ? -1 : n); }
const a: [string, number?] = ['x'];
const b: [string, number?] = ['y', 7];
console.log(show(a)); console.log(show(b));
`, mode)).toEqual(['x:-1', 'y:7']);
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
