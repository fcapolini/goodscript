import { describe, it, expect, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import { CppHarness, hasCompiler, type Mode } from './helpers/cpp.js';

const harness = new CppHarness();
afterAll(() => harness.dispose());

const run = (source: string, mode: Mode, zone?: string): string[] =>
  execFileSync(harness.build(source, mode), { env: { ...process.env, ...(zone && { TZ: zone }) } })
    .toString().trim().split('\n');

describe.skipIf(!hasCompiler()).each(['gc', 'ownership'] as const)(
  'arrays by length, iterables, keyof and more (%s)',
  mode => {
    it('maps an enum value back to its name', () => {
      expect(run(`
enum E { A, B, C }
console.log(E[1], E["B"]);
const x: E = E.C;
console.log(E[x]);
let i = 0;
console.log(E[i++], i);
enum F { P = 10, Q, R = 20 }
console.log(F[11], F[20]);
console.log(Object.keys(F).join(), Object.values(F).join());
enum S { U = "u", V = "v" }
console.log(Object.values(S).join(), S["V"]);
      `, mode)).toEqual([
        'B 1',
        'C',
        'A 1',
        'Q R',
        '10,11,20,P,Q,R P,Q,R,10,11,20',
        'u,v v',
      ]);
    });

    it('reads the members of a value of a constrained type', () => {
      expect(run(`
function len<T extends { length: number }>(x: T): number { return x.length; }
console.log(len("abc"), len([1, 2]), len({ length: 7 }));
interface Named { name: string }
function nm<T extends Named>(x: T): string { return x.name; }
class P { name = "p"; }
console.log(nm(new P()), nm({ name: "lit" }));
function ren<T extends Named>(x: T): T { x.name = x.name + "!"; return x; }
console.log(ren(new P()).name);
class Box<T extends Named> { constructor(public item: T) {} label(): string { return this.item.name.toUpperCase(); } }
console.log(new Box(new P()).label());
      `, mode)).toEqual([
        '3 2 7',
        'p lit',
        'p!',
        'P',
      ]);
    });

    it('makes arrays of a length', () => {
      expect(run(`
const a = Array(3).fill(0);
console.log(a.join(","));
a[1] = 5;
console.log(a[0] + a[1], \`\${a[1]}\`);
const b = new Array<string>(2).fill("x");
console.log(b.join(","));
const c = Array.from({ length: 4 });
console.log(c.length);
const d = Array.from({ length: 4 }, (_, i) => i * i);
console.log(d.join(","));
const g: number[][] = Array.from({ length: 2 }, () => Array(2).fill(1));
g[0][0] = 9;
console.log(g[0][0], g[1][0]);
const grid = Array.from({ length: 2 }, () => Array(3).fill("."));
grid[0][1] = "#";
for (const row of grid) console.log(row.join(""));
const n = 6;
const dp = new Array(n).fill(0);
dp[1] = 1;
for (let i = 2; i < n; i++) dp[i] = dp[i - 1] + dp[i - 2];
console.log(dp[n - 1], dp.map(v => v * 2).join());
let t = 0;
for (const v of dp) t += v;
console.log(t);
const sq: number[] = new Array(3);
console.log(sq.length, Array(2).fill(true).join());
const f = [1, 2, 3, 4];
f.fill(0, 1, 3);
console.log(f.join(), f.fill(7, -1).join());
      `, mode)).toEqual([
        '0,0,0',
        '5 5',
        'x,x',
        '4',
        '0,1,4,9',
        '9 1',
        '.#.',
        '...',
        '5 0,2,2,4,6,10',
        '12',
        '3 true,true',
        '1,0,0,4 1,0,0,7',
      ]);
    });

    it('gives array callbacks the index', () => {
      expect(run(`
const xs = [10, 20, 30];
console.log(xs.map((x, i) => x + i).join(), xs.filter((_, i) => i > 0).join());
console.log(xs.some((x, i) => i === 2), xs.every((x, i) => x > i), xs.findIndex((x, i) => i === 1), xs.find((x, i) => i === 1));
xs.forEach((x, i) => console.log(i, x));
console.log(xs.flatMap((x, i) => [i, x]).join());
      `, mode)).toEqual([
        '10,21,32 20,30',
        'true true 1 20',
        '0 10',
        '1 20',
        '2 30',
        '0,10,1,20,2,30',
      ]);
    });

    it('walks a class through its *[Symbol.iterator]', () => {
      expect(run(`
class Seq {
  constructor(public n: number) {}
  *[Symbol.iterator](): Generator<number> { for (let i = 0; i < this.n; i++) yield i; }
}
for (const v of new Seq(3)) console.log(v);
console.log([...new Seq(4)].join(","), Array.from(new Seq(2)).join());
const r = new Seq(2);
function* all(): Generator<number> { yield* r; yield* new Seq(1); }
console.log([...all()].join());
class Bag<T> { private items: T[] = []; add(x: T): this { this.items.push(x); return this; }
  *[Symbol.iterator](): Generator<T> { yield* this.items; } }
for (const s of new Bag<string>().add("a").add("b")) console.log(s);
class R { constructor(public n: number) {} *items(): Generator<number> { for (let i = 0; i < this.n; i++) yield i; } }
for (const v of new R(2).items()) console.log(v);
      `, mode)).toEqual([
        '0',
        '1',
        '2',
        '0,1,2,3 0,1',
        '0,1,0',
        'a',
        'b',
        '0',
        '1',
      ]);
    });

    it('reads and writes a field by a keyof name', () => {
      expect(run(`
interface O { a: number; b: number }
const o: O = { a: 1, b: 2 };
const k: keyof O = "a";
console.log(o[k]);
const keys: (keyof O)[] = ["a", "b"];
for (const key of keys) console.log(key, o[key]);
for (const key of keys) o[key] += 10;
o[k] = 100;
console.log(o.a, o.b);
for (const key of Object.keys(o) as (keyof O)[]) console.log(o[key]);
class P { x = 1; name = "n"; }
function show(p: P, key: keyof P) { console.log(p[key]); }
show(new P(), "x"); show(new P(), "name");
type Color = "red" | "green";
const hex: Record<Color, string> = { red: "#f00", green: "#0f0" };
const col: Color = "green";
console.log(hex[col]);
      `, mode)).toEqual([
        '1',
        'a 1',
        'b 2',
        '100 12',
        '100',
        '12',
        '1',
        'n',
        '#0f0',
      ]);
    });

    it('lists the fields of an instance', () => {
      expect(run(`
class P { x = 1; y = 2; }
for (const [k, v] of Object.entries(new P())) console.log(k, v);
console.log(Object.keys(new P()).join(","), Object.values(new P()).join(","));
class B { id = 7; }
class C extends B { static s = 1; constructor(public name: string) { super(); } hello() {} }
const c = new C("z");
console.log(Object.keys(c).join());
      `, mode)).toEqual([
        'x 1',
        'y 2',
        'x,y 1,2',
        'id,name',
      ]);
    });

    it('narrows unions that hold library types', () => {
      expect(run(`
function b(s: Set<number> | number[]): number { return s instanceof Set ? s.size : s.length; }
console.log(b(new Set([1])), b([1, 2]));
function c(r: RegExp | string): string { return typeof r === "string" ? r : r.source; }
console.log(c(/a+/), c("s"));
function d(r: RegExp | string): string { if (r instanceof RegExp) { return r.source; } return r; }
console.log(d(/b+/), d("t"));
function f(m: Map<string, number> | string[]): number { if (Array.isArray(m)) return m.length; return m.size; }
console.log(f(["a"]), f(new Map([["a", 1], ["b", 2]])));
function g(q: Set<string> | string): string { if (typeof q !== "string") return "" + q.has("a"); else return q.toUpperCase(); }
console.log(g(new Set(["a"])), g("abc"));
function h(m: Map<string, number> | number[]): number { if (m instanceof Map) return m.size; return m.length; }
console.log(h([1]), h(new Map<string, number>()));
      `, mode)).toEqual([
        '1 2',
        'a+ s',
        'b+ t',
        '1 2',
        'true ABC',
        '1 0',
      ]);
    });

    it('works in the local time zone, as Node does', () => {
      expect(run(`
const d = new Date(2024, 0, 15, 10, 30);
console.log(d.getHours(), d.getUTCHours(), d.getDate(), d.getTimezoneOffset());
console.log(d.toISOString());
const e = new Date("2024-07-01T12:00:00");
console.log(e.getHours(), e.getTimezoneOffset(), e.toISOString());
console.log(new Date("2024-07-01").toISOString(), new Date("2024-07-01T12:00:00Z").getTime(), new Date("2024-07-01T12:00:00+05:30").toISOString());
e.setHours(0); e.setDate(32); console.log(e.getDate(), e.getMonth(), e.getHours(), e.toISOString());
e.setUTCHours(5); console.log(e.getUTCHours());
      `, mode, 'Europe/Rome')).toEqual([
        '10 9 15 -60',
        '2024-01-15T09:30:00.000Z',
        '12 -120 2024-07-01T10:00:00.000Z',
        '2024-07-01T00:00:00.000Z 1719835200000 2024-07-01T06:30:00.000Z',
        '1 7 0 2024-07-31T22:00:00.000Z',
        '5',
      ]);
    });
  }
);

describe('what is still refused', () => {
  const refused = (source: string) => () => harness.generate(source, 'gc');

  it('asks what an array of a length holds', () => {
    expect(refused('const a = new Array(3); console.log(a.length);')).toThrow(/say what the array holds/);
  });

  it('refuses a [Symbol.iterator] that is not a generator', () => {
    expect(refused(`
      class C { [Symbol.iterator](): Iterator<number> { return [1][Symbol.iterator](); } }
      for (const v of new C()) console.log(v);
    `)).toThrow(/as a generator/);
  });

  it('refuses reading a field by a name of a type parameter', () => {
    expect(refused(`
      function get<T, K extends keyof T>(o: T, k: K) { return o[k]; }
      console.log(get({ a: 1 }, 'a'));
    `)).toThrow(/fields are known/);
  });
});
