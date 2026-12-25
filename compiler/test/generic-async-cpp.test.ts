/**
 * T may be nothing, which C++ has no value of, and what is waited for may be a promise or not
 */

import { describe, it, expect, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import ts from 'typescript';
import { CppHarness, hasCompiler, type Mode } from './helpers/cpp.js';

const CASES: Record<string, string> = {
  'the promise of a function that gives nothing': `
class Mutex { n = 0; async use<T>(f: () => Promise<T>): Promise<T> { this.n++; return f(); } async both<T>(b: boolean, f: () => Promise<T>, d: T): Promise<T> { if (b) return f(); return d; } async when<T>(b: boolean, f: () => Promise<T>): Promise<T | undefined> { if (b) return f(); return undefined; } }
async function pass<T>(f: () => Promise<T>): Promise<T> { return f(); } async function later<T>(f: () => Promise<T>): Promise<T> { await Promise.resolve(); return f(); } const arrow = async <T>(f: () => Promise<T>): Promise<T> => f(); async function awaited<T>(f: () => Promise<T>): Promise<T> { return await f(); } async function sync<T>(f: () => T): Promise<T> { await Promise.resolve(); return f(); }
async function kept<T>(f: () => Promise<T>): Promise<T> { const p = f(); return p; } async function tried<T>(f: () => Promise<T>): Promise<T> { try { return await f(); } catch (e) { console.log('tried', (e as Error).message); return f(); } }
const log = async (): Promise<void> => { await Promise.resolve(); console.log('nothing'); };
async function main(): Promise<void> {
  const m = new Mutex(); console.log(await m.use(async () => 4), await m.use(async () => 'four')); await m.use(log); console.log(m.n, await m.both(true, async () => 1, 2), await m.both(false, async () => 1, 2)); console.log(await m.when(true, async () => 'w'), await m.when(false, async () => 'w'));
  await pass(log); await later(log); await arrow(log); await awaited(log); await kept(log); await sync(() => { console.log('sync nothing'); }); console.log(await pass(async () => [1]), await later(async () => ({ a: 1 })), await arrow(async () => true), await sync(() => 3));
  let n = 0; await tried(async () => { n++; if (n === 1) throw new Error('first'); console.log('again', n); }); try { await pass<void>(async () => { throw new Error('through'); }); } catch (e) { console.log((e as Error).message); }
}
main();`,
  'T | Promise<T>, and void | Promise<void>': `
type Awaitable<T> = T | Promise<T>;
async function timed<T>(name: string, f: () => T | Promise<T>): Promise<T> { const v = await f(); console.log('timed', name); return v; } async function direct<T>(f: () => T | Promise<T>): Promise<T> { return await f(); } async function plain<T>(f: () => Awaitable<T>): Promise<T> { return f(); }
async function given<T>(x: Awaitable<T>): Promise<T> { return await x; } async function twice(x: number | Promise<number>): Promise<number> { return (await x) * 2; } async function all<T>(xs: (T | Promise<T>)[]): Promise<T[]> { const out: T[] = []; for (const x of xs) out.push(await x); return out; }
class Hooks<T> { private hs: ((v: T) => void | Promise<void>)[] = []; add(h: (v: T) => void | Promise<void>): void { this.hs.push(h); } async run(v: T): Promise<void> { for (const h of this.hs) await h(v); } }
const mixed: (number | Promise<number>)[] = [1, Promise.resolve(2)];
async function main(): Promise<void> {
  console.log(await timed('a', () => 4), await timed('b', async () => 'x'), await direct(() => 1), await direct(async () => 2), await plain(() => 'p'), await plain(async () => 'q')); console.log(await given(1), await given(Promise.resolve('g')), await twice(2), await twice(Promise.resolve(3)), await all(mixed));
  await direct(() => { console.log('in'); }); await direct(async () => { await Promise.resolve(); console.log('in async'); }); await direct(async () => {}); const h = new Hooks<number>(); h.add((v) => { console.log('h', v); }); h.add(async (v) => { await Promise.resolve(); console.log('ah', v); }); await h.run(7);
  try { await direct<number>(async () => { throw new Error('rejected'); }); } catch (e) { console.log((e as Error).message); }  const maybe = async (b: boolean): Promise<void> => { const r: void | Promise<void> = b ? Promise.resolve() : undefined; await r; console.log('maybe', b); }; await maybe(true); await maybe(false);
}
const stop = (): void => { console.log('stopped'); }; const stopLater = async (): Promise<void> => { console.log('stopped later'); }; async function close(f: () => void | Promise<void>): Promise<void> { await f(); console.log('closed'); } main().then(() => close(stop)).then(() => close(stopLater)).then(() => close(() => stop()));`,
  'of an array of both': `
async function f(): Promise<void> { const xs: (number | Promise<number>)[] = [1, Promise.resolve(2)]; let t = 0; for (const x of xs) t += await x; console.log(t, xs.length); } f();`,
};

const options: ts.CompilerOptions = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 };

describe.skipIf(!hasCompiler())('What generic async functions give', () => {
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
