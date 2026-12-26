/**
 * A Date is an object: whoever is given it has the same one, and sees it change
 */

import { describe, it, expect, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import ts from 'typescript';
import { CppHarness, hasCompiler, type Mode } from './helpers/cpp.js';

const CASES: Record<string, string> = {
  'a date held in several places': `
class W { constructor(public when: Date) {} set(n: number): number { this.when.setTime(n); return this.when.getTime(); } }
const w = new W(new Date(5)); w.set(2); console.log('field', w.when.getTime()); w.when.setTime(3); console.log('direct', w.when.getTime()); console.log(w.set(8), w.when.getTime());
const d = new Date(1); const e = d; e.setTime(9); console.log(d.getTime()); const ds = [d]; ds[0].setTime(4); console.log(d.getTime(), ds[0].getTime());
const later = (x: Date, n: number): Date => { x.setTime(x.getTime() + n); return x; }; const f = later(d, 10); console.log(d.getTime(), f.getTime()); f.setUTCDate(3); console.log(d.toISOString());
const copy = new Date(d); copy.setTime(0); console.log(d.getTime() !== copy.getTime(), copy.getTime()); const copy2 = new Date(d.getTime()); copy2.setUTCFullYear(2020); console.log(d.getUTCFullYear(), copy2.getUTCFullYear());
const m = new Map<string, Date>([['a', d]]); m.get('a')!.setTime(77); console.log(d.getTime(), m.get('a')?.getTime()); const o = { at: d }; o.at.setTime(78); console.log(d.getTime()); const { at } = o; at.setTime(79); console.log(d.getTime(), o);
const w1 = new W(d); const w2 = new W(d); w1.set(100); console.log(w2.when.getTime(), d.getTime()); w2.when = new Date(1); console.log(w1.when.getTime(), w2.when.getTime());
let g = d; g = new Date(3); g.setTime(4); console.log(d.getTime(), g.getTime()); const bump = (): void => { d.setTime(d.getTime() + 1); }; bump(); bump(); console.log(d.getTime());
for (const x of [d, g]) x.setTime(x.getTime() * 2); console.log(d.getTime(), g.getTime()); [d, g].forEach(x => { x.setTime(1); }); console.log(d.getTime(), g.getTime());`,
  'dates that are the same and dates of the same time': `
const d = new Date(5); const e = d; const f = new Date(5);
console.log(d === e, d === f, d !== f, d.getTime() === f.getTime(), +d === +f, d <= f, d < f, d >= f);
const xs = [d, f]; console.log(xs.indexOf(f), xs.includes(new Date(5)), xs.includes(d), xs.findIndex(x => x === f));`,
  'dates as keys': `
const d = new Date(5); const e = d; const f = new Date(5);
const s = new Set<Date>([d, e, f]); console.log(s.size, s.has(d), s.has(new Date(5))); const m = new Map<Date, string>(); m.set(d, 'd'); m.set(f, 'f'); d.setTime(6); console.log(m.get(e), m.get(f), m.size, m.get(new Date(5)));`,
  'fields that may be null, order, generators and async functions': `
class Range { start: Date; end: Date | null = null; readonly made?: Date; constructor(s: Date, e?: Date) { this.start = s; if (e) this.end = e; this.made = s; } days(): number { return this.end ? (this.end.getTime() - this.start.getTime()) / 86400000 : -1; } extend(n: number): this { this.end?.setTime(this.end.getTime() + n * 86400000); return this; } }
const s = new Date('2024-01-30T00:00:00Z'); const e = new Date('2024-02-02T00:00:00Z'); const r = new Range(s, e); console.log(r.days(), r.extend(2).days(), e.toISOString(), r.made === s, r.end === e, r.end === null);
s.setUTCDate(31); console.log(r.days(), r.made?.toISOString(), r); const u: Date | undefined = [s, e].find(x => x > s); u?.setTime(0); console.log(e.getTime(), JSON.stringify({ e, n: null as Date | null }), new Range(s).days());
let last: Date | null = null; const see = (x: Date): void => { if (last === null || x > last) last = x; }; see(s); see(e); console.log((last as Date | null)?.getTime() === s.getTime(), e < s, Number(s) - Number(e) > 0, s.valueOf() - e.valueOf() === s.getTime());
const sorted = [new Date(3), new Date(1), new Date(2)].sort((a, b) => a.getTime() - b.getTime()); console.log(sorted.map(x => x.getTime()), sorted); const v: Date | string | number = [s, 'a', 3][0]; if (v instanceof Date) { v.setTime(11); } console.log(s.getTime());
async function wait(x: Date): Promise<Date> { await null; x.setTime(12); return x; } wait(s).then(x => console.log(x === s, s.getTime())); const q = { ...{ s } }; q.s.setTime(13); console.log(s.getTime()); function* two(): Generator<Date> { yield s; yield e; } for (const x of two()) x.setTime(14); console.log(s.getTime(), e.getTime());`,
  'a new date made from one of several types': `
const f = (v: Date | string | number): number => new Date(v).getTime();
const d = new Date(5); console.log(f(d), f("1970-01-01"), f(7)); const e = new Date(d); e.setTime(1); console.log(d.getTime()); d.setHours(0, 0, 0, 0); console.log(d.getHours());`,
  'setters given more than one value': `
const d = new Date(2024, 5, 15, 10, 20, 30, 400); const show = (): string => [d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds(), d.getMilliseconds()].join(' ');
console.log(show()); d.setHours(1, 2); console.log(show()); d.setHours(3, 4, 5, 6); console.log(show()); d.setMinutes(7, 8); console.log(show()); d.setMinutes(9, 10, 11); console.log(show()); d.setSeconds(12, 13); console.log(show()); d.setMonth(0, 31); console.log(show()); d.setMonth(1); console.log(show()); d.setFullYear(2023, 11, 25); console.log(show()); d.setFullYear(2022, 3); console.log(show()); d.setHours(0, 0, 0, 0); console.log(show()); d.setDate(0); console.log(show()); d.setHours(25); console.log(show());
d.setUTCHours(1, 2, 3, 4); console.log(d.toISOString()); d.setUTCMinutes(61, 1); console.log(d.toISOString()); d.setUTCSeconds(5, 6); console.log(d.toISOString()); d.setUTCFullYear(2000, 1, 29); console.log(d.toISOString()); d.setUTCMonth(2, 1); console.log(d.toISOString()); console.log(d.setUTCMilliseconds(9) === d.getTime());
const midnight = (x: Date): Date => { const y = new Date(x); y.setHours(0, 0, 0, 0); return y; }; const z = midnight(d); console.log(z < d, z === d, d.getUTCMilliseconds(), midnight(z).getTime() === z.getTime());`,
  'unknown values, static fields and variables that change': `
const a = new Date(1); const u: unknown = a; const v: unknown = a; const w: unknown = new Date(1); console.log(u === v, u === w, u instanceof Date, u); if (u instanceof Date) { u.setTime(5); console.log(a.getTime()); }
class Log { static last: Date = new Date(0); static readonly first = new Date(0); entries: { at: Date; text: string }[] = []; add(text: string, at: Date = new Date(7)): void { this.entries.push({ at, text }); Log.last = at; } }
const l = new Log(); l.add('x'); l.add('y', a); Log.last.setTime(20); console.log(a.getTime(), l.entries, Log.first < Log.last, JSON.stringify(l.entries)); Log.first.setTime(3); console.log(Log.first.getTime());
let cur = a; const get = (): Date => cur; const old = get(); cur = new Date(9); get().setTime(10); console.log(old.getTime(), cur.getTime(), get() === cur, old === a);
let none: Date | null = null; const put = (x: Date | null): void => { none = x; }; put(a); const got = none as Date | null; got?.setTime(33); console.log(a.getTime(), got === a, got !== null); put(null); console.log(none === null);
const s = new Set([a, new Date(2)]); for (const x of s) x.setTime(x.getTime() + 1); console.log([...s].map(x => x.getTime()), s); const byDay: Record<string, Date> = { a }; byDay.a.setTime(44); console.log(a.getTime(), Object.values(byDay)[0] === a);
const pair: [Date, number] = [a, 1]; pair[0].setTime(45); console.log(a.getTime()); const copy = [...[a]]; copy[0].setTime(46); console.log(a.getTime(), [a].concat([a]).every(x => x === a), [a, new Date(1)].sort((p, q) => +p - +q)[1] === a);
const max = [a, new Date(100), new Date(50)].reduce((p, q) => (p > q ? p : q)); max.setTime(101); console.log(max.getTime()); console.log(new Date(NaN).getTime(), new Date(8.64e15).getTime(), a ? 'yes' : 'no', typeof a, \`\${new Date(0).toISOString()}\`);`,
  'generic code, unions and interfaces': `
function g<T>(x: T): T { return x; } const d = new Date(4); g(d).setTime(6); console.log(d.getTime()); class Box<T> { constructor(public v: T) {} get(): T { return this.v; } } const b = new Box(d); b.get().setTime(7); console.log(d.getTime(), b.v === d, new Box<Date | null>(null).get());
function f(when?: Date): number { const x = when ?? new Date(0); x.setTime(x.getTime() + 1); return x.getTime(); } console.log(f(d), f(), d.getTime()); const p = Promise.all([Promise.resolve(d), Promise.resolve(d)]); p.then(([x, y]) => console.log(x === y, x === d));
type Ev = { kind: 'a'; at: Date } | { kind: 'b'; n: number }; const evs: Ev[] = [{ kind: 'a', at: d }, { kind: 'b', n: 1 }]; for (const e of evs) if (e.kind === 'a') e.at.setUTCHours(1, 0, 0, 0); console.log(d.getTime(), evs);
interface Clock { now(): Date } const clock: Clock = { now: () => d }; clock.now().setTime(1); console.log(d.getTime()); const same = (x: Date, y: Date): boolean => x.getTime() === y.getTime() && x !== y; console.log(same(d, new Date(d)), same(d, d)); const cmp = (x: Date | null, y: Date | null): boolean => x === y; console.log(cmp(d, d), cmp(d, null), cmp(null, null), cmp(d, new Date(1)));`,
};

const options: ts.CompilerOptions = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 };

describe.skipIf(!hasCompiler())('Dates are shared', () => {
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
