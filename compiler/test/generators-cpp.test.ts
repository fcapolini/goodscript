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

    it('should delegate with yield* to a generator and to an array', () => {
      expect(cpp.run(`
function* inner(): Generator<number> { yield 1; yield 2; }
function* outer(): Generator<number> { yield 0; yield* inner(); yield* [10, 11]; yield 3; }
let s = ''; for (const x of outer()) { s += x + ','; } console.log(s);
`, mode)).toEqual(['0,1,2,10,11,3,']);
    });

    it('should compile an async generator and for await', () => {
      expect(cpp.run(`
async function* count(n: number): AsyncGenerator<number> { for (let i = 0; i < n; i++) { yield i * 3; } }
async function main(): Promise<void> {
  let total = 0;
  for await (const x of count(4)) { if (x === 3) { continue; } total += x; console.log(x); }
  console.log(total);
}
main();
`, mode)).toEqual(['0', '6', '9', '15']);
    });

    it('should for await over an array of values', () => {
      expect(cpp.run(`
async function main(): Promise<void> {
  const plain: number[] = [4, 5, 6];
  let total = 0;
  for await (const y of plain) { total += y; console.log(y); }
  console.log(total);
}
main();
`, mode)).toEqual(['4', '5', '6', '15']);
    });

    // (an instance has every field of its class, also one never given a value)
    it('should test properties of classes with in', () => {
      expect(cpp.run(`
class P { x: number = 1; y?: number; }
const p = new P(); console.log('x' in p); console.log('y' in p); console.log('z' in p); p.y = 3; console.log('y' in p);
`, mode)).toEqual(['true', 'true', 'false', 'true']);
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

    it('should give a tag function the text as written in strings.raw', () => {
      expect(cpp.run(`
function tag(strings: TemplateStringsArray, ...values: number[]): string {
  const raw = strings.raw;
  let all = '';
  for (const piece of raw) { all += '[' + piece + ']'; }
  return raw.length + ':' + all + ':' + strings.raw[0] + ':' + raw.join('|') + ':' + values.join(',');
}
function cooked(strings: TemplateStringsArray): number { return strings[0].length; }
function written(strings: TemplateStringsArray): number { return strings.raw[0].length; }
function forward(strings: TemplateStringsArray): string { return last(strings); }
function last(strings: TemplateStringsArray): string { return strings.raw[strings.length - 1]; }
console.log(tag\`q\\tz\${1}é\\u0041\${2}"\\\\\`);
console.log(cooked\`a\\nb\`, written\`a\\nb\`);
console.log(forward\`x\\ty\`);
function taken(strings: TemplateStringsArray): string { const { raw } = strings; return raw[0]; }
function named({ raw: text }: TemplateStringsArray): string { return text[1]; }
console.log(taken\`a\\n\`, named\`\${1}b\\n\`);
`, mode)).toEqual(['3:[q\\tz][é\\u0041]["\\\\]:q\\tz:q\\tz|é\\u0041|"\\\\:1,2', '3 4', 'x\\ty', 'a\\n b\\n']);
    });

    it('should join with String.raw called as a function', () => {
      expect(cpp.run(`
function same(strings: TemplateStringsArray, ...values: number[]): string { return String.raw(strings, ...values); }
function one(strings: TemplateStringsArray, v: number): string { return String.raw(strings, v, 'extra'); }
console.log(same\`a\\n\${1}b\${2.5}c\`);
console.log(one\`[\${7}]\`);
const raw = ['x', 'y', 'z'];
console.log(String.raw({ raw }, 1, true));
console.log(String.raw({ raw: ['p', 'q', 'r'] }, 'only'));
console.log(String.raw({ raw: [] }, 1) + '.');
const holder: { raw: string[] } = { raw: ['<', '>'] };
const words = ['w'];
console.log(String.raw(holder, ...words));
let n = 0;
const next = (): number => ++n;
console.log(String.raw({ raw: ['', ',', ',', ''] }, next(), ...[next(), next()]));
const xs: number[] = [1];
console.log(String.raw({ raw: ['(', ')'] }, xs[9]));
console.log(String.raw\`(\${xs[9]})\`);
`, mode)).toEqual(['a\\n1b2.5c', '[7]', 'x1ytruez', 'ponlyqr', '.', '<w>', '1,2,3', '(undefined)', '(undefined)']);
    });

    it('should keep the raw text with String.raw', () => {
      expect(cpp.run('console.log(String.raw`x\\ny${3}`);', mode)).toEqual(['x\\ny3']);
    });
  });
});
