/**
 * Ownership derivation rules (GS304 assignments, GS305 arguments), and the
 * closures that keep their own holder alive (GS303)
 *
 * Checks every place a reference is put somewhere:
 *
 *   from            may become
 *   new / result    own, share, or a temporary borrow (not use<T>: it would die)
 *   own<T>          use<T> or a borrow
 *   share<T>        share<T>, use<T> or a borrow
 *   use<T>, borrow  use<T> or a borrow
 *
 * What an unannotated type means depends on where it is: own for fields and
 * results, a borrow for parameters and locals.
 *
 * A use<T> does not keep its target alive, so reading through one must be
 * conditional (GS307): `x?.field`, or inside `if (x)`.
 *
 * Two transfers are allowed because exactly one owner remains afterwards:
 * returning a local the function created (or an own<T> parameter), and an
 * own<T> parameter property, where the parameter is the field.
 */

import ts from 'typescript';
import type { OwnershipDiagnostic } from './ownership.js';
import { isModuleVariable, usesThis } from '../frontend/closures.js';

/** 'fresh' is a value nothing else holds yet */
type Kind = 'own' | 'share' | 'use' | 'borrow' | 'fresh';

/** A reference, or a container of them */
type Shape =
  | { ref: Kind }
  | { elements: Shape | undefined; fresh?: boolean };

const LIBRARY_CONTAINERS = new Set(['Array', 'ReadonlyArray', 'Set', 'ReadonlySet']);
const LIBRARY_MAPS = new Set(['Map', 'ReadonlyMap', 'WeakMap', 'Record']);

/** Methods that put their arguments into the container */
const INSERTS: Record<string, number> = { push: 0, unshift: 0, add: 0, set: 1, splice: 2 };
/** Methods that remove an element and hand it over */
const REMOVES = new Set(['pop', 'shift']);
/** Methods that hand back a stored element, or a copy holding the same ones */
const READS = new Set(['get', 'find', 'at']);
const COPIES = new Set(['slice', 'concat', 'filter', 'reverse', 'sort']);

export function checkOwnershipRules(program: ts.Program): OwnershipDiagnostic[] {
  return new RuleChecker(program).check();
}

class RuleChecker {
  private checker: ts.TypeChecker;
  private classes = new Set<string>();
  private diagnostics: OwnershipDiagnostic[] = [];

  constructor(private program: ts.Program) {
    this.checker = program.getTypeChecker();
  }

  check(): OwnershipDiagnostic[] {
    const sources = this.program.getSourceFiles().filter(f => !f.isDeclarationFile);
    const collect = (node: ts.Node) => {
      if ((ts.isClassDeclaration(node) || ts.isInterfaceDeclaration(node)) && node.name) {
        this.classes.add(node.name.text);
      }
      ts.forEachChild(node, collect);
    };
    sources.forEach(collect);

    const visit = (node: ts.Node) => {
      this.checkStored(node);
      this.visit(node);
      ts.forEachChild(node, visit);
    };
    sources.forEach(visit);
    return this.diagnostics;
  }

  // ---------------------------------------------------------------------------
  // Places where a value is put somewhere
  // ---------------------------------------------------------------------------

  private visit(node: ts.Node): void {
    if (ts.isVariableDeclaration(node) && node.type && node.initializer) {
      this.flow(node.initializer, this.shapeOfType(node.type, 'borrow'), 'GS304');
    } else if (ts.isPropertyDeclaration(node) && node.initializer) {
      this.flow(node.initializer, this.shapeOfDeclaration(node), 'GS304');
    } else if (ts.isBinaryExpression(node) && isAssignment(node.operatorToken.kind) &&
               ts.isArrayLiteralExpression(node.left)) {
      const source = elementsOf(this.shapeOfValue(node.right, new Set()));
      for (const target of node.left.elements) {
        this.report(target, source, this.shapeOfTarget(target), 'GS304');
      }
    } else if (ts.isBinaryExpression(node) && isAssignment(node.operatorToken.kind)) {
      this.flow(node.right, this.shapeOfTarget(node.left), 'GS304');
    } else if (ts.isReturnStatement(node) && node.expression) {
      const fn = ts.findAncestor(node, ts.isFunctionLike);
      if (fn) this.returned(node.expression, fn);
    } else if (ts.isArrowFunction(node) && !ts.isBlock(node.body) && node.type) {
      this.returned(node.body, node);
    } else if (ts.isCallExpression(node) || ts.isNewExpression(node)) {
      this.call(node);
    }
    if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
      this.checkBorrowAccess(node);
    }
  }

  // ---------------------------------------------------------------------------
  // Reads through a use<T> (GS307)
  // ---------------------------------------------------------------------------

  /** A use<T> may point at nothing: it has to be read conditionally */
  private checkBorrowAccess(node: ts.PropertyAccessExpression | ts.ElementAccessExpression): void {
    if (node.questionDotToken) return;
    const target = node.expression;
    const shape = this.shapeOfValue(target, new Set());
    if (!shape || !('ref' in shape) || shape.ref !== 'use') return;
    if (isGuarded(node, target)) return;

    const name = withoutWrappers(target).getText();
    const sourceFile = node.getSourceFile();
    const { line, character } = sourceFile.getLineAndCharacterOfPosition(node.getStart());
    this.diagnostics.push({
      code: 'GS307',
      message: `${sourceFile.fileName}:${line + 1}:${character + 1}: ` +
        `'${name}' is a use<T> reference and its target may be gone. ` +
        `Read it conditionally: ${name}?.field, or inside if (${name}) { ... }`,
      file: sourceFile.fileName,
      line: line + 1,
      column: character + 1,
    });
  }

  private call(node: ts.CallExpression | ts.NewExpression): void {
    const args = node.arguments ?? ts.factory.createNodeArray<ts.Expression>();
    const callee = node.expression;

    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(callee)) {
      const first = INSERTS[callee.name.text];
      const container = first === undefined ? undefined : this.shapeOfTarget(callee.expression);
      if (container && 'elements' in container) {
        args.slice(first).forEach(arg => this.flow(arg, container.elements, 'GS304'));
        return;
      }
    }

    const decl = this.checker.getResolvedSignature(node)?.declaration;
    if (!decl || ts.isJSDocSignature(decl) || decl.getSourceFile().isDeclarationFile) return;

    args.forEach((arg, i) => {
      const param = decl.parameters[Math.min(i, decl.parameters.length - 1)];
      if (!param) return;
      let target = this.shapeOfDeclaration(param);
      if (param.dotDotDotToken && target && 'elements' in target) target = target.elements;
      this.flow(arg, target, 'GS305');
    });
  }

  private returned(value: ts.Expression, fn: ts.SignatureDeclaration): void {
    const source = this.shapeOfValue(value, new Set());
    // Without a return type, a returned reference is the caller's to own
    let target = fn.type ? this.shapeOfType(fn.type, 'own') : source && owned(source);
    if (target && 'elements' in target && isPromise(fn.type)) target = target.elements;

    let returnedValue = value;
    while (isTransparent(returnedValue)) returnedValue = returnedValue.expression;

    if (this.isOwnLocal(returnedValue, fn)) {
      // The local goes away here, so what it holds moves to the caller
      this.report(value, source && moved(source), target, 'GS304');
    } else {
      this.flow(value, target, 'GS304');
    }
  }

  /** A local the function created itself, or one of its own<T> parameters */
  private isOwnLocal(value: ts.Expression, fn: ts.SignatureDeclaration): boolean {
    if (!ts.isIdentifier(value)) return false;
    const decl = this.checker.getSymbolAtLocation(value)?.valueDeclaration;
    if (!decl || ts.findAncestor(decl.parent, ts.isFunctionLike) !== fn) return false;

    if (ts.isParameter(decl)) {
      return !!decl.type && wrapperOf(decl.type) === 'own' && !isParameterProperty(decl);
    }
    if (!ts.isVariableDeclaration(decl) || !decl.initializer) return false;
    if (!(ts.getCombinedNodeFlags(decl) & ts.NodeFlags.Const)) return false;
    if (decl.type && ['share', 'use'].includes(wrapperOf(decl.type) ?? '')) return false;
    const initial = this.shapeOfValue(decl.initializer, new Set());
    return ts.isArrayLiteralExpression(decl.initializer) || isFresh(initial);
  }

  // ---------------------------------------------------------------------------
  // Closures that keep their holder alive
  // ---------------------------------------------------------------------------

  /**
   * Find what is stored in an object or a collection. Only the direct case is
   * looked at: `x` holding a closure that holds `x`
   */
  private checkStored(node: ts.Node): void {
    if (ts.isPropertyDeclaration(node) && node.initializer) {
      this.stored(node.initializer, ts.factory.createThis());
    } else if (ts.isBinaryExpression(node) && isAssignment(node.operatorToken.kind)) {
      let target: ts.Expression = node.left;
      while (isTransparent(target)) target = target.expression;
      if (ts.isPropertyAccessExpression(target)) {
        this.stored(node.right, target.expression);
      } else if (ts.isElementAccessExpression(target)) {
        this.stored(node.right, holderOfCollection(target.expression));
      }
    } else if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
      const first = INSERTS[node.expression.name.text];
      const method = this.checker.getResolvedSignature(node)?.declaration;
      if (first === undefined || !method?.getSourceFile().isDeclarationFile) return;
      const holder = holderOfCollection(node.expression.expression);
      node.arguments.slice(first).forEach(arg => this.stored(arg, holder));
    }
  }

  private stored(value: ts.Expression, holder: ts.Expression): void {
    if (isTransparent(value)) {
      this.stored(value.expression, holder);
    } else if (ts.isConditionalExpression(value)) {
      this.stored(value.whenTrue, holder);
      this.stored(value.whenFalse, holder);
    } else if (ts.isBinaryExpression(value) && isFallback(value.operatorToken.kind)) {
      this.stored(value.left, holder);
      this.stored(value.right, holder);
    } else if (ts.isArrayLiteralExpression(value)) {
      value.elements.forEach(element => this.stored(element, holder));
    } else {
      const closure = this.closureOf(value);
      if (closure && this.holds(closure, holder)) this.reportCycle(value, holder);
    }
  }

  /** The closure a value is: written there, or a local `const` or function */
  private closureOf(value: ts.Expression): ts.ArrowFunction | ts.FunctionDeclaration | undefined {
    if (ts.isArrowFunction(value)) return value;
    if (!ts.isIdentifier(value)) return undefined;
    const declaration = this.checker.getSymbolAtLocation(value)?.valueDeclaration;
    if (!declaration) return undefined;
    if (ts.isFunctionDeclaration(declaration)) return declaration;
    if (!ts.isVariableDeclaration(declaration) || !declaration.initializer ||
        !(ts.getCombinedNodeFlags(declaration) & ts.NodeFlags.Const)) return undefined;
    let initial = declaration.initializer;
    while (isTransparent(initial)) initial = initial.expression;
    return ts.isArrowFunction(initial) ? initial : undefined;
  }

  /** Does the closure keep the holder alive? */
  private holds(closure: ts.ArrowFunction | ts.FunctionDeclaration, holder: ts.Expression): boolean {
    if (holder.kind === ts.SyntaxKind.ThisKeyword) {
      return ts.isArrowFunction(closure) && usesThis(closure);
    }
    if (!ts.isIdentifier(holder)) return false;
    const symbol = this.checker.getSymbolAtLocation(holder);
    const declaration = symbol?.valueDeclaration;
    // A module variable is not captured, and use<T> does not keep alive
    if (!declaration || isModuleVariable(declaration)) return false;
    const shape = this.shapeOfName(holder, new Set());
    if (shape && 'ref' in shape && shape.ref === 'use') return false;

    const refers = (node: ts.Node): boolean =>
      (ts.isIdentifier(node) &&
        (ts.isShorthandPropertyAssignment(node.parent)
          ? this.checker.getShorthandAssignmentValueSymbol(node.parent)
          : this.checker.getSymbolAtLocation(node)) === symbol) ||
      !!ts.forEachChild(node, child => refers(child) || undefined);
    return !!closure.body && refers(closure.body);
  }

  private reportCycle(node: ts.Node, holder: ts.Expression): void {
    const self = holder.kind === ts.SyntaxKind.ThisKeyword;
    const name = self ? 'this' : (holder as ts.Identifier).text;
    const type = self ? undefined : this.checker.getTypeAtLocation(holder).getSymbol()?.name;
    const className = self
      ? ts.findAncestor(node, ts.isClassLike)?.name?.text
      : type && this.classes.has(type) ? type : undefined;
    const hint = className
      ? `Capture a use<T> reference instead: const weak: use<${className}> = ${name};`
      : 'Take what it needs into its own variable before creating the closure';
    const sourceFile = node.getSourceFile();
    const { line, character } = sourceFile.getLineAndCharacterOfPosition(node.getStart());
    this.diagnostics.push({
      code: 'GS303',
      message: `${sourceFile.fileName}:${line + 1}:${character + 1}: ` +
        `'${name}' holds this closure and the closure holds '${name}', ` +
        `so neither is ever freed. ${hint}`,
      file: sourceFile.fileName,
      line: line + 1,
      column: character + 1,
    });
  }

  // ---------------------------------------------------------------------------
  // The rules
  // ---------------------------------------------------------------------------

  private flow(value: ts.Expression, target: Shape | undefined, code: string): void {
    if (!target) return;

    if (isTransparent(value)) {
      this.flow(value.expression, target, code);
    } else if (ts.isConditionalExpression(value)) {
      this.flow(value.whenTrue, target, code);
      this.flow(value.whenFalse, target, code);
    } else if (ts.isBinaryExpression(value) && isFallback(value.operatorToken.kind)) {
      this.flow(value.left, target, code);
      this.flow(value.right, target, code);
    } else if (ts.isArrayLiteralExpression(value) && 'elements' in target) {
      for (const element of value.elements) {
        if (ts.isSpreadElement(element)) {
          this.flow(element.expression, target, code);
        } else {
          this.flow(element, target.elements, code);
        }
      }
    } else {
      this.report(value, this.shapeOfValue(value, new Set()), target, code);
    }
  }

  private report(
    node: ts.Node,
    source: Shape | undefined,
    target: Shape | undefined,
    code: string
  ): void {
    if (!source || !target) return;
    const broken = violation(source, target);
    if (!broken) return;

    const sourceFile = node.getSourceFile();
    const { line, character } = sourceFile.getLineAndCharacterOfPosition(node.getStart());
    this.diagnostics.push({
      code,
      message: `${sourceFile.fileName}:${line + 1}:${character + 1}: cannot put ${broken}`,
      file: sourceFile.fileName,
      line: line + 1,
      column: character + 1,
    });
  }

  // ---------------------------------------------------------------------------
  // What a value is, and what a place accepts
  // ---------------------------------------------------------------------------

  private shapeOfValue(node: ts.Expression, seen: Set<ts.Node>): Shape | undefined {
    if (isTransparent(node)) {
      return this.shapeOfValue(node.expression, seen);
    }
    if (node.kind === ts.SyntaxKind.ThisKeyword) return { ref: 'borrow' };
    if (ts.isNewExpression(node)) return this.shapeOfNew(node);
    if (ts.isCallExpression(node)) return this.shapeOfResult(node, seen);
    if (ts.isElementAccessExpression(node)) {
      return elementsOf(this.shapeOfValue(node.expression, seen));
    }
    if (ts.isPropertyAccessExpression(node)) return this.shapeOfName(node.name, seen);
    if (ts.isIdentifier(node)) return this.shapeOfName(node, seen);
    return undefined;
  }

  private shapeOfNew(node: ts.NewExpression): Shape | undefined {
    const name = node.expression.getText();
    const [first, second] = node.typeArguments ?? [];
    if (this.classes.has(name)) return { ref: 'fresh' };
    if (LIBRARY_CONTAINERS.has(name)) {
      return { elements: first && this.shapeOfType(first, 'borrow'), fresh: true };
    }
    if (LIBRARY_MAPS.has(name)) {
      return { elements: second && this.shapeOfType(second, 'borrow'), fresh: true };
    }
    return undefined;
  }

  private shapeOfResult(call: ts.CallExpression, seen: Set<ts.Node>): Shape | undefined {
    const callee = call.expression;
    if (ts.isPropertyAccessExpression(callee) && callee.getText() === 'Array.from') {
      const from = call.arguments[0];
      return from && { elements: elementsOf(this.shapeOfValue(from, seen)) };
    }
    if (ts.isPropertyAccessExpression(callee)) {
      const method = callee.name.text;
      const container = this.shapeOfValue(callee.expression, seen);
      if (container && 'elements' in container) {
        if (REMOVES.has(method)) return container.elements && moved(container.elements);
        if (READS.has(method)) return container.elements;
        if (COPIES.has(method)) return { elements: container.elements };
        return undefined;
      }
    }

    const decl = this.checker.getResolvedSignature(call)?.declaration;
    if (!decl || ts.isJSDocSignature(decl) || decl.getSourceFile().isDeclarationFile) {
      return undefined;
    }
    let declared = decl.type && this.shapeOfType(decl.type, 'own');
    if (declared && 'elements' in declared && isPromise(decl.type)) declared = declared.elements;
    if (!declared) {
      // No annotation: an object result belongs to the caller
      return !decl.type && this.isObject(this.checker.getTypeAtLocation(call))
        ? { ref: 'fresh' }
        : undefined;
    }
    // An owned result is held by nothing else yet
    return moved(declared);
  }

  private shapeOfName(name: ts.Node, seen: Set<ts.Node>): Shape | undefined {
    let symbol = this.checker.getSymbolAtLocation(name);
    if (symbol && symbol.flags & ts.SymbolFlags.Alias) {
      symbol = this.checker.getAliasedSymbol(symbol); // follow imports
    }
    const decl = symbol?.valueDeclaration;
    if (!decl || seen.has(decl) || decl.getSourceFile().isDeclarationFile) return undefined;
    seen.add(decl);

    if (ts.isVariableDeclaration(decl) && !decl.type) {
      const loop = decl.parent.parent;
      if (ts.isForOfStatement(loop)) return elementsOf(this.shapeOfValue(loop.expression, seen));
      // An unannotated local borrows, unless what it was given can be shared
      const initial = decl.initializer && this.shapeOfValue(decl.initializer, seen);
      return initial && borrowed(initial);
    }
    if (ts.isParameter(decl) && !decl.type) return this.shapeOfUntypedParameter(decl, seen);
    return this.shapeOfDeclaration(decl);
  }

  /** A callback over a container receives its elements; others are borrows */
  private shapeOfUntypedParameter(
    param: ts.ParameterDeclaration,
    seen: Set<ts.Node>
  ): Shape | undefined {
    const call = param.parent.parent;
    if (call && ts.isCallExpression(call) && ts.isPropertyAccessExpression(call.expression)) {
      const element = elementsOf(this.shapeOfValue(call.expression.expression, seen));
      if (element) return borrowed(element);
    }
    return this.isObject(this.checker.getTypeAtLocation(param)) ? { ref: 'borrow' } : undefined;
  }

  /** What a declared variable, parameter or field accepts and holds */
  private shapeOfDeclaration(decl: ts.Node): Shape | undefined {
    if (ts.isVariableDeclaration(decl)) {
      return decl.type && this.shapeOfType(decl.type, 'borrow');
    }
    if (ts.isParameter(decl)) {
      return decl.type && this.shapeOfType(decl.type, isParameterProperty(decl) ? 'own' : 'borrow');
    }
    if (ts.isPropertyDeclaration(decl) || ts.isPropertySignature(decl)) {
      if (decl.type) return this.shapeOfType(decl.type, 'own');
      const initial = ts.isPropertyDeclaration(decl) && decl.initializer
        ? this.shapeOfValue(decl.initializer, new Set([decl]))
        : undefined;
      return initial && owned(initial);
    }
    return undefined;
  }

  private shapeOfTarget(node: ts.Expression): Shape | undefined {
    if (ts.isElementAccessExpression(node)) {
      return elementsOf(this.shapeOfTarget(node.expression));
    }
    if (ts.isParenthesizedExpression(node) || ts.isNonNullExpression(node)) {
      return this.shapeOfTarget(node.expression);
    }
    return this.shapeOfValue(node, new Set());
  }

  private shapeOfType(
    node: ts.TypeNode,
    bare: Kind,
    seen: Set<ts.Node> = new Set()
  ): Shape | undefined {
    const read = (inner: ts.TypeNode, kind: Kind = bare) => this.shapeOfType(inner, kind, seen);

    if (ts.isParenthesizedTypeNode(node)) return read(node.type);
    if (ts.isTypeOperatorNode(node)) return read(node.type);
    if (ts.isArrayTypeNode(node)) return { elements: read(node.elementType) };
    if (ts.isUnionTypeNode(node) || ts.isIntersectionTypeNode(node)) {
      return node.types.map(t => read(t)).find(shape => shape !== undefined);
    }
    if (!ts.isTypeReferenceNode(node)) return undefined;

    const name = node.typeName.getText();
    const [first, second] = node.typeArguments ?? [];
    if ((name === 'own' || name === 'share' || name === 'use') && first) return read(first, name);
    if (LIBRARY_CONTAINERS.has(name) && first) return { elements: read(first) };
    if (LIBRARY_MAPS.has(name) && second) return { elements: read(second) };
    if (name === 'Promise' && first) return { elements: read(first) };
    if (this.classes.has(name)) return { ref: bare };

    const alias = this.checker.getSymbolAtLocation(node.typeName)
      ?.declarations?.find(ts.isTypeAliasDeclaration);
    if (alias && !alias.getSourceFile().isDeclarationFile && !seen.has(alias)) {
      seen.add(alias);
      return read(alias.type);
    }
    return undefined;
  }

  private isObject(type: ts.Type): boolean {
    const name = type.getSymbol()?.name;
    return !!name && this.classes.has(name);
  }
}

// -----------------------------------------------------------------------------
// Conditions that say a use<T> still has its target
// -----------------------------------------------------------------------------

function withoutWrappers(node: ts.Expression): ts.Expression {
  while (ts.isParenthesizedExpression(node) || ts.isNonNullExpression(node)) node = node.expression;
  return node;
}

/** `x`, `x !== null`, `!x`, ... : does the condition, when true, mean `x` is there? */
function presentWhenTrue(cond: ts.Expression, name: string): boolean {
  cond = withoutWrappers(cond);
  if (cond.getText() === name) return true;
  if (ts.isPrefixUnaryExpression(cond) && cond.operator === ts.SyntaxKind.ExclamationToken) {
    return presentWhenFalse(cond.operand, name);
  }
  if (ts.isBinaryExpression(cond)) {
    const op = cond.operatorToken.kind;
    if (op === ts.SyntaxKind.AmpersandAmpersandToken) {
      return presentWhenTrue(cond.left, name) || presentWhenTrue(cond.right, name);
    }
    if (op === ts.SyntaxKind.ExclamationEqualsToken ||
        op === ts.SyntaxKind.ExclamationEqualsEqualsToken) {
      return comparesWithNothing(cond, name);
    }
  }
  return false;
}

/** Does the condition, when false, mean `x` is there? */
function presentWhenFalse(cond: ts.Expression, name: string): boolean {
  cond = withoutWrappers(cond);
  if (ts.isPrefixUnaryExpression(cond) && cond.operator === ts.SyntaxKind.ExclamationToken) {
    return presentWhenTrue(cond.operand, name);
  }
  if (ts.isBinaryExpression(cond)) {
    const op = cond.operatorToken.kind;
    if (op === ts.SyntaxKind.BarBarToken) {
      return presentWhenFalse(cond.left, name) || presentWhenFalse(cond.right, name);
    }
    if (op === ts.SyntaxKind.EqualsEqualsToken || op === ts.SyntaxKind.EqualsEqualsEqualsToken) {
      return comparesWithNothing(cond, name);
    }
  }
  return false;
}

function comparesWithNothing(cond: ts.BinaryExpression, name: string): boolean {
  const isNothing = (e: ts.Expression) => e.kind === ts.SyntaxKind.NullKeyword ||
    (ts.isIdentifier(e) && e.text === 'undefined');
  const left = withoutWrappers(cond.left);
  const right = withoutWrappers(cond.right);
  return (left.getText() === name && isNothing(right)) ||
    (right.getText() === name && isNothing(left));
}

/** Does the statement always leave the block it is in? */
function exits(statement: ts.Statement): boolean {
  if (ts.isReturnStatement(statement) || ts.isThrowStatement(statement) ||
      ts.isContinueStatement(statement) || ts.isBreakStatement(statement)) return true;
  if (ts.isBlock(statement)) {
    const last = statement.statements[statement.statements.length - 1];
    return !!last && exits(last);
  }
  return false;
}

/** Is there an `await` between `from` and the access? The target may be gone by then */
function awaitBetween(from: number, node: ts.Node): boolean {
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
        containsAwait(at)) {
      return true;
    }
  }
  return false;
}

function containsAwait(root: ts.Node): boolean {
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
function isGuarded(node: ts.Node, target: ts.Expression): boolean {
  const name = withoutWrappers(target).getText();
  const within = (outer: ts.Node | undefined) =>
    !!outer && node.getStart() >= outer.getStart() && node.getEnd() <= outer.getEnd();
  // The test counts from the end of its condition
  const fresh = (condition: ts.Node) => !awaitBetween(condition.getEnd(), node);

  for (let at: ts.Node | undefined = node.parent; at; at = at.parent) {
    if (ts.isFunctionLike(at)) return false;
    if (ts.isIfStatement(at)) {
      if (within(at.thenStatement) && presentWhenTrue(at.expression, name) &&
          fresh(at.expression)) return true;
      if (within(at.elseStatement) && presentWhenFalse(at.expression, name) &&
          fresh(at.expression)) return true;
    } else if (ts.isConditionalExpression(at)) {
      if (within(at.whenTrue) && presentWhenTrue(at.condition, name) &&
          fresh(at.condition)) return true;
      if (within(at.whenFalse) && presentWhenFalse(at.condition, name) &&
          fresh(at.condition)) return true;
    } else if (ts.isBinaryExpression(at) && within(at.right)) {
      const op = at.operatorToken.kind;
      if (op === ts.SyntaxKind.AmpersandAmpersandToken && presentWhenTrue(at.left, name) &&
          fresh(at.left)) return true;
      if (op === ts.SyntaxKind.BarBarToken && presentWhenFalse(at.left, name) &&
          fresh(at.left)) return true;
    } else if (ts.isBlock(at) || ts.isSourceFile(at) || ts.isCaseClause(at) || ts.isDefaultClause(at)) {
      // `if (!x) return;` before the access
      for (const statement of at.statements) {
        if (statement.getStart() >= node.getStart()) break;
        if (ts.isIfStatement(statement) && !statement.elseStatement &&
            exits(statement.thenStatement) && presentWhenFalse(statement.expression, name) &&
            fresh(statement.expression)) {
          return true;
        }
      }
    }
  }
  return false;
}

/** `x.list` is held by `x`; a collection of its own is the holder itself */
function holderOfCollection(collection: ts.Expression): ts.Expression {
  while (isTransparent(collection)) collection = collection.expression;
  return ts.isPropertyAccessExpression(collection) ? collection.expression : collection;
}

/** Syntax around a value that leaves it the same reference */
function isTransparent(node: ts.Expression): node is ts.ParenthesizedExpression |
    ts.NonNullExpression | ts.AsExpression | ts.TypeAssertion | ts.SatisfiesExpression |
    ts.AwaitExpression {
  return ts.isParenthesizedExpression(node) || ts.isNonNullExpression(node) ||
    ts.isAsExpression(node) || ts.isTypeAssertionExpression(node) ||
    ts.isSatisfiesExpression(node) || ts.isAwaitExpression(node);
}

/** Why a value may not go to a place, or null if it may */
function violation(source: Shape, target: Shape): string | null {
  if ('elements' in target) {
    if (!('elements' in source) || source.fresh) return null;
    return source.elements && target.elements ? violation(source.elements, target.elements) : null;
  }
  if ('elements' in source) return null;

  const from = source.ref;
  const to = target.ref;
  const allowed =
    to === 'borrow' ||
    (to === 'use' && from !== 'fresh') ||
    (to === 'share' && (from === 'share' || from === 'fresh')) ||
    (to === 'own' && from === 'fresh');
  if (allowed) return null;

  if (from === 'fresh') {
    return 'a new object into use<T>: nothing would keep it alive. Hold it in an own<T> or share<T> first';
  }
  const what = from === 'own' ? 'an own<T> value' :
               from === 'share' ? 'a share<T> value' :
               from === 'use' ? 'a use<T> value' : 'a borrowed value';
  const hint = to === 'own'
    ? 'An owned object has one owner: create it where it is stored, or refer to it with use<T>'
    : 'Declare the original as share<T>, or refer to it with use<T>';
  return `${what} into ${to}<T>. ${hint}`;
}

/** What an unannotated local holds after being given a value */
function borrowed(shape: Shape): Shape {
  if ('elements' in shape) return { elements: shape.elements };
  return shape.ref === 'share' || shape.ref === 'use' ? shape : { ref: 'borrow' };
}

/** A place with the same shape that owns what is put in it */
function owned(shape: Shape): Shape {
  if ('elements' in shape) return { elements: shape.elements && owned(shape.elements) };
  return { ref: 'own' };
}

/** A value being handed over whole: owners in it are free to take */
function moved(shape: Shape): Shape {
  if ('elements' in shape) {
    const elements = shape.elements;
    const transferable = !!elements && 'ref' in elements && elements.ref === 'own';
    return { elements: transferable ? { ref: 'fresh' } : elements };
  }
  // A local being returned is a borrow of what it alone holds
  return shape.ref === 'own' || shape.ref === 'borrow' ? { ref: 'fresh' } : shape;
}

function isFresh(shape: Shape | undefined): boolean {
  if (!shape) return false;
  return 'ref' in shape ? shape.ref === 'fresh' : !!shape.fresh;
}

function elementsOf(shape: Shape | undefined): Shape | undefined {
  return shape && 'elements' in shape ? shape.elements : undefined;
}

function wrapperOf(node: ts.TypeNode): string | undefined {
  if (ts.isUnionTypeNode(node)) return node.types.map(wrapperOf).find(w => w !== undefined);
  if (!ts.isTypeReferenceNode(node)) return undefined;
  const name = node.typeName.getText();
  return name === 'own' || name === 'share' || name === 'use' ? name : undefined;
}

function isPromise(node: ts.TypeNode | undefined): boolean {
  return !!node && ts.isTypeReferenceNode(node) && node.typeName.getText() === 'Promise';
}

function isParameterProperty(node: ts.ParameterDeclaration): boolean {
  return ts.isParameterPropertyDeclaration(node, node.parent);
}

function isAssignment(kind: ts.SyntaxKind): boolean {
  return kind === ts.SyntaxKind.EqualsToken ||
    kind === ts.SyntaxKind.QuestionQuestionEqualsToken ||
    kind === ts.SyntaxKind.BarBarEqualsToken;
}

function isFallback(kind: ts.SyntaxKind): boolean {
  return kind === ts.SyntaxKind.QuestionQuestionToken || kind === ts.SyntaxKind.BarBarToken;
}
