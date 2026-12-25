/**
 * Generators read by hand: next(), return() and throw(), as in Node
 */

import { describe, it, expect, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import ts from 'typescript';
import { CppHarness, hasCompiler, type Mode } from './helpers/cpp.js';

const CASES: Record<string, string> = {
  'next() by hand, and with loops': `
function* count(to: number): Generator<number> { let n = 0; while (n < to) yield n++; }
const it = count(3);
console.log(it.next());
console.log(it.next().value, it.next().done);
console.log(it.next(), it.next());
const again = count(2);
let r = again.next();
while (!r.done) { console.log(r.value, r.value + 1); r = again.next(); }
console.log(r.value, r.done, r);
const { value, done } = count(5).next();
console.log(value, done);
const loop = count(6);
loop.next();
for (const x of loop) { console.log('loop', x); if (x === 3) break; }
console.log(loop.next(), [...loop]);
const rest = count(4); rest.next();
console.log([...rest], [...rest]);
const first = count(1).next().value; console.log(first === undefined, first);
const none = count(0).next().value; console.log(none === undefined, none, none ?? -1);
const typed: number = count(3).next().value; console.log(typed + 1);
console.log(count(3).next().value + 5);`,

  'what a generator returns': `
function* words() { yield 'a'; yield 'b'; return 'end'; }
const w = words();
console.log(w.next(), w.next(), w.next(), w.next());
function* mixed(): Generator<number, string> { yield 1; return 'done'; }
const m = mixed();
let s = m.next();
while (!s.done) { console.log(s.value * 2); s = m.next(); }
console.log(s.value.toUpperCase(), s.done);
function* early(n: number): Generator<string, number> { if (n > 2) return n; yield 'x'; return -n; }
console.log(early(3).next(), early(1).next(), [...early(1)]);
function* empty(): Generator<number> {}
console.log(empty().next(), [...empty()]);
function* bare(n: number) { yield n; if (n > 1) return; yield n + 1; }
console.log([...bare(1)], [...bare(2)]);
const b = bare(5); console.log(b.next(), b.next());
interface P { x: number }
function* points(): Generator<P, P> { yield { x: 1 }; return { x: 9 }; }
const p = points(); console.log(p.next(), p.next(), p.next());
const q = points().next(); if (!q.done) console.log(q.value.x); 
class K { constructor(public n: number) {} }
function* ks(): Generator<K> { yield new K(1); yield new K(2); }
const k = ks(); const k1 = k.next(); if (!k1.done) console.log(k1.value.n, k1.value); console.log(k.next().value, k.next().value);`,

  'next(v), return(), throw() and finally': `
function* sum(): Generator<number, void, number> { let total = 0; while (true) { const n = yield total; total += n; } }
const s = sum(); s.next();
console.log(s.next(5).value, s.next(7).value, s.next(1));
function* ask(): Generator<string, string, string> { const name = yield 'name?'; const age = yield \`age of \${name}?\`; return \`\${name} is \${age}\`; }
const a = ask(); console.log(a.next().value, a.next('Bo').value, a.next('7').value, a.next('x'));
function* opt(): Generator<number, void, string | undefined> { for (let i = 0; i < 3; i++) { const got = yield i; console.log('got', got); } }
const o = opt(); o.next(); o.next('hi'); o.next(); o.next(undefined);
function* fin(): Generator<number> { try { yield 1; yield 2; } finally { console.log('cleanup'); } }
const f = fin(); console.log(f.next()); console.log(f.return(undefined)); console.log(f.next());
for (const x of fin()) { console.log(x); break; }
const f2 = fin(); console.log(f2.return(undefined), f2.next());
function* keeps(): Generator<number, string> { yield 1; return 'r'; }
const kk = keeps(); kk.next(); console.log(kk.return('forced'), kk.next());
function* careful(): Generator<string> { while (true) { let said = 'ok'; try { yield said; } catch (e) { said = 'caught ' + (e as Error).message; } if (said !== 'ok') yield said; } }
const c = careful(); console.log(c.next().value, c.throw(new Error('bad')).value, c.next().value);
function* plain(): Generator<number> { yield 1; yield 2; }
const pl = plain(); pl.next(); try { pl.throw(new Error('out')); } catch (e) { console.log((e as Error).message); } console.log(pl.next());
const un = plain(); try { un.throw(new TypeError('first')); } catch (e) { console.log((e as Error).name); } console.log(un.next());
function* fails(): Generator<number> { yield 1; throw new Error('inside'); }
const fa = fails(); fa.next(); try { fa.next(); } catch (e) { console.log((e as Error).message); } console.log(fa.next());
const left = fin(); left.next(); console.log('end');`,

  'generators kept, passed on and shared': `
class Lexer { private items: Generator<string>; constructor(private text: string) { this.items = this.scan(); }
  private *scan(): Generator<string> { for (const w of this.text.split(' ')) yield w; }
  take(): string | undefined { const r = this.items.next(); return r.done ? undefined : r.value; } }
const l = new Lexer('one two'); console.log(l.take(), l.take(), l.take(), l.take());
function* ids(): Generator<number> { let i = 1; while (true) yield i++; }
const gen = ids(); const nextId = (): number => gen.next().value; console.log(nextId(), nextId(), nextId());
function take(g: Generator<number>, n: number): number[] { const out: number[] = []; for (let i = 0; i < n; i++) { const r = g.next(); if (r.done) break; out.push(r.value); } return out; }
console.log(take(gen, 3), take(gen, 2), gen.next().value);
const same = gen; same.next(); console.log(gen.next().value, same === gen);
function* zip<A, B>(a: Iterable<A>, b: Generator<B>): Generator<[A, B]> { for (const x of a) { const y = b.next(); if (y.done) return; yield [x, y.value]; } }
for (const [x, y] of zip(['a', 'b', 'c'], ids())) console.log(x, y);
function outer() { const list = [1, 2, 3]; function* inner(): Generator<number> { for (const x of list) yield x * 2; } return inner(); }
const inn = outer(); console.log(inn.next().value, inn.next().value, [...inn]);
const gens = [ids(), ids()]; gens[0].next(); console.log(gens[0].next().value, gens[1].next().value);
const byName = new Map<string, Generator<number>>([['a', ids()]]); byName.get('a')!.next(); console.log(byName.get('a')!.next().value);
class Tree { constructor(public v: number, public kids: Tree[] = []) {} *[Symbol.iterator](): Generator<number> { yield this.v; for (const k of this.kids) yield* k; } }
const t = new Tree(1, [new Tree(2), new Tree(3, [new Tree(4)])]); console.log([...t]); let n = 0; for (const x of t) { n += x; if (x === 3) break; } console.log(n);
function first<T>(g: Generator<T>): T | undefined { const r = g.next(); return r.done ? undefined : r.value; } console.log(first(ids()), first(new Tree(8)[Symbol.iterator]()));
let maybe: Generator<number> | undefined; maybe = ids(); if (maybe) console.log(maybe.next().value);
function* fib(): Generator<number> { let [a, b] = [0, 1]; for (;;) { yield a; [a, b] = [b, a + b]; } } const fb = fib(); for (let i = 0; i < 10; i++) fb.next(); console.log(fb.next().value);
function show(r: IteratorResult<number>): string { return r.done ? 'end' : 'item ' + r.value; } const sh = take2(); function* take2(): Generator<number> { yield 42; } console.log(show(sh.next()), show(sh.next()));
const saved: IteratorResult<number>[] = []; const sv = take2(); saved.push(sv.next(), sv.next()); console.log(saved, saved.length);`,

  'generators of every kind of item': `
function each(xs: Iterable<number>): number { let n = 0; for (const x of xs) n += x; return n; }
function* three(): Generator<number> { yield 1; yield 2; yield 3; }
const g = three(); g.next(); console.log(each(g), each(g), each(three()));
function* wrap(): Generator<number> { yield* three(); yield* [7, 8]; } const w = wrap(); console.log(w.next().value, w.next().value, [...w]);
function* un(): Generator<number | string> { yield 1; yield 'two'; } const u = un(); const u1 = u.next(); if (!u1.done) { const v = u1.value; console.log(typeof v === 'number' ? v + 1 : v.length); } console.log(u.next().value, u.next());
function* nul(): Generator<string | null> { yield null; yield 'x'; } for (const x of nul()) console.log(x);
function* arr(): Generator<number[]> { yield [1]; yield [2, 3]; } const ar = arr(); console.log(ar.next(), ar.next().value, ar.next());
function* pairs(): Generator<[string, number]> { yield ['a', 1]; } console.log(pairs().next()); const pr = pairs().next(); if (!pr.done) { const [k, v] = pr.value; console.log(k, v); }
function* bools(): Generator<boolean> { yield true; yield false; } const bo = bools(); console.log(bo.next(), bo.next(), bo.next());
const set = new Set(three()), list = Array.from(three()); console.log(set, list);
function* selfish(): Generator<number> { try { me.next(); } catch (e) { console.log((e as Error).name, (e as Error).message); } yield 1; } const me: Generator<number> = selfish(); console.log(me.next());
const expr = function* (): Generator<string, number> { yield 'e'; return 3; }; const ex = expr(); console.log(ex.next(), ex.next());
let total = 0; const lz = three(); for (let r = lz.next(); !r.done; r = lz.next()) total += r.value; console.log(total);
console.log(JSON.stringify(three().next()));
async function main(): Promise<void> { const z = three(); z.next(); await Promise.resolve(); console.log(z.next().value); for (const x of z) { await Promise.resolve(); console.log(x); } } main();
class It implements Iterator<number> { n = 0; next(): IteratorResult<number> { this.n++; return this.n > 2 ? { value: undefined, done: true } : { value: this.n, done: false }; } } const hand = new It(); console.log(hand.next(), hand.next(), hand.next());`,
};

const options: ts.CompilerOptions = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 };

describe.skipIf(!hasCompiler())('Generators read by hand', () => {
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
