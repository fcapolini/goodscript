/**
 * Lowering keeps ownership on expression types
 */

import { describe, it, expect, afterAll } from 'vitest';
import ts from 'typescript';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { IRLowering } from '../src/frontend/lowering.js';
import { OWNERSHIP_TYPES } from '../src/frontend/parser.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gsc-lowering-'));
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));
let count = 0;

/** The IR type of the expression that function `probe` returns, set up like the CLI */
function typeOfProbe(body: string, params = 'h: H'): any {
  const file = path.join(dir, `case${count++}-gs.ts`);
  fs.writeFileSync(file, `
class N { next?: use<N>; }
class H {
  owned: own<N> = new N();
  shared: share<N> = new N();
  borrowed?: use<N>;
  maybe: share<N> | null = null;
  list: share<N>[] = [];
  index: Map<string, use<N>> = new Map();
  get(): share<N> { return this.shared; }
}
function make(): share<N> { return new N(); }
function probe(${params}) { ${body} }
export {};
`);
  const program = ts.createProgram([file, OWNERSHIP_TYPES], {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ES2022,
  });
  const probe: any = new IRLowering().lower(program).modules[0].declarations
    .find(d => d.kind === 'function' && d.name === 'probe');
  return probe.body.statements.at(-1).value.type;
}

describe('Ownership on expression types', () => {
  it.each([
    ['an own<T> field', 'return h.owned;', 'own'],
    ['a share<T> field', 'return h.shared;', 'share'],
    ['an optional use<T> field', 'return h.borrowed;', 'use'],
    ['a nullable field', 'return h.maybe;', 'share'],
    ['a field of a field', 'return h.shared.next;', 'use'],
    ['a function result', 'return make();', 'share'],
    ['a method result', 'return h.get();', 'share'],
    ['an array element', 'return h.list[0];', 'share'],
    ['a map lookup', 'return h.index.get("a");', 'use'],
    ['a local without annotation', 'const a = h.shared; return a;', 'share'],
    ['a chain of locals', 'const a = make(); const b = a; return b;', 'share'],
    ['a loop variable', 'for (const n of h.list) { return n; } return h.list[0];', 'share'],
    ['a parenthesized choice', 'return (h.shared ? h.get() : make());', 'share'],
  ])('should keep it through %s', (_, body, ownership) => {
    expect(typeOfProbe(body)).toMatchObject({ kind: 'class', name: 'N', ownership });
  });

  it('should keep it on a parameter', () => {
    expect(typeOfProbe('return n;', 'n: use<N>')).toMatchObject({ ownership: 'use' });
  });

  it('should not borrow the ownership of a same-named variable elsewhere', () => {
    const type = typeOfProbe('const n = h.shared; const f = (n: own<N>) => n; return h.owned;');
    expect(type).toMatchObject({ ownership: 'own' });
  });

  it('should keep it on the elements of a container', () => {
    expect(typeOfProbe('return h.list;')).toMatchObject({
      kind: 'array', element: { name: 'N', ownership: 'share' },
    });
    expect(typeOfProbe('return h.index;')).toMatchObject({
      kind: 'map', value: { name: 'N', ownership: 'use' },
    });
  });
});
