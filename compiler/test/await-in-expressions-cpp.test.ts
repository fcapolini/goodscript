/**
 * `?.`, `??`, `||`, `&&`, template strings and object literals wait for what they contain,
 * in the order JavaScript does
 */

import { describe, it, expect, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import ts from 'typescript';
import { CppHarness, hasCompiler, type Mode } from './helpers/cpp.js';

const CASES: Record<string, string> = {
  '?. on what is awaited: text': `
const wait = <T>(v: T): Promise<T> => new Promise<T>(r => setTimeout(() => r(v), 1));
const word = async (w: string | undefined): Promise<string | undefined> => w;
class Box { constructor(public name: string, public n: number, public next: Box | null = null) {} twice(): number { return this.n * 2; } add(k: number): number { return this.n + k; } hush(): void { console.log("hush", this.name); } }
const box = async (b: Box | null): Promise<Box | null> => b;
const maybeBox = async (b: Box | undefined): Promise<Box | undefined> => b;
const num = async (n: number): Promise<number> => n;

async function main(): Promise<void> {
  console.log((await word('abc'))?.length, (await word(undefined))?.length);
  console.log((await word('abc'))?.toUpperCase(), (await word(undefined))?.toUpperCase());
  const n = (await word('hello'))?.length;
  if (n !== undefined) console.log(n + 1);
  console.log((await word('a,b'))?.split(',').length);
}
main();`,
  '?. on what is awaited: objects': `
const wait = <T>(v: T): Promise<T> => new Promise<T>(r => setTimeout(() => r(v), 1));
const word = async (w: string | undefined): Promise<string | undefined> => w;
class Box { constructor(public name: string, public n: number, public next: Box | null = null) {} twice(): number { return this.n * 2; } add(k: number): number { return this.n + k; } hush(): void { console.log("hush", this.name); } }
const box = async (b: Box | null): Promise<Box | null> => b;
const maybeBox = async (b: Box | undefined): Promise<Box | undefined> => b;
const num = async (n: number): Promise<number> => n;

async function main(): Promise<void> {
  const b = new Box('b', 3, new Box('c', 4));
  console.log((await box(b))?.name, (await box(null))?.name);
  console.log((await box(b))?.twice(), (await box(null))?.twice());
  console.log((await box(b))?.next?.name, (await box(b))?.next?.next?.name, (await box(b))?.next?.twice());
  (await box(b))?.hush(); (await box(null))?.hush();
  (await maybeBox(b))?.hush(); (await maybeBox(undefined))?.hush();
  console.log((await maybeBox(b))?.n, (await maybeBox(undefined))?.n);
}
main();`,
  '?? and || of what is awaited': `
const wait = <T>(v: T): Promise<T> => new Promise<T>(r => setTimeout(() => r(v), 1));
const word = async (w: string | undefined): Promise<string | undefined> => w;
class Box { constructor(public name: string, public n: number, public next: Box | null = null) {} twice(): number { return this.n * 2; } add(k: number): number { return this.n + k; } hush(): void { console.log("hush", this.name); } }
const box = async (b: Box | null): Promise<Box | null> => b;
const maybeBox = async (b: Box | undefined): Promise<Box | undefined> => b;
const num = async (n: number): Promise<number> => n;

async function main(): Promise<void> {
  console.log((await word('abc')) ?? 'none', (await word(undefined)) ?? 'none');
  console.log((await word('')) || 'empty', (await word('x')) && 'yes');
  console.log((await word('abc'))?.length ?? -1, (await word(undefined))?.length ?? -1);
  const b = (await box(null)) ?? new Box('d', 1);
  console.log(b.name);
  const c = (await box(null)) || new Box('e', 1);
  console.log(c.name);
}
main();`,
  'awaiting only where it is needed': `
const wait = <T>(v: T): Promise<T> => new Promise<T>(r => setTimeout(() => r(v), 1));
const word = async (w: string | undefined): Promise<string | undefined> => w;
class Box { constructor(public name: string, public n: number, public next: Box | null = null) {} twice(): number { return this.n * 2; } add(k: number): number { return this.n + k; } hush(): void { console.log("hush", this.name); } }
const box = async (b: Box | null): Promise<Box | null> => b;
const maybeBox = async (b: Box | undefined): Promise<Box | undefined> => b;
const num = async (n: number): Promise<number> => n;

async function main(): Promise<void> {
  const u: string | undefined = await word(undefined);
  console.log(u ?? await word('later'));
  console.log(u || await word('or'), u ?? 'k');
  const b: Box | null = await box(null);
  const c = b ?? await box(new Box('q', 2));
  console.log(c?.name);
  const d = b || await box(new Box('r', 2));
  console.log(d?.name);
  const e = c && await num(5);
  console.log(e);
}
main();`,
  'arguments of a call that may be skipped': `
const wait = <T>(v: T): Promise<T> => new Promise<T>(r => setTimeout(() => r(v), 1));
const word = async (w: string | undefined): Promise<string | undefined> => w;
class Box { constructor(public name: string, public n: number, public next: Box | null = null) {} twice(): number { return this.n * 2; } add(k: number): number { return this.n + k; } hush(): void { console.log("hush", this.name); } }
const box = async (b: Box | null): Promise<Box | null> => b;
const maybeBox = async (b: Box | undefined): Promise<Box | undefined> => b;
const num = async (n: number): Promise<number> => n;

async function main(): Promise<void> {
  const b: Box | null = await box(new Box('b', 3));
  const z: Box | null = await box(null);
  console.log(b?.add(await num(4)), z?.add(await num(4)));
  const s: string | undefined = await word('abcdef');
  const t: string | undefined = await word(undefined);
  console.log(s?.slice(await num(2)), t?.slice(await num(2)));
  console.log((await word('abcdef'))?.slice(await num(1), await num(3)));
  const xs: number[] | undefined = await wait([1, 2, 3]);
  console.log(xs?.[await num(1)], xs?.includes(await num(3)));
}
main();`,
  'template strings': `
const wait = <T>(v: T): Promise<T> => new Promise<T>(r => setTimeout(() => r(v), 1));
const word = async (w: string | undefined): Promise<string | undefined> => w;
class Box { constructor(public name: string, public n: number, public next: Box | null = null) {} twice(): number { return this.n * 2; } add(k: number): number { return this.n + k; } hush(): void { console.log("hush", this.name); } }
const box = async (b: Box | null): Promise<Box | null> => b;
const maybeBox = async (b: Box | undefined): Promise<Box | undefined> => b;
const num = async (n: number): Promise<number> => n;

async function main(): Promise<void> {
  console.log(\`\${await num(1)} and \${await word('x')} and \${(await word('xyz'))?.length} and \${await num(4)}\`);
  const s = 'a' + await num(1) + 'b' + await num(2) + 'c' + await num(3);
  console.log(s);
  let t = '';
  for (let i = 0; i < 3; i++) t += \`\${i}:\${await num(i)};\`;
  console.log(t);
}
main();`,
  'a method of one of several classes': `
const wait = <T>(v: T): Promise<T> => new Promise<T>(r => setTimeout(() => r(v), 1));
const word = async (w: string | undefined): Promise<string | undefined> => w;
class Box { constructor(public name: string, public n: number, public next: Box | null = null) {} twice(): number { return this.n * 2; } add(k: number): number { return this.n + k; } hush(): void { console.log("hush", this.name); } }
const box = async (b: Box | null): Promise<Box | null> => b;
const maybeBox = async (b: Box | undefined): Promise<Box | undefined> => b;
const num = async (n: number): Promise<number> => n;

class Cat { kind = 'cat'; say(n: number): string { return 'meow' + n; } }
class Dog { kind = 'dog'; say(n: number): string { return 'woof' + n; } }
const pet = async (c: boolean): Promise<Cat | Dog> => c ? new Cat() : new Dog();
const pets = async (c: number): Promise<Cat | Dog | undefined> => c === 0 ? new Cat() : c === 1 ? new Dog() : undefined;
async function main(): Promise<void> {
  console.log((await pet(true)).say(1), (await pet(false)).kind);
  console.log((await pet(true)).say(await num(7)));
  const p = await pet(false);
  console.log(p.say(await num(9)));
}
main();`,
  'arguments for one of several classes': `
const wait = <T>(v: T): Promise<T> => new Promise<T>(r => setTimeout(() => r(v), 1));
const word = async (w: string | undefined): Promise<string | undefined> => w;
class Box { constructor(public name: string, public n: number, public next: Box | null = null) {} twice(): number { return this.n * 2; } add(k: number): number { return this.n + k; } hush(): void { console.log("hush", this.name); } }
const box = async (b: Box | null): Promise<Box | null> => b;
const maybeBox = async (b: Box | undefined): Promise<Box | undefined> => b;
const num = async (n: number): Promise<number> => n;

class Cat { kind = 'cat'; mix(a: string, n: number, b: string): string { return a + n + b; } }
class Dog { kind = 'dog'; mix(a: string, n: number, b: string): string { return b + n + a; } }
let who = 'w';
const change = async (): Promise<number> => { who += '!'; return 3; };
const pets: (Cat | Dog)[] = [new Cat(), new Dog()];
async function main(): Promise<void> {
  for (const p of pets) console.log(p.mix(who, await change(), who));
  for (const p of pets) console.log(p.mix((await word('u')) ?? '', 1, \`\${await num(1)}\${p.kind}\${await num(2)}\`));
}
main();`,
  'the order things run in': `
const wait = <T>(v: T): Promise<T> => new Promise<T>(r => setTimeout(() => r(v), 1));
const word = async (w: string | undefined): Promise<string | undefined> => w;
class Box { constructor(public name: string, public n: number, public next: Box | null = null) {} twice(): number { return this.n * 2; } add(k: number): number { return this.n + k; } hush(): void { console.log("hush", this.name); } }
const box = async (b: Box | null): Promise<Box | null> => b;
const maybeBox = async (b: Box | undefined): Promise<Box | undefined> => b;
const num = async (n: number): Promise<number> => n;

const log: string[] = [];
async function one(): Promise<void> { log.push('1a'); const n = (await word('ab'))?.length; log.push('1b' + n); const m = (await word(undefined)) ?? 'z'; log.push('1c' + m); }
async function two(): Promise<void> { log.push('2a'); await num(1); log.push('2b'); await num(1); log.push('2c'); await num(1); log.push('2d'); }
async function main(): Promise<void> { await Promise.all([one(), two(), one()]); console.log(log.join(' ')); }
main();`,
  'the order beside other functions': `
const wait = <T>(v: T): Promise<T> => new Promise<T>(r => setTimeout(() => r(v), 1));
const word = async (w: string | undefined): Promise<string | undefined> => w;
class Box { constructor(public name: string, public n: number, public next: Box | null = null) {} twice(): number { return this.n * 2; } add(k: number): number { return this.n + k; } hush(): void { console.log("hush", this.name); } }
const box = async (b: Box | null): Promise<Box | null> => b;
const maybeBox = async (b: Box | undefined): Promise<Box | undefined> => b;
const num = async (n: number): Promise<number> => n;
const log: string[] = [];
async function a(): Promise<void> { for (let i = 0; i < 3; i++) { log.push(\`a\${i}\${(await word('x'))?.length}\`); } }
async function b(): Promise<void> { for (let i = 0; i < 3; i++) { const w = await word('x'); log.push(\`b\${i}\${w?.length}\`); } }
async function c(): Promise<void> { const e = (await word(undefined)) || (await word('q')) || 'z'; log.push('c' + e); try { (await Promise.reject(new Error('no')) as string) ?? 'x'; } catch (e) { log.push('c!' + (e as Error).message); } finally { log.push(\`f\${(await word('ff'))?.length ?? 0}!\`); } }
async function main(): Promise<void> { await Promise.all([a(), b(), c()]); console.log(log.join(' ')); }
main();`,
  'errors, conditions and literals': `
const wait = <T>(v: T): Promise<T> => new Promise<T>(r => setTimeout(() => r(v), 1));
const word = async (w: string | undefined): Promise<string | undefined> => w;
class Box { constructor(public name: string, public n: number, public next: Box | null = null) {} twice(): number { return this.n * 2; } add(k: number): number { return this.n + k; } hush(): void { console.log("hush", this.name); } }
const box = async (b: Box | null): Promise<Box | null> => b;
const maybeBox = async (b: Box | undefined): Promise<Box | undefined> => b;
const num = async (n: number): Promise<number> => n;

const bad = async (): Promise<string | undefined> => { throw new Error('bad'); };
async function main(): Promise<void> {
  try { console.log((await bad())?.length); } catch (e) { console.log('caught', (e as Error).message); }
  try { console.log((await word('k')) ?? (await bad())); console.log((await word(undefined)) ?? (await bad())); } catch (e) { console.log('caught', (e as Error).message); }
  const f = async (w: string | undefined) => (await wait(w))?.length;
  console.log(await f('four'), await f(undefined));
  if ((await word('x'))?.length === 1) console.log('one');
  while ((await word(undefined))?.length) console.log('never');
  const o = { len: (await word('abc'))?.length, xs: [(await word('ab'))?.length ?? 0] };
  console.log(o.len, o.xs);
  return;
}
main();`,
  'optional fields of what is awaited': `
const wait = <T>(v: T): Promise<T> => new Promise<T>(r => setTimeout(() => r(v), 1));
const word = async (w: string | undefined): Promise<string | undefined> => w;
class Box { constructor(public name: string, public n: number, public next: Box | null = null) {} twice(): number { return this.n * 2; } add(k: number): number { return this.n + k; } hush(): void { console.log("hush", this.name); } }
const box = async (b: Box | null): Promise<Box | null> => b;
const maybeBox = async (b: Box | undefined): Promise<Box | undefined> => b;
const num = async (n: number): Promise<number> => n;

interface User { name: string; tags?: string[]; address?: { city: string } }
const users = new Map<string, User>([['a', { name: 'Ann', tags: ['x', 'y'], address: { city: 'Rome' } }], ['b', { name: 'Bob' }]]);
async function find(id: string): Promise<User | undefined> { return users.get(id); }
class Api { async get(id: string): Promise<User | undefined> { return find(id); }
  async city(id: string): Promise<string> { return (await this.get(id))?.address?.city ?? 'nowhere'; }
  async tags(id: string): Promise<number> { return (await this.get(id))?.tags?.length ?? 0; } }
async function main(): Promise<void> {
  const api = new Api();
  for (const id of ['a', 'b', 'c']) console.log(id, (await find(id))?.name, await api.city(id), await api.tags(id), (await find(id))?.tags?.[0], (await find(id))?.tags?.map(t => t + '!'));
}
main();`,
  'generic functions and async generators': `
const wait = <T>(v: T): Promise<T> => new Promise<T>(r => setTimeout(() => r(v), 1));
const word = async (w: string | undefined): Promise<string | undefined> => w;
class Box { constructor(public name: string, public n: number, public next: Box | null = null) {} twice(): number { return this.n * 2; } add(k: number): number { return this.n + k; } hush(): void { console.log("hush", this.name); } }
const box = async (b: Box | null): Promise<Box | null> => b;
const maybeBox = async (b: Box | undefined): Promise<Box | undefined> => b;
const num = async (n: number): Promise<number> => n;

async function first<T>(xs: Promise<T | undefined>, d: T): Promise<T> { return (await xs) ?? d; }
async function size<T>(xs: Promise<T[] | undefined>): Promise<number> { return (await xs)?.length ?? -1; }
async function* gen(): AsyncGenerator<number> { yield (await word('abc'))?.length ?? 0; yield (await word(undefined))?.length ?? 0; }
async function main(): Promise<void> {
  console.log(await first(word(undefined), 'd'), await first(word('w'), 'd'));
  console.log(await size(wait<number[] | undefined>([1, 2])), await size(wait<number[] | undefined>(undefined)));
  for await (const n of gen()) console.log(n);
}
main();`,
  'assignments, keys and conditionals': `
const wait = <T>(v: T): Promise<T> => new Promise<T>(r => setTimeout(() => r(v), 1));
const word = async (w: string | undefined): Promise<string | undefined> => w;
class Box { constructor(public name: string, public n: number, public next: Box | null = null) {} twice(): number { return this.n * 2; } add(k: number): number { return this.n + k; } hush(): void { console.log("hush", this.name); } }
const box = async (b: Box | null): Promise<Box | null> => b;
const maybeBox = async (b: Box | undefined): Promise<Box | undefined> => b;
const num = async (n: number): Promise<number> => n;

const m = new Map<string, number>([['a', 1]]);
async function main(): Promise<void> {
  let v: string | undefined;
  v ??= await word('set'); console.log(v);
  v ||= await word('no'); console.log(v);
  v &&= await word('and'); console.log(v);
  console.log(m.get('a') ?? await num(9), m.get('b') ?? await num(9));
  const xs = [10, 20];
  console.log(xs[await num(1)] ?? 0, xs[await num(5)] ?? 0);
  const r: Record<string, number> = { k: 3 };
  console.log(r[(await word('k')) ?? ''], (await word('k'))! in r);
  const f = (await wait(true)) ? (await word('t'))?.length : (await word(undefined))?.length;
  console.log(f);
}
main();`,
  'what is read before the wait keeps its value': `
const wait = <T>(v: T): Promise<T> => new Promise<T>(r => setTimeout(() => r(v), 1));
const word = async (w: string | undefined): Promise<string | undefined> => w;
class Box { constructor(public name: string, public n: number, public next: Box | null = null) {} twice(): number { return this.n * 2; } add(k: number): number { return this.n + k; } hush(): void { console.log("hush", this.name); } }
const box = async (b: Box | null): Promise<Box | null> => b;
const maybeBox = async (b: Box | undefined): Promise<Box | undefined> => b;
const num = async (n: number): Promise<number> => n;

let s = 'a'; let n = 1; const xs = [1, 2, 3];
const grow = async (): Promise<string> => { s += 'x'; n += 10; xs[0] = 99; await num(1); s += 'y'; n += 10; return 'g'; };
async function main(): Promise<void> {
  console.log(s + await grow()); console.log(s);
  console.log(s + '|' + await grow()); console.log(s);
  console.log(\`\${s}|\${await grow()}|\${s}\`);
  s += await grow(); console.log(s);
  s = 'q'; s += '-' + await grow() + '-'; console.log(s);
  n = 1; console.log(\`\${n} \${n + (await grow()).length} \${n}\`);
  n = 1; console.log(n + (await grow()).length);
  n = 1; n += (await grow()).length; console.log(n);
}
main();`,
  'calls that give nothing': `
const wait = <T>(v: T): Promise<T> => new Promise<T>(r => setTimeout(() => r(v), 1));
const word = async (w: string | undefined): Promise<string | undefined> => w;
class Box { constructor(public name: string, public n: number, public next: Box | null = null) {} twice(): number { return this.n * 2; } add(k: number): number { return this.n + k; } hush(): void { console.log("hush", this.name); } }
const box = async (b: Box | null): Promise<Box | null> => b;
const maybeBox = async (b: Box | undefined): Promise<Box | undefined> => b;
const num = async (n: number): Promise<number> => n;

const say = async (t: string): Promise<void> => { await num(1); console.log('say', t); };
async function main(): Promise<void> {
  const yes = (await num(1)) === 1; const b: Box | null = await box(new Box('b', 1)); const z: Box | null = await box(null);
  yes && await say('and'); yes || await say('or'); b && await say(b.name); z && await say('z'); z || await say('no z');
  (await box(b)) && await say('both'); (await word('')) || await say('empty');
  const w = (await word('')) || (await word('second')) || 'third'; console.log(w);
  const w2 = (await word('')) || (await word(undefined)) || 'third'; console.log(w2);
  const w3 = (await word(undefined)) ?? (await word(undefined)) ?? 'third'; console.log(w3);
  console.log((await num(0)) || (await num(5)), (await num(3)) && (await num(4)));
  const big: number | string = (await wait<number | null>(null)) ?? '-'; console.log(big);
  const big2 = (await wait<number | null>(null)) ?? (await num(8)); console.log(big2);
}
main();`,
  'yield inside an expression': `
const wait = <T>(v: T): Promise<T> => new Promise<T>(r => setTimeout(() => r(v), 1));
const word = async (w: string | undefined): Promise<string | undefined> => w;
class Box { constructor(public name: string, public n: number, public next: Box | null = null) {} twice(): number { return this.n * 2; } add(k: number): number { return this.n + k; } hush(): void { console.log("hush", this.name); } }
const box = async (b: Box | null): Promise<Box | null> => b;
const maybeBox = async (b: Box | undefined): Promise<Box | undefined> => b;
const num = async (n: number): Promise<number> => n;

function* g(): Generator<number, void, number | undefined> { const a = (yield 1) ?? 100; console.log('a', a); const t = \`got \${yield 2} and \${a}\`; console.log(t); const c = (yield 3) || 7; console.log(c); }
function main(): void { const it = g(); it.next(); console.log(it.next(undefined).value, it.next(8).value, it.next(0).done); }
main();`,
  'methods, closures and loops': `
const wait = <T>(v: T): Promise<T> => new Promise<T>(r => setTimeout(() => r(v), 1));
const word = async (w: string | undefined): Promise<string | undefined> => w;
class Box { constructor(public name: string, public n: number, public next: Box | null = null) {} twice(): number { return this.n * 2; } add(k: number): number { return this.n + k; } hush(): void { console.log("hush", this.name); } }
const box = async (b: Box | null): Promise<Box | null> => b;
const maybeBox = async (b: Box | undefined): Promise<Box | undefined> => b;
const num = async (n: number): Promise<number> => n;

class Repo { private items = new Map<string, Box>(); name = 'repo';
  async load(k: string): Promise<Box | undefined> { return this.items.get(k); }
  async save(b: Box): Promise<void> { this.items.set(b.name, b); }
  async total(): Promise<string> { return \`\${this.name}: \${(await this.load('a'))?.n ?? 0} \${(await this.load('a'))?.next?.n ?? 'none'} \${(await this.load('zz'))?.n ?? 'nothing'}\`; }
  async bump(): Promise<number> { const b = await this.load('a'); return b?.next?.add(await num(1)) ?? (await this.load('a'))?.add(await num(2)) ?? 0; } }
async function main(): Promise<void> {
  const r = new Repo(); await r.save(new Box('a', 1));
  console.log(await r.total(), await r.bump());
  const f = async (k: string): Promise<string> => (await r.load(k))?.name ?? \`no \${k} \${await num(1)} in \${r.name}\`;
  console.log(await f('a'), await f('b'));
  console.log(await Promise.all(['a', 'b'].map(async k => (await r.load(k))?.name ?? 'none')));
  const chosen = ((await r.load('b')) ?? (await r.load('a')))!; console.log(chosen.name);
  (await r.load('a'))!.n = 5; console.log(await r.total());
  switch ((await r.load('a'))?.n) { case 5: console.log('five'); break; default: console.log('other'); }
  for (const c of (await word('a-b'))?.split('-') ?? []) console.log(c);
  try { throw new Error((await word(undefined)) ?? 'thrown'); } catch (e) { console.log((e as Error).message); }
}
main();`,
  'records with optional parts': `
const wait = <T>(v: T): Promise<T> => new Promise<T>(r => setTimeout(() => r(v), 1));
const word = async (w: string | undefined): Promise<string | undefined> => w;
class Box { constructor(public name: string, public n: number, public next: Box | null = null) {} twice(): number { return this.n * 2; } add(k: number): number { return this.n + k; } hush(): void { console.log("hush", this.name); } }
const box = async (b: Box | null): Promise<Box | null> => b;
const maybeBox = async (b: Box | undefined): Promise<Box | undefined> => b;
const num = async (n: number): Promise<number> => n;

type Config = { a?: { b?: { c: number } }; list?: string[] };
const load = async (full: boolean): Promise<Config | null> => full ? { a: { b: { c: 5 } }, list: ['p', 'q'] } : null;
async function main(): Promise<void> {
  for (const k of [true, false]) {
    console.log((await load(k))?.a?.b?.c, (await load(k))?.list?.join('+'), (await load(k))?.list?.length ?? 'nil');
    const { a, list = ['dflt'] } = (await load(k)) ?? {};
    console.log(a?.b?.c, list);
  }
  const data = (await wait<number[] | null>([3, 1, 2])) ?? []; data.sort(); console.log(data);
  const m = await wait(new Map([['k', [1, 2]]]));
  console.log((await wait(m)).get('k')?.length, (await wait(m)).get('z')?.length, m.get((await word('k')) ?? '')?.[await num(1)]);
}
main();`,
  'a value kept once made': `
const wait = <T>(v: T): Promise<T> => new Promise<T>(r => setTimeout(() => r(v), 1));
const word = async (w: string | undefined): Promise<string | undefined> => w;
class Box { constructor(public name: string, public n: number, public next: Box | null = null) {} twice(): number { return this.n * 2; } add(k: number): number { return this.n + k; } hush(): void { console.log("hush", this.name); } }
const box = async (b: Box | null): Promise<Box | null> => b;
const maybeBox = async (b: Box | undefined): Promise<Box | undefined> => b;
const num = async (n: number): Promise<number> => n;
let count = 0;
const tick = async (): Promise<void> => { await num(1); count++; };
const go = async (on: boolean): Promise<void> => { on && await tick(); };
class Job { done = false; hook?: () => Promise<void>; private cache: Box | null = null;
  async get(): Promise<Box> { return this.cache ?? (this.cache = await this.make()); }
  async get2(): Promise<Box> { if (!this.cache) this.cache = (await box(null)) ?? await this.make(); return this.cache; }
  async make(): Promise<Box> { count += 100; return new Box('made', await num(3)); }
  async run(): Promise<boolean> { this.done || await tick(); return (await num(1)) === 1 && !(await wait(false)); } }
async function main(): Promise<void> {
  await go(true); await go(false); console.log(count);
  const j = new Job(); console.log((await j.get()).name, (await j.get()).n, count, await j.run(), (await j.get2()).name, count);
  const all = await Promise.all([1, 2, 3].map(async i => \`\${i}=\${await num(i * 2)};\${(await word(i > 1 ? 'x' : undefined)) ?? 'none'}\`));
  console.log(all.join(' '));
  const o = { ...{ a: 1 }, b: (await word('b')) ?? 'n', c: [await num(1), (await word('cc'))?.length ?? 0] }; console.log(o);
  if ((await word('x')) && ((await word(undefined)) ?? 'y') === 'y' && !(await word(''))) console.log('all');
  const r = (await num(0)) > 0 ? \`\${await num(1)}a\${await num(2)}\` : \`\${await num(3)}b\${await num(4)}\`; console.log(r);
  let i = 0; do { i += (await word('ab'))?.length ?? 1; } while (i < 5 && ((await word('c')) ?? '') === 'c'); console.log(i);
}
main();`,
  'object literals, records and elements': `
const wait = <T>(v: T): Promise<T> => new Promise<T>(r => setTimeout(() => r(v), 1));
const word = async (w: string | undefined): Promise<string | undefined> => w;
class Box { constructor(public name: string, public n: number, public next: Box | null = null) {} twice(): number { return this.n * 2; } add(k: number): number { return this.n + k; } hush(): void { console.log("hush", this.name); } }
const box = async (b: Box | null): Promise<Box | null> => b;
const maybeBox = async (b: Box | undefined): Promise<Box | undefined> => b;
const num = async (n: number): Promise<number> => n;
type Opt = { a: number; b?: string; c: number[]; d?: Box };
const base = async (): Promise<Opt> => ({ a: 1, b: 'base', c: [1] });
class Conf { size = 1; name = 'conf'; tags: string[] = []; }
const order: string[] = [];
const mark = async (s: string): Promise<string> => { order.push(s); await num(1); order.push(s + '.'); return s; };
async function build(k: number): Promise<Opt> { return { ...(await base()), a: await num(k), d: k > 1 ? await box(new Box('q', k)) : undefined }; }
async function main(): Promise<void> {
  const o: Opt = { ...(await base()), a: await num(5) }; console.log(o);
  console.log((await build(1)).a, (await build(2)).d?.name);
  const p = { x: 1, y: await word('y'), ...{ z: await num(3) } }; console.log(p);
  const rec: Record<string, number> = { one: await num(1), two: (await word('zz'))?.length ?? 0 }; console.log(rec);
  const rec2: Record<string, number> = { ...rec, [await mark('three')]: await num(3) }; console.log(rec2);
  const xs = [1, 2, 3]; xs[await num(1)] += await num(10); console.log(xs);
  const old = xs[await num(0)]++; console.log(old, xs);
  const both = [...xs, await num(4), ...(await wait([5, 6]))]; console.log(both);
  enum Kind { A, B } const kind = Kind[await num(1)]; console.log(kind);
  const pair = { left: 'l', right: 'r' }; const side = (await wait<'left' | 'right'>('right')); console.log(pair[side], pair[await wait<'left' | 'right'>('left')]);
  console.log(order.join(' '));
}
main();`,
  'yields and awaits in an object literal': `
const wait = <T>(v: T): Promise<T> => new Promise<T>(r => setTimeout(() => r(v), 1));
const word = async (w: string | undefined): Promise<string | undefined> => w;
class Box { constructor(public name: string, public n: number, public next: Box | null = null) {} twice(): number { return this.n * 2; } add(k: number): number { return this.n + k; } hush(): void { console.log("hush", this.name); } }
const box = async (b: Box | null): Promise<Box | null> => b;
const maybeBox = async (b: Box | undefined): Promise<Box | undefined> => b;
const num = async (n: number): Promise<number> => n;
function* walk(): Generator<number, string, number> { const o = { ...{ k: 0 }, a: yield 1, b: yield 2 }; const xs = [0, 0]; xs[yield 3] += yield 4; return JSON.stringify(o) + xs.join(); }
async function* pages(): AsyncGenerator<{ n: number; t: string }> { for (let i = 0; i < 2; i++) yield { ...{ n: 0 }, n: await num(i), t: \`\${await num(i)}/\${(await word('ab'))?.length}\` }; }
const lazy = (): Promise<number> => (() => num(6))();
async function main(): Promise<void> {
  const w = walk(); w.next(); w.next(5); w.next(6); w.next(1); console.log(w.next(9).value);
  for await (const p of pages()) console.log(p.n, p.t);
  console.log(await lazy(), (() => 5)() + await num(1));
  const run = async (n: number) => ({ ...{ n: 0, m: 1 }, n: await num(n) }); console.log(await run(4));
  try { const o = { ...{ a: 1 }, b: await Promise.reject<number>(new Error('x')) }; console.log(o); } catch (e) { console.log('caught', (e as Error).message); }
}
main();`,
};

const options: ts.CompilerOptions = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 };

describe.skipIf(!hasCompiler())('Await inside an expression', () => {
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
