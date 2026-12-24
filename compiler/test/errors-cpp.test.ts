import { describe, it, expect, afterAll } from 'vitest';
import { CppHarness } from './helpers/cpp.js';

/** Error classes of the program's own, thrown, caught, rethrown and read; the lines expected are Node's */
describe.each(['gc', 'ownership'] as const)('errors (%s)', mode => {
  const harness = new CppHarness();
  afterAll(() => harness.dispose());

  it('an Error subclass is named by assigning or declaring name', () => {
    expect(harness.run(`class AppError extends Error { constructor(message: string) { super(message); this.name = 'AppError'; } }
class DbError extends AppError { constructor() { super('db down'); this.name = 'DbError'; } }
class Plain extends Error {}
class Field extends Error { override name = 'Field'; }
class Ro extends Error { override readonly name: string = 'Ro'; code = 2; }
function fail(n: number): void { switch (n) { case 0: throw new AppError('a'); case 1: throw new DbError(); case 2: throw new Plain('p'); case 3: throw new Field('f'); case 4: throw new Ro('r'); default: throw new TypeError('t'); } }
for (let n = 0; n < 6; n++) {
  try { fail(n); } catch (e) { const err = e as Error; console.log(err.name, err.message, \`\${err}\`, String(err), e instanceof AppError, e instanceof Error); }
}
const d = new DbError(); console.log(d.name, d instanceof AppError, d instanceof Error);
class Coded extends Error { constructor(public code: number, public name: string) { super('coded'); } }
class Sub extends Plain { override name = 'Sub'; extra = 1; }
try { throw new Coded(3, 'Coded'); } catch (e) { const c = e as Coded; console.log(c.name, c.code, \`\${c}\`); }
try { throw new Sub('s'); } catch (e) { console.log(String(e)); }
console.log(new Plain().message === '', new Plain('m').message);
`, mode)).toEqual([
      `AppError a AppError: a AppError: a true true`,
      `DbError db down DbError: db down DbError: db down true true`,
      `Error p Error: p Error: p false true`,
      `Field f Field: f Field: f false true`,
      `Ro r Ro: r Ro: r false true`,
      `TypeError t TypeError: t TypeError: t false true`,
      `DbError true true`,
      `Coded 3 Coded: coded`,
      `Sub: s`,
      `true m`,
    ]);
  }, 120000);

  it('an Error reads as its name and message, and stays what it is when thrown again', () => {
    expect(harness.run(`function f(n: number): void { if (n === 0) throw 'plain'; if (n === 1) throw new Error('boom'); if (n === 2) throw new RangeError(''); throw new Error(); }
for (let i = 0; i < 4; i++) { try { f(i); } catch (e) { console.log(\`\${e}\`, String(e), 'x ' + e); } }
try { try { f(0); } catch (e) { throw e; } } catch (e) { console.log(\`\${e}\`); }
Promise.reject('no').catch(e => console.log(\`\${e}\`)); Promise.reject(new Error('yes')).catch(e => console.log(\`\${e}\`));
const err = new TypeError('bad'); console.log(\`\${err}\`, String(err), err.name);
class A extends Error { constructor() { super('a'); this.name = 'A'; } } class B extends A {}
function thrower(): void { const x: A = new B(); throw x; }
try { try { thrower(); } catch (e) { if (!(e instanceof RangeError)) throw e; } } catch (e) { console.log(e instanceof B, e instanceof A, String(e)); }
async function fail(n: number): Promise<void> { if (n === 0) throw new RangeError('r'); if (n === 1) throw new B(); throw new TypeError('t'); }
async function main() { for (let n = 0; n < 3; n++) { try { await fail(n); } catch (e) { console.log(e instanceof RangeError, e instanceof B, e instanceof TypeError, String(e)); } }
  fail(1).catch(e => console.log(\`\${e}\`)); }
main();
`, mode)).toEqual([
      `plain plain x plain`,
      `Error: boom Error: boom x Error: boom`,
      `RangeError RangeError x RangeError`,
      `Error Error x Error`,
      `plain`,
      `TypeError: bad TypeError: bad TypeError`,
      `true true A: a`,
      `no`,
      `Error: yes`,
      `true false false RangeError: r`,
      `false true false A: a`,
      `false false true TypeError: t`,
      `A: a`,
    ]);
  }, 120000);

  it('a caught value taken as a subclass, declared inside a function', () => {
    expect(harness.run(`function main() { class NotFound extends Error { constructor(public code: number) { super(\`code \${code}\`); this.name = 'NotFound'; } }
  try { throw new NotFound(404); } catch (e) { const err = e as NotFound; console.log(err.name, err.code, err.message, err instanceof Error); } }
main();
`, mode)).toEqual([
      `NotFound 404 code 404 true`,
    ]);
  }, 120000);
});
