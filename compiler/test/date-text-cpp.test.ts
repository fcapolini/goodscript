import { describe, it, expect } from 'vitest';
import { CppHarness } from './helpers/cpp.js';
// (the dates built from parts print as UTC only where that is the time zone)
process.env.TZ = 'UTC';
const cpp = new CppHarness();
const t: Record<string,[string,string[]]> = {
  narrowfield: [`class Box { err: Error | null = null; n: string | null = null; }\nconst b = new Box();\nb.err = new Error('q');\nb.n = 'z';\nconsole.log(b.err.message);\nif (b.n !== null) console.log(b.n.length);`, ['q','1']],
  computed: [`const k = 'a';\nconst o: { [key: string]: number } = { a: 1 };\nconst { [k]: v } = o;\nconsole.log(v);`, ['1']],
  datestr: [`const d = new Date('2024-02-29T12:30:15.250Z');\nconsole.log(d.getTime());`, ['1709209815250']],
  setters: [`const d = new Date(0);\nd.setFullYear(2000);
d.setHours(5);\nconsole.log(d.toISOString());`, ['2000-01-01T05:00:00.000Z']],
};
describe.each(['gc','ownership'] as const)('Date text and setters, computed patterns, %s', (mode) => {
  for (const [name,[src,out]] of Object.entries(t)) it(name, () => { expect(cpp.run(src, mode)).toEqual(out); });
});
