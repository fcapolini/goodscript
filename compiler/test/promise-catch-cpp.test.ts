/**
 * What catch and then give where the handler of a failure gives another type, or nothing
 */

import { describe, it, expect, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import ts from 'typescript';
import { CppHarness, hasCompiler, type Mode } from './helpers/cpp.js';

const CASES: Record<string, string> = {
  'the value of a handler that gives another type': `
{ const no = (): Promise<number> => Promise.reject(new Error('no')); const yes = (): Promise<number> => Promise.resolve(4);
no().catch((e: Error) => e.message).then(v => console.log(v, typeof v)); yes().catch((e: Error) => e.message).then(v => console.log(v, typeof v));
no().catch(() => null).then(v => console.log(v)); yes().catch(() => null).then(v => console.log(v)); no().catch(() => undefined).then(v => console.log(v)); no().catch(() => {}).then(v => console.log(v)); yes().catch(() => {}).then(v => console.log(v));
no().catch(() => 0).then(v => console.log(v + 1)); no().catch(() => { throw new Error('again'); }).catch((e: Error) => console.log(e.message));
no().then(n => n * 2, (e: Error) => 'e:' + e.message).then(v => console.log(v)); yes().then(n => n * 2, (e: Error) => 'e:' + e.message).then(v => console.log(v)); yes().then(n => 'x' + n, () => null).then(v => console.log(v));
no().catch(() => yes()).then(v => console.log(v)); no().catch(async (e: Error) => e.message + '!').then(v => console.log(v)); }`,
  'handlers given in generic functions': `
class User { constructor(public name: string) {} } async function find(n: string): Promise<User> { if (n === '') throw new Error('empty'); return new User(n); }
async function main(): Promise<void> {
  const u = await find('').catch(() => null); console.log(u === null, u); const w = await find('bo').catch(() => null); console.log(w?.name, w ? w.name.length : 0);
  const s = await find('').catch((e: Error) => e.message); console.log(typeof s === 'string' ? s.toUpperCase() : s.name); const t = await find('al').catch((e: Error) => e.message); console.log(typeof t === 'string' ? t : t.name);
  const o = await find('').catch((e: Error) => ({ error: e.message })); console.log('error' in o ? o.error : o.name); const xs = await Promise.resolve([1]).catch(() => 'none'); console.log(xs);
  const done = await Promise.resolve().then(() => { throw new Error('v'); }).catch((e: Error) => e.message); console.log(done); const v: Promise<void> = Promise.resolve(); const r = await v.catch(() => 'bad'); console.log(r);
  const all = await Promise.all(['a', '', 'b'].map(n => find(n).catch(() => null))); console.log(all.map(x => x ? x.name : '-')); const got = await find('').catch((e: Error) => e.message).finally(() => console.log('fin')); console.log(got);
  async function withDefault<T>(p: Promise<T>): Promise<T | null> { return p.catch(() => null); } console.log(await withDefault(find('')), await withDefault(Promise.resolve(3)), await withDefault(Promise.reject<string>(new Error('q'))));
}
main();`,
  'handlers of many types, awaited': `
class P { constructor(public name: string) {} }
const fail = <T>(v: T, bad: boolean): Promise<T> => bad ? Promise.reject(new Error('bad')) : Promise.resolve(v);
function orNull<T>(p: Promise<T>): Promise<T | null> { return p.catch(() => null); }
async function main(): Promise<void> {
  for (const bad of [true, false]) {
    console.log(await fail(1, bad).catch(() => null), await fail('s', bad).catch(() => null), await fail(true, bad).catch(() => null));
    const p = await fail(new P('a'), bad).catch(() => null);
    console.log(p === null ? 'none' : p.name);
    const u = await fail(new P('b'), bad).catch(() => undefined);
    console.log(u?.name ?? 'nothing');
    const e = await fail(new P('c'), bad).catch((e: Error) => e);
    console.log(e instanceof Error ? 'E ' + e.message : e.name);
    const n = await fail([1, 2], bad).catch(() => null);
    console.log(n);
    console.log(await orNull(fail(3, bad)), await orNull(fail('q', bad)));
    const r = await fail(5, bad).catch(e => { console.log('log', (e as Error).message); });
    console.log(r);
    const d = await fail(5, bad).catch(async () => { await null; return 'later'; });
    console.log(d);
    const t = await fail(5, bad).then(n => [n], () => null);
    console.log(t);
    const w = await fail(5, bad).then(() => {}, () => 7);
    console.log(w);
    const f = await fail(5, bad).catch(() => 'x').finally(() => console.log('done'));
    console.log(typeof f, f);
    const both = await Promise.all([fail(1, bad).catch(() => null), fail(2, false)]);
    console.log(both);
  }
}
main();`,
  'handlers that only throw': `
const no = (): Promise<number> => Promise.reject(new Error('no'));
const text = (): Promise<string> => Promise.reject(new Error('t'));
no().catch(() => { throw new Error('again'); }).catch((e: Error) => { console.log(e.message); });
no().catch((e: Error) => { throw new Error(e.message + '!'); }).then(v => console.log(v), (e: Error) => console.log('f', e.message));
text().catch(() => { throw new Error('t2'); }).catch((e: Error) => { console.log(e.message); });
Promise.resolve(3).then(() => { throw new Error('t3'); }).catch((e: Error) => { console.log(e.message); });
Promise.resolve(3).then(() => { throw new Error('t4'); }).catch((e: Error) => e.message).then(v => console.log(v));`,
  'an empty array instead': `
const fail = <T>(v: T, bad: boolean): Promise<T> => bad ? Promise.reject(new Error('bad')) : Promise.resolve(v);
async function main(): Promise<void> { for (const bad of [true, false]) {
  const xs = await fail([1, 2], bad).catch(() => []); console.log(xs.length, xs);
  const ys: number[] = await fail([1, 2], bad).catch(() => []); console.log(ys.length, ys);
  const zs = await fail([1, 2], bad).catch((): number[] => []); console.log(zs.length, zs); } }
main();`,
  'a boolean or null': `
const no = (): Promise<boolean> => Promise.reject(new Error('no'));
async function main(): Promise<void> { const v = await no().catch(() => null); console.log(v); console.log(await no().catch(() => null)); const f: boolean | null = null as boolean | null; console.log(f); }
main();`,
  'a promise of nothing': `
const wait = (ms: number, bad: boolean): Promise<void> => new Promise((res, rej) => setTimeout(() => bad ? rej(new Error('late')) : res(), ms));
async function main(): Promise<void> {
  for (const bad of [true, false]) {
    const a = await wait(1, bad).catch(() => 0);
    console.log(a);
    const b = await wait(1, bad).then(() => 1, () => 'two');
    console.log(b);
    const c = await wait(1, bad).then(() => 1).catch((e: Error) => e);
    console.log(c instanceof Error ? c.message : c);
  }
}
main();`,
  'promises held by an object': `
type Result = { ok: true; value: number } | { ok: false; error: string };
class Store {
  private pending: Promise<number>;
  constructor(bad: boolean) { this.pending = bad ? Promise.reject(new RangeError('range')) : Promise.resolve(42); }
  load(): Promise<number | null> { return this.pending.catch(() => null); }
  result(): Promise<Result> { return this.pending.then((value): Result => ({ ok: true, value }), (e: Error): Result => ({ ok: false, error: e.message })); }
  async text(): Promise<string | number> { return this.pending.catch((e: Error) => e.name); }
  async either(): Promise<string | number> { const v = await this.pending.catch((e: Error) => e.name); return typeof v === 'string' ? v.toUpperCase() : v + 1; }
}
async function main(): Promise<void> {
  for (const bad of [true, false]) {
    const s = new Store(bad);
    console.log(await s.load(), await s.text(), await s.either());
    const r = await s.result();
    console.log(r.ok ? r.value : r.error);
    const all = await Promise.all([1, 2, 3].map(n => (n === 2 && bad ? Promise.reject(new Error('n' + n)) : Promise.resolve(n * 10)).catch(() => null)));
    console.log(all, all.filter(x => x !== null).length);
    const kept: (number | null)[] = [];
    await s.load().then(v => { kept.push(v); });
    console.log(kept);
  }
}
main();`,
  'then with nothing on one side': `
const no = (): Promise<number> => Promise.reject(new Error('no'));
no().then(null, (e: Error) => e.message).then(v => console.log('a', v));
no().then(undefined, () => 5).then(v => console.log('b', v));
no().then(v => v + 1, undefined).catch((e: Error) => 'c:' + e.message).then(v => console.log('c', v));
no().then(null, () => { throw new Error('x'); }).catch((e: Error) => { console.log('d', e.message); });
const pick = (bad: boolean): Promise<number> => (bad ? Promise.reject(new Error('p')) : Promise.resolve(1)).then(n => n + 1);
pick(true).catch(() => -1).then(v => console.log('e', v)); pick(false).then(v => console.log('f', v));`,
  'handlers that have a name, and promises that may be absent': `
const no = (): Promise<number> => Promise.reject(new Error('no')); const yes = (): Promise<number> => Promise.resolve(6);
const handler = (e: Error): string => 'h:' + e.message;
const none = (): void => {};
function report(e: Error): number | null { console.log('reported', e.message); return null; }
no().catch(handler).then(v => console.log(v)); yes().catch(handler).then(v => console.log(v));
no().catch(none).then(v => console.log(v)); yes().catch(none).then(v => console.log(v));
no().catch(report).then(v => console.log(v)); yes().catch(report).then(v => console.log(v));
no().catch(async () => null).then(v => console.log(v)); no().catch(async () => {}).then(v => console.log(v));
no().catch(e => e instanceof Error ? 'err' : null).then(v => console.log(v));
const m = new Map<string, Promise<number>>([['a', no()], ['b', yes()]]);
for (const [k, p] of m) p.catch(() => k).then(v => console.log(k, v));
m.get('a')?.catch(() => null).then(v => console.log('opt', v));`,
  'optional calls in methods and async functions': `
const no = (): Promise<string> => Promise.reject(new Error('no')); const yes = (): Promise<string> => Promise.resolve('y');
class Job { constructor(private work?: Promise<string>, readonly next?: Job) {} 
  length(): Promise<number | string> | undefined { return this.work?.then(s => s.length, (e: Error) => e.message); }
  quiet(): Promise<string | undefined> | undefined { return this.work?.catch(() => undefined); } }
async function main(): Promise<void> {
  const jobs = [new Job(no()), new Job(yes()), new Job()];
  for (let i = 0; i < jobs.length; i++) { const j: Job = jobs[i]; console.log(await j.length(), await j.quiet()); }
  const j: Job | undefined = [new Job(yes())].find(x => x.next === undefined);
  console.log(j === undefined ? 0 : await j.length());
}
main();
{ const no = (): Promise<string> => Promise.reject(new Error('no')); const yes = (): Promise<string> => Promise.resolve('y');
const m = new Map<string, Promise<string>>([['no', no()], ['yes', yes()]]);
async function main(): Promise<void> {
  for (const k of ['no', 'yes', 'other']) {
    const a = await m.get(k)?.then(s => s.length, (e: Error) => e.message);
    console.log(a);
    const b = await m.get(k)?.catch(() => undefined);
    console.log(b);
    const c = await m.get(k)?.catch(() => 4);
    console.log(c);
  }
}
main(); }`,
};

const options: ts.CompilerOptions = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 };

describe.skipIf(!hasCompiler())('Promises whose handler gives something else', () => {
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
