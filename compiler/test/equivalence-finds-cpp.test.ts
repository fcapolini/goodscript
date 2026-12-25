import { describe, it, expect, afterAll } from 'vitest';
import { CppHarness } from './helpers/cpp.js';

/** What the equivalence tests turned up; the lines expected are Node's */
describe.each(['gc', 'ownership'] as const)('what equivalence turned up (%s)', mode => {
  const harness = new CppHarness();
  afterAll(() => harness.dispose());

  it("methods of an integer", () => {
    expect(harness.run(`const i: integer = 3;
const k: integer53 = 4;
console.log(i.toString());
console.log(k.toString());
function f(n: integer): void { console.log(n.toString()); console.log(n.toFixed(1)); }
f(5);
const d: number = 6;
console.log(d.toString());
for (let i: integer = 0; i < 2; i = i + 1) { console.log(i.toString()); console.log("a" + i.toString()); console.log(i.toString() + "," + i.toString()); }
const j2: integer = 1;
console.log(j2.toString() + "," + j2.toString());
`, mode)).toEqual([
      "3",
      "4",
      "5",
      "5.0",
      "6",
      "0",
      "a0",
      "0,0",
      "1",
      "a1",
      "1,1",
      "1,1",
    ]);
  }, 120000);

  it('toString() of a boolean', () => {
    expect(harness.run(`const yes: boolean = 1 < 2;
console.log(yes.toString() + " " + (!yes).toString());
`, mode)).toEqual(['true false']);
  }, 120000);

  it("nested arrays and integers in number fields", () => {
    expect(harness.run(`const m: number[][] = [[1, 2], [3, 4]];
const n: integer[][] = [[1, 2], [3, 4]];
console.log(m, n);
interface Point { x: number; y: number; }
function make(a: integer, b: integer): Point { return { x: a, y: b }; }
console.log(make(1, 2).x);
`, mode)).toEqual([
      "[ [ 1, 2 ], [ 3, 4 ] ] [ [ 1, 2 ], [ 3, 4 ] ]",
      "1",
    ]);
  }, 120000);

  it("an object with more properties than are wanted", () => {
    expect(harness.run(`interface Named { name: string; }
function printName(o: Named): void { console.log(o.name); }
const p = { name: "Alice", age: 1 };
printName(p);
printName({ name: "Bob" });
interface Sized { size: number; }
function show(s: Sized): void { console.log(s.size); }
const big = { size: 3, label: "x" };
const small: Sized = big;
show(small);
console.log(big);
`, mode)).toEqual([
      "Alice",
      "Bob",
      "3",
      "{ size: 3, label: 'x' }",
    ]);
  }, 120000);

  it("nested functions that call each other", () => {
    expect(harness.run(`function outer(n: number): boolean {
  function isEven(x: number): boolean { if (x === 0) { return true; } return isOdd(x - 1); }
  function isOdd(x: number): boolean { if (x === 0) { return false; } return isEven(x - 1); }
  return isEven(n);
}
console.log(outer(4));
function three(n: number): string {
  function a(x: number): string { return x <= 0 ? "a" : b(x - 1); }
  function b(x: number): string { return x <= 0 ? "b" : c(x - 1); }
  function c(x: number): string { return x <= 0 ? "c" : a(x - 1); }
  const use = (): string => a(n);
  return [1, 2].map((k: number): string => b(k)).join("") + use() + a(n + 1);
}
console.log(three(4));
`, mode)).toEqual([
      "true",
      "cabc",
    ]);
  }, 120000);

  it("null written as null", () => {
    expect(harness.run(`function f(n: number): number | null { if (n > 0) { return n; } return null; }
console.log(f(5), f(-1));
console.log(\`\${f(-1)}|\` + f(-1) + "|" + String(f(-1)));
const x: string | null = null;
console.log(x);
let y: boolean | null = null;
console.log(y);
y = true;
console.log(y);
class C { name: string | null = null; }
console.log(new C().name);
interface P { n: number | null; }
const p: P = { n: null };
console.log(p.n);
function g(v: string | null): void { console.log(v); if (v !== null) { console.log(v.length); } console.log("v=" + v); }
g(null); g("ab");
const xs: (number | null)[] = [1, null];
for (const v of xs) { console.log(v); }
const m = new Map<string, number | null>();
m.set("a", 10); m.set("b", null);
console.log(m.get("a"), m.get("b"), m.get("c"));
function u(v?: string): void { console.log(v); }
u();
let z: number | undefined = undefined;
console.log(z);
`, mode)).toEqual([
      "5 null",
      "null|null|null",
      "null",
      "null",
      "true",
      "null",
      "null",
      "null",
      "v=null",
      "ab",
      "2",
      "v=ab",
      "1",
      "null",
      "10 null undefined",
      "undefined",
      "undefined",
    ]);
  }, 120000);
});
