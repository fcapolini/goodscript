/**
 * s[i] of a string. The expected lines are those Node prints for the same program.
 */

import { describe, it, expect, afterAll } from 'vitest';
import { CppHarness, hasCompiler, type Mode } from './helpers/cpp.js';

const programs: Array<[string, string, string[]]> = [
  ['read a string at a position', `
const s = 'abc';
console.log(s[0], s[2]);
function f(t: string): string { return t[1]; }
console.log(f('xy'));
`, ['a c', 'y']],

  ['read the strings of a for...of', `
for (const s of ['ab', 'cd']) console.log(s[0], s[1].length);
function g(words: string[]): string { let out = ''; for (const w of words) out += w[0]; return out; }
console.log(g(['hey', 'you']));
`, ['a 1', 'c 1', 'hy']],

  ['read strings in callbacks, patterns, maps and fields', `
const words = ['ab', 'cd'];
console.log(words.map(w => w[0]).join(), words.filter(w => w[1] === 'd').join());
words.forEach(w => console.log(w[1]));
const [first] = words;
console.log(first[0], words[1][0]);
for (const [a, b] of [['pq', 'rs']]) console.log(a[0], b[1]);
const m = new Map<string, string>([['key', 'val']]);
for (const [k, v] of m) console.log(k[0], v[2]);
for (const k of m.keys()) console.log(k[1]);
for (const c of ['h', 'i']) console.log(c[0], c.toUpperCase());
const o = { name: 'bo' };
console.log(o.name[0]);
for (const x of [o]) console.log(x.name[1]);
for (const row of [[1, 2]]) console.log(row[0] + row[1]);
`, ['a,c cd', 'b', 'd', 'a c', 'p s', 'k l', 'e', 'h H', 'i I', 'b', 'o', '3']],

  ['compare and join characters', `
const s = 'ab';
console.log(s[9] === 'a', s[1] === 'b');
console.log(\`[\${s[1]}]\`, s[0] + s[1], s[0] < s[1], s[0].charCodeAt(0));
for (let i = 0; i < s.length; i++) console.log(s[i]);
`, ['false true', '[b] ab true 97', 'a', 'b']],

  ['read strings of literal, optional and generic types', `
type Kind = 'alpha' | 'beta';
function initial(k: Kind): string { return k[0].toUpperCase() + k.slice(1); }
console.log(initial('alpha'), initial('beta'));
function f(t?: string): string { if (t) return t[0]; return t?.[0] ?? '-'; }
console.log(f('zz'), f());
function g<T extends string>(t: T): string { return t[0]; }
console.log(g('gen'));
let out = '';
const word = 'level';
let i = 0, j = word.length - 1;
while (i < j && word[i] === word[j]) { out += word[i]; i++; j--; }
console.log(out, i >= j);
const counts = new Map<string, number>();
for (const ch of ['aa', 'ab']) counts.set(ch[0], (counts.get(ch[0]) ?? 0) + 1);
console.log(counts.get('a'), 'xyz'[1]);
class P { name = 'pat'; first(): string { return this.name[0]; } }
console.log(new P().first(), ['q', 'r'].map(w => w[0]).join(''));
`, ['Alpha Beta', 'z -', 'g', 'le true', '2 y', 'p qr']],

];

describe.skipIf(!hasCompiler()).each<Mode>(['gc', 'ownership'])('String indexing (%s)', mode => {
  const cpp = new CppHarness();
  afterAll(() => cpp.dispose());

  it.each(programs)('should %s', (_, source, expected) => {
    expect(cpp.run(source, mode)).toEqual(expected);
  }, 120000);
});
