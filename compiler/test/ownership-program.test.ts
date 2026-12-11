/**
 * Ownership analysis from TypeScript source: every way of declaring a field
 */

import { describe, it, expect } from 'vitest';
import { Parser } from '../src/frontend/parser.js';
import { analyzeProgramOwnership } from '../src/analysis/ownership-program.js';

function analyze(source: string, otherFiles: Record<string, string> = {}) {
  const files = new Map(Object.entries({ 'main-gs.ts': source, ...otherFiles }));
  return analyzeProgramOwnership(new Parser().createProgram(files), 'ownership');
}

const codes = (source: string) => analyze(source).errors.map(e => e.code);

describe('Ownership analysis of source programs', () => {
  describe('Inheritance', () => {
    it.each([
      ['an inherited field', 'class B { x?: share<D>; } class D extends B {}'],
      ['a field two levels up', 'class A { x?: share<C>; } class B extends A {} class C extends B {}'],
      ['a subclass behind a base reference',
        'class A { x?: share<B>; } class B {} class D extends B { back?: share<A>; }'],
      ['an implementation behind an interface reference',
        'interface I {} class A { x?: share<I>; } class C implements I { back?: share<A>; }'],
      ['an inherited interface property',
        'interface I { x?: share<J>; } interface J extends I {}'],
      ['a generic base class', 'class B<T> { x?: share<T>; } class D extends B<D> {}'],
    ])('should detect a cycle through %s', (_, source) => {
      expect(analyze(source).errors.length).toBeGreaterThan(0);
    });

    it.each([
      ['a recursive tree of own<T> subclasses',
        'class Node {} class Branch extends Node { children: own<Node>[] = []; }'],
      ['a subclass inheriting an acyclic share<T>',
        'class Config { name = ""; } class B { config?: share<Config>; } class D extends B {}'],
      ['a use<T> back-reference in a subclass',
        'class A { x?: share<B>; } class B { id = 1; } class D extends B { back?: use<A>; }'],
    ])('should accept %s', (_, source) => {
      expect(codes(source)).toEqual([]);
    });

    it('should name the inheritance link in the message', () => {
      const result = analyze(
        'class A { x?: share<B>; } class B {} class D extends B { back?: share<A>; }'
      );

      expect(result.errors).toHaveLength(1);
      expect(result.errors[0].message).toContain('D extends B');
    });
  });

  describe('Structural typing', () => {
    it.each([
      ['a class matching an interface',
        'interface I { id: number; } class A { x?: share<I>; } class C { id = 1; back?: share<A>; }'],
      ['a class matching another class',
        'class B { id = 1; } class A { x?: share<B>; } class C { id = 2; back?: share<A>; }'],
      ['an interface matching another interface',
        'interface I { id: number; } class A { x?: share<I>; } interface J { id: number; back?: share<A>; }'],
      ['a class matching an inline object type',
        'class A { x?: share<{ id: number }>; } class C { id = 1; back?: share<A>; }'],
      ['a class matching a generic interface',
        'interface I<T> { value: T; } class A { x?: share<I<string>>; } class C { value = "c"; back?: share<A>; }'],
    ])('should detect a cycle through %s', (_, source) => {
      expect(codes(source)).toEqual(['GS302']);
    });

    it.each([
      ['a class missing a member',
        'interface I { id: number; } class A { x?: share<I>; } class C { back?: share<A>; name = ""; }'],
      ['a class whose member has another type',
        'interface I { id: number; } class A { x?: share<I>; } class C { id = ""; back?: share<A>; }'],
      ['a class with nothing in common with an all-optional interface',
        'interface I { id?: number; } class A { x?: share<I>; } class C { back?: share<A>; }'],
      ['a class with private members, which only its subclasses match',
        'class B { private id = 1; } class A { x?: share<B>; } class C { private id = 1; back?: share<A>; }'],
      ['a matching class held through use<T>',
        'interface I { id: number; } class A { x?: use<I>; } class C { id = 1; back?: share<A>; }'],
      ['matching types linked only by own<T>',
        'interface I { id: number; } class C { id = 1; next?: own<I>; }'],
    ])('should accept %s', (_, source) => {
      expect(codes(source)).toEqual([]);
    });

    it('should name the match in the message', () => {
      const result = analyze(
        'interface I { id: number; } class A { x?: share<I>; } class C { id = 1; back?: share<A>; }'
      );

      expect(result.errors[0].message).toContain('C matches I');
    });

    it('should treat an empty interface as matching every class', () => {
      expect(codes('interface I {} class A { x?: share<I>; } class C { back?: share<A>; }'))
        .toEqual(['GS302']);
    });
  });

  describe('Field shapes', () => {
    it.each([
      ['an inline object type', 'class N { x?: { n: share<N> }; }'],
      ['an intersection', 'interface I { id: number; } class N { x?: I & share<N>; }'],
      ['a Set', 'class N { x?: Set<share<N>>; }'],
      ['a tuple', 'class N { x?: [string, share<N>]; }'],
      ['a readonly array', 'class N { x?: readonly share<N>[]; }'],
      ['Record', 'class N { x?: Record<string, share<N>>; }'],
      ['an index signature', 'class N { x?: { [key: string]: share<N> }; }'],
      ['this', 'class N { x?: share<this>; }'],
      ['an unannotated field with a cast', 'class N { x = null as share<N> | null; }'],
      ['a constructor parameter property', 'class N { constructor(public x: share<N> | null) {} }'],
    ])('should detect a cycle through %s', (_, source) => {
      expect(codes(source)).toEqual(['GS301']);
    });

    it.each([
      ['a generic class', 'class Box<T> { v?: T; } class N { x?: share<Box<N>>; }'],
      ['a generic class that shares its parameter',
        'class Box<T> { v?: share<T>; } class N { x?: Box<N>; }'],
    ])('should detect a two-node cycle through %s', (_, source) => {
      expect(codes(source)).toEqual(['GS302']);
    });

    it.each([
      ['a generic class that borrows its parameter',
        'class Box<T> { v?: use<T>; } class N { x?: share<Box<N>>; }'],
      ['a plain constructor parameter', 'class N { constructor(x: share<N> | null) {} }'],
      ['function-typed fields', 'class N { make?: () => share<N>; }'],
      ['unannotated literals and constructions',
        'class M {} class N { a = 1; b = "b"; c = []; d = new M(); e = () => 1; f = -1; }'],
    ])('should accept %s', (_, source) => {
      expect(codes(source)).toEqual([]);
    });

    it('should keep apart classes with the same name in different files', () => {
      const result = analyze('export class Node { next?: share<Node>; }', {
        'other-gs.ts': 'export class Node { name?: string; }',
      });

      expect(result.errors.map(e => e.code)).toEqual(['GS301']);
    });
  });

  describe('Types that cannot be analyzed (GS306)', () => {
    it.each([
      ['a conditional type', 'class N { x?: string extends string ? share<N> : never; }'],
      ['a mapped type', 'class N { x?: { [K in "a"]: share<N> }; }'],
      ['an unresolved import', 'import { Ref } from "./missing"; class N { x?: Ref; }'],
      ['an indexed access type', 'class N { x?: { a: share<N> }["a"]; }'],
      ['an unannotated field of unknown origin',
        'declare function get(): object; class N { x = get(); }'],
      ['an endlessly expanding generic',
        'class Box<T> { v?: Box<Box<T>>; } class N { x?: Box<N>; }'],
    ])('should reject %s', (_, source) => {
      expect(codes(source)).toContain('GS306');
    });

    it('should report the location, and only warn in GC mode', () => {
      const program = new Parser().createProgram(
        new Map([['main-gs.ts', 'class N {\n  x?: keyof N | N["x"];\n}']])
      );
      const result = analyzeProgramOwnership(program, 'gc');

      expect(result.errors).toEqual([]);
      expect(result.warnings[0].message).toContain('main-gs.ts:2');
    });
  });
});
