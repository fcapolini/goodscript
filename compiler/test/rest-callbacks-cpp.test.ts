/**
 * They may list the parameters, or some of them, which are then taken out of the array the rest parameter is
 */

import { describe, it, expect, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import ts from 'typescript';
import { CppHarness, hasCompiler, type Mode } from './helpers/cpp.js';

const CASES: Record<string, string> = {
  'in lists and as arguments': `
type H = (...args: number[]) => void; const hs: H[] = []; hs.push((x, y) => { console.log(x, y); }); hs.push((...r) => { console.log(r.length, r); }); hs.push(() => { console.log('none'); }); hs.push((x) => { console.log(x); }); for (const h of hs) h(1, 2);
function call(f: (...a: string[]) => string): string { return f('a', 'b'); } console.log(call((p, q) => p + q), call((...all) => all.join('+')), call(() => 'c')); function two(p: string, q: string): string { return q + p; } console.log(call(two)); const three = (p: string): string => p + '!'; console.log(call(three));`,
  'handlers of events, and with parameters before it': `
class Emitter { private hs = new Map<string, Array<(...args: unknown[]) => void>>(); on(n: string, h: (...args: unknown[]) => void): this { const l = this.hs.get(n) ?? []; l.push(h); this.hs.set(n, l); return this; } emit(n: string, ...args: unknown[]): boolean { const l = this.hs.get(n) ?? []; for (const h of l) h(...args); return l.length > 0; } }
const e = new Emitter(); e.on('a', (x, y) => { console.log('a', x, y); }).on('a', (x) => { if (typeof x === 'number') console.log(x * 2); }); console.log(e.emit('a', 4, 'b'), e.emit('none')); e.emit('a', 1);
const log = (tag: string, ...rest: unknown[]): void => { console.log(tag, rest.length, rest); }; log('t', 1, 'x'); log('u'); type Log = (tag: string, ...rest: number[]) => number; const l1: Log = (t, a, b) => t.length + a + b; console.log(l1('abc', 1, 2)); const l2: Log = (t, ...r) => r.reduce((s, x) => s + x, t.length); console.log(l2('ab', 1, 2, 3)); const l3: Log = (t) => t.length; console.log(l3('q', 5));
const once = (f: (...a: number[]) => number): ((...a: number[]) => number) => { let got: number | undefined; return (...a) => { if (got === undefined) got = f(...a); return got; }; }; const o = once((a, b) => a * b); console.log(o(3, 4), o(5, 6));`,
  'in variables and interfaces': `
const f: (...a: number[]) => void = (x, y) => { console.log(x, y); }; f(1, 2); f(3, 4, 5); interface Bus { send: (...a: string[]) => void } const b: Bus = { send: (a, b) => { console.log(a, b); } }; b.send('x', 'y');`,
  'in fields, defaults, records and async': `
class Bus { handlers: Record<string, (...a: string[]) => number> = {}; any?: (...a: number[]) => void; constructor(private cb: (...a: number[]) => string = (a, b) => \`\${a}|\${b}\`) {} go(): string { return this.cb(1, 2); } } const b = new Bus(); console.log(b.go(), new Bus((x) => 'one ' + x).go()); b.handlers['j'] = (p, q) => p.length + q.length; b.handlers['k'] = (...all) => all.length; console.log(b.handlers['j']('ab', 'c'), b.handlers['k']('a', 'b', 'c')); b.any = (n, m) => { console.log(n * m); }; b.any(3, 4); b.any?.(5, 6);
class M { k = 10; add(a: number, b: number): number { return a + b + this.k; } bound(): (...n: number[]) => number { return (a, b) => a * b * this.k; } } const m = new M(); console.log(m.bound()(2, 3)); const use = (f: (...n: number[]) => number): number => f(1, 2); console.log(use((a, b) => m.add(a, b)), use(function (a, b) { return a - b; }));
const later = async (f: (...n: number[]) => Promise<number>): Promise<number> => await f(4, 5); console.log(await later(async (a, b) => { await Promise.resolve(); return a + b; })); let total = 0; const acc: (...n: number[]) => void = (a, b) => { total += a + b; }; acc(1, 2); acc(3, 4); console.log(total); const thrower: (...n: number[]) => number = () => { throw new Error('no'); }; try { thrower(1); } catch (e) { console.log((e as Error).message); }
interface P { x: number } const ps: (...p: P[]) => number = (a, b) => a.x + b.x; console.log(ps({ x: 1 }, { x: 2 })); const chosen: (...s: string[]) => string = Math.abs(1) > 0 ? (a, b) => a + b : (a) => a; console.log(chosen('x', 'y')); const mix: (tag: string, ...n: number[]) => string = (tag, a, ...others) => tag + a + '/' + others.join(); console.log(mix('t', 1, 2, 3)); const names = ['a', 'b']; console.log(chosen(...names)); function deflt(f: (...n: number[]) => number = (a, b) => a - b): number { return f(9, 4); } console.log(deflt());`,
  'chosen by a condition': `
type F = (...n: number[]) => number;
const flag = (n: number): boolean => Math.abs(n) > 1;
const pick = (n: number): F => flag(n) ? (a, b) => a * b : flag(n + 1) ? (a) => -a : () => 0;
console.log(pick(2)(3, 4), pick(1)(3, 4), pick(0)(3, 4));
const plus = (a: number, b: number): number => a + b;
const all: F = (...n) => n.length;
const named: F = flag(5) ? plus : all; const other: F = flag(0) ? plus : all;
console.log(named(1, 2), other(1, 2, 3));
const maybe = (n: number): F | undefined => flag(n) ? (a, b) => a - b : undefined;
const m3 = maybe(3), m0 = maybe(0);
console.log(m3?.(9, 1), m0?.(9, 1));
const run = (f: F): number => f(7, 8);
console.log(run(flag(2) ? (a, b) => b - a : plus));`,
  'with defaults of their own': `
const f: (...n: number[]) => number = (a, b = 5) => a + b; console.log(f(1), f(1, 2)); const g: (...n: (string | undefined)[]) => string = (a?: string, b?: string) => \`\${a} \${b}\`; console.log(g('x'), g()); function h(a: number, b: number = 7): number { return a * b; } const k: (...n: number[]) => number = h; console.log(k(2), k(2, 3));`,
};

const options: ts.CompilerOptions = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 };

describe.skipIf(!hasCompiler())('Functions given where one of a rest parameter is wanted', () => {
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
