import { describe, it, expect, afterAll } from 'vitest';
import { CppHarness } from './helpers/cpp.js';

/**
 * `s = s + more` appends to `s` where it is when `more` cannot change `s`. Either way `s` reads as
 * it would under Node, inside a loop too; the lines expected are Node's
 */
describe.each(['gc', 'ownership'] as const)('appending to a string (%s)', mode => {
  const harness = new CppHarness();
  afterAll(() => harness.dispose());

  it('reads what has been appended so far, and what was there before the right side ran', () => {
    expect(harness.run(`let top = '';
for (let i = 0; i < 3; i++) { top = top + 'x'; console.log(i, top, top.length); }
for (let i = 0; i < 3; i++) { top = top + i.toString() + ',' + top.length; }
console.log(top);
function build(): string {
  let out = '';
  for (const c of ['a', 'b', 'c']) { out = out + c; console.log(out); }
  for (let i = 0; i < 2; i++) { out += out.toUpperCase(); }
  out = out + '|' + out;
  out += out;
  return out;
}
console.log(build());
function captured(): string {
  let s = 'a';
  const grow = () => { s = s + 'b'; return 'c'; };
  s = s + grow();
  console.log(s);
  s += grow() + s;
  return s;
}
console.log(captured());
let g = 'g';
function touch(): string { g = g + 't'; return 'u'; }
g = g + touch();
console.log(g);
g += touch();
console.log(g);
function own(): void {
  let w = 'w';
  w = w + (w = 'q');
  w += 1 + 2;
  w = w + 1 + 2;
  console.log(w);
}
own();
function param(p: string): string { p += 'p'; p = p + p.length; return p; }
console.log(param('z'));
function maybe(v: string | null): void {
  let m: string | null = v;
  if (m !== null) { m = m + '!'; m += m; console.log(m); }
}
maybe('k');
`, mode)).toEqual([
      "0 x 1",
      "1 xx 2",
      "2 xxx 3",
      "xxx0,31,62,9",
      "a",
      "ab",
      "abc",
      "abcABCABCABC|abcABCABCABCabcABCABCABC|abcABCABCABC",
      "ac",
      "accacb",
      "gu",
      "guu",
      "wq312",
      "zp2",
      "k!k!",
    ]);
  }, 120000);
});
