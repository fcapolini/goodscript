import { describe, it, expect } from 'vitest';
import { CppHarness } from './helpers/cpp.js';

// (the dates built from parts print as UTC only where that is the time zone)
process.env.TZ = 'UTC';
const cpp = new CppHarness();
const cases: Record<string, [string, string[]]> = {
  'a date from milliseconds': [
    `const d = new Date(86400000 * 365);\nconsole.log(d.getTime());\nconsole.log(d.getFullYear());\nconsole.log(d.getMonth());\nconsole.log(d.getDate());\nconsole.log(d.toISOString());`,
    ['31536000000', '1971', '0', '1', '1971-01-01T00:00:00.000Z'],
  ],
  'a date from its parts and as a parameter': [
    `function year(d: Date): number { return d.getFullYear(); }\nconst d = new Date(2024, 1, 29, 12, 30, 15, 250);\nconsole.log(year(d));\nconsole.log(d.getDay());\nconsole.log(d.toISOString());`,
    ['2024', '4', '2024-02-29T12:30:15.250Z'],
  ],
  'a union with a date': [
    `function f(v: Date | string): string { if (v instanceof Date) return 'd' + v.getTime(); return 's' + v; }\nconsole.log(f('a'));\nconsole.log(f(new Date(5)));`,
    ['sa', 'd5'],
  ],
  'a date in a field and Date.now': [
    `class Meeting { at: Date | null = null; }\nconst e = new Meeting();\ne.at = new Date(1000);\nconsole.log(e.at!.getTime());\nconsole.log(Date.now() > 0);`,
    ['1000', 'true'],
  ],
};

describe.each(['gc', 'ownership'] as const)('Date, %s', (mode) => {
  for (const [name, [source, output]] of Object.entries(cases)) {
    it(`should run ${name}`, () => { expect(cpp.run(source, mode)).toEqual(output); });
  }
});
