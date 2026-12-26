/**
 * As elements, as fields, in maps and as an unknown
 */

import { describe, it, expect, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import ts from 'typescript';
import { CppHarness, hasCompiler, type Mode } from './helpers/cpp.js';

const CASES: Record<string, string> = {
  'printed, and in what else is printed': `
const pair: [{ q: number }, number[]] = [{ q: 1 }, [2]];
console.log(pair, pair[0], pair[0].q);
const mm = { a: { q: 1 }, both: [{ q: 1 }, [2]] as [{ q: number }, number[]] };
console.log(mm.both[0].q, mm, JSON.stringify(mm));
const list: [string, { x: number; y: number }][] = [['a', { x: 1, y: 2 }], ['b', { x: 3, y: 4 }]];
console.log(list, list[1]);
for (const [name, at] of list) console.log(name, at, at.x + at.y);
const places = new Map(list); console.log(places, [...places.entries()], Object.entries({ k: { z: 1 } }));
const nested: { p: [number, [{ deep: string }, boolean]] } = { p: [1, [{ deep: 'd' }, true]] }; console.log(nested);
function both(n: number): [{ n: number }, { s: string }] { return [{ n }, { s: 'x' + n }]; }
console.log(both(4), [both(1), both(2)], { of: both(3) });`,
  'that may be missing, or of several types': `
type P = { id: number };
const either: { t: [P | string, number] }[] = [{ t: [{ id: 1 }, 1] }, { t: ['s', 2] }]; console.log(either);
const maybe: { t: [P | null, P | undefined] } = { t: [null, { id: 2 }] }; console.log(maybe, maybe.t);
const left: { t: [P, P?] }[] = [{ t: [{ id: 1 }] }, { t: [{ id: 1 }, { id: 2 }] }]; console.log(left[1], left[0].t[0]);
class Holder { pair: [P, string] = [{ id: 5 }, 'five']; constructor(public more: [P, P][]) {} }
const h = new Holder([[{ id: 6 }, { id: 7 }]]); console.log(h, h.pair, h.more);
const u: unknown = h.pair; console.log(u, Array.isArray(u)); const o: object = { t: h.pair }; console.log(o, Object.keys(o), Object.values(o));
const sets = { s: new Set([1]), m: new Map([['k', [{ id: 1 }, 2] as [P, number]]]) }; console.log(sets);`,
  'that are changed': `
type P = { id: number; name?: string };
const a: P = { id: 1 }; const t: [P, number] = [a, 1]; const held = { t, n: 1 };
a.id = 9; t[0].name = 'nine'; console.log(t, held, a, held.t[0] === a);
const xs: unknown[] = [t, held, a]; console.log(xs, xs.includes(a), xs.indexOf('no'));
console.log(\`\${JSON.stringify(t)} \${String([1, 2])}\`, held.t[0].name);`,
};

const options: ts.CompilerOptions = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 };

describe.skipIf(!hasCompiler())('Tuples that hold plain objects', () => {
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
