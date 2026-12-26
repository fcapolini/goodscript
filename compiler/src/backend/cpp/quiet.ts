/**
 * What cannot let go of any object (ownership mode)
 *
 * A counted reference is copied where it is passed on, so that the object stays while it is in
 * use. That is not needed where nothing that runs meanwhile can let go of it: the place it was
 * read from (a variable, a field, an element) keeps it. Code is quiet when it
 *
 *   - gives no variable, field or element of others another object: only its own variables,
 *     which hold nothing but what they were given since it began
 *   - changes no array, map or set of objects
 *   - runs nothing else of the program's, unless that is quiet too
 *
 * Whatever is not known to be so is taken not to be.
 */

import { BinaryOp, Ownership, PrimitiveType, UnaryOp } from '../../ir/types.js';
import type { IRClassDecl, IRExpression, IRInterfaceDecl, IRParam, IRProgram, IRType } from '../../ir/types.js';
import { constructorOf, type Hierarchy } from './hierarchy.js';

type Node = Record<string, any>;

/** Statements and expressions that are as quiet as their parts */
const PLAIN = new Set([
  'literal', 'identifier', 'memberAccess', 'indexAccess', 'conditional', 'cast', 'arrayLiteral', 'objectLiteral',
  'variableDeclaration', 'expressionStatement', 'return', 'if', 'while', 'for', 'switch', 'break', 'continue',
  'label', 'try', 'throw', 'block',
]);

/** Functions and classes of the runtime that call nothing, given numbers, strings and booleans */
const STATICS = new Set(['Math', 'Number', 'String', 'Date', 'console']);
const FUNCTIONS = new Set(['Number', 'String', 'Boolean', 'BigInt', 'gs::parseInt', 'gs::parseFloat', 'gs::isNaN', 'gs::isFinite']);
/** (what a value of several types is found to be) */
const TESTS = new Set(['gs_is', 'gs_as', 'gs_narrow', 'gs_cast', 'gs_refine', 'gs_readIn', 'gs_findIn', 'gs::missingIn',
  'gs::shown', 'gs::absentIn', 'gs::keysOf', 'gs::valuesOf', 'gs::entriesOf']);
const BUILT_IN = new Set(['Map', 'Set', 'Array', 'Date', 'Error', 'TypeError', 'RangeError', 'SyntaxError', 'RegExp']);
const VALUES = new Set(['Date', 'Error', 'TypeError', 'RangeError', 'SyntaxError']);
const READS: Record<string, Set<string>> = {
  array: new Set(['length', 'at', 'includes', 'indexOf', 'lastIndexOf', 'slice', 'concat']),
  map: new Set(['size', 'has', 'get']),
  set: new Set(['size', 'has']),
};

const isNothing = (type: IRType): boolean =>
  type.kind === 'primitive' && type.type === PrimitiveType.Void || type.kind === 'nullable' && isNothing(type.inner);

/** T of `T | null`, or the type itself */
const present = (type: IRType): IRType => {
  if (type.kind !== 'union') return type;
  const types = type.types.filter(t => !isNothing(t));
  return types.length === 1 ? types[0] : type;
};

/** A number, string, boolean or bigint, or the absence of one: there is no object in it */
const isSimple = (type: IRType | undefined): boolean =>
  !!type && (type.kind === 'bigint' || type.kind === 'primitive' && !isNothing(type) ||
    type.kind === 'union' && type.types.every(t => isNothing(t) || isSimple(t)));

/** Does an expression give such a value? (Lowering leaves the type of some sums open) */
const givesSimple = (expr: IRExpression): boolean => isSimple(expr.type) || expr.kind === 'binary' &&
  !([BinaryOp.And, BinaryOp.Or, BinaryOp.Coalesce, BinaryOp.Assign] as unknown[]).includes(expr.operator);

/** Is it held by a counted reference? */
export function isCounted(type: IRType): boolean {
  const held = present(type);
  return (held.kind === 'class' && !VALUES.has(held.name) || held.kind === 'interface') &&
    (held.ownership === Ownership.Own || held.ownership === Ownership.Share);
}

/** Properties of a node that hold types, not code */
const isTypeKey = (key: string): boolean => /^type|type$|^(extends|implements)Args$/i.test(key);

/** Every node of a tree, but not the types in it */
function walk(node: unknown, visit: (node: Node, parent?: Node) => void, parent?: Node): void {
  if (Array.isArray(node)) node.forEach(n => walk(n, visit, parent));
  else if (node && typeof node === 'object') {
    const n = node as Node;
    if (n.kind) visit(n, parent);
    for (const [key, child] of Object.entries(n)) {
      if (!isTypeKey(key)) walk(child, visit, n);
    }
  }
}

/** The names of the variables that are given another value somewhere, whichever of that name it is */
export function assignedNames(node: unknown): Set<string> {
  const names = new Set<string>();
  walk(node, n => {
    if (n.kind === 'assignment' && typeof n.target === 'string') names.add(n.target);
    const target = n.kind === 'assignment' || n.kind === 'binary' && n.operator === BinaryOp.Assign ? n.left : undefined;
    if (target?.kind === 'identifier') names.add(target.name);
  });
  return names;
}

/** Where a piece of code is, for what it may do there */
interface Place {
  /** Variables of the function's own */
  locals?: Set<string>;
  /** In a constructor, whose object nobody else has yet */
  making?: boolean;
  /** What it runs that has to be quiet: `f name`, `m name` and `new name` */
  runs: Set<string>;
}

export class Quiet {
  /** What is quiet, as `Place.runs` names it */
  private quiet = new Set<string>();
  /** Every type a variable, parameter or function of a name is declared with */
  private declared = new Map<string, Array<IRType | undefined>>();
  private globals = new Set<string>();
  private classes = new Map<string, IRClassDecl[]>();
  /** Parameters that can be passed as a reference to where the caller has the object */
  private borrowed = new Set<IRParam>();

  constructor(program: IRProgram, private hierarchy: Hierarchy) {
    const declarations = program.modules.flatMap(m => m.declarations);
    const functions = declarations.filter(d => d.kind === 'function');
    const classes = declarations.filter((d): d is IRClassDecl => d.kind === 'class');
    const interfaces = declarations.filter((d): d is IRInterfaceDecl => d.kind === 'interface');
    for (const cls of classes) this.classes.set(cls.name, [...this.classes.get(cls.name) ?? [], cls]);

    const code = [...program.modules.map(m => m.initStatements), ...declarations.map(d => d.kind === 'const' ? d.expression ?? d.value : d)];
    for (const { name, type } of program.modules.flatMap(m => m.globals ?? [])) this.global(name, type);
    for (const d of declarations) if (d.kind === 'const') this.global(d.name, d.type);
    this.declare(code);

    // First what each does itself, then those that run one that is not quiet, until none is left
    const runs = new Map<string, Set<string> | null>();
    const add = (key: string, body: unknown, place: Omit<Place, 'runs'>, never = false) => {
      const known = runs.get(key);
      const ran = new Set(known);
      const quiet = !never && known !== null && this.isQuiet(body, { ...place, runs: ran });
      runs.set(key, quiet ? ran : null);
    };
    const own = (f: { params: IRParam[]; body: unknown }) => {
      const locals = new Set(f.params.map(p => p.name));
      walk(f.body, n => {
        if (n.kind === 'variableDeclaration') locals.add(n.name);
        if (n.kind === 'for-of') locals.add(n.variable);
      });
      return new Set([...locals].filter(name => !this.globals.has(name)));
    };
    const suspends = (f: { async?: boolean; returnType: IRType; body: object }) =>
      !!f.async || f.returnType.kind === 'generator' || f.returnType.kind === 'promise' || !('statements' in f.body);
    for (const f of functions) add(`f ${f.name}`, f.body, { locals: own(f) }, suspends(f));
    for (const m of classes.flatMap(c => c.methods)) add(`m ${m.name}`, m.body, { locals: own(m) }, suspends(m));
    for (const cls of classes) {
      const made = constructorOf(cls);
      add(`new ${cls.name}`, [cls.fields.map(f => f.initializer), cls.errorName, made?.superArgs, made?.settled?.map(p => p.value), made?.body.statements],
        { locals: made ? own(made) : new Set(), making: true });
      if (cls.extends && this.classes.has(cls.extends)) runs.get(`new ${cls.name}`)?.add(`new ${cls.extends}`);
    }
    for (let changed = true; changed;) {
      changed = false;
      for (const [key, ran] of runs) {
        if (ran && [...ran].some(other => !runs.get(other))) {
          runs.set(key, null);
          changed = true;
        }
      }
    }
    this.quiet = new Set([...runs].filter(([, ran]) => ran).map(([key]) => key));

    this.findBorrowed(code, functions, classes, interfaces);
  }

  /** Does calling a method of this name let go of nothing, whichever class's it is? */
  method(name: string): boolean {
    return this.quiet.has(`m ${name}`);
  }

  /** Does evaluating this, or making this assignment, let go of nothing? */
  code(node: unknown): boolean {
    const runs = new Set<string>();
    return this.isQuiet(node, { runs }) && [...runs].every(key => this.quiet.has(key));
  }

  /** Is this parameter passed as a reference to where the caller has the object, uncounted? */
  isBorrowed(param: IRParam): boolean {
    return this.borrowed.has(param);
  }

  private global(name: string, type: IRType): void {
    this.globals.add(name);
    this.declared.set(name, [...this.declared.get(name) ?? [], type]);
  }

  private declare(code: unknown): void {
    const add = (name: string, type?: IRType) => this.declared.set(name, [...this.declared.get(name) ?? [], type]);
    walk(code, n => {
      if (n.kind === 'variableDeclaration') add(n.name, n.variableType);
      if (n.kind === 'for-of') add(n.variable, n.variableType);
      if (n.kind === 'functionDecl') add(n.name);
      if (n.kind === 'lambda' && n.selfName) add(n.selfName);
      if (n.catchClause) add(n.catchClause.variable, n.catchClause.variableType);
      for (const of of [n, ...n.kind === 'class' ? [...n.methods, constructorOf(n as IRClassDecl)] : []]) {
        if (Array.isArray(of?.params)) for (const p of of.params as IRParam[]) add(p.name, p.type);
      }
    });
  }

  /**
   * A parameter of a quiet function that holds an object needs no count of its own, as long as
   * it stays what it was given. Methods of one name go together, as one may stand in for
   * another, and a function that is also used as a value has the type that others of it have.
   */
  private findBorrowed(
    code: unknown, functions: Array<{ name: string; params: IRParam[]; body: unknown }>,
    classes: IRClassDecl[], interfaces: IRInterfaceDecl[]
  ): void {
    const values = new Set<string>();
    walk(code, (n, parent) => {
      if (parent?.kind === 'call' && parent.callee === n) return;
      if (n.kind === 'identifier' || n.kind === 'variable') values.add(`f ${n.name}`);
      if (n.kind === 'memberAccess' && !n.field && n.type?.kind === 'function') values.add(`m ${n.member}`);
    });
    const groups = new Map<string, Array<{ params: IRParam[]; body?: unknown }>>();
    const group = (key: string, one: { params: IRParam[]; body?: unknown }) => groups.set(key, [...groups.get(key) ?? [], one]);
    for (const f of functions) group(`f ${f.name}`, f);
    for (const of of [...classes, ...interfaces]) for (const m of of.methods) group(`m ${m.name}`, m);

    for (const [key, all] of groups) {
      if (!this.quiet.has(key) || values.has(key)) continue;
      const assigned = all.map(one => assignedNames(one.body));
      all[0].params.forEach((_, i) => {
        const params = all.map(one => one.params[i]);
        if (params.every((p, j) => p && !p.cell && isCounted(p.type) && !assigned[j].has(p.name))) {
          params.forEach(p => this.borrowed.add(p));
        }
      });
    }
  }

  private isQuiet(node: unknown, place: Place): boolean {
    if (Array.isArray(node)) return node.every(n => this.isQuiet(n, place));
    if (!node || typeof node !== 'object') return true;
    const n = node as Node;
    const parts = () => Object.entries(n).every(([key, child]) => isTypeKey(key) || this.isQuiet(child, place));
    if (!n.kind || PLAIN.has(n.kind)) return parts();
    switch (n.kind) {
      case 'assignment':
        return this.isHarmless(n.left ?? { kind: 'identifier', name: n.target }, place) && parts();
      case 'binary':
        if (n.operator === BinaryOp.Assign) return this.isHarmless(n.left, place) && parts();
        // (an object that is added to a string is asked for its text)
        return (n.operator !== BinaryOp.Add || givesSimple(n.left) && givesSimple(n.right)) && parts();
      case 'unary':
        return n.operator !== UnaryOp.Await && n.operator !== UnaryOp.Yield && parts();
      case 'for-of':
        return !n.await && (isSimple(n.iterable.type) || n.iterable.type.kind in READS) && parts();
      case 'newExpression':
        if (this.classes.has(n.className)) place.runs.add(`new ${n.className}`);
        else if (!BUILT_IN.has(n.className) || !this.isInert(n.arguments)) return false;
        return this.isQuiet(n.arguments, place);
      case 'call':
        return this.isQuietCallee(n.callee, n.arguments, place) && this.isQuiet(n.arguments, place);
      default:
        return false;
    }
  }

  /** Is what is assigned to of the code's own, or of a kind that holds no object? */
  private isHarmless(target: IRExpression, place: Place): boolean {
    if (target.kind === 'identifier') {
      if (place.locals?.has(target.name)) return true;
      const types = this.declared.get(target.name);
      return !!types && types.every(isSimple);
    }
    if (target.kind === 'memberAccess') {
      if (place.making && target.object.kind === 'identifier' && target.object.name === 'this') return true;
      const owner = present(target.object.type);
      const field = owner.kind === 'class' || owner.kind === 'interface' ? this.hierarchy.findField(owner.name, target.member)
        : owner.kind === 'struct' ? owner.fields.find(f => f.name === target.member) : undefined;
      return !!field && isSimple(field.type);
    }
    if (target.kind !== 'indexAccess') return false;
    const { type } = target.object;
    return type.kind === 'array' ? isSimple(type.element) : type.kind === 'map' && isSimple(type.value);
  }

  private isQuietCallee(callee: IRExpression, args: IRExpression[], place: Place): boolean {
    const simple = () => args.every(givesSimple);
    if (callee.kind === 'identifier') {
      if (TESTS.has(callee.name)) return true;
      if (this.declared.has(callee.name)) return false;
      if (FUNCTIONS.has(callee.name)) return simple();
      place.runs.add(`f ${callee.name}`);
      return true;
    }
    if (callee.kind !== 'memberAccess' || callee.field) return false;
    const { object, member } = callee;
    if (object.kind === 'identifier' && !this.declared.has(object.name)) {
      if (this.classes.has(object.name)) {
        place.runs.add(`m ${member}`);
        return true;
      }
      if (STATICS.has(object.name)) return simple();
    }
    if (!this.isQuiet(object, place)) return false;
    const type = present(object.type);
    if (isSimple(type)) return simple();
    if (type.kind === 'array' || type.kind === 'map' || type.kind === 'set') return READS[type.kind].has(member);
    if (type.kind !== 'class' && type.kind !== 'interface') return false;
    if (VALUES.has(type.name)) return simple();
    if (!this.hierarchy.declaration(type.name)) return false;
    place.runs.add(`m ${member}`);
    return true;
  }

  /** Nothing the runtime would run: a function, or a sequence made as it is read */
  private isInert(args: IRExpression[]): boolean {
    return args.every(a => a.type.kind !== 'function' && a.type.kind !== 'generator' && a.type.kind !== 'object');
  }
}
