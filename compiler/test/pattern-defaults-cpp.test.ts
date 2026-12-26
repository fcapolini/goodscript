/**
 * `function f({ a = 1 }: Options = {})`, and the arguments left out of a call of an object's method
 */

import { describe, it, expect, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import ts from 'typescript';
import { CppHarness, hasCompiler, type Mode } from './helpers/cpp.js';

const CASES: Record<string, string> = {
  'functions': `
function f({ a = 1, b = 'x' }: { a?: number; b?: string } = {}): string { return a + b; } console.log(f(), f({ a: 5 }), f({ b: 'q', a: 2 }));`,
  'constructors, methods, arrows and patterns in patterns': `
class Base { constructor(public name: string) {} }
class A extends Base {
  n: number;
  constructor(fen = 'start', { skip = false, by = 2 } = {}) { super(fen); this.n = skip ? 1 : 0; }
  clear({ keep = false } = {}): string { return \`\${this.name} \${keep}\`; }
  static make({ n = 1, xs = [1, 2] }: { n?: number; xs?: number[] } = {}): number { return n + xs.length; }
}
const a = new A(); console.log(a.n, a.name, a.clear(), a.clear({ keep: true }), a.clear({}));
const b = new A('q', { skip: true }); console.log(b.n, b.name, A.make(), A.make({ n: 5, xs: [] }));
const area = ({ w = 2, h = 3 }: { w?: number; h?: number } = {}): number => w * h;
console.log(area(), area({ w: 5 }), area({ w: 1, h: 1 }));
const say = ({ who = 'you' } = {}) => console.log('hi ' + who);
say(); say({ who: 'me' });
function step({ n = 1 }: { n?: number } = {}): number { n++; n += 2; return n; }
console.log(step(), step({ n: 10 }));
type Opts = { deep?: { x?: number }; tag?: string };
function deep({ deep: { x = 7 } = {}, tag }: Opts = {}): string { return \`\${x} \${tag}\`; }
console.log(deep(), deep({ deep: { x: 1 }, tag: 't' }), deep({ deep: {} }));
function pair([a, b]: [number, number] = [1, 2], { sep = '-' } = {}): string { return a + sep + b; }
console.log(pair(), pair([3, 4]), pair([3, 4], { sep: '+' }), pair(undefined, { sep: '/' }));
const nest = ({ a = 1 } = {}) => ({ b = 2 } = {}) => a + b;
console.log(nest()(), nest({ a: 5 })({ b: 5 }));`,
  'async functions, generators, generic functions and callbacks': `
interface Point { x: number; y: number }
interface Opts { from?: Point; label?: string; done?: (s: string) => void; list?: string[] }
function show({ from = { x: 1, y: 1 }, label = 'p', done, list = [] }: Opts = {}): string {
  const s = \`\${label}(\${from.x},\${from.y}) \${list.join('+')}\`;
  if (done) done(s);
  return s;
}
console.log(show()); console.log(show({ from: { x: 5, y: 6 }, list: ['a', 'b'] }));
show({ done: s => console.log('done ' + s) });
async function wait({ ms = 1, v = 'v' }: { ms?: number; v?: string } = {}): Promise<string> { await new Promise<void>(r => setTimeout(r, ms)); return v + ms; }
function* count({ from = 0, to = 3 }: { from?: number; to?: number } = {}): Generator<number> { for (let i = from; i < to; i++) yield i; }
async function main(): Promise<void> { console.log(await wait(), await wait({ v: 'w' })); console.log([...count()], [...count({ to: 5, from: 3 })]); }
main();
function rest({ a, b = 2 }: { a: number; b?: number } = { a: 9 }, ...more: number[]): number { return a + b + more.length; }
console.log(rest(), rest({ a: 1 }), rest({ a: 1, b: 1 }, 1, 2));
const table = { run({ n = 3 }: { n?: number } = {}): number { return n * 2; } };
console.log(table.run(), table.run({ n: 1 }));
type F = (o?: { a?: number }) => number;
const f: F = ({ a = 4 } = {}) => a + 1;
console.log(f(), f({ a: 1 }));
function gen<T>(x: T, { times = 2 }: { times?: number } = {}): T[] { const out: T[] = []; for (let i = 0; i < times; i++) out.push(x); return out; }
console.log(gen('a'), gen(1, { times: 1 }));`,
  'methods of an object called with fewer arguments': `
const table = { run(n?: number): number { return (n ?? 3) * 2; } };
console.log(table.run(), table.run(1));`,
  'defaults of the methods of an object': `
const table = { run(n: number = 3): number { return n * 2; }, go: (n = 4) => n + 1 };
console.log(table.run(), table.run(1), table.go(), table.go(1));`,
  'methods of a declared type': `
{ type T = { run: (n?: number) => number };
const table: T = { run(n?: number): number { return (n ?? 3) * 2; } };
console.log(table.run(), table.run(1));
interface I { run(n?: number): number }
const i: I = { run: (n = 5) => n };
console.log(i.run(), i.run(1));
const f = (n?: number): number => n ?? 1;
const g: (n?: number) => number = f;
console.log(f(), g()); }
{ class Q { constructor(public v: number) {} }
interface Op { label: string; at(q: Q, by?: number, name?: string): string; make(q?: Q): Q }
const op: Op = { label: 'l', at(q, by = 2, name) { return \`\${q.v * by} \${name}\`; }, make(q) { return q ?? new Q(9); } };
console.log(op.at(new Q(1)), op.at(new Q(1), 5), op.at(new Q(1), 5, 'n'), op.make().v, op.make(new Q(3)).v);
function use(o: { f(x?: string): string }): string { return o.f() + o.f('a'); }
console.log(use({ f(x) { return x ?? '-'; } }), use({ f: (x = '+') => x }));
const maybe: Op | undefined = op.label === 'l' ? op : undefined;
console.log(maybe?.make().v, maybe?.at(new Q(4)));
const counter = { n: 0, add(by = 1) { this.n += by; return this.n; } };
console.log(counter.add(), counter.add(5), counter.add()); }`,
};

const options: ts.CompilerOptions = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 };

describe.skipIf(!hasCompiler())('Parameters that are patterns with a default value', () => {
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
