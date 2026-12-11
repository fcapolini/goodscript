/**
 * Functions and methods without a return type annotation
 */

import { describe, it, expect, afterAll } from 'vitest';
import { CppHarness, hasCompiler } from './helpers/cpp.js';

const N = 'class N { id: number = 1; }\n';

const programs: Array<[string, string, string[]]> = [
  ['a function returning a new object',
    'function f() { return new N(); } const d = f(); console.log(d.id);', ['1']],
  ['a function returning a local it created',
    'function f() { const n = new N(); return n; } console.log(f().id);', ['1']],
  ['a method returning a new object',
    'class F { make() { return new N(); } } const f = new F(); console.log(f.make().id);', ['1']],
  ['a nested function',
    'function outer(): number { function inner() { return new N(); } return inner().id; } console.log(outer());', ['1']],
  ['primitive results',
    'function s() { return "a"; } function pick(x: boolean) { return x ? 2 : 3; } function yes() { return true; }' +
    'console.log(s()); console.log(pick(false)); console.log(yes());', ['a', '3', 'true']],
  ['an array result',
    'function f() { return [new N()]; } console.log(f()[0].id);', ['1']],
  ['an object that may be absent',
    'function f(x: boolean) { if (x) { return new N(); } return null; } console.log(f(false) === null); console.log(f(true) !== null);',
    ['true', 'true']],
  ['nothing to return',
    'function f() { console.log("v"); } f();', ['v']],
];

describe.skipIf(!hasCompiler())('Inferred return types in generated C++', () => {
  const cpp = new CppHarness();
  afterAll(() => cpp.dispose());

  describe.each(['gc', 'ownership'] as const)('%s mode', mode => {
    it.each(programs)('should run a program with %s', (_, source, output) => {
      expect(cpp.run(N + source, mode)).toEqual(output);
    }, 60000);
  });
});
