/**
 * Each closure has a type of its own in C++, so an array of those that map() makes, or one of two, needs one that
 * holds any of them
 */

import { describe, it, expect, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import ts from 'typescript';
import { CppHarness, hasCompiler, type Mode } from './helpers/cpp.js';

const CASES: Record<string, string> = {
  'made by map, flatMap and Array.from': `
const fs = [1, 2, 3].map((x) => () => x * 2); console.log(fs.map((f) => f()), fs.length, fs[1]());
const adders = [1, 2].map((n) => (m: number) => n + m); console.log(adders[0](10), adders.map((a, i) => a(i)));
function mk(xs: string[]): (() => string)[] { return xs.map((x, i) => () => x + i); } for (const f of mk(['a', 'b'])) console.log(f());
const mixed = [1, 2, 3].map((x) => { if (x === 1) return () => 'one'; return () => 'many' + x; }); console.log(mixed.map((f) => f()));
const cond = [1, 2].map((x) => (x > 1 ? () => 'big' : () => 'small')); console.log(cond[0](), cond[1]());
const tasks = [1, 2].map((x) => async () => { await Promise.resolve(); return x; }); Promise.all(tasks.map((t) => t())).then((r) => { console.log(r); });
const objs = [1, 2].map((x) => ({ x, get: () => x + 1 })); console.log(objs[1].get()); const nested = [1].map((x) => [2].map((y) => () => x + y)); console.log(nested[0][0]());
const sorted = [3, 1].map((x) => () => x).sort((a, b) => a() - b()); console.log(sorted[0]()); fs.push(() => 99); console.log(fs.pop()!(), fs.filter((f) => f() > 2).length);
const from = Array.from({ length: 3 }, (_, i) => () => i); console.log(from[2]()); const flat = [1, 2].flatMap((x) => [() => x, () => -x]); console.log(flat.map((f) => f())); const rec = [1, 2].map((x) => (n: number): string => 'r' + x + n); console.log(rec[1](3));
const voids = ['v'].map((s) => () => { console.log(s); }); voids.forEach((v) => v()); const dbl = [1].map((x) => () => () => x); console.log(dbl[0]()()); const red = [1, 2].map((x) => (v: number) => v + x).reduce((acc, f) => f(acc), 10); console.log(red);`,
  'in objects, maps and conditions': `
class Btn { constructor(public label: string, public run: () => string) {} }
const labels = ['x', 'y']; const btns = labels.map((l) => new Btn(l, () => 'ran ' + l)); console.log(btns.map((b) => b.run()));
const pick = (b: boolean) => { if (b) return () => 'yes'; return () => 'no'; }; console.log(pick(true)(), pick(false)()); const pick2 = (b: boolean) => (b ? (n: number) => n + 1 : (n: number) => n - 1); console.log(pick2(true)(1), pick2(false)(1));
const chooser = 3 > labels.length ? () => 'few' : () => 'lots'; console.log(chooser()); const add = (a: number) => (b: number) => a + b; console.log(add(1)(2), [1, 2].map(add(10)));
const handlers = new Map(labels.map((l): [string, () => string] => [l, () => l + '!'])); console.log(handlers.get('y')!()); const table = { inc: (n: number) => n + 1, dec: (n: number) => n - 1 }; const chosen = labels.length > 1 ? table.inc : table.dec; console.log(chosen(5));
class Bus { subs = [1, 2].map((n) => () => n * 3); sum(): number { return this.subs.reduce((s, f) => s + f(), 0); } } console.log(new Bus().sum());
function unsub(): (() => void)[] { const log: string[] = []; return ['a', 'b'].map((n) => { log.push(n); return () => { log.pop(); console.log(n, log.length); }; }); } unsub().forEach((f) => f());
const f3 = labels.filter((l) => l !== 'x').map((l) => (s: string) => (t: string) => l + s + t); console.log(f3[0]('1')('2')); const some = [() => 1, () => 2].map((f) => f); console.log(some[1]()); const opt = labels.map((l) => (l === 'x' ? undefined : () => l)); console.log(opt[1]?.(), opt[0] === undefined);
function caught(k: number): string { const u = k > 1 ? (s: string) => s + k : (s: string) => k + s; const v = k > 1 ? null : () => 'v' + k; return u('u') + (v ? v() : '-'); } console.log(caught(1), caught(2));`,
};

const options: ts.CompilerOptions = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 };

describe.skipIf(!hasCompiler())('Functions that give functions', () => {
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
