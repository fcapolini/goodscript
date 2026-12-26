/**
 * `const { a, b: c = 5, ...rest } = record`: the entries of a record are looked up
 */

import { describe, it, expect, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import ts from 'typescript';
import { CppHarness, hasCompiler, type Mode } from './helpers/cpp.js';

const CASES: Record<string, string> = {
  'plain names': `
const r: Record<string, number> = { a: 1, b: 2 }; const { a } = r; console.log(a);`,
  'names that are constants': `
const KEY = 'a'; const r: Record<string, number> = { a: 1, b: 2 }; const { [KEY]: v } = r; console.log(v); const o = { a: 5, b: 'x' }; const { [KEY]: w, ...rest } = o; console.log(w, rest);
const q: Record<string, number> = { [KEY]: 3 }; console.log(q, q[KEY]); let z = 0; ({ [KEY]: z } = o); console.log(z); function f({ [KEY]: n }: { a: number }): number { return n; } console.log(f(o));`,
  'missing entries, defaults, the rest and assignments': `
const r: Record<string, number> = { a: 1, b: 2, c: 3 };
const { a, b: two, zz, yy = 9, ...rest } = r; console.log(a, two, zz, yy, rest);
let { c } = r; c += 5; console.log(c, r);
const { d } = r, e = 4; console.log(d, e);
const make = (): Record<string, string[]> => { console.log('made'); return { xs: ['p', 'q'] }; };
const { xs, none = ['n'] } = make(); console.log(xs.length, none);
const s: { [name: string]: string } = { 'a-b': 'dash', q: 'cue' }; const { 'a-b': dash, q } = s; console.log(dash.length, q.toUpperCase());
let n = 0, m = 0; ({ a: n, zz: m = 7 } = r); console.log(n, m);
class P { constructor(public x: number) {} } const ps: Record<string, P> = { o: new P(3) }; const { o, gone } = ps; console.log(o.x, gone === undefined, gone); if (!gone) console.log('no');`,
  'parameters, loops and patterns in patterns': `
function f({ a, b = 4 }: Record<string, number>): number { return a + b; } console.log(f({ a: 1 }), f({ a: 1, b: 1 }));
const g = ({ who }: { [k: string]: string }): string => 'hi ' + who; console.log(g({ who: 'me' }));
const list: Record<string, number>[] = [{ k: 1, v: 2 }, { k: 3 }]; for (const { k, v } of list) console.log(k, v); for (const { k: z = 0 } of list) { const y = z + 1; console.log(y); }
console.log(list.map(({ k }) => k * 2));
const cfg: { name: string; env: Record<string, string> } = { name: 'n', env: { HOME: '/h' } }; const { name, env: { HOME, PATH = '/bin' } } = cfg; console.log(name, HOME, PATH);
const m = new Map<string, Record<string, number>>([['x', { p: 5 }]]); for (const [key, { p }] of m) console.log(key, p);
const nested: Record<string, Record<string, number>> = { out: { inn: 8 } }; const { out: { inn } } = nested; console.log(inn);
class C { constructor(private env: Record<string, number>) {} sum({ x = 1 }: Record<string, number> = {}): number { const { base } = this.env; return base + x; } } console.log(new C({ base: 10 }).sum(), new C({ base: 10 }).sum({ x: 5 }));
function h({ a }: Record<string, number>, ...more: number[]): number { a += more.length; return a; } console.log(h({ a: 1 }, 1, 2));`,
};

const options: ts.CompilerOptions = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 };

describe.skipIf(!hasCompiler())('Patterns that take entries out of a record', () => {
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
