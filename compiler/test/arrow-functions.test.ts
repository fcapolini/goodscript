/**
 * Arrow function bodies are lowered like any function body
 */

import { describe, it, expect, afterAll } from 'vitest';
import { CppHarness, hasCompiler } from './helpers/cpp.js';

describe.skipIf(!hasCompiler())('Arrow functions in generated C++', () => {
  const cpp = new CppHarness();
  afterAll(() => cpp.dispose());

  describe.each(['gc', 'ownership'] as const)('%s mode', mode => {
    it('should run if and loops', () => {
      expect(cpp.run(`
const sign = (n: number): number => { if (n > 0) { return 1; } return 0; };
console.log(sign(5));
console.log(sign(-5));
const sum = (n: number): number => {
  let total = 0;
  for (let i = 0; i < n; i++) { total += i; }
  let k = 0;
  while (k < 2) { k++; total++; }
  return total;
};
console.log(sum(4));
`, mode)).toEqual(['1', '0', '8']);
    });

    it('should run switch, try, throw and finally', () => {
      expect(cpp.run(`
const name = (n: integer): string => { switch (n) { case 1: return "one"; default: return "other"; } };
console.log(name(1));
const check = (n: number): number => {
  try {
    if (n > 0) { throw new Error("positive"); }
    return 1;
  } catch (e) {
    return 2;
  } finally {
    console.log("done");
  }
};
console.log(check(1));
`, mode)).toEqual(['one', 'done', '2']);
    });

    it('should keep its own locals apart from what it captures', () => {
      expect(cpp.run(`
function run(): void {
  const base = 10;
  const add = (n: number): number => {
    let result = base;
    result += n;
    const twice = (m: number): number => { const r = m * 2; return r + base; };
    const wrapped = { result };
    return twice(wrapped.result);
  };
  console.log(add(5));
  const show = (x: number): void => console.log(x);
  show(3);
}
run();
`, mode)).toEqual(['40', '3']);
    });

    it('should return null or an object', () => {
      expect(cpp.run(`
class Item { id: number = 4; }
const find = (found: boolean): Item | null => { if (found) { return new Item(); } return null; };
console.log(find(false) === null ? 1 : 0);
const item = find(true);
if (item !== null) { console.log(item.id); }
`, mode)).toEqual(['1', '4']);
    });

    it('should apply compound assignments in functions and methods', () => {
      expect(cpp.run(`
class Counter {
  v: number = 1;
  add(n: number): void { this.v += n; this.v *= 2; }
}
function run(): void {
  let s = "a";
  s += "b";
  console.log(s);
  const c = new Counter();
  c.add(2);
  console.log(c.v);
}
run();
`, mode)).toEqual(['ab', '6']);
    });
  });
});
