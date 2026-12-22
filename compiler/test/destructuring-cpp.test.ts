/**
 * Destructuring takes a value apart into variables
 */

import { describe, it, expect, afterAll } from 'vitest';
import { CppHarness, hasCompiler } from './helpers/cpp.js';

describe.skipIf(!hasCompiler())('Destructuring in generated C++', () => {
  const cpp = new CppHarness();
  afterAll(() => cpp.dispose());

  describe.each(['gc', 'ownership'] as const)('%s mode', mode => {
    it('should take an array apart', () => {
      expect(cpp.run(`
const xs: number[] = [10, 20, 30];
const [a, b] = xs;
let [c, , d] = xs;
c = c + 1;
console.log(a);
console.log(b);
console.log(c);
console.log(d);
`, mode)).toEqual(['10', '20', '11', '30']);
    });

    it('should take an object apart', () => {
      expect(cpp.run(`
class Point { x: number = 3; y: number = 4; }
const p = new Point();
const { x, y: why } = p;
console.log(x);
console.log(why);
`, mode)).toEqual(['3', '4']);
    });

    it('should take the rest of an array', () => {
      expect(cpp.run(`
const xs: number[] = [1, 2, 3, 4];
const [first, ...others] = xs;
console.log(first);
console.log(others.join(','));
`, mode)).toEqual(['1', '2,3,4']);
    });

    it('should take apart nested patterns and call results', () => {
      expect(cpp.run(`
class Inner { n: number = 7; }
class Outer { inner: Inner = new Inner(); name: string = 'o'; }
function make(): Outer { return new Outer(); }
const { inner: { n }, name } = make();
console.log(n);
console.log(name);
const grid: number[][] = [[1, 2], [3, 4]];
const [[a, b], [c]] = grid;
console.log(a + b + c);
`, mode)).toEqual(['7', 'o', '6']);
    });

    it('should swap with a destructuring assignment', () => {
      expect(cpp.run(`
let a: number = 1;
let b: number = 2;
[a, b] = [b, a];
console.log(a);
console.log(b);
class Box { v: number = 0; w: number = 0; }
const box = new Box();
const src: number[] = [8, 9];
[box.v, box.w] = src;
console.log(box.v + box.w);
`, mode)).toEqual(['2', '1', '17']);
    });

    it('should take a loop element apart', () => {
      expect(cpp.run(`
const pairs: number[][] = [[1, 2], [3, 4]];
let sum = 0;
for (const [a, b] of pairs) { sum += a * b; }
console.log(sum);
`, mode)).toEqual(['14']);
    });

    it('should take parameters apart', () => {
      expect(cpp.run(`
class Point { x: number = 3; y: number = 4; }
function norm1({ x, y }: Point): number { return x + y; }
function sum([a, b]: number[]): number { return a + b; }
console.log(norm1(new Point()));
console.log(sum([5, 6]));
`, mode)).toEqual(['7', '11']);
    });

    it('should work inside functions and closures', () => {
      expect(cpp.run(`
function f(xs: number[]): number {
  const [a, b] = xs;
  const g = (): number => a + b;
  return g();
}
console.log(f([2, 3]));
`, mode)).toEqual(['5']);
    });

    it('should take the entries of a Map apart in a loop', () => {
      expect(cpp.run(`
const m = new Map<string, number>();
m.set('a', 1);
m.set('b', 2);
let total = 0;
for (const [key, value] of m) { total += value; console.log(key); }
console.log(total);
`, mode)).toEqual(['a', 'b', '3']);
    });

    it('should use default values and object rest elements', () => {
      expect(cpp.run(`
const xs: number[] = [1];
const [a = 10, b = 20] = xs;
console.log(a);
console.log(b);
class Opts { n?: number; label: string = 'x'; }
const o = new Opts();
const { n = 7, label = 'y' } = o;
console.log(n);
console.log(label);
const p = { x: 1, y: 2, z: 3 };
const { x, ...others } = p;
console.log(x);
console.log(others.y + others.z);
`, mode)).toEqual(['1', '20', '7', 'x', '1', '5']);
    });

    it('should loop over map.entries()', () => {
      expect(cpp.run(`
const m = new Map<string, number>();
m.set('a', 1);
m.set('b', 2);
for (const [k, v] of m.entries()) { console.log(k + v); }
`, mode)).toEqual(['a1', 'b2']);
    });

    it('should use tuples', () => {
      expect(cpp.run(`
function pair(): [number, string] { return [1, 'a']; }
const [n, s] = pair();
console.log(n);
console.log(s);
const t: [string, number, boolean] = ['x', 2, true];
console.log(t[0]);
console.log(t[1] + 1);
console.log(t[2]);
t[1] = 9;
console.log(t[1]);
const [first, , third] = t;
console.log(first);
console.log(third);
`, mode)).toEqual(['1', 'a', 'x', '3', 'true', '9', 'x', 'true']);
    });
  });
});

describe('Destructuring the compiler cannot translate yet', () => {
  const cpp = new CppHarness();
  afterAll(() => cpp.dispose());
  const generate = (source: string) => () => cpp.generate(source, 'gc');

  it.each([
    ['a computed property', 'const k = "x";\nconst { [k]: v } = { x: 1 };', 'computed property'],
    ['a module variable used by a function', 'const [a, b] = [1, 2];\nfunction f(): number { return a + b; }', 'used by a function'],
    ['a pattern as an arrow expression parameter', 'const f = ([a, b]: number[]): number => a + b;', 'function body in braces'],
  ])('should reject %s', (_, source, text) => {
    expect(generate(source)).toThrow(/cannot compile/);
    expect(generate(source)).toThrow(text);
  });
});

describe.skipIf(!hasCompiler())('Spread in generated C++', () => {
  const cpp = new CppHarness();
  afterAll(() => cpp.dispose());

  describe.each(['gc', 'ownership'] as const)('%s mode', mode => {
    it('should spread arrays into an array', () => {
      expect(cpp.run(`
const a: number[] = [1, 2];
const b: number[] = [5, 6];
const all: number[] = [0, ...a, 3, ...b];
const copy: number[] = [...a];
copy.push(9);
console.log(all.join(','));
console.log(a.length);
console.log(copy.length);
`, mode)).toEqual(['0,1,2,3,5,6', '2', '3']);
    });

    it('should spread an array into the rest parameter of a function', () => {
      expect(cpp.run(`
function sum(...xs: number[]): number {
  let total = 0;
  for (const x of xs) { total += x; }
  return total;
}
function label(prefix: string, ...names: string[]): string { return prefix + names.join('+'); }
const nums: number[] = [1, 2, 3];
const names: string[] = ['a', 'b'];
console.log(sum(...nums));
console.log(sum(10, ...nums, 20));
console.log(label('n:', ...names));
`, mode)).toEqual(['6', '36', 'n:a+b']);
    });

    it('should spread an array into push, Math.max and Math.min', () => {
      expect(cpp.run(`
const xs: number[] = [3, 9, 4];
const ys: number[] = [1];
ys.push(...xs);
console.log(ys.join(','));
console.log(Math.max(...xs));
console.log(Math.min(...xs));
`, mode)).toEqual(['1,3,9,4', '9', '3']);
    });

    it('should spread an object into an object', () => {
      expect(cpp.run(`
const p = { x: 1, y: 2 };
const q = { ...p, y: 5 };
console.log(q.x);
console.log(q.y);
console.log(p.y);
`, mode)).toEqual(['1', '5', '2']);
    });

    it('should spread into a Set', () => {
      expect(cpp.run(`
const a: number[] = [1, 2];
const s = new Set<number>([...a, 2, 3]);
console.log(s.size);
`, mode)).toEqual(['3']);
    });
  });
});

describe('Spread the compiler cannot translate yet', () => {
  const cpp = new CppHarness();
  afterAll(() => cpp.dispose());
  const generate = (source: string) => () => cpp.generate(source, 'gc');

  it.each([
    ['a Map', 'const s = new Map<string, number>();\nconst a = [...s];', 'only an array'],
    ['an array into fixed parameters', 'function f(a: number, b: number): number { return a + b; }\nconst xs: number[] = [1, 2];\nf(...xs);', 'rest parameter'],
    ['the result of a call into an object', 'function f() { return { x: 1 }; }\nconst q = { ...f() };', 'name the value first'],
  ])('should reject spreading %s', (_, source, text) => {
    expect(generate(source)).toThrow(/cannot compile/);
    expect(generate(source)).toThrow(text);
  });
});
