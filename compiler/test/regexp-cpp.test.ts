/**
 * Regular expressions in generated C++, on the vendored PCRE2
 */

import { describe, it, expect, afterAll } from 'vitest';
import { CppHarness, hasCompiler } from './helpers/cpp.js';

describe.skipIf(!hasCompiler())('Regular expressions in generated C++', () => {
  const cpp = new CppHarness();
  afterAll(() => cpp.dispose());

  describe.each(['gc', 'ownership'] as const)('%s mode', mode => {
    it('should test, read the properties and move lastIndex', () => {
      expect(cpp.run(`
const re = /(\\d+)-(\\w+)/g;
console.log(re.test('12-ab 7-c'));
console.log(re.lastIndex);
console.log(re.source);
console.log(re.flags);
console.log(re.global);
re.lastIndex = 0;
console.log(re.lastIndex);
`, mode)).toEqual(['true', '5', '(\\d+)-(\\w+)', 'g', 'true', '0']);
    });

    it('should exec and give the match and its groups', () => {
      expect(cpp.run(`
const m = /(\\d+)-(\\w+)/.exec('12-ab 7-c');
if (m) { console.log(m[0]); console.log(m[2]); console.log(m.length); }
console.log(/x/.exec('abc') === null);
console.log(/(?<=\\$)\\d+/.exec('cost $42')![0]);
`, mode)).toEqual(['12-ab', 'ab', '3', 'true', '42']);
    });

    it('should loop over the matches of a global expression with exec', () => {
      expect(cpp.run(`
const re = /a(\\d)/g;
const s = 'a1 a2 a3';
let m = re.exec(s);
let t = '';
while (m !== null) { t += m[1]; m = re.exec(s); }
console.log(t);
`, mode)).toEqual(['123']);
    });

    it('should apply the flags i, m, s and y', () => {
      expect(cpp.run(`
console.log(/hello/i.test('HeLLo'));
console.log(/^b/m.test('a\\nb'));
console.log(/a.b/s.test('a\\nb'));
console.log(/a.b/.test('a\\nb'));
const re = /a/y;
console.log(re.test('ba'));
re.lastIndex = 1;
console.log(re.test('ba'));
console.log(re.lastIndex);
`, mode)).toEqual(['true', 'true', 'true', 'false', 'false', 'true', '2']);
    });

    it('should replace with a string, its $ patterns and named groups', () => {
      expect(cpp.run(`
const s = '12-ab 7-c';
console.log(s.replace(/\\d+/g, 'N'));
console.log(s.replace(/(\\d+)-(\\w+)/, '$2:$1'));
console.log('2024-05-06'.replace(/(?<y>\\d+)-(?<m>\\d+)-(?<d>\\d+)/, '$<d>/$<m>/$<y>'));
console.log('abc'.replace(/b/, '[$&|$$]'));
console.log(s.replaceAll(/-/g, '+'));
`, mode)).toEqual(['N-ab N-c', 'ab:12 7-c', '06/05/2024', 'a[b|$]c', '12+ab 7+c']);
    });

    it('should replace with a function of the match, its groups and its offset', () => {
      expect(cpp.run(`
console.log('a1b22'.replace(/(\\w)(\\d+)/g, (m: string, l: string, n: string, at: number) => l.toUpperCase() + '=' + n + '@' + at));
console.log('abc'.replace(/b/, (m: string) => m + m));
console.log('a-b'.replace(/-/g, () => '+'));
`, mode)).toEqual(['A=1@0B=22@2', 'abbc', 'a+b']);
    });

    it('should match, matchAll, search and split', () => {
      expect(cpp.run(`
const s = '12-ab 7-c';
const all = s.match(/\\d/g);
console.log(all ? all.length : -1);
console.log('abc'.match(/x/g) === null);
const one = 'abc'.match(/(b)(c)?/);
console.log(one ? one.length : 0);
for (const x of s.matchAll(/(\\d+)-/g)) { console.log(x[1]); }
console.log(s.search(/ab/));
console.log(s.split(/\\s/).length);
console.log('a1b2c'.split(/(\\d)/).join('|'));
console.log('a, b ,c'.split(/\\s*,\\s*/).join('|'));
console.log('abc'.split(/(?:)/).length);
console.log(''.split(/,/).length);
`, mode)).toEqual(['3', 'true', '3', '12', '7', '3', '2', 'a|1|b|2|c', 'a|b|c', '3', '1']);
    });

    it('should make a regular expression with new RegExp', () => {
      expect(cpp.run(`
const re = new RegExp('a+', 'i');
console.log(re.test('xAAx'));
console.log(new RegExp('\\\\d').test('a1'));
try { new RegExp('('); console.log('no'); } catch (e) { console.log('caught'); }
`, mode)).toEqual(['true', 'true', 'caught']);
    });

    it('should hold regular expressions in fields, parameters and arrays', () => {
      expect(cpp.run(`
class V { re: RegExp = /^\\d+$/; ok(s: string): boolean { return this.re.test(s); } }
const v = new V();
console.log(v.ok('123'));
console.log(v.ok('12a'));
function check(re: RegExp, s: string): boolean { return re.test(s); }
const res: RegExp[] = [/a/, /b/];
let n = 0;
for (const r of res) { if (check(r, 'ab')) n++; }
console.log(n);
`, mode)).toEqual(['true', 'false', '2']);
    });

    it('should return an array or null from a function', () => {
      expect(cpp.run(`
function f(n: number): string[] | null { return n > 0 ? ['a', 'b'] : null; }
const m = f(1);
if (m) { console.log(m.length); console.log(m[1]); }
console.log(f(0) === null);
`, mode)).toEqual(['2', 'b', 'true']);
    });
  });

  it('should reject what a match carries besides its groups', () => {
    expect(() => cpp.generate("const m = /b/.exec('abc'); console.log(m!.index);", 'gc'))
      .toThrow(/main-gs\.ts:1:\d+: cannot compile .*index of a match is not supported yet/);
  });
});
