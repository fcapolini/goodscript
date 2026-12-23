/**
 * What is true: not false, 0, NaN, "" or nothing. The expected lines are those
 * Node prints for the same program.
 */

import { describe, it, expect, afterAll } from 'vitest';
import { CppHarness, hasCompiler, type Mode } from './helpers/cpp.js';

const programs: Array<[string, string, string[]]> = [
  ['test an optional string', `
function f0(v?: string): void { if (v) console.log('T'); else console.log('F'); }
f0('');
f0('a');
f0();
function f1(v?: string): void { console.log(v ? 'T' : 'F'); }
f1('');
f1('a');
f1();
function f2(v?: string): void { console.log(!v, !!v); }
f2('');
f2('a');
f2();
function f3(v?: string): void { let n = 0; while (v) { n++; break; } console.log(n); }
f3('');
f3('a');
f3();
function f4(v?: string): void { console.log(Boolean(v)); }
f4('');
f4('a');
f4();
function f5(v?: string): void { console.log(v || 'other'); }
f5('');
f5('a');
f5();
function f6(v?: string): void { console.log(v && 'and'); }
f6('');
f6('a');
f6();
function f7(v?: string): void { if (!v) { console.log('F'); return; } console.log('T', v); }
f7('');
f7('a');
f7();
function f8(v?: string): void { let k = 0; for (; v && k < 2; k++) {} console.log(k); }
f8('');
f8('a');
f8();
`, ['F', 'T', 'F', 'F', 'T', 'F', 'true false', 'false true', 'true false', '0', '1', '0', 'false', 'true', 'false', 'other', 'a', 'other', '', 'and', 'undefined', 'F', 'T a', 'F', '0', '2', '0']],

  ['test an optional number', `
function f0(v?: number): void { if (v) console.log('T'); else console.log('F'); }
f0(0);
f0(1);
f0(Number('x'));
f0();
function f1(v?: number): void { console.log(v ? 'T' : 'F'); }
f1(0);
f1(1);
f1(Number('x'));
f1();
function f2(v?: number): void { console.log(!v, !!v); }
f2(0);
f2(1);
f2(Number('x'));
f2();
function f3(v?: number): void { let n = 0; while (v) { n++; break; } console.log(n); }
f3(0);
f3(1);
f3(Number('x'));
f3();
function f4(v?: number): void { console.log(Boolean(v)); }
f4(0);
f4(1);
f4(Number('x'));
f4();
function f5(v?: number): void { console.log(v || 'other'); }
f5(0);
f5(1);
f5(Number('x'));
f5();
function f6(v?: number): void { console.log(v && 'and'); }
f6(0);
f6(1);
f6(Number('x'));
f6();
function f7(v?: number): void { if (!v) { console.log('F'); return; } console.log('T', v); }
f7(0);
f7(1);
f7(Number('x'));
f7();
function f8(v?: number): void { let k = 0; for (; v && k < 2; k++) {} console.log(k); }
f8(0);
f8(1);
f8(Number('x'));
f8();
`, ['F', 'T', 'F', 'F', 'F', 'T', 'F', 'F', 'true false', 'false true', 'true false', 'true false', '0', '1', '0', '0', 'false', 'true', 'false', 'false', 'other', '1', 'other', 'other', '0', 'and', 'NaN', 'undefined', 'F', 'T 1', 'F', 'F', '0', '2', '0', '0']],

  ['test a string', `
function f0(v: string): void { if (v) console.log('T'); else console.log('F'); }
f0('');
f0('a');
function f1(v: string): void { console.log(v ? 'T' : 'F'); }
f1('');
f1('a');
function f2(v: string): void { console.log(!v, !!v); }
f2('');
f2('a');
function f3(v: string): void { let n = 0; while (v) { n++; break; } console.log(n); }
f3('');
f3('a');
function f4(v: string): void { console.log(Boolean(v)); }
f4('');
f4('a');
function f5(v: string): void { console.log(v || 'other'); }
f5('');
f5('a');
function f6(v: string): void { console.log(v && 'and'); }
f6('');
f6('a');
function f7(v: string): void { if (!v) { console.log('F'); return; } console.log('T', v); }
f7('');
f7('a');
function f8(v: string): void { let k = 0; for (; v && k < 2; k++) {} console.log(k); }
f8('');
f8('a');
`, ['F', 'T', 'F', 'T', 'true false', 'false true', '0', '1', 'false', 'true', 'other', 'a', '', 'and', 'F', 'T a', '0', '2']],

  ['test a number', `
function f0(v: number): void { if (v) console.log('T'); else console.log('F'); }
f0(0);
f0(1);
f0(Number('x'));
function f1(v: number): void { console.log(v ? 'T' : 'F'); }
f1(0);
f1(1);
f1(Number('x'));
function f2(v: number): void { console.log(!v, !!v); }
f2(0);
f2(1);
f2(Number('x'));
function f3(v: number): void { let n = 0; while (v) { n++; break; } console.log(n); }
f3(0);
f3(1);
f3(Number('x'));
function f4(v: number): void { console.log(Boolean(v)); }
f4(0);
f4(1);
f4(Number('x'));
function f5(v: number): void { console.log(v || 'other'); }
f5(0);
f5(1);
f5(Number('x'));
function f6(v: number): void { console.log(v && 'and'); }
f6(0);
f6(1);
f6(Number('x'));
function f7(v: number): void { if (!v) { console.log('F'); return; } console.log('T', v); }
f7(0);
f7(1);
f7(Number('x'));
function f8(v: number): void { let k = 0; for (; v && k < 2; k++) {} console.log(k); }
f8(0);
f8(1);
f8(Number('x'));
`, ['F', 'T', 'F', 'F', 'T', 'F', 'true false', 'false true', 'true false', '0', '1', '0', 'false', 'true', 'false', 'other', '1', 'other', '0', 'and', 'NaN', 'F', 'T 1', 'F', '0', '2', '0']],

  ['give one of the operands of || and &&', `
function name(n?: string): string { return n || 'anon'; }
console.log(name(), name(''), name('bo'));
function count(n?: number): number { return n || 10; }
console.log(count(), count(0), count(3));
const a = '', b = 'x', z = 0;
console.log(a || b, a && b, b && a, z || 5, z && 5, 3 || 4, 3 && 4);
console.log(a || z || 'last', b && z && 'no');
let s = ''; s ||= 'filled'; let n = 1; n &&= 7; let e = 0; e ||= 2;
console.log(s, n, e);
const m = new Map<string, number[]>([['k', [1]]]);
console.log((m.get('z') || []).length, (m.get('k') || []).length);
class U { name = ''; tags: string[] = []; }
function show(u?: U): void {
  console.log(u && u.name, u && u.tags.length, u?.name || 'none');
  if (u && !u.name) console.log('unnamed');
}
show(new U()); show();
const found: U | undefined = undefined;
const user: U = found || new U();
console.log(user.tags.length);
`, ['anon anon bo', '10 10 3', 'x   5 0 3 4', 'last 0', 'filled 7 2', '0 1', ' 0 none', 'unnamed', 'undefined undefined none', '0']],

  ['test booleans, bigints, arrays, unions and loop counters', `
function f(b?: boolean): string { return b ? 'y' : 'n'; }
console.log(f(), f(false), f(true));
const big = 0n, notNum = Number("x");
if (big) console.log('big'); else console.log('zero big');
console.log(notNum ? 'y' : 'n', !notNum);
const empty: number[] = [];
if (empty) console.log('arrays are true');
console.log(Boolean(''), Boolean(empty), Boolean(notNum), !!'a', !!0);
console.log([0, 1, 2].filter(x => x), ['', 'a'].filter(Boolean), [0, 0].some(x => x), [1, 2].every(x => x), [0, 3].find(x => x), ['', 'q'].findIndex(x => x));
const u: number | string = '';
console.log(u ? 'y' : 'n', !u);
let k = 3; while (k) k--; console.log(k);
let d = 2; do { d--; } while (d); console.log(d);
for (let i = 3; i; i--) console.log(i);
function g(x?: number, y?: string): void { if (x && y) console.log('both', x, y); else if (x || y) console.log('one'); else console.log('neither'); }
g(1, 'a'); g(0, 'a'); g(0, ''); g();
`, ['n n y', 'zero big', 'n true', 'arrays are true', 'false true false true false', '[ 1, 2 ] [ \'a\' ] false true 3 1', 'n true', '0', '0', '3', '2', '1', 'both 1 a', 'one', 'neither', 'neither']],

  ['evaluate the right side of || and && only when needed', `
function side(v: string): string { console.log('eval', v); return v; }
console.log(side('a') || side('b'));
console.log(side('') || side('c'));
console.log(side('') && side('d'));
async function get(v: number): Promise<number> { return v; }
async function main(): Promise<void> {
  const z = 0;
  console.log(z || await get(4));
  if (await get(0) || await get(1)) console.log('yes');
  console.log(!(await get(0)));
}
main();
`, ['eval a', 'a', 'eval ', 'eval c', 'c', 'eval ', '', '4', 'yes', 'true']],

];

describe.skipIf(!hasCompiler()).each<Mode>(['gc', 'ownership'])('Truthiness (%s)', mode => {
  const cpp = new CppHarness();
  afterAll(() => cpp.dispose());

  it.each(programs)('should %s', (_, source, expected) => {
    expect(cpp.run(source, mode)).toEqual(expected);
  }, 120000);
});
