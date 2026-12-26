/**
 * Classes and interfaces in functions and blocks may have the name of another, as each has its own scope
 */

import { describe, it, expect, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import ts from 'typescript';
import { CppHarness, hasCompiler, type Mode } from './helpers/cpp.js';

const CASES: Record<string, string> = {
  'in blocks and functions': `
class P { constructor(public x: number) {} show(): string { return 'top ' + this.x; } }
{ class P { constructor(public name: string) {} show(): string { return 'block ' + this.name; } } console.log(new P('a').show()); const ps: P[] = [new P('b')]; console.log(ps.map((p) => p.show())); }
console.log(new P(1).show());
function f(): string { class P { v = [1, 2]; static make(): P { return new P(); } sum(): number { return this.v.length; } } const p = P.make(); return 'fn ' + p.sum() + (p instanceof P); } console.log(f());
function g(): string { class P { v = 'g'; } const p: P = new P(); return p.v; } console.log(g(), new P(2).show());`,
  'beside enums, interfaces and type aliases': `
function a(): string { enum K { A = 'a' } return K.A; } function b(): number { class K { n = 1; } return new K().n; } function c(): string { interface K { s: string } const k: K = { s: 'if' }; return k.s; } function d(): string { type K = 'x' | 'y'; const k: K = 'y'; return k; }
{ class K { m = 'block'; } console.log(new K().m); } console.log(a(), b(), c(), d());
function one(): string { interface Opt { a: number } type Id = string; const o: Opt = { a: 1 }; const i: Id = 'x'; return i + o.a; }
function two(): string { interface Opt { b: string; c?: number } type Id = number; const o: Opt = { b: 'q' }; const i: Id = 4; return o.b + i + (o.c ?? 'none'); }
console.log(one(), two());
interface Opt { z: boolean } const top: Opt = { z: true }; console.log(top.z);`,
  'derived, generic and errors': `
class Base { hi(): string { return 'base'; } }
class Child extends Base { hi(): string { return 'child ' + super.hi(); } }
function local(): string[] { class Base { hi(): string { return 'inner base'; } } class Child extends Base { more = 1; hi(): string { return 'inner child ' + super.hi(); } } const all: Base[] = [new Base(), new Child()]; return all.map((b) => b.hi() + (b instanceof Child)); }
console.log(local(), new Child().hi()); class Box<T> { constructor(public v: T) {} } { class Box<T> { constructor(public w: T[]) {} n(): number { return this.w.length; } } console.log(new Box<number>([1, 2]).n(), new Box(['a']).w); } console.log(new Box('v').v, new Box(3).v);
{ class MyErr extends Error { constructor(m: string) { super(m); this.name = 'MyErr'; } } try { throw new MyErr('x'); } catch (e) { console.log(e instanceof MyErr, (e as Error).name); } } { class MyErr extends Error { code = 7; } try { throw new MyErr('y'); } catch (e) { if (e instanceof MyErr) console.log(e.code, e.message); } }`,
  'in branches, loops, arrows and methods': `
{ class Q { a = 1; } console.log(new Q()); } { class Q { b = 'two'; } console.log(new Q(), new Q().constructor.name); }
for (const n of [1, 2]) { class R { v = 3; } console.log(new R().v + n); }
if (true) { class S1 { a = 1; } console.log(new S1().a); } function s(k: number): number { switch (k) { case 1: { class S1 { b = 2; } return new S1().b; } default: { class S1 { c = 3; } return new S1().c; } } } console.log(s(1), s(2)); const h = () => { class S1 { d = 4; } return new S1().d; }; console.log(h()); class Outer { m(): number { class S1 { e = 5; } return new S1().e; } } console.log(new Outer().m());`,
  'that implement interfaces of one name': `
interface Shape { area(): number }
function one(): Shape { class Sq implements Shape { constructor(private s: number) {} area(): number { return this.s * this.s; } } return new Sq(2); }
function two(): Shape { class Sq implements Shape { constructor(private s: number) {} area(): number { return this.s + 100; } } return new Sq(2); }
console.log(one().area(), two().area(), one(), two());
{ interface Shape { sides(): number } class Tri implements Shape { sides(): number { return 3; } } const t: Shape = new Tri(); console.log(t.sides()); }
{ interface Shape { kind(): string } class Tri implements Shape { kind(): string { return 'tri'; } } const t: Shape = new Tri(); console.log(t.kind()); }`,
  'that refer to themselves, and labels': `
{ try { class T { static count = 0; static next(): number { return ++T.count; } } console.log(T.next(), T.next()); } finally { class T { static count = 10; static next(): number { return ++T.count; } } console.log(T.next(), T.next()); }
{ class Node1 { next: Node1 | null = null; constructor(public v: number) {} } const n = new Node1(1); n.next = new Node1(2); console.log(n.next.v); } { class Node1 { kids: Node1[] = []; constructor(public v: string) {} add(k: Node1): this { this.kids.push(k); return this; } } console.log(new Node1('r').add(new Node1('k')).kids[0].v); }
{ const m = new Map<string, Item>(); class Item { q = 1; } m.set('a', new Item()); console.log(m.get('a')?.q); } { class Item { r = 2; } const s = new Set<Item>([new Item()]); console.log([...s][0].r); const f = (i: Item): number => i.r; console.log(f(new Item())); } }
{ { class Map1 { a = 1; } const x: Map1 | undefined = new Map1(); console.log(x?.a, typeof x); } { class Map1 { b = 1; } const kept: object = new Map1(); console.log(kept instanceof Map1); } { abstract class An { abstract say(): string; } class Dog extends An { say(): string { return 'woof'; } } const l: An[] = [new Dog()]; console.log(l[0].say()); } { abstract class An { abstract n(): number; twice(): number { return this.n() * 2; } } class Dog extends An { n(): number { return 4; } } console.log(new Dog().twice()); }
label: { class Lb { x = 1; } console.log(new Lb().x); break label; } if (Math.abs(1) > 0) { class Lb { y = 2; } console.log(new Lb().y); } else { class Lb { z = 3; } console.log(new Lb().z); } const mk = () => { class Lb { q = 'arrow'; } return new Lb(); }; console.log(mk().q, mk()); }`,
  'in a namespace': `
namespace N { export class P { n = 'ns'; } export function f(): string { class P { l = 'local'; } return new P().l; } } { class P { k = 'blk'; } console.log(new P().k, new N.P().n, N.f()); }`,
};

const options: ts.CompilerOptions = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 };

describe.skipIf(!hasCompiler())('Classes that share a name', () => {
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
