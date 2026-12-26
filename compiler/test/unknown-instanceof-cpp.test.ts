/**
 * It goes by the class the object is of, however it was held before it was given away as unknown
 */

import { describe, it, expect, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import ts from 'typescript';
import { CppHarness, hasCompiler, type Mode } from './helpers/cpp.js';

const CASES: Record<string, string> = {
  'what was held as its base or as an interface': `
class S { a = 1; } class Q extends S { side = 2; } class QQ extends Q { deep = 3; } interface I { m(): number } interface J extends I { k: number } class Im implements J { k = 5; m(): number { return 6; } } class Im2 extends Im { z = 1; }
const s: S = new QQ(); const u: unknown = s; console.log(u instanceof Q, u instanceof S, u instanceof QQ); if (u instanceof Q) console.log(u.side); const i: I = new Im2(); const w: unknown = i; console.log(w instanceof Im, w instanceof Im2, w instanceof S, (w as J).k, (w as I).m()); const xs: unknown[] = [s, i, 1, 'x', null, new Error('e')]; console.log(xs.map(x => x instanceof S ? 'S' : x instanceof Im ? 'Im' : x instanceof Error ? 'E' : '-').join()); const o: object = s; console.log(o instanceof QQ, (o as QQ).deep, o === s); class G<T> { constructor(public v: T) {} } class H extends G<number> { h = 1; } const g: G<number> = new H(4); const gu: unknown = g; console.log(gu instanceof H, gu instanceof S); class P1 { p = 1; } const pu: unknown = new P1(); console.log(pu instanceof P1, pu instanceof S); class EA extends Error { a = 1; } class EB extends EA { b = 2; } const ea: EA = new EB('eb'); const eu: unknown = ea; console.log(eu instanceof EB, eu instanceof EA, eu instanceof Error, eu instanceof S); if (eu instanceof EB) console.log(eu.b, eu.message);`,
  'what a method gives': `
class Item { id = 1; } class C { make(): Item { return new Item(); } gen<T>(x: T): T { return x; } } const c = new C(); console.log(c.make() instanceof Item, c.gen(new Item()) instanceof Item); const i = c.gen(new Item()); console.log(i instanceof Item); class D extends Item {} const d: Item = new D(); console.log(d instanceof D, c.gen(d) instanceof D);`,
};

const options: ts.CompilerOptions = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 };

describe.skipIf(!hasCompiler())('instanceof on an unknown', () => {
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
