/**
 * Which numbers may be C++ integers
 *
 * A number is a double. Where C++ is given `auto i = 0`, or adds what the runtime counts in an int, it works
 * with 32 bits instead: that is quicker to index with, but `i * i` overflows, `i += 0.5` never moves
 * and `-i` of 0 is not -0. So this finds out
 *
 *   - the counters of for loops that always are whole numbers of 32 bits: they move by whole steps, and
 *     what the loop compares them with keeps them from going further. Any other is a double
 *   - the additions, multiplications and so on of two integers whose result may not be one, or not fit:
 *     they are worked out as doubles
 *   - the integers in a list of numbers, which C++ does not take for doubles by itself
 *
 * Variables declared as `integer` or `integer53` are what the program says they are, and are left alone.
 */

import { BinaryOp, PrimitiveType, UnaryOp } from '../../ir/types.js';
import type { IRProgram, IRType } from '../../ir/types.js';

type Node = Record<string, any>;
/** From the least it can be to the most */
type Range = readonly [number, number];

const LEAST = -2147483648;
const MOST = 2147483647;
const ANY_INT: Range = [LEAST, MOST];
const ANY: Range = [-Infinity, Infinity];
/** As many as an array or a string can hold: more would not fit in memory, or in one of JavaScript's strings */
const LENGTH: Range = [0, 2 ** 30];

/** What the runtime gives as an int */
const COUNTS = new Set(['length', 'size', 'push', 'unshift']);
const PLACES = new Set(['indexOf', 'lastIndexOf', 'findIndex', 'findLastIndex', 'search']);

const STEPS = new Map<string, number>([
  [UnaryOp.PreIncrement, 1], [UnaryOp.PostIncrement, 1], [UnaryOp.PreDecrement, -1], [UnaryOp.PostDecrement, -1],
]);
const LOOPS = new Set(['for', 'for-of', 'while']);
const FUNCTIONS = new Set(['lambda', 'functionDecl']);

type Declared = { is: 'const'; value: Node; scope: Scope } | { is: 'counter'; loop: Node; scope: Scope } | { is: 'other' };

/** The variables a function declares, anywhere in it */
class Scope {
  readonly declared = new Map<string, Declared[]>();
  constructor(private readonly around?: Scope) {}

  add(name: string, declared: Declared): void {
    this.declared.set(name, [...(this.declared.get(name) ?? []), declared]);
  }

  /** All that the name may stand for: one of a block may hide another, so none is left out */
  find(name: string): Declared[] {
    return [...(this.declared.get(name) ?? []), ...(this.around?.find(name) ?? [])];
  }
}

const isOf = (type: IRType | undefined, ...kinds: PrimitiveType[]): boolean =>
  type?.kind === 'primitive' && (kinds as string[]).includes(type.type);
const isNumber = (type: IRType | undefined): boolean => isOf(type, PrimitiveType.Number);
const isDeclaredInteger = (type: IRType | undefined): boolean => isOf(type, PrimitiveType.Integer, PrimitiveType.Integer53);
const isNamed = (node: Node | undefined, name?: string): boolean =>
  (node?.kind === 'identifier' || node?.kind === 'variable') && (name === undefined || node.name === name);
const fits = ([least, most]: Range): boolean => least >= LEAST && most <= MOST;
const holdsZero = ([least, most]: Range): boolean => least <= 0 && most >= 0;
const either = (a: Range, b: Range): Range => [Math.min(a[0], b[0]), Math.max(a[1], b[1])];
const among = (...ends: number[]): Range => ends.some(Number.isNaN) ? ANY : [Math.min(...ends), Math.max(...ends)];
const worked = (op: BinaryOp, a: Range, b: Range): Range =>
  op === BinaryOp.Add ? among(a[0] + b[0], a[1] + b[1])
  : op === BinaryOp.Sub ? among(a[0] - b[1], a[1] - b[0])
  : among(a[0] * b[0], a[0] * b[1], a[1] * b[0], a[1] * b[1]);

/** The expressions and statements in a node, without the types they are of */
function parts(node: Node): Node[] {
  return Object.entries(node).filter(([key]) => !/type$|^types?|^source$|^location$|^captures$/i.test(key))
    .flatMap(([, child]) => Array.isArray(child) ? child : [child]).filter(child => child && typeof child === 'object');
}

export function markWholeNumbers(program: IRProgram): void {
  const top = new Scope();
  for (const module of program.modules) {
    for (const decl of module.declarations) {
      if (decl.kind === 'const') top.add(decl.name, { is: 'const', value: decl.expression ?? decl.value, scope: top });
      else top.add(decl.name, { is: 'other' });
    }
    for (const { name } of module.globals ?? []) top.add(name, { is: 'other' });
  }
  for (const module of program.modules) {
    module.declarations.forEach(decl => visitIn(decl as unknown as Node, top));
    visitFunction({ body: module.initStatements ?? [] }, top);
  }
}

/** A function, or the statements of a module: `made` has its params and its body */
function visitFunction(made: Node, around: Scope): void {
  const scope = new Scope(around);
  for (const param of made.params ?? []) scope.add(param.name, { is: 'other' });
  const declare = (node: Node): void => {
    switch (node.kind) {
      case 'variableDeclaration':
        scope.add(node.name, node.mutable === false && node.initializer ? { is: 'const', value: node.initializer, scope } : { is: 'other' });
        break;
      case 'for': {
        const { init, ...rest } = node;
        if (init?.kind === 'variableDeclaration') {
          scope.add(init.name, { is: 'counter', loop: node, scope });
          parts(init).forEach(declare);
        } else if (init) declare(init);
        parts(rest).forEach(declare);
        return;
      }
      case 'for-of': scope.add(node.variable, { is: 'other' }); break;
      case 'functionDecl': scope.add(node.name, { is: 'other' }); return;
      case 'lambda': return;
    }
    if (node.catchClause) scope.add(node.catchClause.variable, { is: 'other' });
    parts(node).forEach(declare);
  };
  const { params: _, ...inside } = made;
  parts(inside).forEach(declare);
  parts(inside).forEach(node => visitIn(node, scope));
}

/** Marks what is in a node of a function */
function visitIn(node: Node, scope: Scope): void {
  // (a function, a method, a constructor)
  if (FUNCTIONS.has(node.kind) || node.kind === 'function' || node.params && node.body) return visitFunction(node, scope);
  parts(node).forEach(part => visitIn(part, scope));
  if (node.kind === 'for' && node.init?.kind === 'variableDeclaration') {
    node.init.isWhole = !!counterRange(node, scope);
    node.init.atLimit = !node.init.isWhole && endsAtLimit(node, scope);
  }
  // (C++ will not narrow an integer to a double in braces)
  if (node.kind === 'arrayLiteral' && node.type.kind === 'array' && isNumber(node.type.element)) {
    node.integers = new Set([...node.elements.keys()].filter((i: number) => {
      const element: Node = node.elements[i];
      return element.kind !== 'literal' && (isDeclaredInteger(element.type) || intRange(element, scope));
    }));
  }
  if (node.kind === 'binary' || node.kind === 'unary') node.inDouble = leavesInt(node, scope);
}

/** Is it worked out from integers, though it may not be one that fits? */
function leavesInt(node: Node, scope: Scope): boolean {
  const op = node.operator ?? node.op;
  if (node.kind === 'unary') {
    const operand = op === UnaryOp.Neg && node.operand.kind !== 'literal' ? intRange(node.operand, scope) : undefined;
    return !!operand && (holdsZero(operand) || !fits([-operand[1], -operand[0]]));
  }
  if (![BinaryOp.Add, BinaryOp.Sub, BinaryOp.Mul].includes(op) || !isNumber(node.type)) return false;
  const [left, right] = [intRange(node.left, scope), intRange(node.right, scope)];
  if (!left || !right) return false;
  // (0 * -1 is -0)
  const maybeNegativeZero = op === BinaryOp.Mul && (holdsZero(left) && right[0] < 0 || holdsZero(right) && left[0] < 0);
  return maybeNegativeZero || !fits(worked(op, left, right));
}

/** What the expression can be if C++ has it as an int, or nothing if it has it as a double */
function intRange(node: Node, scope: Scope): Range | undefined {
  if (isDeclaredInteger(node.type)) return undefined;
  switch (node.kind) {
    case 'literal':
      // (a larger one is written as a double)
      return Number.isInteger(node.value) && Math.abs(node.value) <= 32767 ? [node.value, node.value] : undefined;
    case 'identifier': case 'variable':
      return scope.find(node.name).map(d => d.is === 'counter' ? counterRange(d.loop, d.scope) : undefined)
        .reduce((all, range) => all && range ? either(all, range) : all ?? range, undefined);
    case 'unary': {
      const op = node.operator ?? node.op;
      if (op === UnaryOp.Neg && node.operand.kind === 'literal' && node.operand.value === 0) return undefined;
      const operand = op === UnaryOp.Neg || op === UnaryOp.Plus || STEPS.has(op) ? intRange(node.operand, scope) : undefined;
      if (!operand || op !== UnaryOp.Neg) return operand;
      return leavesInt(node, scope) ? undefined : [-operand[1], -operand[0]];
    }
    case 'binary': {
      const op = node.operator ?? node.op;
      if (op === BinaryOp.Assign) return intRange(node.left, scope);
      if (![BinaryOp.Add, BinaryOp.Sub, BinaryOp.Mul].includes(op) || !isNumber(node.type)) return undefined;
      const [left, right] = [intRange(node.left, scope), intRange(node.right, scope)];
      return left && right && !leavesInt(node, scope) ? worked(op, left, right) : undefined;
    }
    case 'conditional': {
      const [yes, no] = [node.thenExpr ?? node.whenTrue, node.elseExpr ?? node.whenFalse].map(n => intRange(n, scope));
      return yes && no && either(yes, no);
    }
    case 'cast':
      return intRange(node.value, scope);
    case 'memberAccess': case 'member':
      return counted(node.member, node.object);
    case 'call': case 'callExpr':
      return ['memberAccess', 'member'].includes(node.callee.kind) ? counted(node.callee.member, node.callee.object) : undefined;
    case 'methodCall':
      return counted(node.method, node.object);
    default:
      return undefined;
  }
}

/** What the runtime gives for a property or a method of one of its own classes, if an int */
function counted(member: string, object: Node): Range | undefined {
  if (['class', 'interface', 'struct'].includes(object.type?.kind)) {
    return member === 'lastIndex' || member === 'index' ? ANY_INT : undefined;
  }
  if (COUNTS.has(member)) return LENGTH;
  if (PLACES.has(member)) return [-1, LENGTH[1]];
  if (member === 'charCodeAt') return [0, 65535];
  return member === 'localeCompare' ? [-1, 1] : undefined;
}

/** What a number can be, whatever C++ has it as (it may also be NaN, which no loop goes on with) */
function valueRange(node: Node, scope: Scope, depth = 0): Range {
  const int = intRange(node, scope);
  if (int) return int;
  if (isOf(node.type, PrimitiveType.Integer)) return ANY_INT;
  if (depth > 20) return ANY;
  const again = (n: Node, s = scope): Range => valueRange(n, s, depth + 1);
  switch (node.kind) {
    case 'literal':
      return typeof node.value === 'number' ? [node.value, node.value] : ANY;
    case 'identifier': case 'variable': {
      const found = scope.find(node.name);
      if (found.length === 0) return ANY;
      return found.map(d => d.is === 'const' ? again(d.value, d.scope) : d.is === 'counter' ? counterRange(d.loop, d.scope) ?? ANY : ANY).reduce(either);
    }
    case 'cast':
      return again(node.value);
    case 'conditional':
      return either(again(node.thenExpr ?? node.whenTrue), again(node.elseExpr ?? node.whenFalse));
    case 'unary': {
      const op = node.operator ?? node.op;
      if (op !== UnaryOp.Neg) return op === UnaryOp.BitNot ? ANY_INT : ANY;
      const [least, most] = again(node.operand);
      return [-most, -least];
    }
    case 'binary': {
      if (!isNumber(node.type)) return ANY;
      const [left, right] = [again(node.left), again(node.right)];
      const op: BinaryOp = node.operator ?? node.op;
      switch (op) {
        case BinaryOp.Add: case BinaryOp.Sub: case BinaryOp.Mul: return worked(op, left, right);
        case BinaryOp.Div: return right[0] > 0 ? among(left[0] / right[0], left[0] / right[1], left[1] / right[0], left[1] / right[1]) : ANY;
        case BinaryOp.Mod: {
          const most = Math.max(Math.abs(right[0]), Math.abs(right[1]));
          return [left[0] >= 0 ? 0 : -most, most];
        }
        case BinaryOp.BitAnd: return right[0] >= 0 && right[1] <= MOST ? [0, right[1]] : ANY_INT;
        case BinaryOp.BitOr: case BinaryOp.BitXor: case BinaryOp.Shl: case BinaryOp.Shr: return ANY_INT;
        default: return ANY;
      }
    }
    case 'call': case 'callExpr': {
      const { callee } = node;
      if (!['memberAccess', 'member'].includes(callee.kind) || !isNamed(callee.object, 'Math')) return ANY;
      const given = (node.arguments ?? node.args).map((a: Node) => again(a)) as Range[];
      if (given.length === 0) return ANY;
      switch (callee.member) {
        case 'floor': case 'ceil': case 'round': case 'trunc': return [Math.floor(given[0][0]), Math.ceil(given[0][1])];
        case 'min': return [Math.min(...given.map(g => g[0])), Math.min(...given.map(g => g[1]))];
        case 'max': return [Math.max(...given.map(g => g[0])), Math.max(...given.map(g => g[1]))];
        default: return ANY;
      }
    }
    default:
      return ANY;
  }
}

const counters = new WeakMap<Node, Range | null>();

/** What the counter of a for loop can be, if always a whole number that fits */
function counterRange(loop: Node, scope: Scope): Range | undefined {
  const known = counters.get(loop);
  if (known !== undefined) return known ?? undefined;
  counters.set(loop, null);  // (for a loop that is compared with what depends on its own counter)
  const range = findCounterRange(loop, scope);
  if (range) counters.set(loop, range);
  return range;
}

function findCounterRange(loop: Node, scope: Scope): Range | undefined {
  const { name, variableType, initializer } = loop.init;
  if (!isNumber(variableType) || !initializer) return undefined;
  const start = intRange(initializer, scope);
  if (!start) return undefined;
  // How far one turn may move it, up and down, and how far its last part always does
  const moved = { up: 0, down: 0 };
  const steps = stepsOf(name, [loop.increment, ...loop.body]);
  if (!steps || stepsOf(name, [loop.condition])?.length !== 0) return undefined;
  for (const step of steps) if (step > 0) moved.up += step; else moved.down -= step;
  const always = (stepsOf(name, [loop.increment]) ?? []).reduce((sum, step) => sum + step, 0);

  const [least, most] = limits(name, loop.condition, scope);
  const highest = moved.up === 0 ? start[1] : -always >= moved.up ? start[1] + moved.up : Math.max(start[1], most + moved.up);
  const lowest = moved.down === 0 ? start[0] : always >= moved.down ? start[0] - moved.down : Math.min(start[0], least - moved.down);
  return fits([lowest, highest]) ? [lowest, highest] : undefined;
}

/**
 * Does the counter, a double, go from one known number to the last that an int holds, or nearly? Clang (22, which Zig
 * comes with, and others) counts such a loop in an int, which then never gets past the end: `i <= 2147483647`
 */
function endsAtLimit({ init, condition, increment, body }: Node, scope: Scope): boolean {
  if (!isNumber(init.variableType) || !init.initializer) return false;
  const [first, last] = valueRange(init.initializer, scope);
  const steps = stepsOf(init.name, [increment, ...body]);
  const furthest = steps ? steps.reduce((sum, step) => sum + Math.abs(step), 0) : MOST;
  const [least, most] = limits(init.name, condition, scope);
  return first === last && fits([first, last]) && (most <= MOST && most + furthest > MOST || least >= LEAST && least - furthest < LEAST);
}

/** By how much each write to the variable moves it, if all do by a whole number, and no more than once in a turn */
function stepsOf(name: string, nodes: Array<Node | undefined>): number[] | undefined {
  const steps: number[] = [];
  let known = true;
  const step = (value: Node, nested: boolean): void => {
    const op = value.operator ?? value.op;
    const by = value.kind === 'binary' && (op === BinaryOp.Add || op === BinaryOp.Sub) && isNamed(value.left, name) &&
      value.right.kind === 'literal' && Number.isInteger(value.right.value) && Math.abs(value.right.value) <= 32767 ? value.right.value : undefined;
    if (by === undefined || nested) known = false;
    else steps.push(op === BinaryOp.Add ? by : -by);
  };
  const visit = (node: Node, nested: boolean): void => {
    const op = node.operator ?? node.op;
    if (node.kind === 'unary' && STEPS.has(op) && isNamed(node.operand, name)) {
      if (nested) known = false;
      else steps.push(STEPS.get(op)!);
    } else if ((node.kind === 'assignment' || node.kind === 'binary' && op === BinaryOp.Assign) && isNamed(node.left, name)) step(node.right, nested);
    else if (node.kind === 'assignment' && node.target === name) step(node.value, nested);
    const inside = nested || LOOPS.has(node.kind) || FUNCTIONS.has(node.kind);
    parts(node).forEach(part => visit(part, inside));
  };
  nodes.forEach(node => node && visit(node, false));
  return known ? steps : undefined;
}

/** What the variable is at least, and at most, where the condition holds */
function limits(name: string, condition: Node | undefined, scope: Scope): Range {
  if (condition?.kind !== 'binary') return ANY;
  const op: BinaryOp = condition.operator ?? condition.op;
  if (op === BinaryOp.And) {
    const [a, b] = [limits(name, condition.left, scope), limits(name, condition.right, scope)];
    return [Math.max(a[0], b[0]), Math.min(a[1], b[1])];
  }
  /** i, i + 2 or i - 1: what is added to it */
  const added = (node: Node): number | undefined => {
    if (isNamed(node, name)) return 0;
    const sign = node.operator ?? node.op;
    if (node.kind !== 'binary' || !isNamed(node.left, name) || node.right.kind !== 'literal' || !Number.isInteger(node.right.value)) return undefined;
    return sign === BinaryOp.Add ? node.right.value : sign === BinaryOp.Sub ? -node.right.value : undefined;
  };
  const [onLeft, onRight] = [added(condition.left), added(condition.right)];
  const by = onLeft ?? onRight;
  if (by === undefined || onLeft !== undefined && onRight !== undefined) return ANY;
  const other = valueRange(onLeft !== undefined ? condition.right : condition.left, scope);
  const flipped: Partial<Record<BinaryOp, BinaryOp>> = { [BinaryOp.Lt]: BinaryOp.Gt, [BinaryOp.Le]: BinaryOp.Ge, [BinaryOp.Gt]: BinaryOp.Lt, [BinaryOp.Ge]: BinaryOp.Le };
  switch (onLeft !== undefined ? op : flipped[op]) {
    case BinaryOp.Lt: return [-Infinity, Math.ceil(other[1]) - 1 - by];
    case BinaryOp.Le: return [-Infinity, Math.floor(other[1]) - by];
    case BinaryOp.Gt: return [Math.floor(other[0]) + 1 - by, Infinity];
    case BinaryOp.Ge: return [Math.ceil(other[0]) - by, Infinity];
    default: return ANY;
  }
}
