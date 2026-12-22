/**
 * A closure stored where it keeps its own holder alive (GS303)
 */

import { describe, it, expect, afterAll } from 'vitest';
import ts from 'typescript';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { analyzeProgramOwnership } from '../src/analysis/ownership-program.js';
import { OWNERSHIP_TYPES } from '../src/frontend/parser.js';
import { CppHarness, hasCompiler } from './helpers/cpp.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gsc-cycles-'));
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));
let count = 0;

const prelude = `
type F = () => number;
class H {
  id: number = 1;
  callback: F | null = null;
  list: F[] = [];
  table: Map<string, F> = new Map();
}
`;

function analyze(source: string, mode: 'gc' | 'ownership' = 'ownership') {
  const file = path.join(dir, `case${count++}-gs.ts`);
  fs.writeFileSync(file, `${prelude}${source}\nexport {};`);
  const program = ts.createProgram([file, OWNERSHIP_TYPES], {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ES2022,
    strictNullChecks: true,
  });
  return analyzeProgramOwnership(program, mode);
}

const codes = (source: string) => analyze(source).errors.map(e => e.code);
const inFunction = (body: string) => `function run(): void { const h = new H(); ${body} }`;

describe('Closures that keep their holder alive', () => {
  it.each([
    ['a field', inFunction('h.callback = () => h.id;')],
    ['a field, through a const', inFunction('const f = () => h.id; h.callback = f;')],
    ['a field, as a nested function', inFunction('function f(): number { return h.id; } h.callback = f;')],
    ['a field, in one branch', inFunction('h.callback = h.id > 0 ? () => h.id : null;')],
    ['a list in a field', inFunction('h.list.push(() => h.id);')],
    ['an element of a list in a field', inFunction('h.list[0] = () => h.id;')],
    ['a whole list in a field', inFunction('h.list = [() => h.id];')],
    ['a map in a field', inFunction('h.table.set("a", () => h.id);')],
    ['a local list', 'function run(): void { const fns: F[] = []; fns.push(() => fns.length); }'],
    ['an element of a local list', 'function run(): void { const fns: F[] = []; fns[0] = () => fns.length; }'],
    ['a parameter', 'function run(h: H): void { h.callback = () => h.id; }'],
    ['a callback that creates the closure', inFunction('[1].forEach(v => { h.callback = () => h.id + v; });')],
    ['`this` in a method', 'class C { n: number = 0; f: F | null = null; set(): void { this.f = () => this.n; } }'],
    ['`this` in a list', 'class C { n: number = 0; fs: F[] = []; add(): void { this.fs.push(() => this.n); } }'],
    ['`this` in a field initializer', 'class C { n: number = 0; f: F = () => this.n; }'],
  ])('should report %s', (_, source) => {
    expect(codes(source)).toEqual(['GS303']);
  });

  it.each([
    ['a value read beforehand', inFunction('const id = h.id; h.callback = () => id;')],
    ['a use<T> reference', inFunction('const weak: use<H> = h; h.callback = () => weak ? weak.id : 0;')],
    ['a use<T> parameter', 'function run(h: use<H>): void { if (h) { h.callback = () => h ? h.id : 0; } }'],
    ['another object', inFunction('const other = new H(); h.callback = () => other.id;')],
    ['a closure that is only called', inFunction('const f = () => h.id; f();')],
    ['the result of a closure', inFunction('const read = () => h.id; h.id = read();')],
    ['a callback that is not kept', inFunction('const xs: number[] = []; xs.push(...[1].map(v => v + xs.length));')],
    ['a module variable, which is not captured', 'const m = new H(); m.callback = () => m.id;'],
    ['a method of the program called push', 'class Q { n: number = 0; push(f: F): void {} } function run(): void { const q = new Q(); q.push(() => q.n); }'],
  ])('should accept %s', (_, source) => {
    expect(codes(source)).toEqual([]);
  });

  it('should warn rather than fail in GC mode', () => {
    const result = analyze(inFunction('h.callback = () => h.id;'), 'gc');

    expect(result.errors).toEqual([]);
    expect(result.warnings.map(w => w.code)).toEqual(['GS303']);
  });

  it('should say where, and how to fix it', () => {
    const [field] = analyze(inFunction('h.callback = () => h.id;')).errors;
    const [list] = analyze('function run(): void { const fns: F[] = []; fns.push(() => fns.length); }').errors;
    const [self] = analyze('class C { f: F | null = null; n: number = 0; set(): void { this.f = () => this.n; } }').errors;

    expect(field.message).toMatch(/:\d+:\d+: 'h' holds this closure and the closure holds 'h'/);
    expect(field.message).toContain('const weak: use<H> = h;');
    expect(list.message).toContain('Take what it needs into its own variable');
    expect(self.message).toContain('const weak: use<C> = this;');
  });

  it.skipIf(!hasCompiler())('should free the object when the suggested fix is used', () => {
    const cpp = new CppHarness();
    const source = `
class N {
  id: number = 7;
  f: (() => number) | null = null;
  watch(): void { const weak: use<N> = this; this.f = () => weak.id; }
  read(): number { if (this.f === null) { return 0; } return this.f(); }
}
function run(): void { const n = new N(); n.watch(); console.log(n.read()); }
run();
console.log("done");
`;
    const announce = (code: string) => code.replace(
      /^(\s*)class (N)( : [^{]*)? \{\n\s*public:\n/gm,
      (match, indent, name) => `${match}${indent}  ~${name}() { std::puts("destroyed ${name}"); }\n`);
    try {
      const binary = cpp.build(source, 'ownership', announce,
        ['-g', '-fsanitize=address', '-fsanitize-address-use-after-return=always']);
      expect(cpp.exec(binary).stdout.trim().split('\n')).toEqual(['7', 'destroyed N', 'done']);
    } finally {
      cpp.dispose();
    }
  }, 60000);
});
