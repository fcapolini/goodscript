/**
 * Classes in the C++ backend: generate, compile and run
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { Parser } from '../src/frontend/parser.js';
import { IRLowering } from '../src/frontend/lowering.js';
import { CppCodegen } from '../src/backend/cpp/codegen.js';

const root = path.resolve(__dirname, '..');

function hasCompiler(): boolean {
  try {
    execFileSync('c++', ['--version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

function generate(source: string, mode: 'gc' | 'ownership') {
  const program = new Parser().createProgram(new Map([['main-gs.ts', source]]));
  return new CppCodegen().generate(new IRLowering().lower(program), mode);
}

describe.skipIf(!hasCompiler())('Classes in generated C++', () => {
  let dir: string;
  let count = 0;

  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gsc-class-'));
    // The GC runtime links against the vendored collector
    execFileSync('cc', ['-w', '-c', path.join(root, 'vendor/mps/src/mps.c'), '-o', path.join(dir, 'mps.o')]);
  }, 120000);
  afterAll(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  function run(source: string, mode: 'gc' | 'ownership' = 'gc'): string[] {
    const out = path.join(dir, `case${count++}`);
    fs.mkdirSync(out);
    for (const [name, content] of generate(source, mode)) {
      fs.writeFileSync(path.join(out, path.basename(name)), content);
    }
    const binary = path.join(out, 'main');
    execFileSync('c++', [
      '-std=c++20', '-w', '-I', root, '-I', out, '-I', path.join(root, 'vendor/mps/src'),
      '-I', path.join(root, 'vendor/cppcoro/include'),
      '-I', path.join(root, 'vendor/cpp-httplib'),
      path.join(out, 'main.cpp'), ...(mode === 'gc' ? [path.join(dir, 'mps.o')] : []), '-o', binary,
    ], { stdio: 'pipe' });
    return execFileSync(binary).toString().trim().split('\n');
  }

  it('should give fields their default values without a constructor', () => {
    expect(run(`
class Config {
  retries: number = 3;
  name: string = "gs";
  readonly limit: number = 10;
  tags: number[] = [7, 8];
}
const c = new Config();
console.log(c.retries + c.limit);
console.log(c.name);
console.log(c.tags[1]);
`)).toEqual(['13', 'gs', '8']);
  });

  it('should run the constructor body after the default values', () => {
    expect(run(`
class Counter {
  count: number = 0;
  constructor(start: number) { this.count = start; }
}
const c = new Counter(5);
console.log(c.count);
`)).toEqual(['5']);
  });

  it('should not assume a parameter initializes the field it is named after', () => {
    expect(run(`
class Doubled {
  size: number;
  constructor(size: number) { this.size = size * 2; }
}
const d = new Doubled(4);
console.log(d.size);
`)).toEqual(['8']);
  });

  it('should assign readonly fields in the constructor', () => {
    expect(run(`
class Id {
  readonly value: number;
  readonly kind: number = 1;
  constructor(value: number) { this.value = value; }
}
const id = new Id(9);
console.log(id.value + id.kind);
`)).toEqual(['10']);
  });

  it('should leave optional and null fields empty', () => {
    expect(run(`
class Node { id: number = 1; }
class Holder {
  first?: Node;
  second: Node | null = null;
  count?: number;
}
const h = new Holder();
console.log(h.first === null);
console.log(h.second === null);
`)).toEqual(['true', 'true']);
  });

  it('should compare and assign null on a nullable field', () => {
    expect(run(`
class Node {}
class Holder { node: Node | null = null; }
const h = new Holder();
console.log(h.node === null);
h.node = new Node();
console.log(h.node !== null);
h.node = null;
console.log(h.node === null);
`)).toEqual(['true', 'true', 'true']);
  });

  it('should turn constructor parameter properties into fields', () => {
    expect(run(`
class Point {
  sum: number = 100;
  constructor(public x: number, private y: number, readonly z: number, scale: number) {
    this.sum = this.x + this.y + this.z + scale;
  }
  getY(): number { return this.y; }
}
const p = new Point(1, 2, 3, 4);
console.log(p.x);
console.log(p.getY());
console.log(p.z);
console.log(p.sum);
`)).toEqual(['1', '2', '3', '10']);
  });

  it('should set parameter properties before other field initializers', () => {
    expect(run(`
class Square {
  area: number = this.side * this.side;
  constructor(public side: number) {}
}
const s = new Square(3);
console.log(s.area);
`)).toEqual(['9']);
  });

  it('should support parameter properties in a hierarchy', () => {
    expect(run(`
interface Named { name: string; }
class Base { constructor(public id: number) {} }
class Entry extends Base implements Named {
  constructor(id: number, public name: string) { super(id + 1); }
}
function describe_(n: Named): string { return n.name; }
const e = new Entry(1, "entry");
console.log(e.id);
console.log(describe_(e));
`)).toEqual(['2', 'entry']);
  });

  it.each([
    ['an own<T> field', 'class H { n: own<N> = new N(); } const h = new H(); console.log(h.n.id);'],
    ['a share<T> field', 'class H { n: share<N> = new N(); } const h = new H(); console.log(h.n.id);'],
    ['a returned own<T>', 'function make(): own<N> { return new N(); } const a = make(); console.log(a.id);'],
    ['a use<T> parameter',
      'function f(n: use<N>): number { return n.id; } const a: share<N> = new N(); console.log(f(a));'],
  ])('should access members through %s', (_, source) => {
    expect(run(`class N { id: number = 1; }\n${source}`)).toEqual(['1']);
  });

  it.each([
    ['a second share<T> local',
      'const a: share<N> = new N(); const b: share<N> = a; console.log(b.id); console.log(a.id);'],
    ['a use<T> field set from a share<T> local',
      'class V { n?: use<N>; } const a: share<N> = new N(); const v = new V(); v.n = a; console.log(a.id); console.log(a.id);'],
  ])('should give a local its declared type in ownership mode: %s', (_, source) => {
    expect(run(`class N { id: number = 1; }\n${source}`, 'ownership')).toEqual(['1', '1']);
  });

  it('should inherit fields and their initial values', () => {
    expect(run(`
class Item { id: number = 7; }
class Entry extends Item { size: number = 2; }
function read(item: Item): number { return item.id; }
const e = new Entry();
console.log(read(e));
console.log(e.id + e.size);
`)).toEqual(['7', '9']);
  });

  it('should dispatch overridden methods and support super', () => {
    expect(run(`
class Base {
  value(): number { return 1; }
  twice(): number { return this.value() * 2; }
}
class Derived extends Base {
  value(): number { return super.value() + 10; }
}
function use_(b: Base): number { return b.twice(); }
console.log(use_(new Derived()));
`)).toEqual(['22']);
  });

  it('should pass constructor arguments up the chain', () => {
    expect(run(`
class A {
  id: number;
  constructor(id: number) { this.id = id; }
}
class B extends A {
  extra: number = 5;
  constructor(id: number) { super(id + 1); }
}
class C extends B {}
const c = new C(1);
console.log(c.id);
console.log(c.extra);
`)).toEqual(['2', '5']);
  });

  it('should read properties and call methods through an interface', () => {
    expect(run(`
interface Item { id: number; label(): number; }
class Entry implements Item {
  id: number = 7;
  label(): number { return this.id + 1; }
}
function read(item: Item): number { return item.id + item.label(); }
const e = new Entry();
console.log(read(e));
`)).toEqual(['15']);
  });

  it('should support interfaces that extend interfaces, and shared ancestors', () => {
    expect(run(`
interface Named { id: number; }
interface Sized extends Named { size: number; }
class Base implements Named { id: number = 3; }
class Both extends Base implements Sized { size: number = 4; }
function named(n: Named): number { return n.id; }
function sized(s: Sized): number { return s.id + s.size; }
const b = new Both();
console.log(named(b));
console.log(sized(b));
`)).toEqual(['3', '7']);
  });

  it('should satisfy an interface method with an inherited one', () => {
    expect(run(`
interface Greets { greet(): number; }
class Base { greet(): number { return 4; } }
class Derived extends Base implements Greets {}
function call(g: Greets): number { return g.greet(); }
console.log(call(new Derived()));
`)).toEqual(['4']);
  });

  it('should declare a base class before the class that extends it', () => {
    expect(run(`
class Derived extends Base {}
class Base { id: number = 1; }
const d = new Derived();
console.log(d.id);
`)).toEqual(['1']);
  });

  it('should store a subclass in a field of the base type', () => {
    expect(run(`
class Item { id: number = 0; }
class Entry extends Item {}
class Box { item: Item | null = null; }
const b = new Box();
const e = new Entry();
b.item = e;
console.log("ok");
`)).toEqual(['ok']);
  });

  it('should compile a hierarchy in ownership mode', () => {
    expect(run(`
interface Greets { greet(): number; }
class Base { greet(): number { return 4; } }
class Derived extends Base implements Greets {}
const d = new Derived();
console.log(d.greet());
`, 'ownership')).toEqual(['4']);
  });

  it('should refuse a property inherited from two unrelated sources', () => {
    expect(() => generate(`
interface Item { id: number; }
class Base { id: number = 1; }
class Entry extends Base implements Item {}
`, 'gc')).toThrow(/Entry.*id/);
  });
});
