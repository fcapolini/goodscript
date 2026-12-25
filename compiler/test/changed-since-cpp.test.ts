/**
 * What a function changes behind TypeScript's back: it takes a variable to hold what it was last
 * seen to be given, or found to be, also past a call that gives it something else
 */

import { describe, it, expect, afterAll } from 'vitest';
import ts from 'typescript';
import { execFileSync } from 'node:child_process';
import { CppHarness, hasCompiler, type Mode } from './helpers/cpp.js';

const PRELUDE = `
class P { n: number = 1; }
class H { x: string | number = 'a'; o: number | undefined = 1; p: P | string = new P(); set(): void { this.x = 7; this.o = undefined; this.p = 'pp'; } }
let v: P | number = new P(); let s: string | number = 'text'; let b: boolean | string | null = true; let z: string | null = 'zz'; let u: number | undefined = 3;
let k: string | number | null = 'kk'; let q: string | number | boolean = true;
function change(): void { v = 4; s = 5; b = 'now'; z = null; u = undefined; k = null; q = 'q'; }
`;

/** Printed as Node prints it */
const SAME: Record<string, string> = {
  'typeof of variables': `change(); console.log(typeof v, typeof s, typeof b, typeof z, typeof u, typeof k, typeof q);`,
  'typeof before and after': `console.log(typeof v, typeof s, typeof z, typeof u, typeof k); change(); console.log(typeof (v), typeof ((s)));`,
  'typeof of fields': `const h = new H(); h.x = 'b'; h.o = 5; h.p = new P(); console.log(typeof h.x, typeof h.o, typeof h.p); h.set(); console.log(typeof h.x, typeof h.o, typeof h.p);`,
  'typeof in a test': `s = 'again'; change(); if (typeof s === 'number') console.log('a number'); else console.log('not one');`,
  'typeof of what a closure changes': `function f(): void { let x: string | number = 'x'; const g = (): void => { x = 1; }; g(); console.log(typeof x, x); } f();`,
  'typeof of what was tested': `if (typeof s === 'string') { change(); console.log(typeof s, s); } if (z !== null) console.log('there'); else console.log('gone');`,
  'typeof of what is null': `function f(x: string | null, y: string | number | null, w: number | undefined): void { console.log(typeof x, typeof y, typeof w, x, y, w); } f(null, null, undefined); f('a', 1, 2);`,
  'printed': `change(); console.log(v, s, b, z, u, k, q);`,
  'printed, as fields': `const h = new H(); h.x = 'b'; h.o = 5; h.p = 'x'; h.set(); console.log(h.x, h.o, h.p);`,
  'in a template and a string': 'change(); console.log(`${s} ${b} ${z} ${u} ${k}`, String(s), String(z), s + "!", "<" + k + ">");',
  'of a kind that has no text': `let d: Date | string | (() => number) | RegExp = 'd'; const g = (): void => { d = new Date(5); }; console.log(typeof d, d, 'is ' + d, \`\${d}\`);
g(); console.log(typeof d); d = () => 1; console.log(typeof d); d = /a/; console.log(typeof d, d.test('a'));`,
  'of a list or an object': `let d: number[] | string | P | Map<string, number> = [1, 2]; const g = (): void => { d = 'x'; }; const m = (): void => { d = new Map<string, number>(); };
console.log(typeof d, d, 'is ' + d, d.length); g(); console.log(typeof d, d, 'is ' + d, String(d)); m(); console.log(typeof d, d, 'is ' + d);`,
  'left as they were': `console.log(typeof v, s, b, z, u, k, q, s.length, z.length, u + 1); s += '!'; console.log(s, s + 1);`,
};

/** Where one type is needed, another is a TypeError */
const TYPE_ERRORS: Record<string, string> = {
  'a method of a string': `console.log(s.toUpperCase());`,
  'the length of what is null': `console.log(z.length);`,
  'a variable of one type': `const t: string = s; console.log(t);`,
  'a field of an object': `console.log(v.n);`,
  'a sum': `console.log(s + 1);`,
  'some of its types': `const t: string | number = k; console.log(t);`,
};

const options: ts.CompilerOptions = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 };

describe.skipIf(!hasCompiler())('A variable that a function has changed', () => {
  const cpp = new CppHarness();
  afterAll(() => cpp.dispose());

  // (one program for all, as each takes a while to build)
  const each = (cases: Record<string, string>, wrap: (code: string) => string) => Object.entries(cases).map(([name, code], i) =>
    `function case${i}(): void { v = new P(); s = 'text'; b = true; z = 'zz'; u = 3; k = 'kk'; q = true;\nconsole.log(${JSON.stringify(`# ${name}`)});\n${wrap(code)} }\ncase${i}();`).join('\n');

  for (const mode of ['gc', 'ownership'] as Mode[]) {
    it(`is printed, and asked its type, as Node does (${mode})`, () => {
      const source = `${PRELUDE}${each(SAME, c => c)}\nexport {};\n`;
      const js = ts.transpileModule(source, { compilerOptions: options }).outputText;
      const node = execFileSync('node', ['--input-type=module', '-e', js]).toString().trim().split('\n');
      expect(cpp.run(source, mode)).toEqual(node);
    }, 60000);

    it(`is a TypeError where it has to be of another type (${mode})`, () => {
      const lines = cpp.run(`${PRELUDE}${each(TYPE_ERRORS, c => `change(); try { ${c} } catch (e) { console.log(e instanceof TypeError); }`)}\nexport {};\n`, mode);
      expect(lines).toEqual(Object.keys(TYPE_ERRORS).flatMap(name => [`# ${name}`, 'true']));
    }, 60000);
  }
});
