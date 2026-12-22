/**
 * When a use<T> may be read: the rules, in one place
 *
 * A use<T> does not keep its target alive, so a read through one must be
 * guarded. The ownership check (GS307) works on TypeScript syntax and the C++
 * backend (which holds a tested use<T> for a block) works on the IR. Both ask
 * the same questions, so both ask them here:
 *
 *   - what a condition says about a reference (`Cond`, `heldRefs`, `holds`)
 *   - what ends a test: an await, a closure, an assignment to the reference
 *   - which statements leave a block, for `if (!x) return;`
 *
 * Only the walks differ, because the two sides have different trees. Each is
 * kept next to the other, and test/use-guards.test.ts checks that what the
 * check accepts is what the backend holds.
 */

import ts from 'typescript';
import { BinaryOp, UnaryOp } from '../ir/types.js';
import type { IRExpression, IRStatement } from '../ir/types.js';

/**
 * What a condition says, without the syntax it was written in. `key` names a
 * variable or a chain of fields (`x`, `w.r`); `node` is the expression it came
 * from, for the caller that needs it.
 */
export type Cond =
  | { kind: 'ref'; key: string; node?: unknown }
  | { kind: 'null-test'; key: string; present: boolean; node?: unknown }
  | { kind: 'not'; operand: Cond }
  | { kind: 'and' | 'or'; parts: Cond[] }
  | { kind: 'other' };

const OTHER: Cond = { kind: 'other' };

export class UseGuards {
  // ---------------------------------------------------------------------------
  // What a condition says
  // ---------------------------------------------------------------------------

  /**
   * The references the condition says are there when it is `when`: `x && y`
   * holds both when true, `!x || !y` holds both when false
   */
  static heldRefs(cond: Cond, when: boolean): Array<{ key: string; node: unknown }> {
    switch (cond.kind) {
      case 'ref':
        return when ? [{ key: cond.key, node: cond.node }] : [];
      case 'null-test':
        // `x !== null` is true when x is there; `x === null` is false then
        return cond.present === when ? [{ key: cond.key, node: cond.node }] : [];
      case 'not':
        return UseGuards.heldRefs(cond.operand, !when);
      case 'and':
        return when ? cond.parts.flatMap(part => UseGuards.heldRefs(part, true)) : [];
      case 'or':
        return when ? [] : cond.parts.flatMap(part => UseGuards.heldRefs(part, false));
      default:
        return [];
    }
  }

  /** Does the condition, when it is `when`, mean the reference `key` is there? */
  static holds(cond: Cond, key: string, when: boolean): boolean {
    return UseGuards.heldRefs(cond, when).some(ref => ref.key === key);
  }

  /** Does writing `written` change what `key` refers to? */
  static overlaps(written: string, key: string): boolean {
    return written === key || key.startsWith(`${written}.`);
  }

  // ---------------------------------------------------------------------------
  // TypeScript syntax (the ownership check)
  // ---------------------------------------------------------------------------

  static tsWithoutWrappers(node: ts.Expression): ts.Expression {
    while (ts.isParenthesizedExpression(node) || ts.isNonNullExpression(node)) node = node.expression;
    return node;
  }

  static tsKey(node: ts.Expression): string {
    return UseGuards.tsWithoutWrappers(node).getText();
  }

  static fromTs(cond: ts.Expression): Cond {
    cond = UseGuards.tsWithoutWrappers(cond);
    if (ts.isPrefixUnaryExpression(cond) && cond.operator === ts.SyntaxKind.ExclamationToken) {
      return { kind: 'not', operand: UseGuards.fromTs(cond.operand) };
    }
    if (ts.isBinaryExpression(cond)) {
      const op = cond.operatorToken.kind;
      if (op === ts.SyntaxKind.AmpersandAmpersandToken || op === ts.SyntaxKind.BarBarToken) {
        return {
          kind: op === ts.SyntaxKind.BarBarToken ? 'or' : 'and',
          parts: [UseGuards.fromTs(cond.left), UseGuards.fromTs(cond.right)],
        };
      }
      // Only the strict forms: the validator rejects == and != (GS106, GS107)
      const present = op === ts.SyntaxKind.ExclamationEqualsEqualsToken;
      const absent = op === ts.SyntaxKind.EqualsEqualsEqualsToken;
      if (present || absent) {
        const isNothing = (e: ts.Expression) => e.kind === ts.SyntaxKind.NullKeyword ||
          (ts.isIdentifier(e) && e.text === 'undefined');
        const left = UseGuards.tsWithoutWrappers(cond.left);
        const right = UseGuards.tsWithoutWrappers(cond.right);
        if (isNothing(right)) return { kind: 'null-test', key: left.getText(), present, node: left };
        if (isNothing(left)) return { kind: 'null-test', key: right.getText(), present, node: right };
        return OTHER;
      }
    }
    return { kind: 'ref', key: cond.getText(), node: cond };
  }

  /** Does the statement always leave the block it is in? */
  static tsExits(statement: ts.Statement): boolean {
    if (ts.isReturnStatement(statement) || ts.isThrowStatement(statement) ||
        ts.isContinueStatement(statement) || ts.isBreakStatement(statement)) return true;
    if (ts.isBlock(statement)) {
      const last = statement.statements[statement.statements.length - 1];
      return !!last && UseGuards.tsExits(last);
    }
    return false;
  }

  /** Is there an `await` between `from` and the access? The target may be gone by then */
  private static awaitBetween(from: number, node: ts.Node): boolean {
    const fn = ts.findAncestor(node, ts.isFunctionLike);
    let found = false;
    const visit = (child: ts.Node) => {
      if (found || child.getStart() >= node.getStart()) return;
      if (ts.isAwaitExpression(child) && child.getStart() >= from) found = true;
      else if (child !== fn && ts.isFunctionLike(child)) return;
      else ts.forEachChild(child, visit);
    };
    if (fn) ts.forEachChild(fn, visit);
    if (found) return true;

    // In a loop, an await later in the body has run before the next round: a test
    // made before the loop does not hold inside it
    for (let at: ts.Node | undefined = node.parent; at && at !== fn; at = at.parent) {
      if ((ts.isForStatement(at) || ts.isForOfStatement(at) || ts.isForInStatement(at) ||
           ts.isWhileStatement(at) || ts.isDoStatement(at)) && from < at.getStart() &&
          UseGuards.containsAwait(at)) {
        return true;
      }
    }
    return false;
  }

  private static containsAwait(root: ts.Node): boolean {
    let found = false;
    const visit = (child: ts.Node) => {
      if (found) return;
      if (ts.isAwaitExpression(child)) found = true;
      else if (!ts.isFunctionLike(child)) ts.forEachChild(child, visit);
    };
    ts.forEachChild(root, visit);
    return found;
  }

  /** A variable, `this`, or a chain of fields: what the backend can hold */
  static isTsChain(node: ts.Expression): boolean {
    node = UseGuards.tsWithoutWrappers(node);
    if (ts.isIdentifier(node) || node.kind === ts.SyntaxKind.ThisKeyword) return true;
    return ts.isPropertyAccessExpression(node) && !node.questionDotToken &&
      UseGuards.isTsChain(node.expression);
  }

  /** Does the code write to the reference, or to something that leads to it? */
  private static tsAssigns(code: ts.Node | ts.Node[], key: string): boolean {
    if (Array.isArray(code)) return code.some(node => UseGuards.tsAssigns(node, key));
    let found = false;
    const visit = (node: ts.Node) => {
      if (found) return;
      if (ts.isBinaryExpression(node) && UseGuards.isTsAssignment(node.operatorToken.kind) &&
          UseGuards.isTsChain(node.left) &&
          UseGuards.overlaps(UseGuards.tsKey(node.left), key)) {
        found = true;
        return;
      }
      ts.forEachChild(node, visit);
    };
    visit(code);
    return found;
  }

  private static isTsAssignment(kind: ts.SyntaxKind): boolean {
    return kind === ts.SyntaxKind.EqualsToken ||
      kind === ts.SyntaxKind.QuestionQuestionEqualsToken ||
      kind === ts.SyntaxKind.BarBarEqualsToken ||
      kind === ts.SyntaxKind.AmpersandAmpersandEqualsToken;
  }

  /** Does the backend take a lock on `key` for this if? */
  private static ifHolds(statement: ts.IfStatement, key: string): boolean {
    const cond = UseGuards.fromTs(statement.expression);
    if (UseGuards.holds(cond, key, true) && !UseGuards.tsAssigns(statement.thenStatement, key)) return true;
    if (!UseGuards.holds(cond, key, false)) return false;
    if (statement.elseStatement) return !UseGuards.tsAssigns(statement.elseStatement, key);
    if (!UseGuards.tsExits(statement.thenStatement)) return false;
    const block = statement.parent;
    if (!ts.isBlock(block) && !ts.isSourceFile(block)) return false;
    const rest = [...block.statements].slice(block.statements.indexOf(statement) + 1);
    return !UseGuards.tsAssigns(rest, key);
  }

  /**
   * Is `node` read where the backend holds `target`? That is in an `if` branch,
   * or after an early exit, where the condition says the reference is there,
   * with no `await` since, outside any closure, and without the code assigning
   * to the reference. Anything else has to read through `?.`.
   */
  static isGuardedTs(node: ts.Node, target: ts.Expression): boolean {
    if (!UseGuards.isTsChain(target)) return false;
    const key = UseGuards.tsKey(target);
    const within = (outer: ts.Node | undefined) =>
      !!outer && node.getStart() >= outer.getStart() && node.getEnd() <= outer.getEnd();
    // The test counts from the end of its condition, and holds the reference
    const tested = (condition: ts.Expression, when: boolean, region: ts.Node | ts.Node[]) =>
      UseGuards.holds(UseGuards.fromTs(condition), key, when) &&
      !UseGuards.awaitBetween(condition.getEnd(), node) &&
      !UseGuards.tsAssigns(region, key);

    // The right side of && or || in an if's condition, where the left side holds
    // the reference and the if holds it for a branch
    const inCondition = (at: ts.Node): boolean => {
      if (!ts.isBinaryExpression(at) || !within(at.right)) return false;
      const op = at.operatorToken.kind;
      const isAnd = op === ts.SyntaxKind.AmpersandAmpersandToken;
      if (!isAnd && op !== ts.SyntaxKind.BarBarToken) return false;
      if (!UseGuards.holds(UseGuards.fromTs(at.left), key, isAnd) ||
          UseGuards.awaitBetween(at.left.getEnd(), node)) return false;
      // Up through the && and || around it to the if
      let top: ts.Node = at;
      while (ts.isBinaryExpression(top.parent) || ts.isParenthesizedExpression(top.parent)) top = top.parent;
      const statement = top.parent;
      return ts.isIfStatement(statement) && statement.expression === top &&
        UseGuards.ifHolds(statement, key);
    };

    for (let at: ts.Node | undefined = node.parent; at; at = at.parent) {
      if (ts.isFunctionLike(at)) return false;
      if (inCondition(at)) return true;
      if (ts.isIfStatement(at)) {
        if (within(at.thenStatement) && tested(at.expression, true, at.thenStatement)) return true;
        if (at.elseStatement && within(at.elseStatement) &&
            tested(at.expression, false, at.elseStatement)) return true;
      } else if (ts.isBlock(at) || ts.isSourceFile(at)) {
        // `if (!x) return;` before the access holds x for the rest of the block
        const statements = at.statements;
        for (let i = 0; i < statements.length; i++) {
          const statement = statements[i];
          if (statement.getStart() >= node.getStart()) break;
          if (ts.isIfStatement(statement) && !statement.elseStatement &&
              UseGuards.tsExits(statement.thenStatement) &&
              tested(statement.expression, false, [...statements].slice(i + 1))) {
            return true;
          }
        }
      }
    }
    return false;
  }

  // ---------------------------------------------------------------------------
  // The IR (the C++ backend)
  // ---------------------------------------------------------------------------

  /** What names a variable or a chain of fields, or null for anything else */
  static irKey(expr: IRExpression): string | null {
    if (expr.kind === 'identifier') return expr.name;
    if (expr.kind === 'memberAccess' && !expr.optional) {
      const object = UseGuards.irKey(expr.object);
      return object === null ? null : `${object}.${expr.member}`;
    }
    return null;
  }

  static fromIr(cond: IRExpression): Cond {
    if (cond.kind === 'unary' && cond.operator === UnaryOp.Not) {
      return { kind: 'not', operand: UseGuards.fromIr(cond.operand) };
    }
    if (cond.kind === 'binary') {
      if (cond.operator === BinaryOp.And || cond.operator === BinaryOp.Or) {
        return {
          kind: cond.operator === BinaryOp.Or ? 'or' : 'and',
          parts: [UseGuards.fromIr(cond.left), UseGuards.fromIr(cond.right)],
        };
      }
      if (cond.operator === BinaryOp.Eq || cond.operator === BinaryOp.Ne) {
        const isNull = (e: IRExpression) => e.kind === 'literal' && e.value === null;
        const present = cond.operator === BinaryOp.Ne;
        const target = isNull(cond.right) ? cond.left : isNull(cond.left) ? cond.right : null;
        const key = target && UseGuards.irKey(target);
        return target && key !== null ? { kind: 'null-test', key, present, node: target } : OTHER;
      }
    }
    const key = UseGuards.irKey(cond);
    return key === null ? OTHER : { kind: 'ref', key, node: cond };
  }

  /** Does the last statement leave the block? A braced block is looked through */
  static irExits(statements: IRStatement[]): boolean {
    const last = statements[statements.length - 1];
    if (last?.kind === 'block') return UseGuards.irExits(last.statements);
    return !!last && ['return', 'throw', 'break', 'continue'].includes(last.kind);
  }

  /** Does the code write to the reference, or to something that leads to it? */
  static irAssigns(code: unknown, key: string): boolean {
    if (Array.isArray(code)) return code.some(item => UseGuards.irAssigns(item, key));
    if (typeof code !== 'object' || code === null) return false;
    const node = code as Record<string, unknown>;
    const isAssignment = node.kind === 'assignment' ||
      (node.kind === 'binary' && node.operator === BinaryOp.Assign);
    // A statement names a variable; an expression has a left side
    const written = node.kind === 'assignment' && typeof node.target === 'string' ? node.target
      : isAssignment && typeof node.left === 'object' && node.left !== null
        ? UseGuards.irKey(node.left as IRExpression) : null;
    if (written !== null && UseGuards.overlaps(written, key)) return true;
    return Object.entries(node).some(([name, value]) => name !== 'type' && UseGuards.irAssigns(value, key));
  }
}
