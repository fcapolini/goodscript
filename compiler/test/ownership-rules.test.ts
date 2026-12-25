/**
 * Derivation rules: where a reference may be put (GS304, GS305)
 */

import { describe, it, expect, afterAll } from 'vitest';
import ts from 'typescript';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { analyzeProgramOwnership } from '../src/analysis/ownership-program.js';
import { OWNERSHIP_TYPES } from '../src/frontend/parser.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gsc-rules-'));
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));
let count = 0;

const prelude = `
class N { id: number = 1; }
class H {
  owned: own<N> | null = null;
  shared: share<N> | null = null;
  borrowed?: use<N>;
  owners: own<N>[] = [];
  sharers: share<N>[] = [];
  index: Map<string, own<N>> = new Map();
}
const h = new H();
`;

function analyze(source: string, mode: 'gc' | 'ownership' = 'ownership') {
  const file = path.join(dir, `case${count++}-gs.ts`);
  fs.writeFileSync(file, `${prelude}${source}\nexport {};`);
  const program = ts.createProgram([file, OWNERSHIP_TYPES], {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ES2022,
  });
  return analyzeProgramOwnership(program, mode);
}

const codes = (source: string) => analyze(source).errors.map(e => e.code);

describe('Ownership derivation rules', () => {
  it.each([
    ['a second owner of a field', 'h.owned = h.owned;'],
    ['an owner copied into a variable', 'const a: own<N> = new N(); const b: own<N> = a;'],
    ['a local put into an owning field', 'const n = new N(); h.owned = n;'],
    ['a local pushed into a list of owners', 'const n = new N(); h.owners.push(n);'],
    ['a local put into a map of owners', 'const n = new N(); h.index.set("a", n);'],
    ['an element moved between owning lists', 'h.owners.push(h.owners[0]);'],
    ['a list of owners copied', 'const other = new H(); other.owners = h.owners;'],
    ['a filtered copy of owners', 'const other = new H(); other.owners = h.owners.filter(n => true);'],
    ['owners spread into another list', 'const other = new H(); other.owners = [...h.owners];'],
    ['an owner turned into a sharer', 'h.shared = h.owned;'],
    ['a borrow turned into a sharer', 'h.shared = h.borrowed;'],
    ['a sharer turned into an owner', 'const s: share<N> = new N(); h.owned = s;'],
    ['a new object held only by use<T>', 'h.borrowed = new N();'],
    ['a new object in a use<T> local', 'const a: use<N> = new N();'],
    ['a choice with one bad branch', 'h.owned = true ? new N() : h.owned;'],
    ['an owner copied through satisfies', 'h.owned = h.owned satisfies N | null;'],
    ['an owner copied through <T>', 'h.owned = <N>h.owned;'],
    ['an owner claimed through an assertion', 'h.shared = h.owned as share<N>;'],
    ['a field initializer that copies', 'class C { n: own<N> | null = h.owned; }'],
    ['an object stored in itself', 'class L { next: own<L> | null = null; } const l = new L(); l.next = l;'],
    ['a borrow a reduce was started with, returned by it',
      'function f(ns: N[], start: N[]) { ns.reduce((acc, n) => { return acc; }, start); }'],
    ['a returned field', 'function f(): own<N> { return h.owned; }'],
    ['a returned field without a return type', 'function f() { return h.owned; }'],
    ['a returned parameter', 'function f(n: N): N { return n; }'],
    ['a new object returned as use<T>', 'function f(): use<N> { const n = new N(); return n; }'],
    ['an arrow body that returns a field', 'const f = (): own<N> => h.owned;'],
    ['a parameter stored as owner', 'function f(n: N) { h.owned = n; }'],
    ['an own<T> parameter stored again', 'function f(n: own<N>) { h.owned = n; }'],
    ['borrowed elements returned as owners',
      'function f(): N[] { const r: N[] = []; for (const n of h.owners) r.push(n); return r; }'],
    ['an owner kept by a callback', 'h.owners.forEach(n => { h.owned = n; });'],
    ['an untyped parameter stored', 'class C { set(n = new N()) { h.owned = n; } }'],
    ['owners destructured into another place', 'const o = new H(); [o.owned] = h.owners;'],
    ['owners copied by Array.from', 'const o = new H(); o.owners = Array.from(h.owners);'],
    ['an element that find gave, stored again', 'const n = h.owners.find(x => x.id > 0); if (n !== undefined) h.owned = n;'],
    ['an element that findLast gave, stored again', 'const n = h.owners.findLast(x => x.id > 0); if (n !== undefined) h.owned = n;'],
    ['this stored as a sharer', 'class C { me?: share<C>; keep() { this.me = this; } }'],
  ])('should reject %s (GS304)', (_, source) => {
    expect(codes(source)).toContain('GS304');
  });

  it.each([
    ['a local given to own<T>', 'function f(n: own<N>) {} const a = new N(); f(a);'],
    ['a field given to own<T>', 'function f(n: own<N>) {} f(h.owned);'],
    ['a borrow given to share<T>', 'function f(n: share<N>) {} f(h.borrowed);'],
    ['an owner given to a constructor', 'class C { constructor(public n: N) {} } new C(h.owned);'],
    ['an owner given to a method', 'class C { take(n: share<N>) {} } new C().take(h.owned);'],
    ['an owner passed to super',
      'class A { constructor(public n: own<N>) {} } class B extends A { constructor() { super(h.owned); } }'],
  ])('should reject %s (GS305)', (_, source) => {
    expect(codes(source)).toContain('GS305');
  });

  it.each([
    ['new objects anywhere that holds them',
      'h.owned = new N(); h.shared = new N(); h.owners.push(new N()); h.index.set("a", new N()); h.sharers = [new N()];'],
    ['function results', 'function make(): own<N> { return new N(); } h.owned = make(); h.shared = make();'],
    ['a factory that sets up a local',
      'function make(): N { const n = new N(); n.id = 2; return n; } h.owned = make();'],
    ['a factory that returns a list it built',
      'function make(): own<N>[] { const r: own<N>[] = []; r.push(new N()); return r; } h.owners = make();'],
    ['borrowing an owner', 'h.borrowed = h.owned; const a = h.owned; const b = a; h.borrowed = b;'],
    ['borrowing as an argument', 'function f(n: N) {} f(h.owned); f(h.shared); f(h.borrowed); f(new N());'],
    ['sharing a share<T>', 'const s: share<N> = new N(); h.shared = s; const t = h.shared; h.sharers.push(t);'],
    ['borrowing a list', 'const xs = h.owners; function f(ys: N[]) {} f(h.owners); for (const n of xs) h.borrowed = n;'],
    ['taking an element out of a list', 'h.owned = h.owners.pop();'],
    ['clearing an owner', 'h.owned = null; h.owned = undefined;'],
    ['an own<T> parameter property',
      'class C { constructor(public n: own<N>) {} } new C(new N());'],
    ['returning a borrow as use<T>', 'function f(): use<N> { return h.owned; }'],
    ['returning this as use<T>', 'class C { self(): use<C> { return this; } }'],
    ['returning a new local through an assertion',
      'function make(): N { const n = new N(); return n as N; } h.owned = make();'],
    ['sharers kept by a callback', 'h.sharers.forEach(n => { h.shared = n; });'],
    ['borrows taken by a callback', 'h.owners.forEach(n => { h.borrowed = n; });'],
    ['a reducer handing back what was made for it',
      'h.owners.reduce((acc, n) => { acc[n.id] = 1; return acc; }, {} as Record<string, number>);'],
    ['plain values', 'class C { n = 0; set(v: number) { this.n = v; } copy(): number { return this.n; } }'],
  ])('should accept %s', (_, source) => {
    expect(codes(source)).toEqual([]);
  });

  it('should report where and why, and only warn in GC mode', () => {
    const result = analyze('const n = new N();\nh.owned = n;', 'gc');

    expect(result.errors).toEqual([]);
    expect(result.warnings).toHaveLength(1);
    expect(result.warnings[0].message).toMatch(/-gs\.ts:\d+:\d+: cannot put a borrowed value into own<T>/);
  });
});

describe('Reads through a use<T> (GS307)', () => {
  const flagged = (body: string) => analyze(body).errors.filter(e => e.code === 'GS307');

  it.each([
    ['a field read', 'function f(r: use<N>): number { return r.id; }'],
    ['a field of a field', 'function f(): number { return h.borrowed.id; }'],
    ['a read after a different test', 'function f(r: use<N>, o: use<N>): number { if (o) { return r.id; } return 0; }'],
    ['a read after the test has ended', 'function f(r: use<N>): number { if (r) { r.id; } return r.id; }'],
    ['a read in a closure made inside the test', 'function f(r: use<N>): () => number { if (r) { return () => r.id; } return () => 0; }'],
    ['a read after an await that follows the test', 'async function f(r: use<N>): Promise<number> { if (r) { await Promise.resolve(); return r.id; } return 0; }'],
    ['a read after an await that follows an early return', 'async function f(r: use<N>): Promise<number> { if (!r) return 0; await Promise.resolve(); return r.id; }'],
    ['a read in a loop that awaits, tested before the loop', 'async function f(r: use<N>): Promise<number> { let t = 0; if (r) { for (let i = 0; i < 2; i++) { t += r.id; await Promise.resolve(); } } return t; }'],
    ['a non-null assertion', 'function f(r: use<N>): number { return r!.id; }'],
    ['a conditional expression', 'function f(r: use<N>): number { return r ? r.id : 0; }'],
    ['&& in a value', 'function f(r: use<N>): number { return r && r.id; }'],
    ['|| in a value', 'function f(r: use<N>): number { return !r || r.id; }'],
    ['a block that assigns the reference', 'function f(r: use<N>, s: use<N>): number { if (r) { r = s; return r.id; } return 0; }'],
    ['an early exit followed by an assignment', 'function f(r: use<N>, s: use<N>): number { if (!r) return 0; r = s; return r.id; }'],
    ['an || in the then branch', 'function f(r: use<N>, flag: boolean): number { if (r || flag) { return r.id; } return 0; }'],
    ['the right side of an && that tests something else', 'function f(r: use<N>, s: use<N>): boolean { if (s && r.id > 0) { return true; } return false; }'],
    ['an element of an array, which cannot be held', 'function f(xs: use<N>[]): number { if (xs[0]) { return xs[0].id; } return 0; }'],
  ])('should report %s', (_, source) => {
    expect(flagged(source).length).toBeGreaterThan(0);
  });

  it.each([
    ['optional chaining', 'function f(r: use<N>): number | undefined { return r?.id; }'],
    ['an if', 'function f(r: use<N>): number { if (r) { return r.id; } return 0; }'],
    ['a comparison with null', 'function f(r: use<N> | null): number { if (r !== null) { return r.id; } return 0; }'],
    ['a comparison with undefined', 'function f(r: use<N>): number { if (r !== undefined) { return r.id; } return 0; }'],
    ['an else after a negative test', 'function f(r: use<N>): number { if (!r) { return 0; } else { return r.id; } }'],
    ['an early return', 'function f(r: use<N>): number { if (!r) return 0; return r.id; }'],
    ['an early return in a block', 'function f(r: use<N>): number { if (r === null) { return 0; } return r.id; }'],
    ['a field with ?.', 'function f(): number | undefined { return h.borrowed?.id; }'],
    ['a read after an await, tested again', 'async function f(r: use<N>): Promise<number> { await Promise.resolve(); if (r) { return r.id; } return 0; }'],
    ['a read before an await', 'async function f(r: use<N>): Promise<number> { if (r) { const id = r.id; await Promise.resolve(); return id; } return 0; }'],
    ['a read in a loop that awaits, tested inside the loop', 'async function f(r: use<N>): Promise<number> { let t = 0; for (let i = 0; i < 2; i++) { if (r) { t += r.id; } await Promise.resolve(); } return t; }'],
    ['an if with &&', 'function f(r: use<N>, s: use<N>): number { if (r && s) { return r.id + s.id; } return 0; }'],
    ['the right side of an &&', 'function f(r: use<N>): boolean { if (r && r.id > 0) { return true; } return false; }'],
    ['the right side of an && in a chain', 'function f(r: use<N>, s: use<N>): boolean { if (r && s && s.id > 0) { return true; } return false; }'],
    ['the right side of an || before an exit', 'function f(r: use<N>): number { if (!r || r.id < 0) return 0; return r.id; }'],
    ['an early exit on ||', 'function f(r: use<N>, s: use<N>): number { if (!r || !s) return 0; return r.id + s.id; }'],
    ['a field tested and read', 'class W { r?: use<N>; run(): number { if (this.r) { return this.r.id; } return 0; } }'],
    ['a read in a loop without an await, tested before the loop', 'function f(r: use<N>): number { let t = 0; if (r) { for (let i = 0; i < 2; i++) { t += r.id; } } return t; }'],
    ['an owned reference', 'function f(r: own<N>): number { return r.id; }'],
    ['a shared reference', 'function f(r: share<N>): number { return r.id; }'],
    ['an unannotated borrow', 'function f(r: N): number { return r.id; }'],
  ])('should accept %s', (_, source) => {
    expect(flagged(source)).toEqual([]);
  });

  it('should be a warning in GC mode, not an error', () => {
    const source = 'function f(r: use<N>): number { return r.id; }';
    const result = analyze(source, 'gc');
    expect(result.errors.filter(e => e.code === 'GS307')).toEqual([]);
    expect(result.warnings.filter(e => e.code === 'GS307').length).toBe(1);
  });
});
