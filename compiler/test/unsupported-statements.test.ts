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
    ['destructuring with a default value', inFunction('const xs: number[] = [1]; const [a = 5] = xs;'), 'a = 5'],
    ['an enum', 'enum E { A }', 'enum E'],
    ['a namespace', 'namespace N { export const a = 1; }', 'namespace N'],
    ['a class inside a function', inFunction('class A {}'), 'class A'],
    ['a getter', 'class A { get v(): number { return 1; } }', 'get v()'],
    ['a static property', 'class A { static n: number = 1; }', 'static n'],
    ['do ... while in an arrow function', inArrow('do { n++; } while (n < 2);'), 'do {'],
    ['+= on an element chosen by a call',
      inFunction('const a: number[] = [1]; a[a.indexOf(1)] += 5;'), 'a[a.indexOf(1)] += 5'],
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
