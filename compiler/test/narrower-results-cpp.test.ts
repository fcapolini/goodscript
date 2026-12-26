/**
 * Where the interface or the base class allows for none, and `xs.pop() as T`, which says that there is one
 */

import { describe, it, expect, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import ts from 'typescript';
import { CppHarness, hasCompiler, type Mode } from './helpers/cpp.js';

const CASES: Record<string, string> = {
  'of an interface': `
interface Queue<T> { take(): T | undefined; peek(): T | null; name(): string | undefined }
class A<T> implements Queue<T> {
  private xs: T[] = [];
  put(x: T): this { this.xs.push(x); return this; }
  take(): T { if (this.xs.length === 0) throw new Error('empty'); return this.xs.shift() as T; }
  peek(): T { return this.xs[0]; }
  name() { return 'A' + this.xs.length; }
  both(): T[] { return [this.take(), this.take()]; }
}
class B extends A<number> { take(): number { return super.take() * 10; } name(): string { return super.name().toLowerCase(); } }
const a = new A<string>().put('x').put('y').put('z');
console.log(a.take().toUpperCase(), a.peek().length, a.name().length, a.both());
try { a.take(); } catch (e) { console.log((e as Error).message); }
const b = new B(); b.put(1).put(2); const n = b.take() + 1; console.log(n, b.name(), b.peek().toFixed(2));
const q: Queue<number> = b; console.log(q.take(), q.name(), q.peek() ?? 'none');
const o: A<number> | undefined = n > 5 ? new A<number>().put(3) : undefined; console.log(o?.take(), o?.name());
const qs: Queue<string>[] = [new A<string>().put('m')]; for (const x of qs) { const v = x.take(); if (v !== undefined) console.log(v + '!'); }`,
  'of a base class, and values said to be there': `
class P { constructor(public x: number) {} }
abstract class Shape { abstract area(): number | undefined; find(k: string): P | null { return null; } tags(): string[] | undefined { return undefined; } }
class Sq extends Shape { constructor(private s: number) { super(); } area(): number { return this.s * this.s; } find(k: string): P { return new P(k.length); } tags(): string[] { return ['sq', 'q']; } }
class None extends Shape { area(): undefined { return undefined; } }
const s = new Sq(3); console.log(s.area() + 1, s.find('abc').x, s.tags().length, s.tags().map(t => t + '!'));
const all: Shape[] = [s, new None()]; for (const x of all) console.log(x.area(), x.find('q')?.x, x.tags()?.join());
const xs = [1, 2, 3]; const last = xs.pop() as number; console.log(last + 1, (xs.pop() as number) * 2);
const m = new Map<string, number>([['a', 1]]); const g = m.get('a') as number; console.log(g + 1);
const w = m.get('b') as number | undefined; console.log(w);
type U = number | string; const us: U[] = [1, 'b']; const u = us.pop() as string; console.log(u.length); const v = us.pop() as U; console.log(v);
function first<T>(ts: T[]): T { return ts.shift() as T; } console.log(first(['f']), first([7]) + 1);`,
  'in a generic class': `
class St<T> { private stack: T[] = []; push(v: T) { this.stack.push(v); } len(): number { return this.stack.length; }
  pop(): T { if (this.len() !== 0) { return this.stack.pop() as T; } throw new Error('under'); } }
const s = new St<number>(); s.push(3); console.log(s.pop() + 1);`,
  'a value said to be of one of its types': `
type U = number | string; const us: U[] = [1, 'b']; const z: U = us[1]; console.log((z as string).length); const h = us[1] as string; console.log(h.length); const k = us.pop()! as string; console.log(k.length);`,
  'null or undefined, through an interface': `
interface Shelf<T> { first(): T | undefined | null }
class Books<T> implements Shelf<T> { constructor(private xs: T[]) {} first(): T | null { return this.xs.length > 0 ? this.xs[0] : null; } }
const s: Shelf<number> = new Books<number>([]); console.log(s.first(), new Books(['a']).first()); const t: Shelf<string> = new Books(['b']); console.log(t.first());
interface Row<T> { last(): T | undefined | null }
class Cells<T> implements Row<T> { constructor(private xs: T[]) {} last(): T | undefined { return this.xs.pop(); } }
const c: Row<number> = new Cells<number>([4]); console.log(c.last(), c.last());`,
};

const options: ts.CompilerOptions = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 };

describe.skipIf(!hasCompiler())('Methods that always give a value', () => {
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
