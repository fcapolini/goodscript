/**
 * Ownership mode: programs run, objects are destroyed, dead borrows fail
 */

import { describe, it, expect, afterAll } from 'vitest';
import ts from 'typescript';
import { CppHarness, hasCompiler } from './helpers/cpp.js';
import { analyzeProgramOwnership } from '../src/analysis/ownership-program.js';
import { OWNERSHIP_TYPES } from '../src/frontend/parser.js';

const N = 'class N { id: number = 1; }\n';

/** The sixteen programs of notes/planning/OWNERSHIP-MODE-PLAN.md */
const programs: Array<[string, string, string[]]> = [
  ['a new local', 'const a = new N(); console.log(a.id);', ['1']],
  ['a second name for a local', 'const a = new N(); const b = a; console.log(b.id);', ['1']],
  ['a second share<T> local', 'const a: share<N> = new N(); const b: share<N> = a; console.log(b.id);', ['1']],
  ['a share<T> field', 'class H { n: share<N> = new N(); } const h = new H(); console.log(h.n.id);', ['1']],
  ['an own<T> field', 'class H { n: own<N> = new N(); } const h = new H(); console.log(h.n.id);', ['1']],
  ['a use<T> field set from own<T>',
    'class H { n: own<N> = new N(); } class V { n?: use<N>; } const h = new H(); const v = new V(); v.n = h.n; if (v.n) { console.log(v.n.id); }', ['1']],
  ['a use<T> field set from share<T>',
    'class V { n?: use<N>; } const a: share<N> = new N(); const v = new V(); v.n = a; if (v.n) { console.log(v.n.id); }', ['1']],
  ['a use<T> parameter',
    'function f(n: use<N>): number { if (n) { return n.id; } return 0; } const a: share<N> = new N(); console.log(f(a));', ['1']],
  ['an unannotated parameter',
    'function f(n: N): number { return n.id; } const a = new N(); console.log(f(a)); console.log(a.id);', ['1', '1']],
  ['an array of own<T>', 'const xs: own<N>[] = []; xs.push(new N()); console.log(xs[0].id);', ['1']],
  ['a use<T> local from an array',
    'class P { all: own<N>[] = []; } const p = new P(); p.all.push(new N()); const first: use<N> = p.all[0]; if (first) { console.log(first.id); }', ['1']],
  ['a returned own<T>', 'function make(): own<N> { return new N(); } const a = make(); console.log(a.id);', ['1']],
  ['a returned share<T>', 'function make(): share<N> { return new N(); } const a = make(); console.log(a.id);', ['1']],
  ['a nullable share<T> field',
    'class H { n: share<N> | null = null; } const h = new H(); console.log(h.n === null); h.n = new N(); console.log(h.n !== null);', ['true', 'true']],
  ['a map of own<T>', 'const m = new Map<string, own<N>>(); m.set("a", new N()); console.log(m.size);', ['1']],
  ['storing this',
    'class R { id: number = 1; last?: use<R>; keep(): void { this.last = this; } } const r = new R(); r.keep(); if (r.last) { console.log(r.last.id); }', ['1']],
];

describe.skipIf(!hasCompiler())('Ownership mode in generated C++', () => {
  const cpp = new CppHarness();
  afterAll(() => cpp.dispose());

  describe.each(['gc', 'ownership'] as const)('%s mode', mode => {
    it.each(programs)('should run a program with %s', (_, source, output) => {
      expect(cpp.run(N + source, mode)).toEqual(output);
    });
  });

  it.each([
    ['null checks and truth tests on use<T>',
      'class H { n: own<N> | null = new N(); } class V { n: use<N> | null = null; } const h = new H(); const v = new V();' +
      'console.log(v.n === null); v.n = h.n; console.log(v.n !== null); h.n = null; console.log(v.n === null);',
      ['true', 'true', 'true']],
    ['a borrowed value passed on',
      'class V { n?: use<N>; } function f(n: N): number { return n.id; } const a: share<N> = new N(); const v = new V(); v.n = a; console.log(f(v.n));',
      ['1']],
    ['this stored from a subclass',
      'class A { seen?: use<A>; } class B extends A { keep(): void { this.seen = this; } } const b = new B(); b.keep(); console.log("ok");',
      ['ok']],
    ['a nullable local', 'let a: share<N> | null = null; a = new N(); console.log(a !== null);', ['true']],
  ])('should run %s', (_, source, output) => {
    expect(cpp.run(N + source, 'ownership')).toEqual(output);
  });

  it.each(programs)('should satisfy the ownership rules with %s', (_, source) => {
    const { out } = cpp.generate(N + source, 'ownership');
    const program = ts.createProgram([`${out}/main-gs.ts`, OWNERSHIP_TYPES], {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ES2022,
    });

    expect(analyzeProgramOwnership(program, 'ownership').errors).toEqual([]);
  });

  /** Make class N and P announce their destruction */
  const announce = (content: string) =>
    content.replace(/^(\s*)class (N|P) \{\n\s*public:\n/gm,
      (match, indent, name) => `${match}${indent}  ~${name}() { std::puts("destroyed ${name}"); }\n`);

  it('should destroy an object when its last owner lets go', () => {
    const binary = cpp.build(N +
      'class H { n: own<N> | null = new N(); } const h = new H(); console.log("holding"); h.n = null; console.log("released");',
      'ownership', announce);

    expect(cpp.exec(binary).stdout.trim().split('\n')).toEqual(['holding', 'destroyed N', 'released']);
  });

  it('should destroy a parent and child linked back with use<T>', () => {
    const binary = cpp.build(
      'class N { parent?: use<P>; }\nclass P { child: own<N> = new N(); }\n' +
      'function f(): void { const p = new P(); p.child.parent = p; }\nf(); console.log("done");',
      'ownership', announce);

    expect(cpp.exec(binary).stdout.trim().split('\n')).toEqual(['destroyed P', 'destroyed N', 'done']);
  });

  it('should fail cleanly when reading a use<T> whose target is gone', () => {
    const binary = cpp.build(N +
      'class H { n: own<N> | null = new N(); } class V { n?: use<N>; } const h = new H(); const v = new V();' +
      'v.n = h.n; h.n = null; console.log(v.n.id);', 'ownership');
    const result = cpp.exec(binary);

    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('use<T>');
  });

  it('should refuse to share this from a constructor', () => {
    expect(() => cpp.generate(
      'class P { child: own<C> = new C(); constructor() { this.child.parent = this; } }\nclass C { parent?: use<P>; }',
      'ownership'
    )).toThrow(/constructor/);
  });
});
