/**
 * `pet?.say()` of a `Cat | Dog | undefined` is skipped where there is none, and `pet.lives === 1` compares the value the
 * field holds, which was taken for a test of which class it is
 */

import { describe, it, expect, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import ts from 'typescript';
import { CppHarness, hasCompiler, type Mode } from './helpers/cpp.js';

const CASES: Record<string, string> = {
  'variables and calls': `
class Cat { kind = "cat"; lives = 9; toy: string | undefined = "ball"; owner: Person | null = new Person("Ann"); say(n: number): string { return "meow" + n; } nap(): void { console.log("cat naps"); } self(): Cat { return this; } find(k: string): string | undefined { return k === "a" ? "found" : undefined; } }
class Dog { kind = "dog"; lives = 1; toy: string | undefined = undefined; owner: Person | null = null; say(n: number): string { return "woof" + n; } nap(): void { console.log("dog naps"); } self(): Dog { return this; } find(k: string): string | undefined { return k === "b" ? "dug" : undefined; } }
class Person { constructor(public name: string) {} greet(): string { return "hi " + this.name; } }
type Pet = Cat | Dog;
function pets(c: number): Pet | undefined { if (c === 0) return new Cat(); if (c === 1) return new Dog(); return undefined; }
function petn(c: number): Pet | null { if (c === 0) return new Cat(); if (c === 1) return new Dog(); return null; }

for (let i = 0; i < 3; i++) { const p = pets(i); console.log(p?.say(i), p?.kind, p?.lives); console.log(pets(i)?.say(i), pets(i)?.kind, pets(i)?.lives); }`,
  'null, and calls that give nothing': `
class Cat { kind = "cat"; lives = 9; toy: string | undefined = "ball"; owner: Person | null = new Person("Ann"); say(n: number): string { return "meow" + n; } nap(): void { console.log("cat naps"); } self(): Cat { return this; } find(k: string): string | undefined { return k === "a" ? "found" : undefined; } }
class Dog { kind = "dog"; lives = 1; toy: string | undefined = undefined; owner: Person | null = null; say(n: number): string { return "woof" + n; } nap(): void { console.log("dog naps"); } self(): Dog { return this; } find(k: string): string | undefined { return k === "b" ? "dug" : undefined; } }
class Person { constructor(public name: string) {} greet(): string { return "hi " + this.name; } }
type Pet = Cat | Dog;
function pets(c: number): Pet | undefined { if (c === 0) return new Cat(); if (c === 1) return new Dog(); return undefined; }
function petn(c: number): Pet | null { if (c === 0) return new Cat(); if (c === 1) return new Dog(); return null; }

for (let i = 0; i < 3; i++) { const p = petn(i); p?.nap(); petn(i)?.nap(); console.log(p?.say(1) ?? 'none', p?.kind ?? 'none', (p?.lives ?? 0) + 1); }`,
  'fields that may be absent themselves': `
class Cat { kind = "cat"; lives = 9; toy: string | undefined = "ball"; owner: Person | null = new Person("Ann"); say(n: number): string { return "meow" + n; } nap(): void { console.log("cat naps"); } self(): Cat { return this; } find(k: string): string | undefined { return k === "a" ? "found" : undefined; } }
class Dog { kind = "dog"; lives = 1; toy: string | undefined = undefined; owner: Person | null = null; say(n: number): string { return "woof" + n; } nap(): void { console.log("dog naps"); } self(): Dog { return this; } find(k: string): string | undefined { return k === "b" ? "dug" : undefined; } }
class Person { constructor(public name: string) {} greet(): string { return "hi " + this.name; } }
type Pet = Cat | Dog;
function pets(c: number): Pet | undefined { if (c === 0) return new Cat(); if (c === 1) return new Dog(); return undefined; }
function petn(c: number): Pet | null { if (c === 0) return new Cat(); if (c === 1) return new Dog(); return null; }

for (let i = 0; i < 3; i++) { const p = pets(i); console.log(p?.toy, p?.toy?.length, p?.owner?.name, p?.owner?.greet(), p?.find('a'), p?.find('b')?.length); }`,
  'fields of other objects': `
class Cat { kind = "cat"; lives = 9; toy: string | undefined = "ball"; owner: Person | null = new Person("Ann"); say(n: number): string { return "meow" + n; } nap(): void { console.log("cat naps"); } self(): Cat { return this; } find(k: string): string | undefined { return k === "a" ? "found" : undefined; } }
class Dog { kind = "dog"; lives = 1; toy: string | undefined = undefined; owner: Person | null = null; say(n: number): string { return "woof" + n; } nap(): void { console.log("dog naps"); } self(): Dog { return this; } find(k: string): string | undefined { return k === "b" ? "dug" : undefined; } }
class Person { constructor(public name: string) {} greet(): string { return "hi " + this.name; } }
type Pet = Cat | Dog;
function pets(c: number): Pet | undefined { if (c === 0) return new Cat(); if (c === 1) return new Dog(); return undefined; }
function petn(c: number): Pet | null { if (c === 0) return new Cat(); if (c === 1) return new Dog(); return null; }

class Home { pet?: Pet; other: Pet | null = null; constructor(p?: Pet) { this.pet = p; } hear(): string { return this.pet?.say(3) ?? 'silence'; } }
for (let i = 0; i < 3; i++) { const h = new Home(pets(i)); console.log(h.pet?.kind, h.pet?.say(2), h.hear(), h.other?.kind); h.other = petn(i); console.log(h.other?.say(4)); }
const homes: (Home | undefined)[] = [new Home(new Dog()), undefined, new Home()]; for (const h of homes) console.log(h?.pet?.kind, h?.pet?.say(1), h?.pet?.owner?.name);`,
  'maps, find and conditions': `
class Cat { kind = "cat"; lives = 9; toy: string | undefined = "ball"; owner: Person | null = new Person("Ann"); say(n: number): string { return "meow" + n; } nap(): void { console.log("cat naps"); } self(): Cat { return this; } find(k: string): string | undefined { return k === "a" ? "found" : undefined; } }
class Dog { kind = "dog"; lives = 1; toy: string | undefined = undefined; owner: Person | null = null; say(n: number): string { return "woof" + n; } nap(): void { console.log("dog naps"); } self(): Dog { return this; } find(k: string): string | undefined { return k === "b" ? "dug" : undefined; } }
class Person { constructor(public name: string) {} greet(): string { return "hi " + this.name; } }
type Pet = Cat | Dog;
function pets(c: number): Pet | undefined { if (c === 0) return new Cat(); if (c === 1) return new Dog(); return undefined; }
function petn(c: number): Pet | null { if (c === 0) return new Cat(); if (c === 1) return new Dog(); return null; }

const xs: Pet[] = [new Cat(), new Dog()]; const m = new Map<string, Pet>([['c', new Cat()], ['d', new Dog()]]);
console.log(m.get('c')?.say(1), m.get('d')?.kind, m.get('e')?.say(1), m.get('e')?.kind);
console.log(xs.find(p => p.lives === 1)?.say(5), xs.find(p => p.lives === 7)?.kind);
console.log(xs.map(p => p.say(1)), [pets(0), pets(2)].map(p => p?.kind));
if (pets(1)?.kind === 'dog') console.log('a dog'); if (!pets(2)?.kind) console.log('none');
console.log(\`\${pets(0)?.say(8)} and \${pets(2)?.say(8)}\`);`,
  'plain objects': `
class Cat { kind = "cat"; lives = 9; toy: string | undefined = "ball"; owner: Person | null = new Person("Ann"); say(n: number): string { return "meow" + n; } nap(): void { console.log("cat naps"); } self(): Cat { return this; } find(k: string): string | undefined { return k === "a" ? "found" : undefined; } }
class Dog { kind = "dog"; lives = 1; toy: string | undefined = undefined; owner: Person | null = null; say(n: number): string { return "woof" + n; } nap(): void { console.log("dog naps"); } self(): Dog { return this; } find(k: string): string | undefined { return k === "b" ? "dug" : undefined; } }
class Person { constructor(public name: string) {} greet(): string { return "hi " + this.name; } }
type Pet = Cat | Dog;
function pets(c: number): Pet | undefined { if (c === 0) return new Cat(); if (c === 1) return new Dog(); return undefined; }
function petn(c: number): Pet | null { if (c === 0) return new Cat(); if (c === 1) return new Dog(); return null; }

interface Circle { type: 'circle'; r: number } interface Square { type: 'square'; side: number; r?: number } type Shape = Circle | Square;
const shape = (i: number): Shape | undefined => i === 0 ? { type: 'circle', r: 2 } : i === 1 ? { type: 'square', side: 3 } : undefined;
for (let i = 0; i < 3; i++) { const s = shape(i); console.log(s?.type, shape(i)?.type, s?.r); if (s?.type === 'circle') console.log(s.r); else if (s?.type === 'square') console.log(s.side); else console.log('no shape'); }`,
  'what is awaited': `
class Cat { kind = "cat"; lives = 9; toy: string | undefined = "ball"; owner: Person | null = new Person("Ann"); say(n: number): string { return "meow" + n; } nap(): void { console.log("cat naps"); } self(): Cat { return this; } find(k: string): string | undefined { return k === "a" ? "found" : undefined; } }
class Dog { kind = "dog"; lives = 1; toy: string | undefined = undefined; owner: Person | null = null; say(n: number): string { return "woof" + n; } nap(): void { console.log("dog naps"); } self(): Dog { return this; } find(k: string): string | undefined { return k === "b" ? "dug" : undefined; } }
class Person { constructor(public name: string) {} greet(): string { return "hi " + this.name; } }
type Pet = Cat | Dog;
function pets(c: number): Pet | undefined { if (c === 0) return new Cat(); if (c === 1) return new Dog(); return undefined; }
function petn(c: number): Pet | null { if (c === 0) return new Cat(); if (c === 1) return new Dog(); return null; }

const wait = async (i: number): Promise<Pet | undefined> => pets(i); const num = async (n: number): Promise<number> => n;
async function main(): Promise<void> { for (let i = 0; i < 3; i++) { console.log((await wait(i))?.say(i), (await wait(i))?.kind, pets(i)?.say(await num(4))); const p = pets(i); console.log(p?.say(await num(6))); (await wait(i))?.nap(); } }
main();`,
  'parameters, and arguments that are not worked out': `
class Cat { kind = "cat"; lives = 9; toy: string | undefined = "ball"; owner: Person | null = new Person("Ann"); say(n: number): string { return "meow" + n; } nap(): void { console.log("cat naps"); } self(): Cat { return this; } find(k: string): string | undefined { return k === "a" ? "found" : undefined; } }
class Dog { kind = "dog"; lives = 1; toy: string | undefined = undefined; owner: Person | null = null; say(n: number): string { return "woof" + n; } nap(): void { console.log("dog naps"); } self(): Dog { return this; } find(k: string): string | undefined { return k === "b" ? "dug" : undefined; } }
class Person { constructor(public name: string) {} greet(): string { return "hi " + this.name; } }
type Pet = Cat | Dog;
function pets(c: number): Pet | undefined { if (c === 0) return new Cat(); if (c === 1) return new Dog(); return undefined; }
function petn(c: number): Pet | null { if (c === 0) return new Cat(); if (c === 1) return new Dog(); return null; }

let calls = 0; const count = (): number => ++calls;
for (let i = 0; i < 3; i++) { pets(i)?.say(count()); const q = pets(i); q?.say(count()); } console.log(calls);
function show(p?: Pet): string { return p?.say(1) ?? 'nobody'; } console.log(show(), show(new Cat()), show(new Dog()));
const act = (p: Pet | null): void => p?.nap(); act(null); act(new Dog());
let p: Pet | undefined = pets(0); console.log(p?.say(1)); p = pets(1); console.log(p?.say(1)); p = undefined; console.log((p as Pet | undefined)?.say(1));`,
  'chosen by nested conditions': `
class Cat { kind = "cat"; lives = 9; toy: string | undefined = "ball"; owner: Person | null = new Person("Ann"); say(n: number): string { return "meow" + n; } nap(): void { console.log("cat naps"); } self(): Cat { return this; } find(k: string): string | undefined { return k === "a" ? "found" : undefined; } }
class Dog { kind = "dog"; lives = 1; toy: string | undefined = undefined; owner: Person | null = null; say(n: number): string { return "woof" + n; } nap(): void { console.log("dog naps"); } self(): Dog { return this; } find(k: string): string | undefined { return k === "b" ? "dug" : undefined; } }
class Person { constructor(public name: string) {} greet(): string { return "hi " + this.name; } }
type Pet = Cat | Dog;
function pets(c: number): Pet | undefined { if (c === 0) return new Cat(); if (c === 1) return new Dog(); return undefined; }
function petn(c: number): Pet | null { if (c === 0) return new Cat(); if (c === 1) return new Dog(); return null; }
const pets2 = (c: number): Pet | undefined => c === 0 ? new Cat() : c === 1 ? new Dog() : undefined;
const pets3 = (c: number): Pet | null => c === 2 ? null : c === 1 ? new Dog() : new Cat();
const one = (c: number): Dog | undefined => c === 1 ? new Dog() : undefined; const two = (c: number): Dog | null => c === 0 ? null : c === 1 ? new Dog() : null;
const mix = (c: number): string | number[] | undefined => c === 0 ? 'text' : c === 1 ? [1, 2, 3] : undefined;
for (let i = 0; i < 3; i++) { console.log(pets2(i)?.say(1), pets3(i)?.kind, one(i)?.kind, two(i)?.lives); console.log(mix(i)?.length); const v = mix(i); console.log(v?.length); const w: Pet | undefined = i > 1 ? undefined : pets(i); console.log(w?.kind); }`,
  'methods that give their own class': `
class Cat { kind = "cat"; lives = 9; toy: string | undefined = "ball"; owner: Person | null = new Person("Ann"); say(n: number): string { return "meow" + n; } nap(): void { console.log("cat naps"); } self(): Cat { return this; } find(k: string): string | undefined { return k === "a" ? "found" : undefined; } }
class Dog { kind = "dog"; lives = 1; toy: string | undefined = undefined; owner: Person | null = null; say(n: number): string { return "woof" + n; } nap(): void { console.log("dog naps"); } self(): Dog { return this; } find(k: string): string | undefined { return k === "b" ? "dug" : undefined; } }
class Person { constructor(public name: string) {} greet(): string { return "hi " + this.name; } }
type Pet = Cat | Dog;
function pets(c: number): Pet | undefined { if (c === 0) return new Cat(); if (c === 1) return new Dog(); return undefined; }
function petn(c: number): Pet | null { if (c === 0) return new Cat(); if (c === 1) return new Dog(); return null; }
for (let i = 0; i < 3; i++) { const p = petn(i); console.log(p?.self().kind, p?.self().say(2), p?.self()?.lives); if (p) console.log(p.self().kind); const q = pets(i)?.self(); console.log(q?.kind, q?.say(3)); }`,
  'fields of other types, and compared by value': `
class Cat { kind = "cat"; lives = 9; toy: string | undefined = "ball"; owner: Person | null = new Person("Ann"); say(n: number): string { return "meow" + n; } nap(): void { console.log("cat naps"); } self(): Cat { return this; } find(k: string): string | undefined { return k === "a" ? "found" : undefined; } }
class Dog { kind = "dog"; lives = 1; toy: string | undefined = undefined; owner: Person | null = null; say(n: number): string { return "woof" + n; } nap(): void { console.log("dog naps"); } self(): Dog { return this; } find(k: string): string | undefined { return k === "b" ? "dug" : undefined; } }
class Person { constructor(public name: string) {} greet(): string { return "hi " + this.name; } }
type Pet = Cat | Dog;
function pets(c: number): Pet | undefined { if (c === 0) return new Cat(); if (c === 1) return new Dog(); return undefined; }
function petn(c: number): Pet | null { if (c === 0) return new Cat(); if (c === 1) return new Dog(); return null; }
class A { v = 1; w = 'a'; tag: 'a' | 'b' = 'b'; get(): number { return 1; } done = true; } class B { v = 'text'; w = 'b'; tag: 'b' = 'b'; get(): string { return 'g'; } done = false; } class C { v = 1; w = 'x'; tag: 'c' = 'c'; get(): number { return 7; } done = false; }
type T = A | B | C; const xs: (T | undefined)[] = [new A(), undefined, new B(), new C()];
const all: T[] = [new A(), new B(), new C()];
for (const x of all) { console.log(x.v, x.get(), x.v === 1, x.v !== 1, x.v === 'text', x.w === 'a', x.w !== 'b', x.tag === 'a', x.tag === 'b', x.tag !== 'c', x.done === true); if (x.tag === 'c') console.log('C', x.get()); else console.log('not C', x.w); }
for (const x of xs) { console.log(x?.v, x?.get(), x?.w, x?.v === 1, x?.w === 'a', x?.tag === 'b', x?.tag !== 'b', x?.done); switch (x?.tag) { case 'a': console.log('sa'); break; case 'b': console.log('sb'); break; default: console.log('other'); } }
for (const x of all) switch (x.w) { case 'a': console.log('wa', x.w); break; case 'b': console.log('wb'); break; default: console.log('w?', x.w); }`,
  'the field that tells them apart': `
class Cat { kind = "cat"; lives = 9; toy: string | undefined = "ball"; owner: Person | null = new Person("Ann"); say(n: number): string { return "meow" + n; } nap(): void { console.log("cat naps"); } self(): Cat { return this; } find(k: string): string | undefined { return k === "a" ? "found" : undefined; } }
class Dog { kind = "dog"; lives = 1; toy: string | undefined = undefined; owner: Person | null = null; say(n: number): string { return "woof" + n; } nap(): void { console.log("dog naps"); } self(): Dog { return this; } find(k: string): string | undefined { return k === "b" ? "dug" : undefined; } }
class Person { constructor(public name: string) {} greet(): string { return "hi " + this.name; } }
type Pet = Cat | Dog;
function pets(c: number): Pet | undefined { if (c === 0) return new Cat(); if (c === 1) return new Dog(); return undefined; }
function petn(c: number): Pet | null { if (c === 0) return new Cat(); if (c === 1) return new Dog(); return null; }
type Res = { ok: true; value: number } | { ok: false; error: string }; type Ev = { kind: 'key'; code: number; mods?: string[] } | { kind: 'click'; code: number; at: { x: number; y: number } } | { kind: 'none'; code: number };
const res = (i: number): Res | null => i === 0 ? { ok: true, value: 4 } : i === 1 ? { ok: false, error: 'bad' } : null;
const evs: Ev[] = [{ kind: 'key', code: 65, mods: ['ctrl'] }, { kind: 'click', code: 1, at: { x: 1, y: 2 } }, { kind: 'none', code: 0 }];
for (let i = 0; i < 3; i++) { const r = res(i); console.log(r?.ok); if (r?.ok) console.log(r.value); else if (r) console.log(r.error); if (r?.ok === false) console.log('failed', r.error); }
for (const e of evs) { if (e.code === 1) console.log('one'); if (e.code === 65 && e.kind === 'key') console.log(e.mods?.length); if (e.kind === 'key' || e.kind === 'click') console.log(e.kind, e.code); if (e.kind !== 'none') console.log('some'); }
console.log(evs.find(e => e.kind === 'click')?.code, evs.find(e => e.code === 0)?.kind, evs.find(e => e.code === 99)?.kind, evs.at(-1)?.kind, evs.pop()?.code, evs.length);
const recs = new Map<string, Ev>(evs.map(e => [e.kind, e])); console.log(recs.get('key')?.code, recs.get('zzz')?.code, recs.get('click')?.kind ?? 'k');`,
  'types with a name of their own': `
class Cat { kind = "cat"; lives = 9; toy: string | undefined = "ball"; owner: Person | null = new Person("Ann"); say(n: number): string { return "meow" + n; } nap(): void { console.log("cat naps"); } self(): Cat { return this; } find(k: string): string | undefined { return k === "a" ? "found" : undefined; } }
class Dog { kind = "dog"; lives = 1; toy: string | undefined = undefined; owner: Person | null = null; say(n: number): string { return "woof" + n; } nap(): void { console.log("dog naps"); } self(): Dog { return this; } find(k: string): string | undefined { return k === "b" ? "dug" : undefined; } }
class Person { constructor(public name: string) {} greet(): string { return "hi " + this.name; } }
type Pet = Cat | Dog;
function pets(c: number): Pet | undefined { if (c === 0) return new Cat(); if (c === 1) return new Dog(); return undefined; }
function petn(c: number): Pet | null { if (c === 0) return new Cat(); if (c === 1) return new Dog(); return null; }
type MaybePet = Pet | undefined; type Two = MaybePet | null; const f = (p: Two): string => p?.kind ?? 'no'; console.log(f(null), f(undefined), f(new Dog()));
class Shelter { private all = new Map<string, Pet>(); best: MaybePet; add(k: string, p: Pet): this { this.all.set(k, p); this.best = p; return this; } get(k: string): MaybePet { return this.all.get(k); } }
const s = new Shelter(); console.log(s.best?.kind); s.add('a', new Cat()).add('b', new Dog()); console.log(s.best?.kind, s.get('a')?.say(1), s.get('z')?.say(1), s.get('a')?.owner?.name);
const pick = (...ps: MaybePet[]): MaybePet => ps.find(p => p !== undefined); console.log(pick(undefined, new Dog())?.kind, pick()?.kind);
const o: { pet?: Pet; n: number } = { n: 1 }; console.log(o.pet?.kind); o.pet = new Cat(); console.log(o.pet?.kind, o.pet?.owner?.name.length);
function each(ps: MaybePet[], f: (p: MaybePet, i: number) => void): void { ps.forEach(f); } each([new Cat(), undefined], (p, i) => console.log(i, p?.kind)); 
let n = 0; for (const p of [pets(0), pets(1), pets(2)]) { n += p?.lives ?? 100; p?.nap(); } console.log(n);
const same = pets(1); if (same?.lives === 1 && same.kind === 'dog') console.log('yes'); if (same instanceof Dog) console.log('Dog', same.lives);`,
  'searching by a field': `
class Cat { kind = "cat"; lives = 9; toy: string | undefined = "ball"; owner: Person | null = new Person("Ann"); say(n: number): string { return "meow" + n; } nap(): void { console.log("cat naps"); } self(): Cat { return this; } find(k: string): string | undefined { return k === "a" ? "found" : undefined; } }
class Dog { kind = "dog"; lives = 1; toy: string | undefined = undefined; owner: Person | null = null; say(n: number): string { return "woof" + n; } nap(): void { console.log("dog naps"); } self(): Dog { return this; } find(k: string): string | undefined { return k === "b" ? "dug" : undefined; } }
class Person { constructor(public name: string) {} greet(): string { return "hi " + this.name; } }
type Pet = Cat | Dog;
function pets(c: number): Pet | undefined { if (c === 0) return new Cat(); if (c === 1) return new Dog(); return undefined; }
function petn(c: number): Pet | null { if (c === 0) return new Cat(); if (c === 1) return new Dog(); return null; }
const xs: Pet[] = [new Cat(), new Dog()];
const one = xs.find(p => p.lives === 1); console.log(one !== undefined && one.kind);
console.log(xs.findIndex(p => p.lives === 1), xs.filter(p => p.lives === 1).length, xs.some(p => p.lives === 7), xs.every(p => p.lives === 9));
for (const p of xs) console.log(p.lives, p.lives === 1, p.lives === 9, p.lives > 5);`,
};

const options: ts.CompilerOptions = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 };

describe.skipIf(!hasCompiler())('Members of a value of one of several types', () => {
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
