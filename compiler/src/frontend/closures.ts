/**
 * Which closures stay local, so that they can capture by reference
 *
 * A closure stays local when nothing can hold on to it after the code that
 * created it has moved on: it is handed straight to a built-in method that
 * calls it before returning, or it is only ever called. When in doubt, it
 * counts as escaping.
 */

import ts from 'typescript';

export type FunctionValue = ts.ArrowFunction | ts.FunctionExpression | ts.MethodDeclaration;
export type Closure = FunctionValue | ts.FunctionDeclaration;

/** An arrow, a function expression, or a method written in an object literal */
export function isFunctionValue(node: ts.Node): node is FunctionValue {
  return ts.isArrowFunction(node) || ts.isFunctionExpression(node) ||
    (ts.isMethodDeclaration(node) && ts.isObjectLiteralExpression(node.parent));
}

/** Built-in methods that call their callback and do not keep it */
const CALLBACK_METHODS = new Set([
  'every', 'filter', 'find', 'findIndex', 'forEach', 'map',
  'reduce', 'reduceRight', 'some', 'sort',
]);

const COLLECTIONS = new Set([
  'Array', 'ReadonlyArray', 'Map', 'ReadonlyMap', 'Set', 'ReadonlySet',
]);

/** Can the closure only run while the variables around it are still there? */
export function staysLocal(closure: Closure, checker: ts.TypeChecker): boolean {
  const checking = new Set<Closure>();

  const isLocal = (fn: Closure): boolean => {
    // An async closure can still be running after its caller has returned
    if (fn.modifiers?.some(m => m.kind === ts.SyntaxKind.AsyncKeyword)) return false;
    // (and what a function* gives can be read then)
    if ('asteriskToken' in fn && fn.asteriskToken) return false;
    // A function that calls itself is as local as its other uses
    if (checking.has(fn)) return true;
    checking.add(fn);
    const result = isFunctionValue(fn) ? isLocalArrow(fn) : onlyCalled(fn);
    checking.delete(fn);
    return result;
  };

  const isLocalArrow = (arrow: FunctionValue): boolean => {
    // a method of an object literal is held by the object
    if (ts.isMethodDeclaration(arrow)) return false;
    const value = parenthesized(arrow);
    const parent = value.parent;
    if (ts.isCallExpression(parent)) {
      return parent.expression === value || isCallback(parent, value, checker);
    }
    return ts.isVariableDeclaration(parent) && parent.initializer === value &&
      (ts.getCombinedNodeFlags(parent) & ts.NodeFlags.Const) !== 0 &&
      onlyCalled(parent);
  };

  /** Is every use of the name a call, from code that is itself local? */
  const onlyCalled = (declaration: ts.VariableDeclaration | ts.FunctionDeclaration): boolean => {
    const name = declaration.name;
    if (!name || !ts.isIdentifier(name)) return false;
    const symbol = checker.getSymbolAtLocation(name);
    if (!symbol) return false;

    const isUse = (node: ts.Node): node is ts.Identifier =>
      ts.isIdentifier(node) && node !== name && node.text === name.text &&
      (ts.isShorthandPropertyAssignment(node.parent)
        ? checker.getShorthandAssignmentValueSymbol(node.parent)
        : checker.getSymbolAtLocation(node)) === symbol;

    const isCalled = (use: ts.Identifier): boolean => {
      const value = parenthesized(use);
      const parent = value.parent;
      if (!ts.isCallExpression(parent)) return false;
      if (parent.expression !== value && !isCallback(parent, value, checker)) return false;
      // Every closure between the use and the declaration must be local too
      for (let node: ts.Node = use.parent; !contains(node, declaration); node = node.parent) {
        if (isFunctionValue(node) || ts.isFunctionDeclaration(node)) {
          if (!isLocal(node)) return false;
        } else if (ts.isFunctionLike(node) || ts.isClassLike(node)) {
          return false;
        }
      }
      return true;
    };

    const visit = (node: ts.Node): boolean =>
      isUse(node) ? isCalled(node) : !ts.forEachChild(node, child => !visit(child) || undefined);
    return visit(declaration.getSourceFile());
  };

  return isLocal(closure);
}

/**
 * The variables that closures which may escape have to share with the code
 * around them, not copy: those used by such a closure and also reassigned. A
 * `for` loop's own step does not count, as each iteration has its own variable
 */
export function findCells(
  sourceFile: ts.SourceFile, checker: ts.TypeChecker
): Set<ts.Declaration> {
  const shared = new Set<ts.Declaration>();
  const assigned = new Set<ts.Declaration>();
  const local = new Map<Closure, boolean>();

  const mayEscape = (use: ts.Node, declaration: ts.Declaration): boolean => {
    for (let node = use.parent; !contains(node, declaration); node = node.parent) {
      if (!isFunctionValue(node) && !ts.isFunctionDeclaration(node)) continue;
      if (!local.has(node)) local.set(node, staysLocal(node, checker));
      if (!local.get(node)) return true;
    }
    return false;
  };

  const visit = (node: ts.Node) => {
    if (ts.isIdentifier(node)) {
      const symbol = ts.isShorthandPropertyAssignment(node.parent)
        ? checker.getShorthandAssignmentValueSymbol(node.parent)
        : checker.getSymbolAtLocation(node);
      const declaration = symbol?.valueDeclaration;
      if (declaration && declaration.getSourceFile() === sourceFile &&
          (ts.isVariableDeclaration(declaration) || ts.isParameter(declaration) ||
           ts.isBindingElement(declaration)) &&
          !isModuleVariable(declaration)) {
        if (mayEscape(node, declaration)) shared.add(declaration);
        if (isAssigned(node) && !isLoopStep(node, declaration)) assigned.add(declaration);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return new Set([...shared].filter(declaration => assigned.has(declaration)));
}

/** Declared by a statement directly in the file, not in a block or a loop */
export function isModuleVariable(node: ts.Node): boolean {
  return ts.isVariableDeclaration(node) &&
    ts.isVariableStatement(node.parent.parent) &&
    ts.isSourceFile(node.parent.parent.parent);
}

/** The `for` statement that declares the variable in its head */
export function loopOf(declaration: ts.Declaration): ts.ForStatement | undefined {
  const loop = declaration.parent.parent;
  return loop && ts.isForStatement(loop) && loop.initializer === declaration.parent
    ? loop : undefined;
}

/** Is the name given a new value here? */
export function isAssigned(name: ts.Identifier): boolean {
  let target: ts.Expression = name;
  while (ts.isParenthesizedExpression(target.parent) || ts.isNonNullExpression(target.parent)) {
    target = target.parent;
  }
  const parent = target.parent;
  if (ts.isBinaryExpression(parent)) {
    const operator = parent.operatorToken.kind;
    return parent.left === target && operator >= ts.SyntaxKind.FirstAssignment &&
      operator <= ts.SyntaxKind.LastAssignment;
  }
  return (ts.isPrefixUnaryExpression(parent) || ts.isPostfixUnaryExpression(parent)) &&
    (parent.operator === ts.SyntaxKind.PlusPlusToken ||
     parent.operator === ts.SyntaxKind.MinusMinusToken);
}

/** Is this the loop moving its variable on, between iterations? */
function isLoopStep(use: ts.Node, declaration: ts.Declaration): boolean {
  const step = loopOf(declaration)?.incrementor;
  return !!step && contains(step, use);
}

/** Does the arrow refer to the `this` of the code around it? */
export function usesThis(arrow: FunctionValue): boolean {
  const visit = (node: ts.Node): boolean => {
    if (node.kind === ts.SyntaxKind.ThisKeyword ||
        node.kind === ts.SyntaxKind.SuperKeyword) return true;
    // These have a `this` of their own
    if (ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node) ||
        ts.isClassLike(node)) return false;
    return !!ts.forEachChild(node, child => visit(child) || undefined);
  };
  return arrow.body ? visit(arrow.body) : false;
}

/**
 * The declaration a closure refers to itself by, if it does: a nested
 * function's own, or that of the `const` holding an arrow
 */
export function selfReference(
  closure: Closure, checker: ts.TypeChecker
): ts.FunctionDeclaration | ts.VariableDeclaration | undefined {
  let declaration: ts.FunctionDeclaration | ts.VariableDeclaration;
  if (ts.isFunctionDeclaration(closure)) {
    declaration = closure;
  } else if (ts.isMethodDeclaration(closure)) {
    return undefined;
  } else {
    const value = parenthesized(closure);
    const parent = value.parent;
    if (!ts.isVariableDeclaration(parent) || parent.initializer !== value ||
        !(ts.getCombinedNodeFlags(parent) & ts.NodeFlags.Const)) return undefined;
    declaration = parent;
  }
  const name = declaration.name;
  const symbol = name && checker.getSymbolAtLocation(name);
  const visit = (node: ts.Node): boolean =>
    (ts.isIdentifier(node) && checker.getSymbolAtLocation(node) === symbol) ||
    !!ts.forEachChild(node, child => visit(child) || undefined);
  return symbol && closure.body && visit(closure.body) ? declaration : undefined;
}

/** Does an arrow function of the module use others that use it in turn? C++ has to be told what those give */
export function isInCircle(closure: Closure, checker: ts.TypeChecker): boolean {
  if (!isFunctionValue(closure) || ts.isMethodDeclaration(closure)) return false;
  const own = parenthesized(closure).parent;
  if (!isModuleVariable(own)) return false;
  const seen = new Set<ts.Node>();
  const reaches = (node: ts.Node): boolean => {
    const used = ts.isIdentifier(node) ? checker.getSymbolAtLocation(node)?.valueDeclaration : undefined;
    if (used && !seen.has(used) && isModuleVariable(used)) {
      if (used === own) return true;
      seen.add(used);
      let value = (used as ts.VariableDeclaration).initializer;
      while (value && ts.isParenthesizedExpression(value)) value = value.expression;
      if (value && isFunctionValue(value) && reaches(value.body!)) return true;
    }
    return !!ts.forEachChild(node, child => reaches(child) || undefined);
  };
  return reaches(closure.body);
}

/** Is an arrow function kept in a const of a block that is named above it? It may have to be declared there */
export function isUsedAhead(closure: Closure, checker: ts.TypeChecker): boolean {
  if (!isFunctionValue(closure) || ts.isMethodDeclaration(closure)) return false;
  const own = parenthesized(closure).parent;
  if (!ts.isVariableDeclaration(own) || !ts.isIdentifier(own.name) || isModuleVariable(own)) return false;
  const { name } = own;
  const symbol = checker.getSymbolAtLocation(name);
  const isNamed = (node: ts.Node): boolean => node.pos < own.pos &&
    (ts.isIdentifier(node) && node.text === name.text &&
      (ts.isShorthandPropertyAssignment(node.parent)
        ? checker.getShorthandAssignmentValueSymbol(node.parent) : checker.getSymbolAtLocation(node)) === symbol ||
     !!ts.forEachChild(node, child => isNamed(child) || undefined));
  return isNamed(own.parent.parent.parent);
}

/** The expression, with any parentheses around it */
function parenthesized(node: ts.Expression): ts.Expression {
  while (ts.isParenthesizedExpression(node.parent)) node = node.parent;
  return node;
}

function contains(outer: ts.Node, inner: ts.Node): boolean {
  return ts.isSourceFile(outer) || (outer.pos <= inner.pos && outer.end >= inner.end);
}

/** Is the value an argument of a built-in method that does not keep it? */
function isCallback(
  call: ts.CallExpression, value: ts.Expression, checker: ts.TypeChecker
): boolean {
  if (!call.arguments.includes(value)) return false;
  const declaration = checker.getResolvedSignature(call)?.declaration;
  if (!declaration || !declaration.getSourceFile().isDeclarationFile) return false;
  const owner = declaration.parent;
  return ts.isInterfaceDeclaration(owner) && COLLECTIONS.has(owner.name.text) &&
    ts.isMethodSignature(declaration) && CALLBACK_METHODS.has(declaration.name.getText());
}
