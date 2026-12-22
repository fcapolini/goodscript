/**
 * Strings are UTF-16 as in JavaScript: lengths and positions count code units
 */

import { describe, it, expect, afterAll } from 'vitest';
import { CppHarness, hasCompiler } from './helpers/cpp.js';

describe.skipIf(!hasCompiler())('UTF-16 strings in generated C++', () => {
  const cpp = new CppHarness();
  afterAll(() => cpp.dispose());

  describe.each(['gc', 'ownership'] as const)('%s mode', mode => {
    it('should count code units, not bytes', () => {
      expect(cpp.run(`
console.log('héllo'.length);
console.log('日本語'.length);
console.log('😀'.length);
console.log('a😀b'.length);
console.log('héllo'.charCodeAt(1));
console.log('😀'.charCodeAt(0));
console.log('😀'.charCodeAt(1));
`, mode)).toEqual(['5', '3', '2', '4', '233', '55357', '56832']);
    });

    it('should index, slice and search by code unit', () => {
      expect(cpp.run(`
const s = 'héllo wörld';
console.log(s.indexOf('wö'));
console.log(s.lastIndexOf('l'));
console.log(s.slice(1, 4));
console.log(s.substring(6));
console.log(s.charAt(1));
console.log(s.includes('ö'));
console.log(s.startsWith('hé'));
console.log(s.endsWith('rld'));
console.log(s.padStart(13, '*'));
`, mode)).toEqual(['6', '9', 'éll', 'wörld', 'é', 'true', 'true', 'true', '**héllo wörld']);
    });

    it('should write non-ASCII text as UTF-8 and read escapes', () => {
      expect(cpp.run(`
console.log('\\u00e9');
console.log('\\u00e9a1');
console.log('caf\\u00e9 \\u{1F600}');
console.log('tab\\there');
console.log('日本語' + '!');
console.log('x' + 'é'.length);
`, mode)).toEqual(['é', 'éa1', 'café 😀', 'tab\there', '日本語!', 'x1']);
    });

    it('should compare, change case and trim', () => {
      expect(cpp.run(`
console.log('é' < 'z');
console.log('a' < 'é');
console.log('héllo'.toUpperCase());
console.log('ÀÉÎ'.toLowerCase());
console.log('привет'.toUpperCase());
console.log('\\u00a0 x \\u2003'.trim().length);
console.log('😀'.repeat(2).length);
console.log(String.fromCharCode(233, 65));
`, mode)).toEqual(['false', 'true', 'HÉLLO', 'àéî', 'ПРИВЕТ', '1', '4', 'éA']);
    });

    it('should split, replace and stringify non-ASCII text', () => {
      expect(cpp.run(`
console.log('é,ö,ü'.split(',').length);
console.log('é-ö'.replace('-', '+'));
console.log('aéaéa'.replaceAll('é', 'e'));
console.log(JSON.stringify('é"\\n'));
console.log('ab'.split('').length);
`, mode)).toEqual(['3', 'é+ö', 'aeaea', '"é\\"\\n"', '2']);
    });

    it('should write numbers as JavaScript does', () => {
      expect(cpp.run(`
console.log(0.1);
console.log(0.1 + 0.2);
console.log(1 / 3);
console.log(100);
console.log(-1.5e-7);
console.log(1e21);
console.log(123456789012345680000);
console.log('' + 0.5 + 2);
console.log(\`n=\${1.25}\`);
`, mode)).toEqual(['0.1', '0.30000000000000004', '0.3333333333333333', '100', '-1.5e-7', '1e+21', '123456789012345680000', '0.52', 'n=1.25']);
    });

    it('should give regular expression positions in code units', () => {
      expect(cpp.run(`
console.log('héllo wörld'.search(/w/));
console.log('😀a'.search(/a/));
console.log(/^.$/u.test('😀'));
console.log('é1é2'.replace(/\\d/g, (m: string, at: number) => '<' + at + '>'));
const re = /ö/g; re.test('aöb'); console.log(re.lastIndex);
console.log('日本語'.match(/本/)![0]);
`, mode)).toEqual(['6', '2', 'true', 'é<1>é<3>', '2', '本']);
    });
  });
});
