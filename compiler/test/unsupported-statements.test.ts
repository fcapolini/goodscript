/**
 * A statement the compiler cannot translate is an error, never left out
 */

import { describe, it, expect, afterAll } from 'vitest';
import { CppHarness, hasCompiler } from './helpers/cpp.js';

describe('Statements the compiler cannot translate', () => {
  const cpp = new CppHarness();
  afterAll(() => cpp.dispose());
  const generate = (source: string) => () => cpp.generate(source, 'gc');
  const inFunction = (body: string) => `function f(): void { ${body} }`;
  const inArrow = (body: string) => `const f = (n: number): number => { ${body} return n; };`;

  it.each([
    ['do ... while', inFunction('let i = 0; do { i++; } while (i < 2);'), 'do {'],
    ['a labelled break', inFunction('a: while (true) { break a; }'), 'a: while'],
    ['a list of declarations', inFunction('const a = 1, b = 2;'), 'const a = 1, b = 2'],
    ['a list of declarations at top level', 'const a = 1, b = 2;', 'const a = 1, b = 2'],
    ['a list in a for statement', inFunction('for (let i = 0, j = 1; i < j; i++) {}'), 'let i = 0, j = 1'],
    ['destructuring', inFunction('const [a, b] = [1, 2];'), 'const [a, b]'],
    ['an enum', 'enum E { A }', 'enum E'],
    ['a namespace', 'namespace N { export const a = 1; }', 'namespace N'],
    ['a class inside a function', inFunction('class A {}'), 'class A'],
    ['a getter', 'class A { get v(): number { return 1; } }', 'get v()'],
    ['a static property', 'class A { static n: number = 1; }', 'static n'],
    ['if in an arrow function', inArrow('if (n > 0) { return 1; }'), 'if (n > 0)'],
    ['a loop in an arrow function', inArrow('while (n > 0) { n--; }'), 'while (n > 0)'],
    ['try in an arrow function', inArrow('try { n++; } catch (e) {}'), 'try {'],
    ['throw in an arrow function', inArrow('throw new Error("no");'), 'throw new Error'],
  ])('should reject %s', (_, source, text) => {
    expect(generate(source)).toThrow(/main-gs\.ts:1:\d+: cannot compile/);
    expect(generate(source)).toThrow(text);
  });

  it('should skip statements with nothing to run', () => {
    expect(generate(`
;
type Id = number;
interface Named { id: number; }
declare const host: string;
export {};
function f(): void { ; type Local = string; }
`)).not.toThrow();
  });
});

describe.skipIf(!hasCompiler())('Top-level variables in generated C++', () => {
  const cpp = new CppHarness();
  afterAll(() => cpp.dispose());

  it('should declare a variable that has no initial value', () => {
    expect(cpp.run('let x: number;\nx = 2;\nconsole.log(x);')).toEqual(['2']);
  });
});
