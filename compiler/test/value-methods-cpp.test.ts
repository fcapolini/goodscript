/**
 * toString(), valueOf(), slice() and concat() of strings, numbers and arrays, which did not compile, and deleting from a
 * `Set<string>`, which crashed
 */

import { describe, it, expect, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import ts from 'typescript';
import { CppHarness, hasCompiler, type Mode } from './helpers/cpp.js';

const CASES: Record<string, string> = {
  'copy a string and write it as text': `
const s: string = "abc"; console.log(s.slice()); console.log(s.toString()); console.log(s.valueOf()); console.log(s.toLocaleString());`,
  'write arrays as text': `
const xs = [1, 2]; console.log(xs.toString()); console.log([[1, 2], [3]].toString(), ["a", null, undefined].toString());`,
  'write booleans, numbers and bigints as text': `
const b = true as boolean; const n = 5n; console.log(b.toString(), n.toString(), n.toLocaleString(), (255).toString(16), n.valueOf(), b.valueOf(), (4).valueOf());`,
  'write errors and objects as text': `
const s: string = "abc"; console.log(s.concat("d", "e")); console.log(s.lastIndexOf("c")); console.log(s.substring(1)); console.log("a,b".split(",")); const e = new Error("bad"); console.log(e.toString()); class A { x = 1 } console.log(new A().toString());`,
  'write parameters and elements as text': `
const d = new Date(0); console.log(d.valueOf()); const f = (x: string): string => x.toString(); console.log(f("q")); console.log(["a", "b"].map(x => x.toString()));`,
  'add arrays and single values with concat': `
const a = ["a"]; console.log(a.concat("z")); console.log(a.concat("y", ["w", "v"]), a.concat()); const n = [1]; console.log(n.concat(2, 3)); console.log(n.concat([4], [5, 6])); const nn = [[1]]; console.log(nn.concat([[2]]), nn.concat()); const o: Array<string | number> = ["x"]; console.log(o.concat(1), o.concat(["k", 2]));`,
  'delete strings from sets and maps': `
// deleting from sets and maps of strings
const s = new Set(['a', 'b', 'c', '']); console.log(s.delete('a'), s.delete('a'), s.delete('')); console.log(s.size, [...s], s.has('a'), s.has(''));
s.add('a'); console.log([...s]); for (const x of s) { if (x === 'b') { s.delete('b'); s.delete('c'); } console.log(x); } console.log(s);
const m = new Map([['k', 'v'], ['l', 'w']]); console.log(m.delete('k'), m.size, m.get('k'), [...m]); m.set('k', 'z'); console.log(m);
const many = new Set<string>(); for (let i = 0; i < 300; i++) many.add('n' + i); for (let i = 0; i < 300; i++) if (i % 7) many.delete('n' + i); console.log(many.size, [...many].slice(0, 3), many.has('n1'), many.has('n7'));
const n = new Set([1, 2, 3]); console.log(n.delete(2), [...n]);
let t = 'x'; t = ''; console.log(t.length, t === '');`,
};

const options: ts.CompilerOptions = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 };

describe.skipIf(!hasCompiler())('Methods of built-in values', () => {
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
