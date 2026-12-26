/**
 * Numbers that C++ could take for integers of 32 bits
 *
 * `auto i = 0` is an int, and so is the length of an array: `i * i` and `xs.length * 100000` overflowed,
 * `i += 0.25` never moved and -i of 0 was 0. They are integers only where that makes no difference.
 */

import { describe, it, expect, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import ts from 'typescript';
import { CppHarness, hasCompiler, type Mode } from './helpers/cpp.js';

const CASES: Record<string, string> = {
  'products of constants': `
const year = 1000 * 60 * 60 * 24 * 365; console.log(year, 1000 * 1000 * 1000 * 1000, 30000 * 30000 * 30000);
console.log(20000 * 20000 * 20000 + 1, 32767 * 32767 * 4);`,
  'lengths and positions multiplied': `
const xs = new Array<number>(70000).fill(1); console.log(xs.length * xs.length, xs.length * 100000, xs.length * 32000, -xs.length * 32000);
const s = 'ab'.repeat(50000); console.log(s.length * s.length, s.length * 30000, s.lastIndexOf('b') * s.length);`,
  'a counter that moves by a fraction': `
let out = ''; for (let i = 0; i < 1; i += 0.25) out += i + ' '; console.log(out);`,
  'a counter that is multiplied': `
let out = ''; for (let i = 1; i <= 100000000000; i *= 10) out += i + ' '; console.log(out);`,
  'a counter that is halved': `
let out = ''; for (let i = 8; i > 0.4; i /= 2) out += i + ' '; console.log(out);`,
  'zero that is negative': `
for (let i = 0; i < 3; i++) console.log(-i, i * -1, 0 * -i); const xs: number[] = []; console.log(-xs.length, xs.length * -1, -0, 0 * -1);`,
  'counters that go past 32 bits': `
let k = 0; for (let i = 2147483600; i < 2147483700; i++) k++; console.log(k); let z = 0; for (let i = 0; i < 5000000000; i += 1000000000) z = i; console.log(z);`,
  'sizes that go below zero': `
const m = new Map<string, number>(); const st = new Set<number>(); console.log(m.size - 1, st.size - 5, m.size - 1 < 0, st.size * -2); const e: number[] = []; console.log(e.length - 1, e.length - 1 < 0, ''.length - 3);
for (let i = e.length - 1; i >= 0; i--) console.log('no'); console.log([1, 2].indexOf(9) * 70000 * 70000);`,
  'character codes and cubes': `
const t = 'z\\uffff'; let acc = 0; for (let i = 0; i < t.length; i++) acc = t.charCodeAt(i) * 65536 + t.charCodeAt(i); console.log(acc, t.charCodeAt(1) * t.charCodeAt(1));
const f = (n: number) => n * n; for (let i = 65536; i < 65537; i++) console.log(f(i)); for (let i = 32000; i < 32001; i++) { const o = { a: i * i * i }; console.log(o, Math.max(i * i * i, 1), [1].map(() => i * i * i)); }`,
  'sums of products': `
let r = 0; for (let i = 1; i < 40; i++) { let p = i; p = p * 100000; p *= i; r += p; } console.log(r); let h = 7; for (let i = 0; i < 9; i++) h = (h * 31 + i) % 1000000007; console.log(h);`,
  'counters in divisions, and set in the loop': `
for (let i = 1; i < 3; i++) console.log(i / 2, i % 2, i ** 40, (i + 0.5) * 2, 7 / 2, 1 / i); for (let x = 5; x > 0; x -= 1.5) console.log(x); let c = 0; for (let i = 0; i < 10; i++) { i = i * 1.5; c++; } console.log(c);`,
  'counters in closures, and bounds that are not known': `
for (let i = 0; i < 2; i++) { const g = () => i * 100000 * 100000; console.log(g()); } for (let i = 0; i < 3; i++) { let q = i; q += 0.5; console.log(q, i + 0.5); } const n = 3e9; let seen = 0; for (let i = n; i < n + 3; i++) seen++; console.log(seen);
for (let i = 10; i-- > 0; ) if (i === 8) break; let w = 0; for (let i = 1; i < 1e10; i = i * 7 + 1) w = i; console.log(w);`,
  'integers in lists': `
const xs = [1, 2, 3]; const s = 'abc';
for (let i = 0; i < 2; i++) console.log([i, i + 1], [i], [xs.length, 0.5], [xs.indexOf(3)]);
const show = (...ns: number[]) => ns.length; console.log(show(xs.length, 2), show(xs.length));
const m = new Map<string, number>([['a', xs.length], ['b', s.length]]); console.log(m, new Set([xs.length, 5]));
const t: [number, string] = [xs.length, 'q']; const o = { n: xs.length, ns: [xs.length, s.length] }; console.log(t, o, [[xs.length]]);
const r: Record<string, number> = { a: s.length, b: 2 }; console.log(r, [xs.length > 2 ? xs.length : 1, 4], [-xs.length, xs.length - 1]);`,
  'counters that end where an int does': `
let c = 0;
for (let i = 2147483640; i <= 2147483647; ++i) if (++c > 12) break; console.log(c); c = 0;
for (let i = -2147483640; i >= -2147483648; i--) if (++c > 12) break; console.log(c); c = 0;
for (let i = 0; i <= 2147483647; i += 1000000000) if (++c > 12) break; console.log(c); c = 0;
for (let i = 1; i <= 2147483647; i *= 2) if (++c > 40) break; console.log(c); c = 0;
for (let i = 2147483000; i < 2147483647; i += 500) if (++c > 12) break; console.log(c); c = 0;
const K = 2147483647; for (let i = 2147483645; i <= K; i++) if (++c > 12) break; console.log(c);`,
  'squares of counters': `
let top = 0;
for (let i = 0; i < 100000; i++) { const sq = i * i; if (sq > top) top = sq; }
console.log(top);
let sum = 0;
for (let i = 0; i < 70000; i++) sum += i * i;
console.log(sum);
for (let i = 3000000; i < 3000001; i++) console.log(i * 1000, i * i, i * 2 + 1, i + 2147483647, -i * 1000);
for (let i = 60000; i < 60001; i++) for (let j = 50000; j < 50001; j++) console.log(i * j, i * j + 1, [i * j], \`\${i * j}\`);`,
  'a factor that is searched for': `
const phi = (n: number): number => {
  let result = n;
  for (let i = 2; i * i <= n; i++) {
    if (n % i === 0) { while (n % i === 0) n = Math.floor(n / i); result -= Math.floor(result / i); }
  }
  if (n > 1) result -= Math.floor(result / n);
  return result;
};
console.log(phi(4), phi(9), phi(36));`,
};

/**
 * A program of loops and sums made up at random, the same for a seed. What they print, and how often they
 * turn, tells an integer from a double
 */
function madeUp(seed: number): string {
  const random = (): number => (seed = (seed * 48271) % 2147483647) / 2147483647;
  const pick = <T>(...of: T[]): T => of[Math.floor(random() * of.length)];
  const terms = ['xs.length', 'text.length', 'none.length', 'five', 'large', 'half', 'text.charCodeAt(5)', 'xs.indexOf(9)', 'xs[2]'];
  const sum = (names: string[], depth: number): string => {
    if (depth === 0 || random() < 0.2) return random() < 0.7 ? pick(...names) : pick('0', '1', '3', '1000', '32767', '65536', '2147483647', '5000000000');
    const [a, b] = [sum(names, depth - 1), sum(names, depth - 1)];
    return random() < 0.1 ? `(- ${a})` : `(${a} ${pick('+', '-', '*', '*')} ${b})`;
  };
  const loop = (id: string, around: string[]): string => {
    const i = `i${id}`;
    const up = random() < 0.65;
    const sign = up ? '+' : '-';
    const start = up ? pick('0', '0', '1', '-3', 'five', 'xs.length - 1', '2147483600', 'half', ...around) : pick('xs.length - 1', '10', '32767', '-2147483600', 'xs.length * 3');
    const end = up ? pick('xs.length', 'xs.length', 'five', 'large', 'text.length * 2', '2147483647', '2147483650', '5000000000', 'Math.min(five, xs.length)', '10.5')
      : pick('0', '0', '-5', '-half', '-2147483648', '-5000000000', '-xs.length');
    const step = pick(`${i}${sign}${sign}`, `${i}${sign}${sign}`, `${i} ${sign}= 2`, `${i} ${sign}= 30000`, `${i} ${sign}= 1000000000`, `${i} ${sign}= 0.5`,
      `${i} ${sign}= five`, `${i} *= 2`, `${i} /= 2`, `${i} = ${i} * 2 + 1`);
    const own = random() < 0.3 ? `if (turns${id} % 3 === 1) ${pick(`${i}++`, `${i}--`, `${i} += 0.25`, `${i} = ${i} + 5`, `${i} = xs.length`)};` : '';
    const names = [...around, i, i, ...terms];
    return `let turns${id} = 0;
for (let ${i} = ${start}; ${i} ${up ? pick('<', '<=') : pick('>', '>=')} ${end}; ${step}) {
  if (++turns${id} > 12) break;
  ${own}
  console.log('${id}', ${sum(names, 1)}, ${sum(names, 2)}, ${sum(names, 3)}, [${sum(names, 1)}, ${i}]);
  ${around.length === 0 && random() < 0.4 ? loop(`${id}_`, [i]) : ''}
}
console.log('${id}', turns${id});`;
  };
  return `const xs = [3, 1, 4, 1, 5, 9, 2, 6], none: number[] = [], text = 'hello\\u20ac world', five = 5, large = 70000, half = 0.5;
${Array.from({ length: 60 }, (_, n) => loop(String(n), [])).join('\n')}`;
}

describe.skipIf(!hasCompiler())('Whole numbers', () => {
  const cpp = new CppHarness();
  afterAll(() => cpp.dispose());

  /** (optimized, as it is then that an overflow does the most harm; and a loop may be one that never ends) */
  const same = (code: string, mode: Mode, flags = ['-O1']): void => {
    const source = `${code}\nexport {};\n`;
    const js = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 } }).outputText;
    const node = execFileSync('node', ['--input-type=module', '-e', js]).toString();
    expect(execFileSync(cpp.build(source, mode, c => c, flags), { timeout: 20000 }).toString()).toBe(node);
  };

  for (const mode of ['gc', 'ownership'] as Mode[]) {
    it.each(Object.entries(CASES))(`%s (${mode})`, (_, code) => same(code, mode), 60000);
    it.each([1, 2])(`programs made up at random, %i (${mode})`, seed =>
      same(madeUp(seed), mode, ['-O1', '-fsanitize=signed-integer-overflow', '-fno-sanitize-recover=all']), 90000);
  }

  /** The type each loop counts in */
  const counters = (code: string): string[] =>
    [...cpp.generate(`const xs = [1, 2], ten = 10;\n${code}\nexport {};\n`, 'gc').files.values()].join('\n').match(/(?<=for \()\w+(?= \w+ =)/g) ?? [];

  it('are counted as integers where they stay small', () => {
    expect(counters(`
for (let i = 0; i < xs.length; i++) xs[i] = i;
for (let i = xs.length - 1; i >= 0; i--) xs[i] = i;
for (let i = 0; i < ten; i += 2) for (let j = i + 1; j <= ten; ++j) console.log(j);
for (let i = 0; i < Math.min(ten, xs.length) && xs[i] > 0; i++) if (i === 1) i++;`)).toEqual(['auto', 'auto', 'auto', 'auto', 'auto']);
  });

  it('are counted as doubles where they may not', () => {
    expect(counters(`
function f(n: number): void { for (let i = 0; i < n; i++) console.log(i); }
for (let i = 0; i < 1; i += 0.25) f(i);
for (let i = 1; i < ten; i *= 2) f(i);
for (let i = 0; i < 3000000000; i++) f(i);
for (let i = 0; i < ten; i++) while (xs[i] > 0) i++;`)).toEqual(['double', 'double', 'double', 'double', 'double']);
  });
});
