/**
 * They have their values from where the class is, and each time the program comes by
 */

import { describe, it, expect, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import ts from 'typescript';
import { CppHarness, hasCompiler, type Mode } from './helpers/cpp.js';

const CASES: Record<string, string> = {
  'have their values in time': `
{ class T { static count = 10; static next(): number { return ++T.count; } } console.log(T.next(), T.next()); }
function x(): string { class T { static count = 0; static next(): number { return ++T.count; } } return T.next() + ' ' + T.next(); } function y(): string { class T { static count = 10; static next(): number { return ++T.count; } } return T.next() + ' ' + T.next(); } console.log(x(), y(), x());`,
  'of every type, in loops, methods and arrows': `
function reg(name: string): string { class Reg { static items: string[] = []; static last?: string; static one: Reg | null = null; static get(): Reg { if (!Reg.one) Reg.one = new Reg(); return Reg.one; } add(n: string): number { const before = Reg.last; Reg.last = n; Reg.items.push(n); return Reg.items.length + (before === undefined ? 0 : 100); } } Reg.get().add(name); return Reg.items.join() + Reg.get().add('z') + Reg.last; }
console.log(reg('a'), reg('b')); for (let i = 0; i < 2; i++) { class Cn { static n = 0; static readonly K = 'k'; } Cn.n += 5; const inc = () => { Cn.n++; }; inc(); console.log(Cn.n, Cn.K); }
class Top { m(): number { class In { static v = [1]; } In.v.push(2); return In.v.length; } } const t = new Top(); console.log(t.m(), t.m()); const arrow = (): number => { class In { static v = 3; static w = In.v * 2; } return ++In.v + In.w; }; console.log(arrow(), arrow());
{ class Z { static q = new Map<string, number>([['a', 1]]); } console.log(Z.q.get('a')); }`,
};

const options: ts.CompilerOptions = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 };

describe.skipIf(!hasCompiler())('Static properties of a class in a function or block', () => {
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
