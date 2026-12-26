/**
 * A program's names mean its own functions, classes and variables, whatever C, C++ and the
 * runtime call by the same name
 */

import { describe, it, expect, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { CppHarness, hasCompiler, type Mode } from './helpers/cpp.js';

const CASES: Record<string, string> = {
  "functions of C's": `
function log(x: string): void { console.log('mine', x); }
function floor(x: number): number { return x + 100; }
function round(x: number): number { return x + 200; }
function read(a: string): string { return 'read ' + a; }
function write(a: number, b: number): number { return a * b; }
function index(a: string, b: string): number { return a.indexOf(b); }
function abs(x: number): number { return x < 0 ? -x : x; }
function exit(n: number): number { return n + 1; }
function time(n: number): number { return n * 2; }
function select<T>(xs: T[], n: number): T { return xs[n]; }
function pow<T>(x: T): T[] { return [x, x]; }
function remove(xs: number[], n: number): number[] { return xs.filter(x => x !== n); }
log('a');
console.log(floor(1.5), round(2.5), read('x'), write(3, 4), index('hello', 'l'));
console.log(abs(-3), exit(1), time(4), select([1, 2], 1), pow('q'), remove([1, 2, 3], 2));
console.log([1.5, 2.5].map(floor), [1, 2].map(x => round(x)));`,
  "functions of C's, generic and plain": `
function log<T>(x: T): void { console.log('log', x); }
log(1); log('s');
async function connect(host: string): Promise<string> { await null; return 'to ' + host; }
async function* listen(n: number): AsyncGenerator<number> { for (let i = 0; i < n; i++) yield i; }
function* accept(n: number): Generator<number> { yield n; yield n + 1; }
function time(): number { return 5; }
const send = async (x: string) => (await connect(x)).toUpperCase();
console.log(await connect('h'), await send('k'));
for await (const x of listen(2)) console.log(x);
for (const x of accept(4)) console.log(x);
const { stdin, errno } = { stdin: 'a', errno: 4 };
const [EOF, SEEK_SET] = [1, 2];
console.log(stdin, errno, EOF, SEEK_SET);
setTimeout(() => console.log('later', time()), 1);
await new Promise<void>(r => setTimeout(r, 5));
label: for (const y0 of [1, 2]) { for (const j1 of [3, 4]) { if (j1 === 4) continue label; console.log(y0, j1); } }`,
  "classes, interfaces and functions of C's": `
function sin<T>(x: T): T { console.log('mine', x); return x; }
function y0(x: number): number { return x + 1; }
class div { constructor(public a: number) {} half(): number { return this.a / 2; } }
class stat { n = 3; }
interface tm { hour: number }
type clock = { t: number };
const signal = (n: number): number => n + 7;
function kill(d: div): number { return d.a; }
async function sleep(n: number): Promise<number> { return n + 1; }
function link(t: tm, c: clock): number { return t.hour + c.t; }
sin(1);
const d = new div(5);
console.log(d.half(), new stat().n, y0(2), signal(1), kill(d), link({ hour: 3 }, { t: 4 }));
console.log(await sleep(4));
for (const x of [1, 2]) { const f = (k: number): number => y0(k) + x; console.log(f(1)); }`,
  'own assert': `
function assert(ok: boolean, message: string): void { if (!ok) throw new Error('assert: ' + message); }
assert(true, 'fine');
try { assert(false, 'bad'); } catch (e) { console.log((e as Error).message); }`,
  'macros that are functions': `
function minor(x: number): number { return x + 1; }
function major(x: number): number { return x + 2; }
console.log(minor(1), major(1));`,
  'variables, fields and methods named as macros': `
const stdin = 'in', stdout = 'out', errno = 3, EOF = -1, NULL = 'n';
const o = { stdin: 1, errno: 2 };
class P { stdout = 4; errno(): number { return this.stdout; } }
console.log(stdin, stdout, errno, EOF, NULL, o.stdin + o.errno, new P().errno(), o);`,
  'constants named as macros': `
const NAN = 1, INFINITY = 2, M_PI = 3, INT_MAX = 4, RAND_MAX = 5, BUFSIZ = 6, SIGINT = 7, ENOENT = 8, TRUE = 9, FALSE = 10, BIG_ENDIAN = 11, CHAR_BIT = 12, UINT32_MAX = 13, DOMAIN = 14, HUGE = 15;
console.log(NAN + INFINITY + M_PI + INT_MAX + RAND_MAX + BUFSIZ + SIGINT + ENOENT + TRUE + FALSE + BIG_ENDIAN + CHAR_BIT + UINT32_MAX + DOMAIN + HUGE);
enum Color { NULL, EOF, RED }
console.log(Color.EOF, Color.RED);`,
  'the namespaces of the generated code': `
function gs(x: number): number { return x + 1; }
function goodscript(x: number): number { return x + 2; }
function main(): void { console.log('main', gs(1), goodscript(1)); }
main();
console.log(gs(3), [3].map(goodscript));`,
  'classes named as those namespaces': `
class gs { a = 1; }
class goodscript { b = 2; }
class main { c = 3; }
function std(): number { return 4; }
console.log(new gs().a, new goodscript().b, new main().c, std());`,
  'what main() is given': `
function f(assert: number, index: number, minor: number): number { const log = assert + index; return log * minor; }
function argc(): number { return 1; }
const argv = [1, 2];
console.log(f(1, 2, 3), argc(), argv);
let count = 0;
function bump(): void { count++; }
bump(); bump();
console.log(count);`,
  'functions of the C++ library': `
function isnan(x: number): boolean { return x !== x; }
function signbit(x: number): number { return x < 0 ? 1 : 0; }
function putc(c: string): string { return c + c; }
function getc(): string { return 'c'; }
function va_start(n: number): number { return n; }
function offsetof(a: number): number { return a; }
function min(a: number, b: number): number { return a < b ? a : b; }
function swap<T>(a: T, b: T): T[] { return [b, a]; }
function move(s: string): string { return s; }
function size(xs: number[]): number { return xs.length; }
function begin(xs: number[]): number { return xs[0]; }
function get(m: Map<string, number>, k: string): number { return m.get(k) ?? 0; }
function data(xs: string[]): string { return xs.join('-'); }
function to_string(x: number): string { return 'n' + x; }
function print(x: string): void { console.log('p', x); }
const xs = [3, 4], names = ['a', 'b'];
console.log(isnan(1), signbit(-1), putc('a'), getc(), va_start(1), offsetof(2), min(1, 2), swap(1, 2), swap('a', 'b'));
console.log(move('m'), size(xs), begin(xs), get(new Map([['a', 1]]), 'a'), data(names), to_string(3));
print('x');`,
  'generic classes and an enum': `
class div<T> { constructor(public a: T) {} static make(n: number): div<number> { return new div(n); } }
class vector<T> { items: T[] = []; add(x: T): this { this.items.push(x); return this; } }
interface stat<T> { value: T; next: stat<T> | null }
class string2 extends vector<string> {}
class EOF extends Error { constructor() { super('eof'); this.name = 'EOF'; } }
class NULL { static readonly EOF = 3; static make(): NULL { return new NULL(); } }
const s: stat<number> = { value: 1, next: null };
console.log(new div('a').a, div.make(3), new vector<number>().add(1), s, new string2().add('q').items);
try { throw new EOF(); } catch (e) { if (e instanceof EOF) console.log(e.name, e.message); }
console.log(NULL.EOF, NULL.make());
enum index { a, b }
console.log(index.b, index[0]);`,
  'properties and parameters named as macros': `
type Opt = { stdout: string; EOF?: number; NULL: number | null };
const o: Opt = { stdout: 'x', EOF: 1, NULL: null };
o.EOF = 4;
const { stdout, ...rest } = o;
function show({ stdout: out, NULL = 2 }: { stdout: string; NULL?: number }): string { return out + NULL; }
console.log(o, stdout, rest, JSON.stringify(o), show({ stdout: 'q' }), Object.keys(o));
for (const [errno, stderr] of Object.entries({ a: 1 })) console.log(errno, stderr);
const f = (errno: number, ...stdin: number[]) => errno + stdin.length;
console.log(f(1, 2, 3), [3, 1, 2].sort((minor, major) => minor - major));
try { throw new Error('x'); } catch (errno) { console.log((errno as Error).message); }`,
  'classes named as containers of C++': `
class list<T> { head: node<T> | null = null; push(v: T): void { this.head = new node(v, this.head); } }
class node<T> { constructor(public v: T, public next: node<T> | null) {} }
class map { n = 1; twin(): map { return new map(); } }
class set extends map { all: map[] = [this.twin()]; }
interface pair { a: list<string>; }
class gs { static of(xs: gs[]): number { return xs.length; } me(): gs | null { return this; } }
const l = new list<string>(); l.push('x'); l.push('y');
const p: pair = { a: l };
console.log(p.a.head!.v, p.a.head!.next!.v, new set().all.length, gs.of([new gs()]), new gs().me() instanceof gs);
const m = new Map<string, gs>([['k', new gs()]]);
console.log(m.size, m.get('k') !== undefined);`,
  'names in capitals': `
const MAX = 3; const _PRIVATE = 4;
enum Level { LOW = 1, HIGH = 2, ERROR = 3 }
class Config { static readonly MAX_SIZE = 10; MIN = 1; SIZE(): number { return this.MIN + Config.MAX_SIZE; } }
function* stat(): Generator<number> { yield MAX; yield _PRIVATE; }
console.log(MAX, _PRIVATE, Level.ERROR, Level[2], new Config().SIZE(), [...stat()], Math.PI, Math.SQRT2, Number.MAX_VALUE, Number.EPSILON, new Config());`,
  "generic functions named as the runtime's": `
function typeOf<T>(x: T): string { return typeof x; }
function truthy<T>(x: T): boolean { return !!x; }
async function settled<T>(p: Promise<T>): Promise<T> { return await p; }
function split<T>(xs: T[], n: number): T[][] { return [xs.slice(0, n), xs.slice(n)]; }
const keep = <T>(x: T): T => x;
class Q { constructor(public n: number) {} }
function outer(): string { function throwing<T>(x: T): string { return typeOf(x) + '!'; } return throwing('a') + throwing([1]); }
console.log(typeOf('a'), typeOf(1), typeOf([1]), truthy(''), truthy(new Q(1)), await settled(Promise.resolve('p')));
console.log(split(['a', 'b', 'c'], 1), keep('k'), keep([1]), outer(), ['a', ''].map(truthy), [new Q(2)].map(typeOf));`,
};

/** What the runtime calls or declares as a function, and TypeScript lets a program declare */
function runtimeNames(): string[] {
  const runtime = path.join(__dirname, '../runtime/cpp');
  const code = readdirSync(runtime, { recursive: true, encoding: 'utf8' }).filter(f => f.endsWith('.hpp'))
    .map(f => readFileSync(path.join(runtime, f), 'utf8').replace(/\/\/.*|\/\*[^]*?\*\//g, '')).join('\n');
  const isFree = (name: string) => {
    const { diagnostics } = ts.transpileModule(`function ${name}() {}\nexport {};`, { reportDiagnostics: true });
    return !diagnostics?.length && !(name in globalThis) && !/^gs_|^(await|arguments|eval)$/.test(name);
  };
  return [...new Set(code.match(/\b[a-z][A-Za-z0-9_]*(?=\()/g))].filter(isFree);
}

const options: ts.CompilerOptions = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 };

describe.skipIf(!hasCompiler())("Names that are C's as well", () => {
  const cpp = new CppHarness();
  afterAll(() => cpp.dispose());

  for (const mode of ['gc', 'ownership'] as Mode[]) {
    it.each(Object.entries(CASES))(`%s (${mode})`, (_, code) => {
      const source = `${code}\nexport {};\n`;
      const js = ts.transpileModule(source, { compilerOptions: options }).outputText;
      const node = execFileSync('node', ['--input-type=module', '-e', js]).toString().trim().split('\n');
      expect(cpp.run(source, mode)).toEqual(node);
    }, 60000);

    it(`functions named as any of the runtime's (${mode})`, () => {
      const names = runtimeNames();
      expect(names).toContain('typeOf');
      const given = ["'a'", '[1, 2]', 'ages'];
      const source = [
        // (generic, so that C++ could take one of the runtime's templates for it)
        ...names.map((name, i) => `function ${name}<T>(x: T): number { return ${i}; }`),
        "const ages = new Map<string, number>([['a', 1]]);",
        'let total = 0;',
        ...names.flatMap(name => given.map(x => `total += ${name}(${x});`)),
        'console.log(total);\nexport {};',
      ].join('\n');
      expect(cpp.run(source, mode)).toEqual([String(given.length * names.length * (names.length - 1) / 2)]);
    }, 60000);
  }
});
