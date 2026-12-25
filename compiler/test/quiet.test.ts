/** Which parameters and elements ownership mode leaves uncounted, as the C++ says it */

import { describe, it, expect, afterAll } from 'vitest';
import { CppHarness, type Mode } from './helpers/cpp.js';

const cpp = new CppHarness();
afterAll(() => cpp.dispose());

const PRELUDE = `
class P { n: number = 1; next: own<P> | null = null; }
class H { o: own<P> | null = new P(); }
const h = new H(); const xs: own<P>[] = [new P()];
`;
const generate = (source: string, mode: Mode = 'ownership'): string =>
  [...cpp.generate(`${PRELUDE}${source}\nexport {};`, mode).files.values()].join('\n');

/** Is the parameter `p` of `f` a reference, uncounted? */
const borrows = (source: string): boolean => {
  const code = generate(source);
  const all = [...code.matchAll(/\bf\(((?:const )?gs::shared_ptr<P>&?) p\b/g)].map(m => m[1].endsWith('&'));
  expect(all.length, code).toBeGreaterThan(0);
  expect(new Set(all).size).toBe(1);
  return all[0];
};

describe('A parameter is left uncounted', () => {
  it.each([
    ['that is only read', 'function f(p: P): number { return p.n; } f(xs[0]);'],
    ['that may be null', 'function f(p: P | null): number { return p === null ? 0 : p.n; } f(h.o);'],
    ['of a function that calls itself', 'function f(p: P | null): number { return p === null ? 0 : p.n + f(p.next); } f(h.o);'],
    ['given on to such a function', 'function g(p: P): number { return p.n; } function f(p: P): number { return g(p) + Math.abs(g(p)); } f(xs[0]);'],
    ['of a function with locals that change', 'function f(p: P): number { let c = 0; let at: P | null = p; while (at !== null) { c += at.n; at = at.next; } return c; } f(xs[0]);'],
    ['a number of which is changed', 'function f(p: P): void { p.n = 2; } f(xs[0]);'],
    ['another object being made of it', 'class V { n: number; constructor(n: number) { this.n = n; } } function f(p: P): own<V> { return new V(p.n); } f(xs[0]);'],
    ['of a method', 'class A { f(p: P): number { return p.n; } } new A().f(xs[0]);'],
  ])('%s', (_, source) => expect(borrows(source)).toBe(true));
});

describe('A parameter is counted', () => {
  it.each([
    ['of a function that assigns an object', 'function f(p: P): number { h.o = null; return p.n; } f(xs[0]);'],
    ['of a function that calls one that does', 'function g(): void { h.o = null; } function f(p: P): number { g(); return p.n; } f(xs[0]);'],
    ['of a function that changes an array of objects', 'function f(p: P): number { xs.pop(); return p.n; } f(xs[0]);'],
    ['of a function that calls a parameter', 'function f(p: P, g: () => void): number { g(); return p.n; } f(xs[0], () => {});'],
    ['that is given another object', 'function f(p: P): number { p = new P(); return p.n; } f(xs[0]);'],
    ['that a closure takes', 'function f(p: P): () => number { return () => p.n; } f(xs[0])();'],
    ['of a function used as a value', 'function f(p: P): number { return p.n; } f(xs[0]); xs.map(f);'],
    ['of an async function', 'async function f(p: P): Promise<number> { return p.n; } f(xs[0]);'],
    ['of a method that another class has in a way that lets go', 'class A { f(p: P): number { return p.n; } } class B extends A { f(p: P): number { h.o = null; return p.n; } } new B().f(xs[0]);'],
  ])('%s', (_, source) => expect(borrows(source)).toBe(false));
});

describe('An element', () => {
  it('is read where it is when nothing else happens', () => {
    expect(generate('function g(i: number): number { return xs[i].n * 2; } console.log(g(0));')).toContain('.borrow(');
  });
  it('is counted when something might let go of it', () => {
    expect(generate('function g(): number { h.o = null; return 1; } console.log(xs[0].n + g());')).not.toContain('.borrow(');
    expect(generate('const p = xs[0].next; h.o = null; const s = [1].map(i => { h.o = null; return xs[0].n; });')).toContain('.borrow(');
  });
  it('and a parameter are plain pointers in GC mode', () => {
    const code = generate('function f(p: P): number { return p.n + xs[0].n; } f(xs[0]);', 'gc');
    expect(code).not.toContain('.borrow(');
    expect(code).toContain('f(P* p)');
  });
});
