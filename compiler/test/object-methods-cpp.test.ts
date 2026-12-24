import { describe, it, expect, afterAll } from 'vitest';
import { CppHarness } from './helpers/cpp.js';

/** Object literals whose methods use `this`: one object, held by reference; the lines expected are Node's */
describe.each(['gc', 'ownership'] as const)('methods of object literals (%s)', mode => {
  const harness = new CppHarness();
  afterAll(() => harness.dispose());

  it('accessors, methods and properties of one object, under every name it has', () => {
    expect(harness.run(`const counter = { n: 0, inc() { this.n++; return this; }, get value() { return this.n; } };
console.log(counter.inc().inc().value, counter.n);
const alias = counter; alias.inc(); console.log(counter.n, alias === counter);
const step = 5;
function make(start: number, label: string) { return { total: start, label, log: [] as string[], add(x: number) { this.total += x * step; this.log.push(\`\${this.label}:\${x}\`); return this.total; }, set reset(v: number) { this.total = v; } }; }
const a = make(1, 'a'); const b = make(100, 'b'); console.log(a.add(1), a.add(2), b.add(3)); a.reset = 0; console.log(a.total, a.log, b.log.join());
const shape = { w: 2, h: 3, area() { return this.w * this.h; }, describe(): string { return \`\${this.w}x\${this.h}=\${this.area()}\`; } };
console.log(shape.describe(), [1, 2].map(k => k * shape.area()), JSON.stringify(shape));
const queue = { items: [] as number[], push(...xs: number[]) { this.items.push(...xs); }, drain() { return this.items.splice(0).map(x => x * this.factor); }, factor: 2 };
queue.push(1, 2, 3); console.log(queue.drain(), queue.items.length);
`, mode)).toEqual([
      `2 2`,
      `3 true`,
      `6 16 115`,
      `0 [ 'a:1', 'a:2' ] b:3`,
      `2x3=6 [ 6, 12 ] {"w":2,"h":3}`,
      `[ 2, 4, 6 ] 0`,
    ]);
  }, 120000);

  it('nested, passed on, used in callbacks and in an async method', () => {
    expect(harness.run(`const account = { balance: 0, deposit(n: number) { this.balance += n; return this.balance; }, withdraw(n: number): boolean { if (n > this.balance) return false; this.balance -= n; return true; } };
account.deposit(10); console.log(account.withdraw(3), account.withdraw(100), account.balance);
const list = [account]; list[0].deposit(1); console.log(account.balance, list.length);
function sum(o: typeof account) { return o.balance; } console.log(sum(account));
const outer = { inner: { n: 1, bump() { return ++this.n; } }, name: 'o' }; console.log(outer.inner.bump(), outer.name, outer.inner.n);
const timer = { ticks: 0, start() { [1, 2, 3].forEach(() => this.ticks++); return this.ticks; }, async later() { await Promise.resolve(); return this.ticks * 2; } };
console.log(timer.start()); timer.later().then(v => console.log('later', v));
const state = { user: null as string | null, login(u: string) { this.user = u; } }; state.login('z'); console.log(state.user);
`, mode)).toEqual([
      `true false 7`,
      `8 1`,
      `8`,
      `2 o 2`,
      `3`,
      `z`,
      `later 6`,
    ]);
  }, 120000);
});
