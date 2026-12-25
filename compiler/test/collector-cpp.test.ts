/**
 * GC mode gives back memory nothing refers to, and keeps what something does
 */

import { describe, it, expect, afterAll } from 'vitest';
import { spawn } from 'child_process';
import { CppHarness, hasCompiler } from './helpers/cpp.js';

/** Says how many MB the program has held at most, after what it writes itself */
const measured = (code: string): string => code.replace('int main(', `
#include <sys/resource.h>
static struct Peak {
  ~Peak() {
    rusage usage{};
    getrusage(RUSAGE_SELF, &usage);
#ifdef __APPLE__
    std::fprintf(stderr, "%ld", static_cast<long>(usage.ru_maxrss / (1024 * 1024)));
#else
    std::fprintf(stderr, "%ld", static_cast<long>(usage.ru_maxrss / 1024));
#endif
  }
} peak;
int main(`);

describe.skipIf(!hasCompiler() || process.platform === 'win32')('garbage collection in GC mode', () => {
  const cpp = new CppHarness();
  afterAll(() => cpp.dispose());

  const run = (source: string) => {
    const result = cpp.exec(cpp.build(source, 'gc', measured));
    expect(result.status, result.stderr).toBe(0);
    return { lines: result.stdout.trim().split('\n'), peak: Number(result.stderr) };
  };

  // each of these, kept, would be a few hundred MB
  it.each([
    ['arrays', `const keep: number[][] = [[]];`, `const x = i * 1.5; keep[0] = [x, x, x, x];`],
    ['strings', `const keep: string[] = [''];`, `keep[0] = 'a text too long to be kept inline ' + i;`],
    ['instances of classes', `class P { x: number; y: number; constructor(x: number) { this.x = x; this.y = x; } }
const keep: P[] = [new P(0)];`, `keep[0] = new P(i * 1.5);`],
    ['maps in instances of classes', `class H { m: Map<number, number> = new Map<number, number>(); }
const keep: H[] = [new H()];`, `const h = new H(); h.m.set(i, i); keep[0] = h;`],
    ['errors', `let n = 0; const long = 'x'.repeat(500);`, `try { throw new Error(long + i); } catch (e) { n++; }`, 200000],
  ])('should give back %s', (_, declarations, body, times = 3000000) => {
    const { peak } = run(`${declarations}
for (let i = 0; i < ${times}; i++) { ${body} }
console.log('done');
`);
    expect(peak).toBeLessThan(100);
  }, 120000);

  // held only in places the collector has to know to look: what a map holds, what a
  // closure or a generator keeps, what a promise is waiting with and what was thrown
  it('should keep what is still referred to', () => {
    const { lines } = run(`
class Node { left: Node | null = null; right: Node | null = null; label: string; constructor(label: string) { this.label = label; } }
function tree(depth: number): Node { const n = new Node('node number ' + depth + ' of the tree'); if (depth > 0) { n.left = tree(depth - 1); n.right = tree(depth - 1); } return n; }
function check(n: Node | null, depth: number): number { if (n === null) return 0; if (n.label !== 'node number ' + depth + ' of the tree') return -1000000; return 1 + check(n.left, depth - 1) + check(n.right, depth - 1); }
function churn(): number { let seen = 0; for (let round = 0; round < 200; round++) seen += check(tree(10), 10); return seen; }
class Failure extends Error { detail: string; node: Node; constructor(n: number) { super('the message of failure number ' + n); this.detail = 'the detail of failure number ' + n; this.node = new Node('the node of failure number ' + n); } }
function* held(): Generator<string> { const mine: string[] = []; for (let i = 0; i < 100; i++) mine.push('held by a generator ' + i); yield 'started'; for (const s of mine) yield s; }
async function fail(n: number): Promise<number> { throw new Failure(n); }
async function later(): Promise<number> { const mine = 'kept across an await'; await new Promise<void>(r => setTimeout(() => r(), 5)); churn(); return mine.length; }
async function report(p: Promise<number>): Promise<void> { try { await p; } catch (e) { if (e instanceof Failure) console.log(e.message, e.detail, e.node.label); } }
async function main(): Promise<void> {
  const byKey = new Map<string, Node>();
  const fns: (() => string)[] = [];
  for (let i = 0; i < 500; i++) { byKey.set('key number ' + i, new Node('value in a map ' + i)); const s = 'captured by closure ' + i; fns.push((): string => s); }
  const gen = held();
  for (const first of gen) { break; }
  const failing = report(fail(7));
  const pending = later();
  try { throw new Failure(1); } catch (e) {
    console.log(churn());
    if (e instanceof Failure) console.log(e.message, e.detail, e.node.label);
  }
  let good = 0;
  for (let i = 0; i < 500; i++) { const v = byKey.get('key number ' + i); if (v !== undefined && v.label === 'value in a map ' + i && fns[i]() === 'captured by closure ' + i) good++; }
  console.log(good, await pending);
  await failing;
}
main();
`);
    expect(lines).toEqual([
      '409400',
      'the message of failure number 1 the detail of failure number 1 the node of failure number 1',
      'the message of failure number 7 the detail of failure number 7 the node of failure number 7',
      '500 20',
    ]);
  }, 120000);

  // the HTTP library and the threads requests run on keep things where the collector
  // does not look: a request at a time would not show it
  it('should make requests on other threads while collecting', async () => {
    const server = spawn('node', ['-e', `
const s = require('http').createServer((q, r) => setTimeout(() => r.end('reply to ' + q.url), 2));
s.listen(0, () => console.log(s.address().port));
`]);
    try {
      const port = await new Promise<string>(resolve => server.stdout.once('data', data => resolve(String(data).trim())));
      const { lines } = run(`
function churn(): number { let n = 0; for (let i = 0; i < 20000; i++) { const a: string[] = ['a text too long to be kept inline ' + i]; n += a.length; } return n; }
async function one(i: number): Promise<boolean> {
  const reply = await HTTPAsync.fetch('http://127.0.0.1:${port}/item-number-' + i);
  churn();
  return reply.body === 'reply to /item-number-' + i;
}
async function main(): Promise<void> {
  let good = 0;
  for (let round = 0; round < 10; round++) {
    const all: Promise<boolean>[] = [];
    for (let i = 0; i < 20; i++) all.push(one(round * 20 + i));
    churn();
    for (const ok of await Promise.all(all)) if (ok) good++;
  }
  console.log(good);
}
main();
`);
      expect(lines).toEqual(['200']);
    } finally {
      server.kill();
    }
  }, 120000);
});
