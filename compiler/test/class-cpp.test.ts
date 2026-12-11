/**
 * Classes in the C++ backend: generate, compile and run
 */

import { describe, it, expect, afterAll } from 'vitest';
import { CppHarness, hasCompiler, type Mode } from './helpers/cpp.js';

describe.skipIf(!hasCompiler())('Classes in generated C++', () => {
  const cpp = new CppHarness();
  afterAll(() => cpp.dispose());
  const run = (source: string, mode: Mode = 'gc') => cpp.run(source, mode);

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
    expect(() => cpp.generate(`
interface Item { id: number; }
class Base { id: number = 1; }
class Entry extends Base implements Item {}
`, 'gc')).toThrow(/Entry.*id/);
  });

  describe.each(['gc', 'ownership'] as const)('objects typed T | null (%s)', mode => {
    const head = `
class Item { id: number = 7; next: Item | null = null; get(): number { return this.id; } }
class Holder { item: Item | null = null; }
function make(): Holder { const h = new Holder(); h.item = new Item(); return h; }
`;

    it('should read and write members after a null check', () => {
      expect(run(head + `
const h = make();
if (h.item !== null) {
  h.item.id = 3;
  console.log(h.item.get());
  h.item.next = new Item();
  if (h.item.next !== null) { console.log(h.item.next.id); }
}
h.item = null;
console.log(h.item === null ? 1 : 0);
`, mode)).toEqual(['3', '7', '1']);
    });

    it('should read members through a non-null assertion', () => {
      expect(run(head + `
const h = make();
h.item!.id = 5;
console.log(h.item!.id);
console.log(h.item!.get());
`, mode)).toEqual(['5', '5']);
    });

    it('should pass them through locals, parameters and results', () => {
      expect(run(head + `
function find(found: boolean): Item | null { if (found) { return new Item(); } return null; }
function idOf(item: Item | null): number { if (item === null) { return 0; } return item.id; }
const copy = make().item;
if (copy !== null) { console.log(copy.id); }
console.log(idOf(find(false)));
console.log(idOf(find(true)));
`, mode)).toEqual(['7', '0', '7']);
    });

    it('should start a field with no initializer as null', () => {
      const { files } = cpp.generate(`
class Item {}
class Holder { item: Item | null; }
interface Slot { item: Item | null; }
`, mode);
      const header = [...files].find(([name]) => name.endsWith('.hpp'))![1];
      expect(header.match(/ item_?\{\};/g)).toHaveLength(2);
    });
  });

  describe.each(['gc', 'ownership'] as const)('type assertions (%s)', mode => {
    const head = `
interface Named { label(): number; }
class Base { id: number = 1; }
class Derived extends Base implements Named { extra: number = 2; label(): number { return 5; } }
class Other extends Base {}
class Holder { item: Base = new Derived(); }
`;

    it('should keep the value of as, <T> and satisfies', () => {
      expect(run(`
const a: number = 5;
console.log(a as number);
console.log(<number>a);
console.log(a satisfies number);
console.log((a as number) / 2);
console.log("x" as const);
const xs = [] as number[];
xs.push(1);
console.log(xs[0]);
const m = new Map() as Map<string, number>;
m.set("a", 2);
console.log(m.get("a"));
`, mode)).toEqual(['5', '5', '5', '2.5', 'x', '1', '2']);
    });

    it('should convert between the classes and interfaces of a hierarchy', () => {
      expect(run(head + `
const h = new Holder();
const d = h.item as Derived;
console.log(d.extra);
console.log((h.item as unknown as Named).label());
const b = d as Base;
console.log(b.id);
const n: Named = new Derived();
console.log((<Derived>n).extra);
`, mode)).toEqual(['2', '5', '1', '2']);
    });

    it('should fail when the value is not of the asserted class', () => {
      const binary = cpp.build(head + `
const b: Base = new Other();
console.log((b as Derived).extra);
`, mode);
      const result = cpp.exec(binary);
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain('type assertion failed: the value is not a Derived');
    });
  });
});
