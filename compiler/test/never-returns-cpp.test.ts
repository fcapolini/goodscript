/**
 * A function that never returns fits wherever one that gives a value is wanted
 */

import { describe, it, expect, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import ts from 'typescript';
import { CppHarness, hasCompiler, type Mode } from './helpers/cpp.js';

const CASES: Record<string, string> = {
  'as callbacks, handlers and defaults': `
class My extends Error { constructor(m: string) { super(m); this.name = 'My'; } }
function w(f: (r: number) => number): number { return f(1); } function s(f: () => string): string { return f(); } function v(f: () => void): void { f(); } function p(f: () => Promise<number>): Promise<number> { return f(); }
const tryit = (f: () => unknown): string => { try { f(); return 'no error'; } catch (e) { return (e as Error).name + ':' + (e as Error).message; } };
console.log(tryit(() => w(() => { throw new Error('x'); })), tryit(() => w((r) => { throw new My('m' + r); })), tryit(() => s(() => { throw new TypeError('t'); })), tryit(() => { v(() => { throw new RangeError('r'); }); }));
function failing(): never { throw new Error('declared'); } const failingArrow = (): never => { throw new Error('arrow'); }; const notYet = () => { throw new Error('not yet'); };
console.log(tryit(() => w(failing)), tryit(() => w(failingArrow)), tryit(() => s(notYet)), tryit(notYet)); console.log(tryit(() => [1, 2].map((x) => { throw new Error('in map ' + x); })), tryit(() => [1].forEach(() => { throw new Error('each'); })));
p(async () => { throw new Error('async'); }).catch((e: Error) => { console.log('caught', e.message); });
interface Api { get: (id: number) => string; list: () => number[]; find: (id: number) => My | null; ok: () => boolean } const stub: Api = { get: () => { throw new Error('stub get'); }, list: () => { throw new Error('stub list'); }, find: (id) => { throw new Error('find ' + id); }, ok: () => { throw new My('ok'); } }; console.log(tryit(() => stub.get(1)), tryit(() => stub.list()), tryit(() => stub.find(3)), tryit(() => stub.ok()));
const table: Record<string, (n: number) => number> = { a: (n) => n, bad: () => { throw new Error('bad'); } }; console.log(tryit(() => table['bad'](1)), table['a'](2)); let f: () => number = () => { throw new Error('unset'); }; console.log(tryit(f)); f = () => 3; console.log(f());
function gen<T>(g: () => T): T { return g(); } console.log(tryit(() => gen<number>(() => { throw new Error('gen'); })), tryit(() => gen(() => { throw new Error('gen2'); }))); const mk = (): (() => number) => () => { throw new Error('made'); }; console.log(tryit(mk()));
class H { constructor(private on: (n: number) => string = () => { throw new Error('no handler'); }) {} go(): string { return this.on(1); } } console.log(tryit(() => new H().go()), new H((n) => 'h' + n).go());
{ class Handler { constructor(private on: (n: number) => string = (n) => "d" + n, private k = 2) {} go(): string { return this.on(this.k); } } console.log(new Handler().go(), new Handler((n) => "h" + n).go()); }`,
  'as the other side of ?: and ??, and returned': `
{ function fails(m: string): never { throw new Error(m); } const cond = (n: number): number => (n > 0 ? n : fails("neg")); try { cond(-1); } catch (e) { console.log((e as Error).message); } console.log(cond(2)); }
{ function fails(m: string): never { throw new Error(m); } const m = new Map([["a", 1]]); const get = (k: string): number => m.get(k) ?? fails("no " + k); try { get("b"); } catch (e) { console.log((e as Error).message); } console.log(get("a")); }
{ function fails(m: string): never { throw new Error(m); } function get(k: number): string { if (k > 1) return "ok"; return fails("no " + k); } function g2(k: number): string { switch (k) { case 1: return "one"; default: return fails("d"); } } function g3(k: number): string { if (k) return "x"; fails("end"); } for (const f of [get, g2, g3]) try { console.log(f(0)); } catch (e) { console.log((e as Error).message); } }`,
  'given to then and catch': `
function fail(m: string): never { throw new Error(m); }
async function num(n: number): Promise<number> { return n; }
await num(1).then(() => { throw new Error('inside'); }).catch((e) => { console.log(e.message); });
await num(1).then((n) => fail('from fail ' + n)).catch((e: Error) => { console.log(e.message); });
const back: number = await num(2).then((n) => { throw new Error('t' + n); }).catch((e: Error) => { console.log(e.message); return 5; }); console.log(back);
const typed = await num(3).then<string>(() => { throw new Error('typed'); }).catch(() => 'instead'); console.log(typed);
try { await num(4).catch(() => { throw new Error('unused'); }).then((n) => { console.log('n', n); }); await Promise.reject(new Error('first')).catch((e: Error) => { throw new Error('second after ' + e.message); }); } catch (e) { console.log((e as Error).message); }
const kept: number = await num(6).catch((e: Error) => { throw new Error('wrapped ' + e.message); }); console.log(kept);
async function wrapped(): Promise<number> { return num(7).then((n) => { if (n > 5) throw new Error('big'); return n; }).catch((e: Error) => { throw new Error('outer ' + e.message); }); } try { console.log(await wrapped()); } catch (e) { console.log((e as Error).message); }
await num(8).then(async () => { throw new Error('async one'); }).catch((e: Error) => { console.log(e.message); });
await num(9).then((n) => { console.log(n); }, () => { throw new Error('no'); }).finally(() => { console.log('done'); });
const far: string = await num(1).then(() => { throw new Error('far'); }).finally(() => { console.log('between'); }).catch((e: Error) => 'got ' + e.message); console.log(far);
const viaFail = await num(1).then(() => fail('via')).catch((e: Error) => [e.message]); console.log(viaFail);`,
};

const options: ts.CompilerOptions = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 };

describe.skipIf(!hasCompiler())('Functions that only throw', () => {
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
