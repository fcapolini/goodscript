/**
 * `xs.map(Number)`, `xs.map(Math.floor)`, `p.then(console.log)`, and callbacks that take the array too
 */

import { describe, it, expect, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import ts from 'typescript';
import { CppHarness, hasCompiler, type Mode } from './helpers/cpp.js';

const CASES: Record<string, string> = {
  'conversions and Math, in map, variables and fields': `
console.log('4,5'.split(',').map(Number), [1, 2].map(String), [0, 1, 2].map(Boolean)); const xs = ['4', '', '5']; console.log(xs.filter(Boolean), xs.map(Number), xs.map(s => s).map(parseFloat));
console.log(['1', '2', '3'].map(parseInt), [1.5, -2.5].map(Math.floor), [4, 9].map(Math.sqrt).map(Math.round), [1, NaN].some(isNaN), [1, NaN].filter(isFinite), [-1, 2].map(Math.abs));
console.log([3, 1, 2].map(String).join('+'), ['a', 'b'].map(String).length, [[1], [2, 3]].every(Array.isArray), Array.from('123', Number), Array.from(['7', '8'], Number));
const f: (s: string) => number = Number; console.log(f('12') + 1); const fs: ((n: number) => number)[] = [Math.abs, Math.floor, (n) => n * 2]; console.log(fs.map(g => g(-1.5)));
function apply(n: number, g: (n: number) => number): number { return g(n); } console.log(apply(-3, Math.abs), apply(2.2, Math.ceil)); const o: { conv: (n: number) => string } = { conv: String }; console.log(o.conv(5).length);`,
  'console.log, promises, results and names of the program': `
[1, 2].forEach(n => console.log(n)); ['x', 'y'].forEach(console.log); Promise.resolve(5).then(console.log); Promise.reject(new Error('no')).catch((e: Error) => console.log(e.message)); Promise.resolve('7').then(Number).then(n => console.log(n + 1));
const m = new Map<string, number>([['a', 1]]); console.log([...m.values()].map(String), [...m.keys()].map(Number)); console.log([3, 1, 2].reduce((a, b) => Math.max(a, b)), [1, 2, 3].map(BigInt)); const yes = m.size === 1; const pick: (n: number) => number = yes ? Math.floor : Math.ceil; console.log(pick(1.5));
function make(): (n: number) => number { return Math.sqrt; } console.log(make()(16)); const mk = (): ((s: string) => number) => Number; console.log(mk()('3')); const [a, b] = '3 4'.split(' ').map(Number); console.log(a + b); console.log([{ q: 1 }].map(x => JSON.stringify(x)), 'b,a'.split(',').map(String).sort());
class Number1 { static of(n: number): number { return n; } } console.log([1].map(Number1.of)); { const Number = (s: string): string => s + '!'; console.log(['z'].map(Number)); }`,
  'values of several types, and nothing': `
const xs: (number | string)[] = [1, '2']; console.log(xs.map(Number), xs.map(String)); console.log([true, false].map(Number), [null, 1].map(String), [undefined, 'a'].map(String)); console.log([new Date(0)].map(Number));
const ns: (string | null)[] = ['3', null]; console.log(ns.map(Number)); const us: (string | undefined)[] = ['3', undefined]; console.log(us.map(Number)); const n: number | null = ns.length > 5 ? 1 : null; console.log(Number(n)); const bs: (number | string | boolean)[] = [true, '7', 2]; console.log(bs.map(Number), bs.map(Boolean));`,
  'the third argument of a callback': `
const xs = [3, 1, 3]; console.log(xs.map((x, i, all) => x + i * all.length), xs.filter((x, i, all) => all.indexOf(x) === i), xs.some((x, i, all) => all[i] > 3), xs.every((x, _, all) => all.includes(x))); xs.forEach((x, i, all) => { if (i === 0) all[2] = 9; console.log(x); }); console.log(xs.findIndex((x, i, all) => i === all.length - 1), xs.flatMap((x, i, all) => i === 0 ? [x, all.length] : []));
class P { constructor(public n: number) {} } console.log([new P(1), new P(2)].map((p, i, all) => p.n + all[all.length - 1 - i].n)); const f = (x: number, i: number, all: number[]): string => x + '/' + i + '/' + all.length; console.log(xs.map(f)); console.log(['a'].map((s, i, { length }) => s + i + length));`,
  'in records, chains and predicates': `
const bad: Promise<string> = Promise.reject(new Error('oops')); bad.catch(String).then(console.log); 
const words = ['b', 'a', 'b']; console.log(words.filter((w, i, all) => all.indexOf(w) === i).map(String)); console.log(Object.entries({ a: 1, b: 2 }).map(([k, v]) => [k, String(v)]).length, [[1, 2], [3]].map(JSON.stringify)); const conv: Record<string, (s: string) => number> = { int: parseInt, float: parseFloat }; console.log(conv['int']('12.5'), conv['float']('12.5')); console.log([1.234, 2].map(n => n.toFixed(1)).map(Number).reduce((a, b) => a + b)); console.log(['1', 'x'].map(Number).map(Number.isNaN), [1, 1.5].filter(Number.isInteger));`,
};

const options: ts.CompilerOptions = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 };

describe.skipIf(!hasCompiler())('Functions of the language given as values', () => {
  const cpp = new CppHarness();
  afterAll(() => cpp.dispose());

  for (const mode of ['gc', 'ownership'] as Mode[]) {
    it.each(Object.entries(CASES))(`%s (${mode})`, (_, code) => {
      const source = `${code}\nexport {};\n`;
      const js = ts.transpileModule(source, { compilerOptions: options }).outputText;
      const node = execFileSync('node', ['--input-type=module', '-e', js]).toString().trim().split('\n');
      expect(cpp.run(source, mode)).toEqual(node);
    }, 60000);
  }
});
