/**
 * A catch clause that awaits, which C++ has no way to write: it runs after the handler, with the error it kept
 */

import { describe, it, expect, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import ts from 'typescript';
import { CppHarness, hasCompiler, type Mode } from './helpers/cpp.js';

const CASES: Record<string, string> = {
  'in functions, methods and arrows': `
const wait = (n: number): Promise<number> => new Promise(r => setTimeout(() => r(n), 1));
class Mine extends Error { constructor(m: string, public code: number) { super(m); this.name = 'Mine'; } }
async function fails(n: number): Promise<number> { await wait(1); if (n === 1) throw new Mine('mine', 42); if (n === 2) throw new TypeError('type'); return n; }
async function one(n: number): Promise<string> { try { return 'ok ' + await fails(n); } catch (e) { await wait(1); if (e instanceof Mine) return \`\${e.name} \${e.message} \${e.code}\`; if (e instanceof Error) { await wait(1); return e.name + ' ' + e.message; } return 'other ' + String(e); } }
async function again(): Promise<void> { try { await fails(1); } catch (e) { await wait(1); throw e; } }
async function wrapped(): Promise<void> { try { await fails(2); } catch (e) { const n = await wait(5); throw new Error((e as Error).message + n); } }
async function retry(): Promise<number> { let tries = 0; while (true) { try { tries++; if (tries < 4) throw new Error('t' + tries); return tries; } catch (e) { await wait(1); console.log('retry', (e as Error).message); if (tries > 5) break; continue; } } return -1; }
async function fin(): Promise<string> { try { throw new Error('f'); } catch (e) { await wait(1); console.log('catch', (e as Error).message); return 'returned'; } finally { console.log('finally'); } }
async function nested(): Promise<void> { try { try { throw new Error('in'); } catch (e) { await wait(1); throw new Mine('out of ' + (e as Error).message, 7); } finally { console.log('inner finally'); } } catch (e) { await wait(1); if (e instanceof Mine) console.log(e.message, e.code); } }
async function noName(): Promise<string> { try { await fails(1); } catch { await wait(1); return 'no name'; } return 'none'; }
async function quiet(): Promise<void> { try { await fails(9); console.log('nothing thrown'); } catch (e) { await wait(1); console.log('never'); } console.log('after'); }
async function loops(): Promise<void> { for (const n of [1, 2, 9]) { try { console.log(await fails(n)); } catch (e) { for (let i = 0; i < 2; i++) { if (i === 1) break; await wait(i); } console.log('caught', (e as Error).message); if (n === 2) continue; } console.log('end of', n); } }
class Store { log: string[] = []; async save(n: number): Promise<boolean> { try { await fails(n); return true; } catch (e) { await this.note((e as Error).message); return false; } } async note(m: string): Promise<void> { await wait(1); this.log.push(m); } }
const arrow = async (n: number): Promise<number> => { try { return await fails(n); } catch (e) { return await wait(-1); } };
async function main(): Promise<void> {
  for (const n of [0, 1, 2]) console.log(await one(n));
  try { await again(); } catch (e) { console.log(e instanceof Mine ? e.code : 'lost', (e as Error).message); }
  await wrapped().catch(e => console.log((e as Error).message));
  console.log(await retry(), await fin()); await nested(); console.log(await noName()); await quiet(); await loops();
  const s = new Store(); console.log(await s.save(1), await s.save(0), await s.save(2), s.log); console.log(await arrow(1), await arrow(6));
  const got = await Promise.all([one(1), one(2), one(0)]); console.log(got);
}
main();`,

  'at the top level, in loops and in generators': `
const wait = (n: number): Promise<number> => new Promise(r => setTimeout(() => r(n), 1));
let level = 0;
try { throw new RangeError('top'); } catch (e) { level = await wait(3); console.log((e as Error).name, level); }
async function* items(): AsyncGenerator<string> { for (let i = 0; i < 3; i++) { try { if (i === 1) throw new Error('item ' + i); yield 'v' + i; } catch (e) { await wait(1); yield 'instead of ' + (e as Error).message; } } }
for await (const x of items()) console.log(x);
function* steps(): Generator<string> { try { yield 'a'; throw new Error('b'); } catch (e) { yield 'caught ' + (e as Error).message; yield (e as Error).message + '!'; } yield 'c'; }
console.log([...steps()]); const it = steps(); it.next(); it.next(); console.log(it.next().value, it.next().value, it.next().done);
async function later(): Promise<() => string> { try { throw new Error('kept'); } catch (e) { await wait(1); const m = (e as Error).message; return () => m + ' on'; } } const f = await later(); console.log(f());
async function many(): Promise<number> { let n = 0; for (let i = 0; i < 300; i++) { try { throw new Error('x' + 'y'.repeat(i)); } catch (e) { await Promise.resolve(); n += (e as Error).message.length; } } return n; } console.log(await many());
async function other(): Promise<void> { try { const o = [1, 2, 3]; if (o.length > 2) throw new Error('E'); } catch (err) { const r = await Promise.all([wait(1), wait(2)]); for await (const v of [wait(8)]) console.log(v, r, (err as Error).message); } } await other();`,
};

const options: ts.CompilerOptions = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 };

describe.skipIf(!hasCompiler())('Awaiting in a catch clause', () => {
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
