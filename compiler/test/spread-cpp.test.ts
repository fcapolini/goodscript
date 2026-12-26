/**
 * { ...p, x: 1 }: the fields in the order they are given, and those of what may not be there
 */

import { describe, it, expect, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import ts from 'typescript';
import { CppHarness, hasCompiler, type Mode } from './helpers/cpp.js';

const CASES: Record<string, string> = {
  'in the order it is written': `
const p = { left: 'a', right: 1 }; const q = { ...p, extra: 1 }; console.log(q, JSON.stringify(q), Object.keys(q)); console.log({ ahead: 1, ...p }, { ...p, right: 5, more: 2 }, { first: 0, ...p, last: 9 });
const two = { ...p, ...{ z: 1, left: 'b' }, y: 2 }; console.log(two, { ...two }, { ...two, ab: 1 }, { ...{ ...p, m: 1 }, n: 2 }); interface U { id: number; name: string } const u: U = { id: 1, name: 'n' }; const v = { ...u, age: 3 }; console.log(v, { ...v, name: 'm', zip: 'z' }); for (const [k, x] of Object.entries({ ...u, on: 1 })) console.log(k, x);
function add<T>(x: T, n: number) { return { ...{ x, n }, twice: n * 2 }; } console.log(add('s', 2)); const xs = [1, 2].map(n => ({ ...u, n })); console.log(xs); const c = xs.length > 1 ? { ...u, c: 3 } : { ...u }; console.log(c); const st = { a: 1, b: { x: 1, y: 2 } }; const next = { ...st, b: { ...st.b, z: 3 }, c: 4 }; console.log(next); const m: U | undefined = xs.length > 5 ? undefined : u; console.log({ ...m, t: 1 });
class K { a = 1; b = 'k'; } console.log({ ...new K(), c: 2 }); const { left, ...rest } = two; console.log(left, rest.y, rest.z);
console.log({ ...rest, w: left }, rest);
const whole = { ...two, last: true };
const { y: why, ...others } = whole;
console.log(why, others);
function restOf({ x, ...more }: { x: number; b: string; a: string }): string { return JSON.stringify(more) + x; }
console.log(restOf({ x: 1, b: 'b', a: 'a' }));`,
  'of an object that may not be there, and defaults': `
interface U { id: number; name: string } const f = (m?: U) => ({ ...m, t: 1 }); console.log(f({ id: 1, name: 'n' }), f());
const h = { run: (n: number) => n + 1, say() { return 'hi'; }, n: 1 }; const k = { ...h, m: 2 }; console.log(k.run(1), k.say(), k.m); class Q { a = 1; go(): number { return 2; } } console.log({ ...new Q(), b: 2 });
;{
interface O { size?: number; name?: string } const defaults = { size: 10, name: 'd' }; const make = (o: O) => ({ ...defaults, ...o }); console.log(make({ size: 2 }), make({}), make({ name: 'x' }).name.length);
} {
interface O { size: number; name: string } const make = (o?: Partial<O>): O => ({ size: 10, name: 'd', ...o }); console.log(make({ size: 2 }), make(), make({ name: 'x' }));
} {
const on = 2 > 1; const o = { a: 1, ...(on ? { b: 2 } : {}) }; console.log(o, o.b); const p = { a: 1, ...(on && { c: 3 }) }; console.log(p); const n: { a: number } | null = on ? null : { a: 1 }; console.log({ ...n, z: 1 });
}`,
  'by what was there before': `
let log: string[] = []; const say = <T,>(n: string, v: T): T => { log.push(n); return v; }; interface P { a: number; b?: string | null; c?: number[] } const mk = (p?: P): P | undefined => say('mk', p);
console.log({ a: say('x', 1), b: say('y', 'q'), ...mk({ a: 5 }), c: say('z', [1]) }, log.join()); log = []; console.log({ a: say('x', 1), ...mk() }, { ...mk({ a: 2, b: "w" }) }, log.join());
const over = (p: P) => ({ a: 0, b: 'base' as string | null, c: [9], ...p }); console.log(over({ a: 1 }), over({ a: 1, b: 'set', c: [] })); const num = (o: { v?: string }) => ({ v: 1 as number | string, ...o }); console.log(num({}), num({ v: 's' }), typeof num({ v: 's' }).v);
interface Theme { color: string; font: { size: number; bold?: boolean } } const base: Theme = { color: 'red', font: { size: 1 } }; const theme = (o: { color?: string; font?: Partial<Theme['font']> } = {}): Theme => ({ ...base, ...o, font: { ...base.font, ...o.font } }); console.log(theme(), theme({ color: 'blue' }), theme({ font: { bold: true } }), theme({ font: { size: 4 } }).font);
class C { opts: { deep: boolean; n: number }; constructor(o?: { deep?: boolean; n?: number }) { this.opts = { deep: false, n: 3, ...o }; } with(o: Partial<{ n: number }>): C { return new C({ ...this.opts, ...o }); } } console.log(new C(), new C({ n: 0 }).opts, new C({ deep: true }).with({ n: 7 }).opts, new C({ n: 8 }).with({}).opts.n);
interface St { items: number[]; sel: number | null; busy: boolean } const red = (s: St, a: { add?: number; pick?: number }): St => ({ ...s, ...(a.add !== undefined && { items: [...s.items, a.add] }), ...(a.pick !== undefined ? { sel: a.pick } : {}) }); let st: St = { items: [], sel: null, busy: false }; st = red(st, { add: 4 }); console.log(st); st = red(st, { pick: 1 }); console.log(st, red(st, {}));
const find = (id: number): { id: number; tag: string } | null => id > 1 ? { id, tag: 't' } : null; console.log({ ...find(2), z: 1 }, { ...find(1), z: 1 }, { id: 0, tag: 'none', ...find(1) }, { id: 0, tag: 'none', ...find(3) }); const env: Record<string, string> = { A: '1' }; console.log({ ...env, B: '2' }); const n: number = 3; console.log({ ...(n > 5 && { big: true }), ...(n > 2 && { mid: 'm' }), n });
function gen<T>(d: { x: T; y: number }, o?: { x?: T; y?: number }): { x: T; y: number } { return { ...d, ...o }; } console.log(gen({ x: 'a', y: 1 }, { y: 5 }), gen({ x: 1, y: 1 }), gen({ x: [1], y: 1 }, { x: [2] })); class A { v = 1; get w(): number { return 2; } m(): void {} } const maybeA: A | null = n > 1 ? new A() : null; console.log({ ...maybeA, q: 1 }.v, { ...new A(), q: 1 }.q);`,
};

const options: ts.CompilerOptions = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 };

describe.skipIf(!hasCompiler())('What { ...x } gives', () => {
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
