/**
 * Async functions and object lifetimes in ownership mode: an object an async
 * function holds must stay alive across every `await`, and must be freed once,
 * when the function finishes. Built with AddressSanitizer so a use after free
 * fails the test.
 */

import { describe, it, expect, afterAll } from 'vitest';
import { CppHarness, hasCompiler } from './helpers/cpp.js';

const ASAN = ['-g', '-fsanitize=address', '-fsanitize-address-use-after-return=always'];

// Make the class announce its destruction
const announce = (code: string) => code.replace(
  /^(\s*)class (Res)( : [^{]*)? \{\n\s*public:\n/gm,
  (match, indent, name) => `${match}${indent}  ~${name}() { std::puts("destroyed ${name}"); }\n`);

const header = `
class Res { id: number = 7; }
async function pause(): Promise<void> { return Promise.resolve(undefined); }
`;

const programs: Array<[string, string, string[]]> = [
  ['keep a shared parameter alive across awaits, and free it after the call', `
${header}
async function work(r: share<Res>): Promise<number> {
  await pause();
  const id = r.id;
  await pause();
  console.log("work done");
  return id + r.id;
}
async function main(): Promise<void> {
  const n = await work(new Res());
  console.log(n);
  console.log("main done");
}
main();
`, ['work done', 'destroyed Res', '14', 'main done']],

  ['free an owned local at the end of the function, not at an await', `
${header}
async function work(): Promise<number> {
  const r: own<Res> = new Res();
  await pause();
  console.log("after await");
  return r.id;
}
async function main(): Promise<void> {
  console.log(await work());
  console.log("main done");
}
main();
`, ['after await', 'destroyed Res', '7', 'main done']],

  // The caller dropping its reference must not free what the coroutine holds.
  // The object is in fact freed late: a task keeps its frame, and so its
  // parameters, until the task itself is destroyed, here at the end of main
  ['keep an object alive when the caller drops its reference during the call', `
${header}
async function work(r: share<Res>): Promise<number> {
  await pause();
  return r.id;
}
async function main(): Promise<void> {
  let r: share<Res> | null = new Res();
  const pending = work(r);
  r = null;
  console.log("dropped");
  console.log(await pending);
  console.log("main done");
}
main();
`, ['dropped', '7', 'main done', 'destroyed Res']],
];

describe.skipIf(!hasCompiler())('Async functions and ownership', () => {
  const cpp = new CppHarness();
  afterAll(() => cpp.dispose());

  it.each(programs)('should %s', (_, source, expected) => {
    const result = cpp.exec(cpp.build(source, 'ownership', announce, ASAN));
    expect(result.stderr).toBe('');
    expect(result.stdout.trim().split('\n')).toEqual(expected);
  }, 60000);

  // A use<T> does not keep its target alive. Across an await the owner can go
  // first; the borrow is checked, so this stops with an error, not a use after free
  it('should stop with an error when a borrow outlives its owner across an await', () => {
    const source = `
${header}
async function work(r: use<Res>): Promise<number> {
  await pause();
  return r.id;
}
async function main(): Promise<void> {
  let o: own<Res> | null = new Res();
  const pending = work(o);
  o = null;
  console.log(await pending);
}
main();
`;
    const result = cpp.exec(cpp.build(source, 'ownership', announce, ASAN));
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('use<T> accessed after its target was destroyed');
    expect(result.stderr).not.toContain('AddressSanitizer');
    expect(result.stdout).not.toContain('7');
  }, 60000);
});
