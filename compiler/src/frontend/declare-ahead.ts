/**
 * Functions that use what is declared after them
 *
 * In JavaScript a function may use any variable of the block around it, as long as that has its
 * value when the function is called. C++ knows only what is above. So in a block where it matters:
 *
 * - a function, or a const that is one, is written where what it uses is there, or before the first
 *   statement that needs it: making one does nothing else, so nobody can tell
 * - what is still used too early (two that call each other, `const h = new H(() => h.id)`) is declared
 *   ahead without a value, which it is given where it was declared. A closure that may outlive the
 *   block shares it, as it does a variable that is reassigned
 */

import type { IRCapture, IRExpression, IRProgram, IRStatement, IRType, IRTypeParam } from '../ir/types.js';

type Declaration = Extract<IRStatement, { kind: 'variableDeclaration' }>;
type FunctionStatement = Extract<IRStatement, { kind: 'functionDecl' }>;
type Lambda = Extract<IRExpression, { kind: 'lambda' }>;

/** Something that is made in the block and captured there */
interface Capture { by: Lambda | FunctionStatement; capture: IRCapture }

const NOT_CODE = new Set(['type', 'variableType', 'returnType', 'source', 'location', 'params', 'captures']);

/** Says that a generic function cannot be declared ahead: C++ has no type for one without its value */
type Refuse = (typeParams: IRTypeParam[]) => never;

export function declareAhead(program: IRProgram, refuse: Refuse): IRProgram {
  const seen = new Set<unknown>();
  const visit = (node: unknown): void => {
    if (!node || typeof node !== 'object' || seen.has(node)) return;
    seen.add(node);
    if (Array.isArray(node) && node.some(isDeclaration)) inOrder(node as IRStatement[], refuse);
    for (const [key, child] of Object.entries(node)) if (!NOT_CODE.has(key)) visit(child);
  };
  for (const module of program.modules) visit([module.declarations, module.initStatements]);
  return program;
}

function isDeclaration(node: unknown): node is Declaration | FunctionStatement {
  const kind = (node as { kind?: string } | null)?.kind;
  return kind === 'functionDecl' || kind === 'variableDeclaration';
}

/** Is it a function, which can be made earlier or later than it is written? */
function isMovable(stmt: IRStatement | undefined): stmt is Declaration | FunctionStatement {
  return stmt?.kind === 'functionDecl' ||
    stmt?.kind === 'variableDeclaration' && stmt.mutable === false && stmt.initializer?.kind === 'lambda';
}

/** What is used in a statement of the names around it, not of those of its own that hide them */
function usesOf(stmt: IRStatement): { names: Set<string>; captures: Capture[] } {
  const names = new Set<string>();
  const captures: Capture[] = [];
  const visit = (node: unknown, hidden: Set<string>): void => {
    if (Array.isArray(node)) {
      const own = node.filter(isDeclaration).map(d => d.name);
      const inside = own.length > 0 ? new Set([...hidden, ...own]) : hidden;
      return node.forEach(n => visit(n, inside));
    }
    if (!node || typeof node !== 'object') return;
    const n = node as IRStatement | IRExpression;
    let inside = hidden;
    const hide = (...own: string[]) => { inside = new Set([...inside, ...own]); };
    if (n.kind === 'identifier' && !n.ofModule && !hidden.has(n.name)) names.add(n.name);
    if (n.kind === 'assignment' && 'target' in n && !n.ofModule && !hidden.has(n.target)) names.add(n.target);
    if (n.kind === 'lambda' || n.kind === 'functionDecl') {
      for (const capture of n.captures ?? []) {
        if (hidden.has(capture.name)) continue;
        captures.push({ by: n, capture });
      }
      hide(...n.params.map(p => p.name));
    }
    if (n.kind === 'for' && n.init?.kind === 'variableDeclaration') hide(n.init.name);
    if (n.kind === 'for-of') {
      visit(n.iterable, hidden);
      hide(n.variable);
      return visit(n.body, inside);
    }
    if (n.kind === 'try' && n.catchClause) {
      visit(n.tryBlock, hidden);
      visit(n.finallyBlock, hidden);
      hide(n.catchClause.variable);
      return visit(n.catchClause.body, inside);
    }
    for (const [key, child] of Object.entries(n)) if (!NOT_CODE.has(key)) visit(child, inside);
  };
  visit(stmt, new Set());
  captures.forEach(c => names.add(c.capture.name));
  return { names, captures };
}

function inOrder(list: IRStatement[], refuse: Refuse): void {
  const at = new Map<string, number>();
  list.forEach((stmt, i) => { if (isDeclaration(stmt)) at.set(stmt.name, i); });
  const uses = list.map(usesOf);
  // (one that calls itself has a way of its own to)
  const needs = uses.map(({ names, captures }, i) => {
    const captured = new Set(captures.map(c => c.capture.name));
    return [...names].filter(name => {
      const place = at.get(name);
      if (place === undefined) return false;
      if (place === i) return !isMovable(list[i]) && captured.has(name);
      return isMovable(list[place]) || captured.has(name);
    });
  });
  if (!needs.some((names, i) => names.some(name => at.get(name)! >= i))) return;

  const ordered: IRStatement[] = [];
  const there = new Set<string>();
  const making = new Set<string>();
  const ahead = new Set<string>();
  const waiting: number[] = [];

  /** Is all that a function uses, and all that those it uses do, there? */
  const isReady = (i: number, asked = new Set<number>()): boolean => {
    asked.add(i);
    return needs[i].every(name => {
      const place = at.get(name)!;
      return there.has(name) || asked.has(place) || isMovable(list[place]) && isReady(place, asked);
    });
  };
  const declare = (name: string): void => {
    if (ahead.has(name)) return;
    ahead.add(name);
    const captured = uses.flatMap(u => u.captures).filter(c => c.capture.name === name);
    const stmt = list[at.get(name)!] as Declaration | FunctionStatement;
    const made = stmt.kind === 'functionDecl' ? stmt : stmt.initializer;
    if (made && 'typeParams' in made && made.typeParams) refuse(made.typeParams);
    const cell = stmt.kind === 'variableDeclaration' && stmt.cell || captured.some(c => !c.by.byReference);
    for (const { capture } of captured) {
      if (cell) capture.cell = true;
      delete capture.nestedFunction;
    }
    ordered.push({
      kind: 'variableDeclaration', name, variableType: typeOf(stmt), mutable: true,
      ...(cell && { cell: true, ...(holdsItself(name) && { holdsItself: true }) }),
    });
  };
  /** Would what is made for the name be kept by a closure that it keeps itself? */
  const holdsItself = (name: string): boolean => {
    const reached = new Set<string>();
    const visit = (from: string): boolean => {
      const place = at.get(from)!;
      const stmt = list[place];
      const value = stmt.kind === 'variableDeclaration' ? stmt.initializer : undefined;
      const keeps = isMovable(stmt) || value && ['newExpression', 'arrayLiteral', 'objectLiteral'].includes(value.kind) && !isBuiltIn(value);
      return !!keeps && uses[place].captures.some(({ by, capture }) => {
        if (by.byReference || !at.has(capture.name)) return false;
        if (capture.name === name) return true;
        if (reached.has(capture.name)) return false;
        reached.add(capture.name);
        return visit(capture.name);
      });
    };
    return visit(name);
  };
  const put = (i: number): void => {
    const stmt = list[i];
    if (!isDeclaration(stmt) || !ahead.has(stmt.name)) ordered.push(stmt);
    else {
      const value = stmt.kind === 'functionDecl' ? asLambda(stmt) : stmt.initializer;
      if (value) ordered.push({ kind: 'assignment', target: stmt.name, value });
    }
    if (isDeclaration(stmt)) there.add(stmt.name);
  };
  const make = (i: number): void => {
    const { name } = list[i] as Declaration | FunctionStatement;
    making.add(name);
    bring(i);
    if (!there.has(name)) put(i);
  };
  /** Sees to it that what a statement uses can be named by it */
  const bring = (i: number): void => {
    for (const name of needs[i]) {
      if (there.has(name)) continue;
      const place = at.get(name)!;
      if (isMovable(list[place]) && !making.has(name)) make(place);
      else declare(name);
    }
  };

  list.forEach((stmt, i) => {
    if (isMovable(stmt)) {
      if (!there.has(stmt.name)) waiting.push(i);
    } else {
      bring(i);
      put(i);
    }
    // (a goto may not pass a declaration on its way to the label after a loop)
    if (list[i + 1]?.kind === 'label') return;
    for (const place of waiting) {
      if (!there.has((list[place] as Declaration).name) && isReady(place)) make(place);
    }
  });
  for (const place of waiting) if (!there.has((list[place] as Declaration).name)) make(place);
  list.splice(0, list.length, ...ordered);
}

/** A promise does not keep the function it is made with */
function isBuiltIn(value: IRExpression): boolean {
  return value.kind === 'newExpression' && value.className === 'Promise';
}

function typeOf(stmt: Declaration | FunctionStatement): IRType {
  if (stmt.kind === 'functionDecl') return { kind: 'function', params: stmt.params.map(p => p.type), returnType: stmt.returnType };
  // (only the closure itself says what one without a written type returns)
  const made = stmt.initializer;
  return made?.kind === 'lambda' && made.returnType && stmt.variableType.kind === 'function' ? made.type : stmt.variableType;
}

function asLambda(stmt: FunctionStatement): Lambda {
  const { name, typeParams, params, body, captures, byReference, returnType, async, generator, recursive } = stmt;
  return {
    kind: 'lambda', params, body, captures: captures ?? [], byReference, returnType, async, generator,
    ...(recursive && { selfName: name }), ...(typeParams && { typeParams }), type: typeOf(stmt),
  };
}
