/**
 * console.log(new Box(3)) says nothing of what T is, and A.name is what the program calls the class
 */

import { describe, it, expect, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import ts from 'typescript';
import { CppHarness, hasCompiler, type Mode } from './helpers/cpp.js';

const CASES: Record<string, string> = {
  'generic objects given to console.log and others': `
class Box<T> { constructor(public v: T) {} get(): T { return this.v; } }
class Pair<A, B> { constructor(public a: A, public b: B) {} }
console.log(new Box(3)); console.log(new Box('s'), new Box([1, 2]), new Pair(1, 'x')); console.log(new Box(new Box(true)));
console.log([new Box(1), new Box(2)].map((b) => b.v / 2)); const h = { b: new Box(3) }; console.log(h.b.v / 2, h);
function id<T>(x: T): T { return x; } console.log(id(new Box(7)).get(), JSON.stringify(new Box(8)), String(new Box(9).v), \`\${new Box(10).get()}\`); console.log(Object.keys(new Box(1)));`,
  'their numbers stay numbers': `
class Box<T> { constructor(public v: T) {} } console.log(new Box(3).v / 2); const b = new Box(3); console.log(b.v / 2); function half(x: Box<number>): number { return x.v / 2; } console.log(half(new Box(3)));  console.log([new Box(3)][0].v / 2);`,
  'given to generic functions, JSON and Object.keys': `
const o: object = [1]; class Box<T> { constructor(public v: T) {} } const list: unknown[] = [1]; console.log(list.length); function id<T>(x: T): T { return x; } console.log(id(new Box(7)).v / 2, JSON.stringify(new Box(8)), Object.keys(new Box(1)));`,
  'the names of classes': `
class Q { b = 'two'; static label = 'lab'; who(): string { return Q.name + '!'; } }
class R2 extends Q {} class Gen<T> { constructor(public v: T) {} static own(): string { return this.name; } } class MyErr extends Error { constructor(m: string) { super(m); this.name = MyErr.name; } }
console.log(Q.name, R2.name, new Q().who(), Gen.name, Q.name.length, \`<\${Q.name}>\`, Gen.own(), new MyErr('m').name, Q.label); { class Q { c = 1; } console.log(Q.name, new Q(), new Q().constructor.name === Q.name); }
class Named { static title = 't'; } console.log(Named.title + Named.name); function f(): string { class In { a = 1; } return In.name + new In().a; } console.log(f(), Map.name, Error.name);
namespace N { export class Deep { a = 1; } } console.log(N.Deep.name); class Person { constructor(public name: string) {} } const p = new Person('Ann'); console.log(p.name, Person.name);`,
};

const options: ts.CompilerOptions = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 };

describe.skipIf(!hasCompiler())('Generic objects where anything will do, and names of classes', () => {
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
