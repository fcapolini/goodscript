/**
 * A function held as a value and called with fewer arguments than it takes, or one given where one of more
 * parameters is wanted: C++ has neither
 */

import { describe, it, expect, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import ts from 'typescript';
import { CppHarness, hasCompiler, type Mode } from './helpers/cpp.js';

const CASES: Record<string, string> = {
  'in fields, parameters, arrays and maps': `
type Fmt = (a: number, b?: string) => string;
interface Opts { on?: (n: number, tag?: string) => void; fmt: Fmt }
class P { constructor(public f: Fmt, private g?: (x?: number) => number) {} go(): string { return this.f(2) + this.f(3, 'x') + (this.g ? this.g() : 0) + (this.g?.(4) ?? 'no'); } }
function h(cb: (a: number, b?: number) => number): number { return cb(1) + cb(1, 2); }
function apply(f: Fmt): string { return f(1) + f(1, 'q'); }
const plain = (a: number): string => 'p' + a; const both: Fmt = (a, b) => a + (b ?? 'none'); const dflt = (a: number, b = 'dd'): string => a + b; function decl(a: number, b?: string): string { return a + (b ?? 'D'); } function declDef(a: number, b = 'E'): string { return a + b; }
console.log(h((a, b) => a + (b ?? 7)), h((a) => a), new P(both).go(), new P(plain, (x) => (x ?? 1) * 2).go(), new P(dflt, () => 9).go());
console.log(apply(plain), apply(both), apply(dflt), apply(decl), apply(declDef), apply((a, b?: string) => a + String(b)));
const o: Opts = { fmt: both, on: (n, tag) => { console.log('on', n, tag); } }; o.on?.(1); o.on?.(2, 't'); console.log(o.fmt(5)); const o2: Opts = { fmt: decl }; o2.on?.(1); console.log(o2.fmt(1));
const list: Fmt[] = [both, plain, dflt, decl]; console.log(list.map((f) => f(1)), list[0](4), list[1](4, 'z')); const m = new Map<string, Fmt>([['a', both]]); console.log(m.get('a')!(6));
let later: Fmt; later = both; console.log(later(8)); later = (a) => String(a); console.log(later(9, 'u'));
const make = (pre: string): Fmt => (a, b) => pre + a + (b ?? '-'); console.log(make('m')(1), make('n')(1, 'k'));
{ function h(cb: (a: number, b?: number) => number): number { return cb(1); } class Shower { constructor(public f: (a: number, b?: string) => string) {} go(): string { return this.f(2); } } console.log(h((a, b) => a + (b ?? 7)), new Shower((a, b) => a + (b ?? "none")).go()); }`,
  'as node callbacks, handlers and in generic code': `
type Next = (err?: Error) => void; type Done = (err: Error | null, value?: number) => void;
type Mw = (req: { url: string }, next: Next) => void;
function run(mws: Mw[], url: string): void { const go = (i: number): void => { if (i >= mws.length) { console.log('end'); return; } mws[i]({ url }, (err) => { if (err) console.log('err', err.message); else go(i + 1); }); }; go(0); }
run([(req, next) => { console.log(req.url); next(); }, (_, next) => { next(new Error('bad')); }, (_, next) => next()], '/a'); run([(_, next) => next()], '/b');
function read(ok: boolean, done: Done): void { if (ok) done(null, 5); else done(new Error('nope')); } read(true, (e, v) => { console.log(e === null, v); }); read(false, (e, v) => { console.log(e?.message, v); }); read(true, (e) => { console.log(!e); });
class Emitter<T> { private fs: Array<(v: T, n?: number) => void> = []; on(f: (v: T, n?: number) => void): this { this.fs.push(f); return this; } emit(v: T, n?: number): void { for (const f of this.fs) { f(v); f(v, n); } } }
new Emitter<string>().on((v, n) => { console.log(v, n); }).on((v) => { console.log('just', v); }).emit('e', 3);
function each<T, R>(xs: T[], f: (x: T, i?: number, all?: T[]) => R): R[] { return xs.map((x, i) => (i === 0 ? f(x) : i === 1 ? f(x, i) : f(x, i, xs))); }
console.log(each([1, 2, 3], (x, i, all) => x + (i ?? 100) + (all?.length ?? 0)), each(['a'], (s) => s + '!'));
const nullable: ((a?: number | null) => string) | null = (a) => (a === undefined || a === null ? 'none' : String(a)); console.log(nullable(), nullable?.(null), nullable?.(3));
const inner: (f: (x?: string) => string) => string = (f) => f() + f('y'); console.log(inner((x) => x ?? 'X'), inner(() => 'c')); const as: (n?: number) => Promise<number> = async (n) => (n ?? 1) + 1; as().then((v) => { console.log(v); });
const generic = <T>(f: (v?: T) => string, v: T): string => f() + f(v); console.log(generic((v?: number) => String(v ?? 'nil'), 4));
function wrap(f?: (n?: number) => number): number { return f ? f() : -1; } console.log(wrap(), wrap((n) => n ?? 3), wrap(() => 4)); const cbs: Record<string, (n?: number) => number> = { a: (n) => n ?? 1, b: () => 2 }; console.log(cbs['a'](), cbs['b'](5));`,
  'named functions of fewer parameters': `
type Two = (a: string, b: number) => string;
class Panel { handler = (a: string): string => 'h' + a; use(f: Two): string { return f('x', 1); } go(): string { return this.use(this.handler) + this.use(one) + this.use(mk()); } }
const one = (a: string): string => 'one' + a; const none = (): string => 'none'; function named(a: string): string { return 'named' + a; } const mk = (): ((a: string) => string) => (a) => 'made' + a;
const p = new Panel(); console.log(p.go(), p.use(none), p.use(named)); const fs: Two[] = [one, none, named, (a, b) => a + b]; console.log(fs.map((f) => f('q', 2)).join());
const o: { f: Two; g?: Two } = { f: one, g: none }; console.log(o.f('a', 1), o.g?.('b', 2)); let t: Two = named; console.log(t('z', 0)); t = none; console.log(t('z', 0));
async function later(f: (n: number, s: string) => Promise<number>): Promise<number> { return await f(1, 's'); } const half = async (n: number): Promise<number> => n / 2; later(half).then((v) => { console.log(v); });
function local(): string { const k = 'k'; const inner = (): string => k; const take = (f: Two): string => f('', 0); return take(inner); } console.log(local());
const ret = (b: boolean): Two => { if (b) return one; return none; }; console.log(ret(true)('r', 1), ret(false)('r', 1));
function gen<T>(f: (x: T, i: number) => string, x: T): string { return f(x, 1); } console.log(gen(one, 'g'), gen<number>(none, 4)); console.log(['a', 'b'].map(one), ['c'].map(none));`,
};

const options: ts.CompilerOptions = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 };

describe.skipIf(!hasCompiler())('Optional parameters in the type of a function', () => {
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
