/**
 * It is part of the body, also when a loop leaves the generator early: it may throw, return, give more items
 */

import { describe, it, expect, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import ts from 'typescript';
import { CppHarness, hasCompiler, type Mode } from './helpers/cpp.js';

const CASES: Record<string, string> = {
  'that throws, returns, breaks and yields': `
function* a(): Generator<number> { try { yield 1; } finally { throw new Error('from finally'); } } try { for (const x of a()) console.log(x); } catch (e) { console.log((e as Error).message); }
function* b(): Generator<number> { try { try { yield 1; } finally { console.log('inner'); throw new Error('b'); } } catch (e) { console.log('caught', (e as Error).message); yield 2; } finally { console.log('outer'); } } for (const x of b()) console.log(x);
function* c(): Generator<number, number> { try { return 1; } finally { return 2; } } console.log(c().next().value);
function* d(): Generator<number> { for (const i of [1, 2, 3]) { try { if (i === 1) continue; yield i; if (i === 2) break; } finally { console.log('f', i); } } } for (const x of d()) console.log(x);
function* e(): Generator<number> { try { yield 1; yield 2; } finally { console.log('cleanup'); } yield 3; } for (const x of e()) { console.log(x); break; } const it = e(); it.next(); console.log(it.return(undefined as never).done, it.next().done);
function* f(): Generator<string, string> { try { yield 'one'; return 'ret'; } finally { yield 'in finally'; console.log('after'); } } const g = f(); console.log(g.next().value, g.next().value, g.next().value, g.next().done);
function* h(): Generator<number> { try { yield 1; } finally { yield 9; } } for (const x of h()) { console.log(x); break; } console.log([...h()]);
function* i(): Generator<number> { try { yield 1; } finally { throw new Error('closing'); } } try { for (const x of i()) { console.log(x); break; } } catch (e) { console.log((e as Error).message); }
function* j(): Generator<number> { try { throw new Error('body'); } finally { console.log('j'); } } try { console.log([...j()]); } catch (e) { console.log((e as Error).message); } function* k(): Generator<number> { try { yield* a(); } catch (e) { console.log('k', (e as Error).message); yield 5; } finally { console.log('k end'); } } console.log([...k()]);
function* l(): Generator<number> { try { yield 1; } finally { for (const z of [1, 2]) { if (z === 2) break; console.log('z', z); } } } for (const x of l()) { console.log(x); break; } function* m(): Generator<number> { while (true) { try { yield 1; } finally { break; } } console.log('left'); } console.log([...m()]);
const n = b(); console.log(n.next().value); try { n.throw(new Error('thrown in')); } catch (e) { console.log('out', (e as Error).message); }`,
  'told to end at a yield': `
function* two(log: string[]): Generator<number, string, number> { let got = 0; try { got = yield 1; const more = yield got + 1; log.push('m' + more); console.log((yield more) + 10, 'nested'); return 'end'; } finally { log.push('fin' + got); } }
const log: string[] = []; const a = two(log); console.log(a.next().value, a.next(5).value, a.next(7).value, a.next(8).value, log.join()); const b = two(log); b.next(); const r = b.return('early'); console.log(r.value, r.done, log.join()); const c = two(log); c.next(); c.next(1); c.next(2); const rc = c.return('nested early'); console.log(rc.value, rc.done, log.join(), c.next().done);
function* over(): Generator<number, string> { try { yield 1; } finally { return 'mine'; } } const o = over(); o.next(); console.log(o.return('given').value); function* more(): Generator<number, string> { try { yield 1; } finally { yield 50; } return 'never'; } const m = more(); m.next(); const y = m.return('kept'); console.log(y.value, y.done, m.next().done);
function* inner(name: string): Generator<string> { try { yield name + 1; yield name + 2; } finally { console.log('end', name); } } function* outer(): Generator<string> { try { yield* inner('a'); for (const x of inner('b')) { if (x === 'b2') yield 'found ' + x; } } finally { console.log('outer end'); } } for (const x of outer()) { console.log(x); if (x === 'a1') break; } for (const x of outer()) { console.log(x); if (x.startsWith('found')) break; }
function* relay(): Generator<string> { for (const x of inner('r')) yield x; } for (const x of relay()) { console.log(x); break; } const left = relay(); console.log(left.next().value);
function* catches(): Generator<number> { while (true) { try { yield 1; } catch (e) { console.log('must not', e); } finally { console.log('once'); } } } for (const x of catches()) { console.log(x); break; }
function* inCatch(): Generator<number> { try { throw new Error('c'); } catch (e) { yield 3; console.log('not reached'); } finally { console.log('done c'); } } for (const x of inCatch()) { console.log(x); break; }
function body(): void { for (const x of inner('t')) { throw new Error('body ' + x); } } try { body(); } catch (e) { console.log((e as Error).message); } function* bad(): Generator<number> { try { yield 1; } finally { throw new Error('lost'); } } try { for (const x of bad()) throw new Error('kept' + x); } catch (e) { console.log((e as Error).message); }
function first<T>(g: Generator<T>): T | undefined { for (const x of g) return x; return undefined; } console.log(first(inner('f'))); class Bag { items = [1, 2, 3]; *[Symbol.iterator](): Generator<number> { try { for (const x of this.items) yield x; } finally { console.log('bag closed'); } } } for (const x of new Bag()) { if (x === 2) break; console.log(x); }
function* sw(n: number): Generator<number> { switch (n) { case 1: try { yield 1; break; } finally { console.log('sw'); } default: yield 2; } console.log('after sw'); } for (const x of sw(1)) { console.log(x); break; } console.log([...sw(1)], [...sw(2)]);`,
};

const options: ts.CompilerOptions = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 };

describe.skipIf(!hasCompiler())('The finally block of a generator', () => {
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
