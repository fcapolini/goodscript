/**
 * Which nothing a value is where its type allows both null and undefined
 *
 * They are one value to the compiled program, so which of them to write has to be known beforehand. A
 * function declared as `T | null | undefined` may still only ever give null: its return statements say so.
 */

import ts from 'typescript';

type Which = 'null' | 'undefined';

const DEPTH = 8;

export class NothingFinder {
  constructor(
    private readonly checker: ts.TypeChecker,
    private readonly classesBelow: (declared: ts.Declaration) => ts.ClassDeclaration[],
  ) {}

  /** The one that an expression may give, or undefined if it may give either or that cannot be told */
  find(node: ts.Expression): Which | undefined {
    const found = this.nothings(node, new Set());
    return found?.size === 1 ? [...found][0] : undefined;
  }

  /** All that it may give, or undefined if that cannot be told */
  private nothings(node: ts.Expression, inside: Set<ts.Node>): Set<Which> | undefined {
    while (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isSatisfiesExpression(node)) node = node.expression;
    const type = this.checker.getTypeAtLocation(node);
    if (type.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) return undefined;
    const has = (flag: ts.TypeFlags) => (type.isUnion() ? type.types : [type]).some(t => t.flags & flag);
    const said = new Set<Which>();
    if (has(ts.TypeFlags.Null)) said.add('null');
    if (has(ts.TypeFlags.Undefined | ts.TypeFlags.Void)) said.add('undefined');
    // (its type says it all, unless that allows both)
    if (said.size < 2) return said;

    if (ts.isConditionalExpression(node)) return this.all([node.whenTrue, node.whenFalse], inside);
    // (what is on the left of ?? is not nothing where it is what comes out)
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken) return this.nothings(node.right, inside);
    if (ts.isAwaitExpression(node)) {
      const awaited = withoutParentheses(node.expression);
      return ts.isCallExpression(awaited) ? this.returned(awaited, true, inside) : undefined;
    }
    if (ts.isCallExpression(node)) return this.returned(node, false, inside);
    if (ts.isIdentifier(node)) {
      const declaration = this.checker.getSymbolAtLocation(node)?.valueDeclaration;
      return declaration && ts.isVariableDeclaration(declaration) && declaration.initializer && ts.isIdentifier(declaration.name) &&
        ts.getCombinedNodeFlags(declaration) & ts.NodeFlags.Const ? this.nothings(declaration.initializer, inside) : undefined;
    }
    return undefined;
  }

  private all(nodes: ts.Expression[], inside: Set<ts.Node>): Set<Which> | undefined {
    const found = new Set<Which>();
    for (const node of nodes) {
      const each = this.nothings(node, inside);
      if (!each) return undefined;
      each.forEach(w => found.add(w));
    }
    return found;
  }

  /** What the functions that a call may reach return */
  private returned(call: ts.CallExpression, awaited: boolean, inside: Set<ts.Node>): Set<Which> | undefined {
    // (o?.f() is undefined where there is no o)
    if (ts.isOptionalChain(call)) return undefined;
    const declaration = this.checker.getResolvedSignature(call)?.declaration;
    const found = new Set<Which>();
    const bodies = declaration && this.bodiesOf(declaration);
    if (!bodies) return undefined;
    for (const body of bodies) {
      const isAsync = !!(ts.getCombinedModifierFlags(body as unknown as ts.Declaration) & ts.ModifierFlags.Async);
      if (isAsync !== awaited || (body as ts.FunctionDeclaration).asteriskToken || inside.size > DEPTH) return undefined;
      // (what a function that calls itself gives is what its other returns do)
      if (inside.has(body)) continue;
      const each = this.givenBy(body, new Set(inside).add(body));
      if (!each) return undefined;
      each.forEach(w => found.add(w));
    }
    return found;
  }

  private bodiesOf(declaration: ts.Node): ts.FunctionLikeDeclaration[] | undefined {
    if (ts.isMethodDeclaration(declaration) && ts.isClassDeclaration(declaration.parent)) {
      const name = declaration.name.getText();
      const others = this.classesBelow(declaration.parent).flatMap(c => c.members).filter(m => m.name?.getText() === name);
      const all = [declaration, ...others];
      return all.every((m): m is ts.MethodDeclaration => ts.isMethodDeclaration(m) && !!m.body) ? all : undefined;
    }
    if (ts.isMethodSignature(declaration) && ts.isInterfaceDeclaration(declaration.parent)) {
      // (where no class implements it, or one of them inherits it or has a function there, that is not looked into)
      const name = declaration.name.getText();
      const classes = this.classesBelow(declaration.parent);
      const all = classes.map(c => c.members.find(m => m.name?.getText() === name));
      return all.length > 0 && all.every((m): m is ts.MethodDeclaration => !!m && ts.isMethodDeclaration(m) && !!m.body) ? all : undefined;
    }
    if (ts.isFunctionDeclaration(declaration)) return declaration.body ? [declaration] : undefined;
    // (a variable or a field may be given another function, but a constant is not)
    const isConstant = (ts.isArrowFunction(declaration) || ts.isFunctionExpression(declaration)) &&
      ts.isVariableDeclaration(declaration.parent) && !!(ts.getCombinedNodeFlags(declaration.parent) & ts.NodeFlags.Const);
    return isConstant ? [declaration as ts.ArrowFunction] : undefined;
  }

  private givenBy(body: ts.FunctionLikeDeclaration, inside: Set<ts.Node>): Set<Which> | undefined {
    if (!ts.isBlock(body.body!)) return this.nothings(body.body as ts.Expression, inside);
    const values: ts.Expression[] = [];
    let isBare = !ends(body.body);
    const visit = (node: ts.Node): void => {
      if (ts.isFunctionLike(node) || ts.isClassLike(node)) return;
      if (ts.isReturnStatement(node)) {
        if (node.expression) values.push(node.expression);
        else isBare = true;
      }
      ts.forEachChild(node, visit);
    };
    ts.forEachChild(body.body, visit);
    const found = this.all(values, inside);
    if (isBare) found?.add('undefined');
    return found;
  }
}

function withoutParentheses(node: ts.Expression): ts.Expression {
  while (ts.isParenthesizedExpression(node)) node = node.expression;
  return node;
}

/** Does a statement never go on to what comes after it? (If that is not plain, it is taken to) */
function ends(node: ts.Statement | undefined): boolean {
  if (!node) return false;
  if (ts.isReturnStatement(node) || ts.isThrowStatement(node)) return true;
  if (ts.isBlock(node)) return node.statements.some(ends);
  if (ts.isIfStatement(node)) return ends(node.thenStatement) && ends(node.elseStatement);
  if (ts.isTryStatement(node)) {
    return !!node.finallyBlock && ends(node.finallyBlock) || ends(node.tryBlock) && (!node.catchClause || ends(node.catchClause.block));
  }
  if (ts.isSwitchStatement(node)) {
    const { clauses } = node.caseBlock;
    const breaks = (n: ts.Node): boolean => ts.isBreakStatement(n) || !ts.isFunctionLike(n) && !!ts.forEachChild(n, breaks);
    return clauses.some(ts.isDefaultClause) && !clauses.some(breaks) && clauses[clauses.length - 1].statements.some(ends);
  }
  return false;
}
