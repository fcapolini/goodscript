/**
 * When a use<T> may be read: the rules, in one place
 *
 * A use<T> does not keep its target alive, so a read through one must be
 * guarded. The ownership check (GS307) works on TypeScript syntax and the C++
 * backend (which holds a tested use<T> for a block) works on the IR. Both ask
 * the same questions, so both ask them here:
 *
 *   - what a condition says about a reference (`Cond`, `holds`, `simpleTest`)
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

  /** Does the condition, when it is `when`, mean the reference `key` is there? */
  static holds(cond: Cond, key: string, when: boolean): boolean {
    switch (cond.kind) {
      case 'ref':
        return when && cond.key === key;
      case 'null-test':
        // `x !== null` is true when x is there; `x === null` is false then
        return cond.key === key && cond.present === when;
      case 'not':
        return UseGuards.holds(cond.operand, key, !when);
      case 'and':
        return when && cond.parts.some(part => UseGuards.holds(part, key, true));
      case 'or':
        return !when && cond.parts.some(part => UseGuards.holds(part, key, false));
      default:
        return false;
    }
  }

  /**
   * A condition that is one test of one reference, `x`, `x !== null`, or either
   * negated: `positive` says whether it is true when the reference is there
   */
  static simpleTest(cond: Cond): { key: string; node: unknown; positive: boolean } | null {
    switch (cond.kind) {
      case 'ref':
        return { key: cond.key, node: cond.node, positive: true };
      case 'null-test':
        return { key: cond.key, node: cond.node, positive: cond.present };
      case 'not': {
        const inner = UseGuards.simpleTest(cond.operand);
        return inner && { ...inner, positive: !inner.positive };
      }
      default:
        return null;
    }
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

  /**
   * Is `node` only reached when `target` has been tested, with no `await` since?
   * A test holds until the next await; after it the target needs testing again.
   */
  static isGuardedTs(node: ts.Node, target: ts.Expression): boolean {
    const key = UseGuards.tsKey(target);
    const within = (outer: ts.Node | undefined) =>
      !!outer && node.getStart() >= outer.getStart() && node.getEnd() <= outer.getEnd();
    // The test counts from the end of its condition, and holds the reference
    const tested = (condition: ts.Expression, when: boolean) =>
      UseGuards.holds(UseGuards.fromTs(condition), key, when) &&
      !UseGuards.awaitBetween(condition.getEnd(), node);

    for (let at: ts.Node | undefined = node.parent; at; at = at.parent) {
      if (ts.isFunctionLike(at)) return false;
      if (ts.isIfStatement(at)) {
        if (within(at.thenStatement) && tested(at.expression, true)) return true;
        if (within(at.elseStatement) && tested(at.expression, false)) return true;
      } else if (ts.isConditionalExpression(at)) {
        if (within(at.whenTrue) && tested(at.condition, true)) return true;
        if (within(at.whenFalse) && tested(at.condition, false)) return true;
      } else if (ts.isBinaryExpression(at) && within(at.right)) {
        const op = at.operatorToken.kind;
        if (op === ts.SyntaxKind.AmpersandAmpersandToken && tested(at.left, true)) return true;
        if (op === ts.SyntaxKind.BarBarToken && tested(at.left, false)) return true;
      } else if (ts.isBlock(at) || ts.isSourceFile(at) || ts.isCaseClause(at) || ts.isDefaultClause(at)) {
        // `if (!x) return;` before the access
        for (const statement of at.statements) {
          if (statement.getStart() >= node.getStart()) break;
          if (ts.isIfStatement(statement) && !statement.elseStatement &&
              UseGuards.tsExits(statement.thenStatement) && tested(statement.expression, false)) {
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
