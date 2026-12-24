import { describe, it, expect, afterAll } from 'vitest';
import { CppHarness } from './helpers/cpp.js';

/** Arguments and operands are what they were when JavaScript read them; the lines expected are Node's */
describe.each(['gc', 'ownership'] as const)('evaluation order (%s)', mode => {
  const harness = new CppHarness();
  afterAll(() => harness.dispose());

  it('a variable, field or element changed by a later argument is read as it was', () => {
    expect(harness.run(`let t = 10; const bump = () => ++t;
console.log(t, bump(), t);
console.log(t + bump(), bump() + t, t - bump());
let i = 0; const pair = (a: number, b: number) => \`\${a},\${b}\`;
console.log(pair(i, i++), pair(++i, i), i, pair(i, i += 5), i);
let s = 'a'; const grow = () => { s = s + 'b'; return s; };
console.log(s + grow(), s, grow(), s, \`\${s}|\${grow()}|\${s}\`);
const xs = [1, 2]; console.log(xs.length, xs.push(3), xs.length, xs);
let ys = [1]; const swap = () => { ys = [2]; return 0; }; console.log(ys, swap(), ys);
class C { n = 1; inc() { return ++this.n; } } const c = new C(); console.log(c.n, c.inc(), c.n, c);
const arr = [5, 6]; console.log(arr[0], arr[0] = 9, arr[0]);
class P { constructor(public a: number, public b: number) {} } let k = 1; console.log(new P(k, ++k), k);
const m = new Map<string, number>(); console.log(m.size, m.set('a', 1).size, m.size);
let v = 1; v = v + (v = 10); console.log(v); let w = 2; w += (w = 5); console.log(w, [w, ++w, w], { p: w, q: ++w });
let q = 'x'; const lengthen = () => { q += 'y'; return q; };
console.log(q.concat(lengthen()), q.indexOf(lengthen()), q);
let zs = [1]; const replace = () => { zs = [9]; return 2; }; zs.push(replace()); console.log(zs);
const all = [1, 2, 3]; all.push(all.pop()! + all.length); console.log(all);
const o = { n: 1 }; const touch = () => { o.n = 2; return 0; }; console.log(o, touch());
`, mode)).toEqual([
      `10 11 11`,
      `23 26 -1`,
      `0,0 2,2 2 2,7 7`,
      `aab ab abb abb abb|abbb|abbb`,
      `2 3 3 [ 1, 2, 3 ]`,
      `[ 1 ] 0 [ 2 ]`,
      `1 2 2 C { n: 2 }`,
      `5 9 9`,
      `P { a: 1, b: 2 } 2`,
      `0 1 1`,
      `11`,
      `7 [ 7, 8, 8 ] { p: 8, q: 9 }`,
      `xxy -1 xyy`,
      `[ 9 ]`,
      `[ 1, 2, 5 ]`,
      `{ n: 2 } 0`,
    ]);
  }, 120000);
});
