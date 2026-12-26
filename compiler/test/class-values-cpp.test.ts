/**
 * A class can be kept in a variable, an object or a list, given to a function, compared, named and used to make instances
 */

import { describe, it, expect, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import ts from 'typescript';
import { CppHarness, hasCompiler, type Mode } from './helpers/cpp.js';

const CASES: Record<string, string> = {
  'in objects and as arguments': `
{ class P { constructor(public x: number = 1) {} } const o = { P }; const p = new o.P(3); console.log(p.x); }
{ abstract class Shape { abstract area(): number; } class Sq extends Shape { constructor() { super(); } area(): number { return 4; } } class Ci extends Shape { area(): number { return 3; } } function make(C: new () => Shape): Shape { return new C(); } console.log(make(Sq).area(), make(Ci).area()); }`,
  'under another name, in lists and records': `
{ class A { constructor(public n: number) {} } class B { constructor(public n: number) {} } const C = A; console.log(new C(2).n); const D: typeof A = A; console.log(new D(3).n); }
{ class A { constructor(public n: number) {} } class B extends A { constructor(n: number) { super(n * 2); } } const all: (new (n: number) => A)[] = [A, B]; for (const K of all) console.log(new K(5).n); const reg: Record<string, new (n: number) => A> = { a: A, b: B }; console.log(new reg['b'](4).n); }`,
  'given to generic functions': `
function create<T>(C: new () => T): T { return new C(); } class A { v = 7; } console.log(create(A).v); type Ctor<T> = new (...args: number[]) => T; class Z { s: number; constructor(a: number, b: number) { this.s = a + b; } } const mk = <T>(C: Ctor<T>): T => new C(1, 2); console.log(mk(Z).s);`,
  'static members, names and instanceof': `
{ class A { static k = 5; static of(): A { return new A(); } n = 1; } const o = { A }; console.log(o.A.k, o.A.of().n, o.A.name); const C = A; console.log(C.k, C === A); class R { constructor(private T: new () => A) {} go(): number { return new this.T().n; } } console.log(new R(A).go()); const x: A = new A(); console.log(x instanceof C); }`,
  'with defaults and rest parameters': `
class A { constructor(public n: number = 3, readonly s?: string) {} } class R extends A { constructor(a: number, ...r: number[]) { super(a); this.n = a + r.length; } } class N extends A { constructor() { super(9); } }
const a: new () => A = A; console.log(new a().n, new a().s); const b: new (n: number) => A = A; console.log(new b(8).n); const c = A; console.log(new c().n, new c(1, 'x').s);
const d: new (a: number, b: number, c: number) => A = R; console.log(new d(1, 2, 3).n); const e: new (...n: number[]) => A = N; console.log(new e(1, 2).n);
const f: new (...n: number[]) => A = R; console.log(new f(1, 2, 3).n); const g = R; console.log(new g(1, 5, 5).n);`,
  'printed, compared and as keys': `
class A { v = 1; a = true; } class B extends A { v = 2; w = 3; } class C { v = 5; z = 'c'; }
console.log(A, B, [A, B], { A, k: C }, typeof A, A.name, B.name); const k = Math.abs(1) > 0 ? A : B; console.log(k.name, k === A, k !== B, new k().v);
const list = [A, C]; for (const K of list) console.log(K.name, new K().v); console.log([A, B].map(K => new K().v), [A, B].map(K => K.name).join());
const m = new Map<string, typeof A>([['a', A], ['b', B]]); const got = m.get('b'); if (got) console.log(new got().v, got.name); console.log(m.get('z') === undefined, m);
const names = new Map<new () => A, string>(); names.set(A, 'first'); names.set(B, 'second'); console.log(names.get(B), names.get(A), names.size); const s = new Set([A, B]); s.add(A); console.log(s.size, s.has(B));
let cur: typeof A | null = null; console.log(cur); cur = B; console.log(cur === B, new cur().v); console.log(\`\${typeof cur}\`);`,
  'tables of shapes and a registry': `
abstract class Shape { constructor(readonly name: string) {} abstract area(): number; } class Sq extends Shape { constructor(private s: number) { super('sq'); } area(): number { return this.s ** 2; } } class Ci extends Shape { constructor(private r: number) { super('ci'); } area(): number { return 3 * this.r; } }
interface Maker { new (n: number): Shape } const makers: Record<string, Maker> = { sq: Sq, ci: Ci }; for (const k of Object.keys(makers)) { const M = makers[k]; console.log(k, new M(2).area()); } console.log(new makers['ci'](5).name);
function is(x: Shape, K: abstract new (n: number) => Shape): boolean { return x instanceof K; } const q = new Sq(1); console.log(is(q, Sq), is(q, Ci)); const shapes: Shape[] = [new Sq(1), new Ci(2), new Sq(3)];
function only<T extends Shape>(xs: Shape[], K: new (n: number) => T): T[] { return xs.filter((x): x is T => x instanceof K); } console.log(only(shapes, Sq).length, only(shapes, Ci).map(c => c.area()));
class Registry { private made = new Map<string, Shape>(); constructor(private kinds: { [key: string]: Maker }) {} get(k: string): Shape { let s = this.made.get(k); if (!s) { const K = this.kinds[k]; s = new K(4); this.made.set(k, s); } return s; } } const reg = new Registry(makers); console.log(reg.get('sq').area(), reg.get('sq') === reg.get('sq'));`,
  'static members through a value': `
class Base { static made = 0; static create(): Base { Base.made++; return new Base(); } hi(): string { return 'base'; } } const T = Base; T.create(); T.create(); console.log(T.made, Base.made); T.made = 7; console.log(Base.made); class Solo { n = 4; static create(): Solo { return new this(); } } console.log(Solo.create().n);`,
  'classes of errors': `
class MyErr extends Error { constructor(m: string) { super('my ' + m); this.name = 'MyErr'; } } class Other extends MyErr { code = 4; } type Kind = new (m: string) => Error;
function raises(f: () => void, E: Kind): string { try { f(); } catch (e) { return \`\${e instanceof E}\`; } return \`nothing, not a \${E.name}\`; }
console.log(raises(() => { throw new RangeError('r'); }, RangeError), raises(() => { throw new MyErr('r'); }, RangeError), raises(() => {}, MyErr), raises(() => { throw new Other('o'); }, MyErr), raises(() => { throw new MyErr('o'); }, Other), raises(() => { throw new TypeError('o'); }, Error));
const kinds: Kind[] = [MyErr, RangeError]; for (const K of kinds) console.log(K.name, K === RangeError); console.log(kinds); const M: typeof MyErr = Other; const m = new M('z'); console.log(m.message, m instanceof Other, M);`,
  'one that makes another, and as unknown': `
{ class Base { hi(): string { return 'base'; } }
class Box<T> { constructor(public v: T) {} } const bs: new (n: number) => Box<number> = Box; console.log(new bs(3).v); const mk = (): typeof Base => Base; const M = mk(); console.log(new M().hi()); }
{ class Base { n = 1; } const u: unknown = Base; console.log(typeof u, u === Base, u); function f(x: unknown): string { return typeof x === 'function' ? 'class' : 'no'; } console.log(f(Base), f(new Base())); const C = Base; const t = [typeof C, \`\${C.name}!\`, String(C === Base)]; console.log(t.join()); }`,
  'pools and containers': `
class Node1 { next: Node1 | null = null; constructor(public v: number) {} } class Pool<T> { private free: T[] = []; constructor(private K: new () => T) {} take(): T { return this.free.pop() ?? new this.K(); } give(t: T): void { this.free.push(t); } } class Item { id = 1; } const p = new Pool(Item); const i1 = p.take(); i1.id = 5; p.give(i1); console.log(p.take().id, p.take().id);
class Container { private made = new Map<string, unknown>(); resolve<T>(K: new () => T): T { return new K(); } } const c = new Container(); console.log(c.resolve(Item).id, c.resolve(Item) instanceof Item); const later = async <T>(K: new () => T): Promise<T> => { await Promise.resolve(); return new K(); }; console.log((await later(Item)).id);
function chain(K: typeof Node1, n: number): Node1 { let h = new K(0); for (let i = 1; i < n; i++) { const x = new K(i); x.next = h; h = x; } return h; } console.log(chain(Node1, 4).next?.v); function local(): number { class L { q = 6; } const K = L; return new K().q; } console.log(local()); const f = <T>(K: new () => T, n: number): T[] => Array.from({ length: n }, () => new K()); console.log(f(Item, 3).length);
class Dep { static readonly key = "dep"; static of(): number { return 1; } } class Has { static deps = [Dep]; kinds: (typeof Dep)[] = [Dep]; opt?: typeof Dep; } console.log(Has.deps[0].key, new Has().kinds.length, new Has().opt === undefined, new Has().kinds.length);`,
  'plugins and an event bus': `
interface Plugin { readonly id: string; run(x: number): number; } class Twice implements Plugin { readonly id = 'twice'; run(x: number): number { return x * 2; } } class Add implements Plugin { readonly id = 'add'; constructor(private by = 10) {} run(x: number): number { return x + this.by; } }
type PluginClass = new () => Plugin; const plugins: PluginClass[] = [Twice, Add]; console.log(plugins.map(P => new P()).map(p => \`\${p.id}:\${p.run(4)}\`).join(' ')); const byName = new Map(plugins.map((P): [string, PluginClass] => [P.name, P])); console.log([...byName.keys()], byName.has('Add'));
class Ev { constructor(readonly at: number) {} } class Click extends Ev { x = 1; } class Key extends Ev { constructor(at: number, readonly code: string) { super(at); } } type EvClass<T extends Ev> = abstract new (...args: never[]) => T;
class Bus { private hs: { K: new (at: number, code: string) => Ev; f: (e: Ev) => void }[] = []; on(K: new (at: number, code: string) => Ev, f: (e: Ev) => void): void { this.hs.push({ K, f }); } emit(e: Ev): void { for (const h of this.hs) if (e instanceof h.K) h.f(e); } } const bus = new Bus(); bus.on(Click, e => console.log('click', e.at)); bus.on(Key, e => console.log('key', e.at)); bus.on(Ev, e => console.log('any', e.at)); bus.emit(new Click(1)); bus.emit(new Key(2, 'a'));
function make(kind: string): Ev { const table: Record<string, new (at: number) => Ev> = { click: Click, ev: Ev }; const K = table[kind] ?? Ev; return new K(3); } console.log(make('click') instanceof Click, make('zz') instanceof Click); class Tree { kids: Tree[] = []; add(): Tree { const T = Tree; const t = new T(); this.kids.push(t); return t; } } console.log(new Tree().add().kids.length);`,
  'in tuples, closures and generators': `
class Animal { static count = 0; name: string; constructor(name: string) { this.name = name; Animal.count++; } speak(): string { return this.name; } } class Dog extends Animal { speak(): string { return super.speak() + '!'; } }
function build(K: typeof Animal, ...names: string[]): Animal[] { return names.map(n => new K(n)); } console.log(build(Dog, 'a', 'b').map(d => d.speak()), Animal.count, build(Animal, 'c')[0].speak()); const cls = { Animal, Dog, nested: { Dog } }; console.log(new cls.nested.Dog('n').speak(), cls.Animal.count, Object.keys(cls).length); const pair: [typeof Animal, string] = [Dog, 'p']; const [K, n] = pair; console.log(new K(n).speak());
const lazy = (): typeof Animal => Dog; console.log(new (lazy())('l').speak()); let which: typeof Animal = Animal; const swap = (): void => { which = Dog; }; swap(); console.log(new which('w').speak(), which === Dog, which !== Animal); const isDog = (a: Animal): boolean => a instanceof Dog; console.log(isDog(new which('q')), (which as unknown) === Dog); const opt = (K?: typeof Animal): string => K ? new K('o').speak() : 'none'; console.log(opt(), opt(Dog)); const k2 = K ?? Animal; console.log(k2.name); async function later(K: typeof Animal): Promise<string> { await Promise.resolve(); const a = new K('z'); return a.speak(); } console.log(await later(Dog)); function* each(...Ks: (typeof Animal)[]): Generator<Animal> { for (const K of Ks) yield new K('g'); } for (const a of each(Animal, Dog)) console.log(a.speak());
class Stack<T> { items: T[] = []; push(x: T): this { this.items.push(x); return this; } } const NS: new () => Stack<number> = Stack; console.log(new NS().push(1).push(2).items.length); enum E { A } console.log(E.A); class Mgr { constructor(private readonly deps: { store: new () => Stack<string> }) {} go(): number { return new this.deps.store().push('x').items.length; } } console.log(new Mgr({ store: Stack }).go());`,
  'one of two classes': `
class A { v = 1; } class B { w = 1; } const xs = [new A(), new B()]; const r = xs.find(x => x instanceof A); console.log(r); const f = (C: typeof A | typeof B): string => C.name; console.log(f(B)); const C: typeof A | typeof B = B; console.log(new C() instanceof B);`,
};

const options: ts.CompilerOptions = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 };

describe.skipIf(!hasCompiler())('Classes used as values', () => {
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
