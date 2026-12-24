import { describe, it, expect, afterAll } from 'vitest';
import { CppHarness } from './helpers/cpp.js';

/** Trees, lists of links and the like, which are held by reference; the lines expected are Node's */
describe.each(['gc', 'ownership'] as const)('object types that hold themselves (%s)', mode => {
  const harness = new CppHarness();
  afterAll(() => harness.dispose());

  it("a tree and a list of links", () => {
    expect(harness.run(`type N = { v: number; next: N | null };
let head: N | null = null; for (const v of [1, 2, 3]) head = { v, next: head }; for (let c = head; c; c = c.next) console.log(c.v); console.log(head);
interface Tree { value: number; left?: Tree; right?: Tree }
const insert = (t: Tree | undefined, v: number): Tree => { if (!t) return { value: v }; if (v < t.value) t.left = insert(t.left, v); else t.right = insert(t.right, v); return t; };
let trunk: Tree | undefined; for (const v of [5, 3, 8, 1, 4]) trunk = insert(trunk, v);
function* walk(t?: Tree): Generator<number> { if (!t) return; yield* walk(t.left); yield t.value; yield* walk(t.right); }
console.log([...walk(trunk)], JSON.stringify(trunk), trunk);
const height = (t?: Tree): number => t ? 1 + Math.max(height(t.left), height(t.right)) : 0; console.log(height(trunk), Object.keys(trunk!));
const copy = { ...trunk!, value: 100 }; copy.left!.value = 30; console.log(copy.value, trunk!.value, trunk!.left!.value, copy === trunk, trunk === trunk);
const { value, left } = trunk!; console.log(value, left?.value);
`, mode)).toEqual([
      `3`,
      `2`,
      `1`,
      `{ v: 3, next: { v: 2, next: { v: 1, next: null } } }`,
      `[ 1, 3, 4, 5, 8 ] {"value":5,"left":{"value":3,"left":{"value":1},"right":{"value":4}},"right":{"value":8}} {`,
      `  value: 5,`,
      `  left: { value: 3, left: { value: 1 }, right: { value: 4 } },`,
      `  right: { value: 8 }`,
      `}`,
      `3 [ 'value', 'left', 'right' ]`,
      `100 5 30 false true`,
      `5 30`,
    ]);
  });

  it("a union whose members hold it", () => {
    expect(harness.run(`type Expr = { kind: 'num'; value: number } | { kind: 'add'; left: Expr; right: Expr } | { kind: 'neg'; of: Expr };
function evaluate(e: Expr): number { switch (e.kind) { case 'num': return e.value; case 'add': return evaluate(e.left) + evaluate(e.right); case 'neg': return -evaluate(e.of); } }
const e: Expr = { kind: 'add', left: { kind: 'num', value: 2 }, right: { kind: 'neg', of: { kind: 'num', value: 5 } } };
console.log(evaluate(e), e, JSON.stringify(e)); if (e.kind === 'add' && e.left.kind === 'num') console.log(e.left.value);
`, mode)).toEqual([
      `-3 {`,
      `  kind: 'add',`,
      `  left: { kind: 'num', value: 2 },`,
      `  right: { kind: 'neg', of: { kind: 'num', value: 5 } }`,
      `} {"kind":"add","left":{"kind":"num","value":2},"right":{"kind":"neg","of":{"kind":"num","value":5}}}`,
      `2`,
    ]);
  });

  it("links through Record and Map, shared and not copied", () => {
    expect(harness.run(`interface Trie { children: Record<string, Trie>; end: boolean }
const make = (): Trie => ({ children: {}, end: false });
function add(t: Trie, w: string) { for (const c of w) t = t.children[c] ??= make(); t.end = true; }
function has(t: Trie, w: string): boolean { for (const c of w) { const next = t.children[c]; if (!next) return false; t = next; } return t.end; }
const root = make(); ['to', 'tea'].forEach(w => add(root, w)); console.log(has(root, 'to'), has(root, 'te'), has(root, 'tea'), Object.keys(root.children), JSON.stringify(root));
type Item = { id: number; children: Map<string, Item>; tags?: string[] };
const a: Item = { id: 1, children: new Map() }; const b: Item = { id: 2, children: new Map(), tags: ['x'] }; a.children.set('b', b);
console.log(a.children.get('b')?.id, a.children.get('b') === b, [...a.children.keys()], new Set([a, a, b]).size);
function bump(n: Item) { n.id += 10; } bump(b); console.log(a.children.get('b')!.id);
for (const { id, tags = [] } of [a, b]) console.log(id, tags.length);
`, mode)).toEqual([
      `true false true [ 't' ] {"children":{"t":{"children":{"o":{"children":{},"end":true},"e":{"children":{"a":{"children":{},"end":true}},"end":false}},"end":false}},"end":false}`,
      `2 true [ 'b' ] 2`,
      `12`,
      `1 0`,
      `12 1`,
    ]);
  });

  it("mutual recursion, held functions, generic links and copies", () => {
    expect(harness.run(`interface Person { name: string; friends: Person[]; greet(other: Person): string }
const make = (name: string): Person => ({ name, friends: [], greet: o => \`\${name} greets \${o.name}\` });
const a = make('ann'), b = make('bob'); a.friends.push(b); b.friends.push(a); console.log(a.greet(b), b.friends[0].name, a.friends[0].friends[0] === a);
const { friends, ...rest } = a; console.log(friends.length, rest.name);
type List<T> = { head: T; tail?: List<T> };
const l: List<string> = { head: 'a', tail: { head: 'b' } }; console.log(l, Object.keys(l.tail!));
interface Folder { name: string; entries: Entry[] }
interface Entry { folder?: Folder; size: number }
const root: Folder = { name: '/', entries: [{ size: 1 }, { folder: { name: 'b', entries: [{ size: 4 }] }, size: 0 }] };
const total = (f: Folder): number => f.entries.reduce((s, e) => s + e.size + (e.folder ? total(e.folder) : 0), 0);
console.log(total(root), root.entries[1].folder?.name);
`, mode)).toEqual([
      `ann greets bob ann true`,
      `1 ann`,
      `{ head: 'a', tail: { head: 'b' } } [ 'head' ]`,
      `5 b`,
    ]);
  });

  it("names the browser has too, such as Node", () => {
    expect(harness.run(`interface Node { value: number; children: Node[] }
const n: Node = { value: 1, children: [] }; n.children.push({ value: 2, children: [] }); console.log(n.children.length, n, n.children.map(c => c.value));
class Text { constructor(public data: string) {} } const t: Text = new Text('x'); console.log(t, t instanceof Text, t.constructor.name);
`, mode)).toEqual([
      `1 { value: 1, children: [ { value: 2, children: [] } ] } [ 2 ]`,
      `Text { data: 'x' } true Text`,
    ]);
  });

  it('one built in a variable first, and a cycle given to JSON.stringify', () => {
    expect(harness.run(`interface Link { v: number; next?: Link }
const a = { v: 2 }; const n: Link = { v: 1, next: a }; a.v = 3; console.log(n.next!.v, a, n);
n.next!.next = n;
try { console.log(JSON.stringify(n)); } catch (e) { console.log((e as Error).name, (e as Error).message); }
console.log(JSON.stringify({ once: a.v }), n.next!.next === n);
`, mode)).toEqual([
      `3 { v: 3 } { v: 1, next: { v: 3 } }`,
      `TypeError Converting circular structure to JSON`,
      `{"once":3} true`,
    ]);
  });
});
