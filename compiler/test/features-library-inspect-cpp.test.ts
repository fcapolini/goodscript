import { describe, it, expect, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import { CppHarness, hasCompiler, type Mode } from './helpers/cpp.js';

const harness = new CppHarness();
afterAll(() => harness.dispose());

// (not trimmed: what console.log indents is part of what is checked)
const run = (source: string, mode: Mode): string[] =>
  execFileSync(harness.build(source, mode)).toString().replace(/\n$/, '').split('\n');

// The expected lines are what Node writes for the same program
describe.skipIf(!hasCompiler()).each(['gc', 'ownership'] as const)(
  'library methods and console.log (%s)',
  mode => {
    it('has the array methods that search from the end or copy', () => {
      expect(run(`
const xs = [3, 1, 2];
console.log(xs.reverse().join(), [...xs].sort((a, b) => a - b).join(), xs.includes(2), xs.lastIndexOf(1));
console.log(xs.reduceRight((a, b) => a + b, 0), xs.findLast(x => x > 0), xs.findLastIndex(x => x > 0));
console.log(xs.toSorted().join(), xs.toReversed().join(), xs.with(0, 9).join());
      `, mode)).toEqual([
        "2,1,3 1,2,3 true 1",
        "6 3 2",
        "1,2,3 3,1,2 9,1,3",
      ]);
    });

    it('has trimStart, trimEnd, localeCompare, parseInt and parseFloat', () => {
      expect(run(`
const s = "  Hello, World  ";
console.log(s.trimStart() + "|", s.trimEnd() + "|", s.padStart(20, "*"), "ab".repeat(3), "abc".localeCompare("abd"));
console.log("a-b-c".replaceAll("-", "+"), "abc".at(-1), "abc".startsWith("ab"), [..."hi"].join("."));
console.log((1234.5678).toFixed(2), (0.000123).toExponential(2), (123.456).toPrecision(4), parseInt("42px"), parseFloat("3.14abc"));
      `, mode)).toEqual([
        "Hello, World  |   Hello, World| ****  Hello, World   ababab -1",
        "a+b+c c true h.i",
        "1234.57 1.23e-4 123.5 42 3.14",
      ]);
    });

    it('takes a pattern apart in an arrow, and tells an empty array from a missing one', () => {
      expect(run(`
const m = new Map<string, number[]>();
for (const w of ["aa", "b", "aa"]) { const l = m.get(w) ?? []; l.push(w.length); m.set(w, l); }
console.log([...m.entries()].map(([k, v]) => \`\${k}:\${v.join("+")}\`).join());
console.log(Array.from(m.keys()).sort().join(), Object.fromEntries(m).b.length);
      `, mode)).toEqual([
        "aa:2+2,b:1",
        "aa,b 1",
      ]);
    });

    it('reads an object as its toString() says, and by the name of its class', () => {
      expect(run(`
abstract class Shape { abstract area(): number; describe() { return \`\${this.constructor.name} \${this.area()}\`; } }
class Sq extends Shape { constructor(private s: number) { super(); } area() { return this.s ** 2; } override toString() { return "Sq(" + this.s + ")"; } }
const q = new Sq(3);
console.log(q.describe());
console.log(\`\${q}\`, String(q));
      `, mode)).toEqual([
        "Sq 9",
        "Sq(3) Sq(3)",
      ]);
    });

    it('compiles a switch that leaves never over', () => {
      expect(run(`
type State = { kind: "idle" } | { kind: "busy"; job: string };
const run = (s: State): string => { switch (s.kind) { case "idle": return "-"; case "busy": return s.job; default: const never: never = s; return never; } };
console.log(run({ kind: "busy", job: "x" }), run({ kind: "idle" }));
      `, mode)).toEqual([
        "x -",
      ]);
    });

    it('indents JSON', () => {
      expect(run(`
const data = [{ name: "a", age: 30, tags: ["x"] }, { name: "b", age: 20, tags: [] as string[] }];
data.sort((a, b) => a.age - b.age);
console.log(data.map(d => d.name).join());
const grouped = data.reduce<Record<string, number>>((acc, d) => { acc[d.name] = (acc[d.name] ?? 0) + d.age; return acc; }, {});
console.log(JSON.stringify(grouped), JSON.stringify(data, null, 2));
      `, mode)).toEqual([
        "b,a",
        "{\"b\":20,\"a\":30} [",
        "  {",
        "    \"name\": \"b\",",
        "    \"age\": 20,",
        "    \"tags\": []",
        "  },",
        "  {",
        "    \"name\": \"a\",",
        "    \"age\": 30,",
        "    \"tags\": [",
        "      \"x\"",
        "    ]",
        "  }",
        "]",
      ]);
    });

    it('compiles generic arrows', () => {
      expect(run(`
function sum(...xs: number[]): number { return xs.reduce((a, b) => a + b, 0); }
const apply = <T, R>(x: T, f: (t: T) => R): R => f(x);
console.log(apply(3, n => sum(n, n)), apply("a", c => c.toUpperCase()));
const compose = (f: (n: number) => number, g: (n: number) => number) => (n: number) => f(g(n));
console.log(compose(x => x + 1, x => x * 2)(5));
function memo(f: (n: number) => number) { const c = new Map<number, number>(); return (n: number) => { if (!c.has(n)) c.set(n, f(n)); return c.get(n)!; }; }
console.log(memo(n => n * n)(4));
      `, mode)).toEqual([
        "6 A",
        "11",
        "16",
      ]);
    });

    it('has the rest of Math', () => {
      expect(run(`
class Node2 { next: Node2 | null = null; constructor(public v: number) {} }
let head: Node2 | null = null;
for (let i = 0; i < 3; i++) { const n: Node2 = new Node2(i); n.next = head; head = n; }
for (let c = head; c; c = c.next) console.log(c.v);
let [a, b] = [1, 2]; [a, b] = [b, a];
console.log(a, b, Math.hypot(3, 4), Math.trunc(-1.5), Math.sign(-3), Math.log2(8), Math.cbrt(27), Math.clz32(1));
      `, mode)).toEqual([
        "2",
        "1",
        "0",
        "2 1 5 -1 -1 3 3 31",
      ]);
    });

    it('writes arrays, objects, maps and instances as Node does', () => {
      expect(run(`
console.log([1,2,3], ["a","it's"], [], [true, false], [[1,[2,[3,[4]]]]]);
console.log({ a: 1, b: "x", c: [1], d: { e: { f: { g: 1 } } } });
console.log(new Map([["a", 1], ["b", 2]]), new Set(["x"]), null, -0, [-0, 1.5, NaN]);
console.log(Array.from({ length: 30 }, (_, i) => i * 7));
console.log(Array.from({ length: 120 }, (_, i) => i));
console.log(["alpha","beta","gamma","delta","epsilon","zeta","eta","theta","iota","kappa","lambda","mu"]);
class P { x = 1; y = "why"; z: P | null = null; }
console.log(new P(), [new P(), new P()]);
console.log([{ name: "alice", age: 30, tags: ["admin", "user"] }, { name: "bob", age: 25, tags: [] as string[] }]);
const big = { alpha: "aaaaaaaaaaaaaaaaaaaa", beta: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", gamma: 3 };
console.log(big);
console.log("label:", [1, 2], "s", 3, true);
console.log([[1,2,3],[4,5,6],[7,8,9]]);
console.log(new Map([["k", [{ a: 1 }]]]));
      `, mode)).toEqual([
        "[ 1, 2, 3 ] [ 'a', \"it's\" ] [] [ true, false ] [ [ 1, [ 2, [Array] ] ] ]",
        "{ a: 1, b: 'x', c: [ 1 ], d: { e: { f: [Object] } } }",
        "Map(2) { 'a' => 1, 'b' => 2 } Set(1) { 'x' } null -0 [ -0, 1.5, NaN ]",
        "[",
        "    0,   7,  14,  21,  28,  35,  42,  49,",
        "   56,  63,  70,  77,  84,  91,  98, 105,",
        "  112, 119, 126, 133, 140, 147, 154, 161,",
        "  168, 175, 182, 189, 196, 203",
        "]",
        "[",
        "   0,  1,  2,  3,  4,  5,  6,  7,  8,  9, 10, 11,",
        "  12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23,",
        "  24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35,",
        "  36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46, 47,",
        "  48, 49, 50, 51, 52, 53, 54, 55, 56, 57, 58, 59,",
        "  60, 61, 62, 63, 64, 65, 66, 67, 68, 69, 70, 71,",
        "  72, 73, 74, 75, 76, 77, 78, 79, 80, 81, 82, 83,",
        "  84, 85, 86, 87, 88, 89, 90, 91, 92, 93, 94, 95,",
        "  96, 97, 98, 99,",
        "  ... 20 more items",
        "]",
        "[",
        "  'alpha',   'beta',",
        "  'gamma',   'delta',",
        "  'epsilon', 'zeta',",
        "  'eta',     'theta',",
        "  'iota',    'kappa',",
        "  'lambda',  'mu'",
        "]",
        "P { x: 1, y: 'why', z: null } [ P { x: 1, y: 'why', z: null }, P { x: 1, y: 'why', z: null } ]",
        "[",
        "  { name: 'alice', age: 30, tags: [ 'admin', 'user' ] },",
        "  { name: 'bob', age: 25, tags: [] }",
        "]",
        "{",
        "  alpha: 'aaaaaaaaaaaaaaaaaaaa',",
        "  beta: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',",
        "  gamma: 3",
        "}",
        "label: [ 1, 2 ] s 3 true",
        "[ [ 1, 2, 3 ], [ 4, 5, 6 ], [ 7, 8, 9 ] ]",
        "Map(1) { 'k' => [ { a: 1 } ] }",
      ]);
    });

    it('sets long arrays out in columns as Node does', () => {
      expect(run(`
console.log(Array.from({ length: 27 }, (_, i) => "w".repeat(i % 5 + 1)));
console.log(Array.from({ length: 8 }, (_, i) => i * 1000.5), [-0, 100, -5, 3, 4, 5, 6, 7]);
console.log({ list: Array.from({ length: 40 }, (_, i) => i), name: "n" });
console.log([[1, "a"], [2, "b"]], new Set(Array.from({ length: 30 }, (_, i) => i)));
enum C { R, G }
console.log([C.R, C.G], [true,true,true,true,true,true,true,true,true,true,true,true,true,true,true,true,true,true,true,true,true,true,true,true,true,true,true,true]);
      `, mode)).toEqual([
        "[",
        "  'w',     'ww',    'www',   'wwww',",
        "  'wwwww', 'w',     'ww',    'www',",
        "  'wwww',  'wwwww', 'w',     'ww',",
        "  'www',   'wwww',  'wwwww', 'w',",
        "  'ww',    'www',   'wwww',  'wwwww',",
        "  'w',     'ww',    'www',   'wwww',",
        "  'wwwww', 'w',     'ww'",
        "]",
        "[",
        "     0, 1000.5,",
        "  2001, 3001.5,",
        "  4002, 5002.5,",
        "  6003, 7003.5",
        "] [",
        "  -0, 100, -5, 3,",
        "   4,   5,  6, 7",
        "]",
        "{",
        "  list: [",
        "     0,  1,  2,  3,  4,  5,  6,  7,  8,  9,",
        "    10, 11, 12, 13, 14, 15, 16, 17, 18, 19,",
        "    20, 21, 22, 23, 24, 25, 26, 27, 28, 29,",
        "    30, 31, 32, 33, 34, 35, 36, 37, 38, 39",
        "  ],",
        "  name: 'n'",
        "}",
        "[ [ 1, 'a' ], [ 2, 'b' ] ] Set(30) {",
        "  0,",
        "  1,",
        "  2,",
        "  3,",
        "  4,",
        "  5,",
        "  6,",
        "  7,",
        "  8,",
        "  9,",
        "  10,",
        "  11,",
        "  12,",
        "  13,",
        "  14,",
        "  15,",
        "  16,",
        "  17,",
        "  18,",
        "  19,",
        "  20,",
        "  21,",
        "  22,",
        "  23,",
        "  24,",
        "  25,",
        "  26,",
        "  27,",
        "  28,",
        "  29",
        "}",
        "[ 0, 1 ] [",
        "  true, true, true, true, true,",
        "  true, true, true, true, true,",
        "  true, true, true, true, true,",
        "  true, true, true, true, true,",
        "  true, true, true, true, true,",
        "  true, true, true",
        "]",
      ]);
    });
  }
);
