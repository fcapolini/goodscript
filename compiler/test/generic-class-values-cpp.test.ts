/**
 * `function test(Queue: new <T>() => Queue<T>)` makes a `new Queue<number>()` and a `new Queue<string>()`
 */

import { describe, it, expect, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import ts from 'typescript';
import { CppHarness, hasCompiler, type Mode } from './helpers/cpp.js';

const CASES: Record<string, string> = {
  'through an interface': `
interface Queue<T> { put(x: T): void; take(): T | undefined; size(): number }
class ArrayQueue<T> implements Queue<T> {
  private xs: T[] = [];
  put(x: T): void { this.xs.push(x); }
  take(): T | undefined { return this.xs.shift(); }
  size(): number { return this.xs.length; }
}
class Stack<T> implements Queue<T> {
  private xs: T[] = [];
  put(x: T): void { this.xs.push(x); }
  take(): T | undefined { return this.xs.pop(); }
  size(): number { return this.xs.length; }
}
type QueueConstructor = new <T>() => Queue<T>;
function test(name: string, Queue: QueueConstructor): void {
  const q = new Queue<number>(); q.put(1); q.put(2);
  console.log(name, q.take(), q.size());
  let s: Queue<string> = new Queue<string>(); s.put('a'); s.put('b'); console.log(s.take(), s.size());
  const again = () => { s = new Queue<string>(); s.put('z'); const n = new Queue<boolean>(); n.put(true); return n; };
  console.log(again().size(), s.take());
}
test('queue', ArrayQueue); test('stack', Stack);
function both(Q: QueueConstructor): void { test('again', Q); }
both(Stack);`,
  'constructors with parameters, and several type parameters': `
class Box<T> { items: T[] = []; constructor(public first: T, public cap: number = 4) { this.items.push(first); } show(): string { return \`\${this.first} \${this.cap} \${this.items.length}\`; } }
class Big<T> extends Box<T> { constructor(first: T) { super(first, 100); } }
type Maker = new <T>(first: T, cap?: number) => Box<T>;
function run(B: Maker): string { const a = new B(1); const b = new B('x', 7); return a.show() + ' ' + b.show() + ' ' + a.first.toFixed(1) + b.first.toUpperCase(); }
console.log(run(Box), run(Big));
function direct(B: typeof Box): Box<string> { return new B<string>('d', 1); }
console.log(direct(Box).show());
class Pair<A, B> { constructor(public a: A, public b: B) {} }
function pairs(P: new <A, B>(a: A, b: B) => Pair<A, B>): void { const p = new P(1, 'one'); const q = new P('k', [1, 2]); console.log(p.a + 1, p.b, q.a, q.b.length); console.log(p); }
pairs(Pair);
function mapped<U>(x: U, P: new <A, B>(a: A, b: B) => Pair<A, B>): Pair<U, U> { return new P(x, x); }
console.log(mapped(3, Pair).a, mapped('s', Pair).b);`,
  'in closures, async functions and generators': `
class Box<T> { constructor(public v: T) {} get(): T { return this.v; } }
class Loud<T> extends Box<T> { get(): T { console.log('get'); return this.v; } }
type M = new <T>(v: T) => Box<T>;
class Point { constructor(public x: number, public y: number) {} }
function run(B: M): void {
  const p = new B(new Point(1, 2)); console.log(p.get().x + p.get().y);
  const arr = new B([1, 2, 3]); arr.v.push(4); console.log(arr.get().length, arr);
  const boxes = [1, 2, 3].map(n => new B(n)); console.log(boxes.map(b => b.v * 2));
  const byName = new Map<string, Box<number>>(); byName.set('a', new B(5)); console.log(byName.get('a')!.v);
  const nest = new B(new B('deep')); console.log(nest.v.v);
  const maybe: Box<number> | undefined = boxes.length > 2 ? new B(1) : undefined; console.log(maybe?.v);
}
run(Box); run(Loud);
async function later(B: M): Promise<number> { const b = new B(1); await Promise.resolve(); const c = new B(2); return b.v + c.v; }
later(Box).then(n => console.log(n));
function* each(B: M): Generator<Box<number>> { for (let i = 0; i < 2; i++) yield new B(i); }
for (const b of each(Loud)) console.log(b.v);
function dup(B: M, n = 2, ...more: number[]): number { let sum = 0; for (let i = 0; i < n; i++) sum += new B(i).v; return sum + more.length; }
console.log(dup(Box), dup(Box, 4), dup(Loud, 4, 1, 1));`,
};

const options: ts.CompilerOptions = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 };

describe.skipIf(!hasCompiler())('Generic classes given to a function', () => {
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
