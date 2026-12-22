/**
 * Generators, the `in` operator and tagged templates in generated C++
 */

import { describe, it, expect, afterAll } from 'vitest';
import { CppHarness, hasCompiler } from './helpers/cpp.js';

describe.skipIf(!hasCompiler())('Generators, in and tagged templates in generated C++', () => {
  const cpp = new CppHarness();
  afterAll(() => cpp.dispose());

  describe.each(['gc', 'ownership'] as const)('%s mode', mode => {
    it('should compile a generator function', () => {
      expect(cpp.run(`
function* count(n: number): Generator<number> { for (let i = 0; i < n; i++) { yield i * 2; } }
for (const x of count(4)) { console.log(x); }
`, mode)).toEqual(['0', '2', '4', '6']);
    });

    it('should infer the return type of a generator', () => {
      expect(cpp.run(`
function* letters() { yield 'a'; yield 'b'; return; }
let s = ''; for (const c of letters()) { s += c; } console.log(s);
`, mode)).toEqual(['ab']);
    });

    it('should compile a generator method', () => {
      expect(cpp.run(`
class Bag { items: number[] = [1, 2, 3]; *each(): Generator<number> { for (const i of this.items) { yield i + 10; } } }
const b = new Bag(); let t = 0; for (const v of b.each()) { t += v; } console.log(t);
`, mode)).toEqual(['36']);
    });

    it('should test properties of classes with in', () => {
      expect(cpp.run(`
class P { x: number = 1; y?: number; }
const p = new P(); console.log('x' in p); console.log('y' in p); console.log('z' in p); p.y = 3; console.log('y' in p);
`, mode)).toEqual(['true', 'false', 'false', 'true']);
    });

    it('should test properties of object literals with in', () => {
      expect(cpp.run(`const o = { a: 1 }; console.log('a' in o); console.log('b' in o);`, mode))
        .toEqual(['true', 'false']);
    });

    it('should call a tag function with the strings and the values', () => {
      expect(cpp.run(`
function tag(strings: TemplateStringsArray, ...values: number[]): string { return strings.length + ':' + values.length; }
console.log(tag\`a\${1}b\${2}c\`);
`, mode)).toEqual(['3:2']);
    });

    it('should keep the raw text with String.raw', () => {
      expect(cpp.run('console.log(String.raw`x\\ny${3}`);', mode)).toEqual(['x\\ny3']);
    });
  });
});
