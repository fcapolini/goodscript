/**
 * What a readonly field refers to can change: only the field itself cannot
 */

import { describe, it, expect, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import ts from 'typescript';
import { CppHarness, hasCompiler, type Mode } from './helpers/cpp.js';

const CASES: Record<string, string> = {
  'methods called on what a readonly field holds': `
class Job { count = 0; constructor(readonly n: number, readonly next?: Job) {} twice(): number { this.count++; return this.n * 2; } }
for (const j of [new Job(1), new Job(2, new Job(3))]) console.log(j.twice(), j.next?.twice(), j.next?.count);
const j = new Job(4, new Job(5, new Job(6)));
console.log(j.next?.next?.twice(), j.next!.twice());
if (j.next) { j.next.twice(); j.next.count = 10; console.log(j.next.count); }
let at: Job | undefined = j; let sum = 0; while (at) { sum += at.twice(); at = at.next; } console.log(sum);
const last = j.next?.next; if (last) { last.count += 5; console.log(last.count); }`,
  'fields that may be null, inherited and static ones': `
interface Shape { area(): number; grow(by: number): void; }
class Sq implements Shape { constructor(private side: number) {} area(): number { return this.side ** 2; } grow(by: number): void { this.side += by; } }
class Log { lines: string[] = []; add(s: string): this { this.lines.push(s); return this; } }
class Base { protected readonly log: Log | null = new Log(); readonly parent: Base | null = null; note(s: string): void { this.log?.add(s); } size(): number { return this.log?.lines.length ?? -1; } }
class Holder extends Base {
  readonly shape: Shape | null; readonly maybe?: Shape; static readonly shared: Log | null = new Log();
  constructor(shape: Shape | null, readonly owner: Base | null) { super(); this.shape = shape; if (shape) this.maybe = shape; }
  grow(): number { this.shape?.grow(1); this.maybe?.grow(1); this.owner?.note('grown'); Holder.shared?.add('g'); return this.shape?.area() ?? 0; }
}
const b = new Base(); const h = new Holder(new Sq(2), b); console.log(h.grow(), h.maybe?.area(), h.owner?.size(), Holder.shared?.lines.length);
const e = new Holder(null, null); console.log(e.grow(), e.maybe?.area(), e.owner?.size(), Holder.shared?.lines.length);
function pass(o: Base | null): number { o?.note('p'); return o?.size() ?? 0; } console.log(pass(h.owner), pass(e.owner));
const all: (Base | null)[] = [h.owner, e.owner, h.parent]; all[0]?.note('x'); console.log(all.map(o => o?.size() ?? 'none')); console.log(h.owner === b, h.owner);`,
  'fields of generic classes and object types, and functions': `
class Node2<T> { constructor(readonly value: T, readonly next: Node2<T> | null = null, readonly items: T[] = []) {} push(v: T): number { this.items.push(v); return this.items.length; } }
const l = new Node2('a', new Node2('b')); console.log(l.next?.push('z'), l.next?.items, l.next?.next?.push('q'));
type P = { readonly left?: { n: number }; readonly tags: ReadonlyArray<string>; readonly job: Node2<number> | null };
const p: P = { left: { n: 1 }, tags: ['t'], job: new Node2(1) }; if (p.left) p.left.n++; console.log(p.left?.n, p.job?.push(4), p.tags.length, p);
class Fn { readonly cb?: (n: number) => number; readonly m: Map<string, number> | null = new Map(); readonly d: Date | undefined = new Date(0); constructor(f?: (n: number) => number) { this.cb = f; } go(): number { this.m?.set('k', 3); return this.cb?.(this.m?.get('k') ?? 0) ?? -1; } }
console.log(new Fn(n => n + 1).go(), new Fn().go(), new Fn().d?.getTime());`,
  'arrays, maps and sets': `
class Bag { constructor(readonly items: number[], readonly names: Map<string, number>, readonly seen: Set<number>, readonly inner?: Bag) {} add(n: number): number { this.items.push(n); this.names.set('n' + n, n); this.seen.add(n); return this.items.length; } }
const b = new Bag([1], new Map(), new Set(), new Bag([], new Map(), new Set()));
console.log(b.add(2), b.inner?.add(3), b.items, b.names, b.seen); b.items.push(9); b.names.delete('n2'); b.seen.clear(); b.items.sort((x, y) => y - x); b.items[0] = 7; console.log(b.items, b.names.size, b.seen.size, b.inner?.items.pop());
class Cb { constructor(readonly f: (n: number) => number, readonly gs: number[][], readonly pair: [number, string], readonly rec: Record<string, number>, readonly any: number | string) {} run(): number { this.gs[0].push(1); this.rec['a'] = this.f(1); return this.gs[0].length + this.pair[0]; } }
const c = new Cb(n => n * 3, [[]], [1, 'x'], {}, 'u'); console.log(c.run(), c.run(), c.rec, c.pair, c.any, c.gs);`,
  'values read out of a readonly field': `
class A { v = 1; constructor(readonly x: B | null) {} bump(): number { return ++this.v; } } class B { constructor(readonly a: A[], public hits = 0) {} hit(): number { this.hits++; return this.a.reduce((s, a) => s + a.bump(), 0); } }
class Only { readonly b = new B([]); readonly o: Only | null = null; hit(): number { return this.b.hit() + (this.o?.hit() ?? 0) + this.b.hits; } }
const bs = new B([new A(null)]); const as = [new A(bs), new A(null)]; for (const a of as) console.log(a.x?.hit(), a.x?.hits, a.bump()); console.log(new Only().hit());
const { x } = as[0]; console.log(x?.hit()); const g = (b: B | null): number => b ? b.hit() : -1; console.log(as.map(a => g(a.x))); const list: B[] = []; for (const a of as) if (a.x) list.push(a.x); console.log(list[0].hit(), list.length);
const keep: { b: B | null } = { b: as[0].x }; console.log(keep.b?.hit()); const m = new Map<string, B>(); if (as[0].x) m.set('k', as[0].x); console.log(m.get('k')?.hit()); let v: B | null = null; v = as[0].x; console.log(v?.hit(), v === as[0].x);`,
};

const options: ts.CompilerOptions = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 };

describe.skipIf(!hasCompiler())('Readonly fields', () => {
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
