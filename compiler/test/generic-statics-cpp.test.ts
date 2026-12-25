/**
 * C++ has one class for each type a generic one is used with, and does not let a method reuse the name T
 */

import { describe, it, expect, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import ts from 'typescript';
import { CppHarness, hasCompiler, type Mode } from './helpers/cpp.js';

const CASES: Record<string, string> = {
  'that make one, and count them': `
class Box<T> { static made = 0; constructor(public v: T) {} static of<U>(u: U): Box<U> { Box.made++; return new Box<U>(u); } static empty(): Box<string> { return new Box('empty'); } static zip<A, B>(a: Box<A>, b: Box<B>): Box<[A, B]> { return Box.of<[A, B]>([a.v, b.v]); } static count(n = 1): number { return Box.made * n; } map<R>(f: (v: T) => R): Box<R> { return Box.of(f(this.v)); } get(): T { return this.v; } }
const b = Box.of('in'); console.log(b.get(), Box.of(4).v, Box.empty().v, Box.zip(b, Box.of(2)).v, Box.count(), Box.count(2), Box.made); console.log(b.map((s) => s.length).v);
class Result<T, E> { private constructor(readonly ok: boolean, private value: T | null, private error: E | null) {} static ok<T>(v: T): Result<T, string> { return new Result<T, string>(true, v, null); } static fail<T>(e: string): Result<T, string> { return new Result<T, string>(false, null, e); } unwrap(): T { if (this.value === null) throw new Error(String(this.error)); return this.value; } }
console.log(Result.ok(5).unwrap()); try { Result.fail<number>('nope').unwrap(); } catch (e) { console.log((e as Error).message); }
class Stack<T> { private items: T[] = []; static from<T>(xs: T[]): Stack<T> { const s = new Stack<T>(); for (const x of xs) s.push(x); return s; } push(x: T): this { this.items.push(x); return this; } get size(): number { return this.items.length; } static async later<T>(x: T): Promise<Stack<T>> { await Promise.resolve(); return Stack.from([x]); } static readonly MAX = 10; }
console.log(Stack.from([1, 2, 3]).push(4).size, Stack.MAX); Stack.later('z').then((s) => { console.log(s.size); });
function use(): number { return Stack.from(['a']).size + Box.of(true).get().toString().length; } console.log(use()); const mk = (n: number): Box<number> => Box.of(n); console.log(mk(3).v, [1, 2].map((n) => Box.of(n)).length);`,
  'with constraints, defaults and the same names': `
interface Named { name: string }
class Repo<T extends Named> { private static opened = 0; private all: T[] = []; static open<T extends Named>(first: T): Repo<T> { Repo.opened++; const r = new Repo<T>(); r.add(first); return r; } static total(): number { return Repo.opened; } add(x: T): void { this.all.push(x); } names(): string { return this.all.map((x) => x.name).join('+') + Repo.total(); } pick<T>(xs: T[]): T { return xs[0]; } }
const r = Repo.open({ name: 'a', n: 1 }); r.add({ name: 'b', n: 2 }); console.log(r.names(), Repo.total(), r.pick([7]), r.pick(['s']));
class Pair<A, B = A> { constructor(public a: A, public b: B) {} static twin<A>(a: A): Pair<A> { return new Pair<A>(a, a); } static swap<A, B>(p: Pair<A, B>): Pair<B, A> { return new Pair<B, A>(p.b, p.a); } swapped(): Pair<B, A> { return Pair.swap(this); } }
const p = Pair.twin(3); console.log(p.a + p.b, Pair.swap(new Pair(1, 'x')).a, new Pair('l', 2).swapped().b);
class Maybe2<T> { private constructor(private v: T | undefined) {} static some<T>(v: T): Maybe2<T> { return new Maybe2<T>(v); } static none<T>(): Maybe2<T> { return new Maybe2<T>(undefined); } or(d: T): T { return this.v ?? d; } then<U>(f: (v: T) => Maybe2<U>): Maybe2<U> { return this.v === undefined ? Maybe2.none<U>() : f(this.v); } }
console.log(Maybe2.some(4).or(1), Maybe2.none<number>().or(1), Maybe2.some(2).then((x) => Maybe2.some('v' + x)).or('-'));
class Base<T> { constructor(public v: T) {} static hello(): string { return 'hello'; } } class Sub extends Base<number> { static own(): string { return Base.hello() + '!' + Sub.hello(); } } console.log(Sub.own());`,
};

const options: ts.CompilerOptions = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 };

describe.skipIf(!hasCompiler())('Static methods of generic classes', () => {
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
