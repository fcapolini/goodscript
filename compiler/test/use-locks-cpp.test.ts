/**
 * A use<T> that is tested is held for the rest of the block: a call in the
 * block that destroys its owner does not make the next read fail. The target
 * is freed when the block ends. Built with AddressSanitizer.
 */

import { describe, it, expect, afterAll } from 'vitest';
import { CppHarness, hasCompiler } from './helpers/cpp.js';

const ASAN = ['-g', '-fsanitize=address', '-fsanitize-address-use-after-return=always'];

// Make the class announce its destruction
const announce = (code: string) => code.replace(
  /^(\s*)class (N)( : [^{]*)? \{\n\s*public:\n/gm,
  (match, indent, name) => `${match}${indent}  ~${name}() { std::puts("destroyed ${name}"); }\n`);

const classes = `
class N { id: number = 1; }
class Owner { child: own<N> | null = new N(); clear(): void { this.child = null; } }
const o = new Owner();
function f(): void { o.clear(); console.log("cleared"); }
`;

const programs: Array<[string, string, string[]]> = [
  ['hold a use<T> that an if tested', `${classes}
function run(x: use<N> | null): void {
  if (x) {
    f();
    console.log(x.id);
    console.log(x.id + 1);
  }
  console.log("after");
}
run(o.child);`, ['cleared', '1', '2', 'destroyed N', 'after']],

  ['hold a use<T> that was tested with !== null', `${classes}
function run(x: use<N> | null): void {
  if (x !== null) {
    f();
    console.log(x.id);
  }
  console.log("after");
}
run(o.child);`, ['cleared', '1', 'destroyed N', 'after']],

  ['hold a use<T> after an early return', `${classes}
function run(x: use<N> | null): void {
  if (!x) return;
  f();
  console.log(x.id);
  console.log("end");
}
run(o.child);
console.log("after");`, ['cleared', '1', 'end', 'destroyed N', 'after']],

  ['hold a use<T> after an early return on null', `${classes}
function run(x: use<N> | null): void {
  if (x === null) { return; }
  f();
  console.log(x.id);
}
run(o.child);`, ['cleared', '1', 'destroyed N']],

  ['hold a use<T> field', `${classes}
class W { r?: use<N>; }
const w = new W();
w.r = o.child;
if (w.r) {
  f();
  console.log(w.r.id);
}
console.log("after");`, ['cleared', '1', 'destroyed N', 'after']],


  ['hold both references of an &&', `${classes}
class Owner2 { child: own<N> | null = new N(); clear(): void { this.child = null; } }
const o2 = new Owner2();
function run(x: use<N> | null, y: use<N> | null): void {
  if (x && y) {
    f();
    o2.clear();
    console.log(x.id + y.id);
  }
  console.log("after");
}
run(o.child, o2.child);`, ['cleared', '2', 'destroyed N', 'destroyed N', 'after']],

  ['hold a reference in the else of a negative test', `${classes}
function run(x: use<N> | null): void {
  if (!x) {
    console.log("none");
  } else {
    f();
    console.log(x.id);
  }
  console.log("after");
}
run(o.child);`, ['cleared', '1', 'destroyed N', 'after']],

  ['hold both references after an early return on ||', `${classes}
class Owner2 { child: own<N> | null = new N(); clear(): void { this.child = null; } }
const o2 = new Owner2();
function run(x: use<N> | null, y: use<N> | null): void {
  if (!x || !y) return;
  f();
  o2.clear();
  console.log(x.id + y.id);
  console.log("end");
}
run(o.child, o2.child);
console.log("after");`, ['cleared', '2', 'end', 'destroyed N', 'destroyed N', 'after']],

  ['hold a reference tested in a condition that also reads it', `${classes}
function run(x: use<N> | null): void {
  if (x && x.id > 0) {
    f();
    console.log(x.id);
  }
  console.log("after");
}
run(o.child);`, ['cleared', '1', 'destroyed N', 'after']],

  ['hold a use<T> after an early exit inside a switch case', `${classes}
function run(x: use<N> | null, k: number): void {
  switch (k) {
    case 1:
      if (!x) break;
      f();
      console.log(x.id);
      break;
    case 2:
      console.log("two");
      break;
    default:
      console.log("other");
  }
  console.log("after");
}
run(o.child, 1);
run(o.child, 2);`, ['cleared', '1', 'destroyed N', 'after', 'two', 'after']],

  ['hold a use<T> that an if tested inside a switch case', `${classes}
function run(x: use<N> | null, k: number): void {
  switch (k) {
    case 1: {
      if (x) {
        f();
        console.log(x.id);
      }
      break;
    }
    default:
      console.log("other");
  }
  console.log("after");
}
run(o.child, 1);`, ['cleared', '1', 'destroyed N', 'after']],

  ['hold a use<T> after an early return inside a switch case', `${classes}
function run(x: use<N> | null, k: number): void {
  switch (k) {
    case 1:
      if (x === null) { return; }
      f();
      console.log(x.id);
      console.log("end");
      return;
    default:
      console.log("other");
  }
}
run(o.child, 1);
console.log("after");`, ['cleared', '1', 'end', 'destroyed N', 'after']],

  ['not hold anything for an || in an if', `${classes}
function run(x: use<N> | null, flag: boolean): void {
  if (x || flag) {
    console.log("in");
  }
  console.log("after");
}
run(o.child, false);`, ['in', 'after', 'destroyed N']],
];

describe.skipIf(!hasCompiler())('Locks on use<T>', () => {
  const cpp = new CppHarness();
  afterAll(() => cpp.dispose());

  it.each(programs)('should %s', (_, source, expected) => {
    const result = cpp.exec(cpp.build(source, 'ownership', announce, ASAN));
    expect(result.stderr).toBe('');
    expect(result.stdout.trim().split('\n')).toEqual(expected);
  }, 60000);

  it('should still stop with an error for a read that was not tested', () => {
    const source = `${classes}
function run(x: use<N> | null): void {
  f();
  console.log(x.id);
}
run(o.child);`;
    const result = cpp.exec(cpp.build(source, 'ownership', announce, ASAN));
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('use<T> accessed after its target was destroyed');
    expect(result.stderr).not.toContain('AddressSanitizer');
  }, 60000);

  describe('in the generated code', () => {
    const code = (source: string, mode: 'gc' | 'ownership' = 'ownership') =>
      [...cpp.generate(source, mode).files].filter(([name]) => name.endsWith('.cpp'))
        .map(([, content]) => content).join('\n');

    it('should not use the lock after an await', () => {
      const out = code(`${classes}
async function pause(): Promise<void> { return Promise.resolve(undefined); }
async function run(x: use<N> | null): Promise<void> {
  if (x) {
    console.log(x.id);
    await pause();
    console.log(x.id);
  }
}
run(o.child);`);
      const body = out.slice(out.indexOf('.lock()'));
      expect(body).toMatch(/gs_lock0->id_/);
      const afterAwait = body.slice(body.indexOf('co_await'));
      expect(afterAwait).not.toContain('gs_lock0');
      expect(afterAwait).toContain('x->id_');
    });

    it('should not use the lock in a closure', () => {
      const out = code(`${classes}
function run(x: use<N> | null): () => number {
  if (x) {
    const g = (): number => x ? x.id : 0;
    return g;
  }
  return () => 0;
}
run(o.child);`);
      expect(out).toContain('.lock()');
      const closure = out.slice(out.indexOf('auto g ='));
      expect(closure.split('\n')[0]).not.toContain('gs_lock');
    });

    it('should not lock a reference that the block assigns', () => {
      const out = code(`${classes}
function run(x: use<N> | null, y: use<N> | null): void {
  if (x) {
    x = y;
    console.log(x ? x.id : 0);
  }
}
run(o.child, o.child);`);
      expect(out).not.toContain('.lock()');
    });

    it('should not lock for an || in an if', () => {
      const out = code(`${classes}
function run(x: use<N> | null, flag: boolean): void { if (x || flag) { console.log("in"); } }
run(o.child, false);`);
      expect(out).not.toContain('.lock()');
    });

    it('should leave GC mode alone', () => {
      const out = code(`${classes}
function run(x: use<N> | null): void { if (x) { console.log(x.id); } }
run(o.child);`, 'gc');
      expect(out).not.toContain('.lock()');
    });
  });
});
