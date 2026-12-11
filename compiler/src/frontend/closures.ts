/**
 * Which closures stay local, so that they can capture by reference
 *
 * A closure stays local when nothing can hold on to it after the code that
 * created it has moved on: it is handed straight to a built-in method that
 * calls it before returning, or it is only ever called. When in doubt, it
 * counts as escaping.
 */

import ts from 'typescript';

export type Closure = ts.ArrowFunction | ts.FunctionDeclaration;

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
    // A function that calls itself is as local as its other uses
    if (checking.has(fn)) return true;
    checking.add(fn);
    const result = ts.isArrowFunction(fn) ? isLocalArrow(fn) : onlyCalled(fn);
    checking.delete(fn);
    return result;
  };

  const isLocalArrow = (arrow: ts.ArrowFunction): boolean => {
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
        if (ts.isArrowFunction(node) || ts.isFunctionDeclaration(node)) {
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

/** Does the arrow refer to the `this` of the code around it? */
export function usesThis(arrow: ts.ArrowFunction): boolean {
  const visit = (node: ts.Node): boolean => {
    if (node.kind === ts.SyntaxKind.ThisKeyword) return true;
    // These have a `this` of their own
    if (ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node) ||
        ts.isClassLike(node)) return false;
    return !!ts.forEachChild(node, child => visit(child) || undefined);
  };
  return visit(arrow.body);
}

/** Does a function's body refer to the function itself? */
export function isRecursive(fn: ts.FunctionDeclaration, checker: ts.TypeChecker): boolean {
  const symbol = fn.name && checker.getSymbolAtLocation(fn.name);
  const visit = (node: ts.Node): boolean =>
    (ts.isIdentifier(node) && checker.getSymbolAtLocation(node) === symbol) ||
    !!ts.forEachChild(node, child => visit(child) || undefined);
  return !!symbol && !!fn.body && visit(fn.body);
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
