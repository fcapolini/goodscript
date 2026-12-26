/**
 * Object literals that meet
 *
 * `c ? { a: 1 } : { a: 2, b: 'x' }` is of the type `{ a: number } | { a: number; b: string }`, whose b
 * TypeScript lets the program read all the same. Where nothing says what is wanted, such literals are
 * made as one type, `{ a: number; b?: string }`, and so are those of a list and those a function returns.
 *
 * Not those with a field that tells them apart (`kind: 'a' as const`): by it TypeScript finds out which of
 * the types it is, so they stay a union.
 */

import ts from 'typescript';

export type Joined = ts.ObjectLiteralExpression[];

/** The literals each one is made alike with */
export function joinedLiterals(program: ts.Program): Map<ts.Node, Joined> {
  const checker = program.getTypeChecker();
  const joined = new Map<ts.Node, Joined>();

  /** Does nothing say what is wanted here? (the U of `map<U>` is what it will be given) */
  const isFree = (node: ts.Expression, given = literalsOf(node)): boolean => {
    const wanted = isSpread(node) ? undefined : checker.getContextualType(node);
    if (!wanted || wanted.flags & (ts.TypeFlags.TypeParameter | ts.TypeFlags.Any | ts.TypeFlags.Unknown) && !wanted.getConstraint()) return true;
    // (or has been found to be, from these literals)
    const types = wanted.isUnion() ? wanted.types : [wanted];
    return types.every(t => t.flags & (ts.TypeFlags.Null | ts.TypeFlags.Undefined) ||
      !!t.symbol?.declarations?.every(d => given.some(l => l === d)));
  };
  const join = (given: Array<ts.ObjectLiteralExpression | undefined>): void => {
    const literals = given.filter(l => l !== undefined);
    if (literals.length < 2 || literals.length < given.length || literals.some(l => joined.has(l)) || tellsApart(literals)) return;
    if (literals.some(l => l.properties.some(p => p.name && ts.isComputedPropertyName(p.name)))) return;
    literals.forEach(l => joined.set(l, literals));
    // { p: { x: 1 } } and { p: { x: 1, y: 2 } }: what the fields of one name are given meets too
    const fields = new Map<string, ts.Expression[]>();
    for (const property of literals.flatMap(l => [...l.properties])) {
      if (!ts.isPropertyAssignment(property)) continue;
      const name = property.name.getText();
      fields.set(name, [...(fields.get(name) ?? []), property.initializer]);
    }
    for (const values of fields.values()) if (values.length > 1) join(values.flatMap(literalsOf));
  };
  const tellsApart = (literals: Joined): boolean => {
    const isUnit = (type: ts.Type) => !!(type.flags & (ts.TypeFlags.StringLiteral | ts.TypeFlags.NumberLiteral | ts.TypeFlags.BooleanLiteral | ts.TypeFlags.EnumLiteral));
    const [first, ...others] = literals.map(l => checker.getTypeAtLocation(l));
    return first.getProperties().some(p => {
      const held = [p, ...others.map(t => t.getProperty(p.name))].map(q => q && checker.getTypeOfSymbol(q));
      return held.every(t => t && isUnit(t)) && new Set(held).size > 1;
    });
  };

  const visit = (node: ts.Node): void => {
    if (ts.isConditionalExpression(node) || ts.isBinaryExpression(node) && OR.has(node.operatorToken.kind)) {
      if (isFree(node)) join(literalsOf(node));
    } else if (ts.isArrayLiteralExpression(node) && isFree(node)) {
      join(node.elements.flatMap(literalsOf));
    } else if (ts.isFunctionLike(node) && !node.type && 'body' in node && node.body) {
      // (a generator is of what it yields)
      const returned = returnedBy(node.body as ts.ConciseBody, 'asteriskToken' in node && !!node.asteriskToken);
      const given = returned.flatMap(literalsOf);
      if (returned.every(r => isFree(r, given))) join(given);
    }
    ts.forEachChild(node, visit);
  };
  for (const file of program.getSourceFiles()) if (!file.isDeclarationFile) visit(file);
  return joined;
}

/** Is it, or may it be, what `{ ...x }` spreads? (TypeScript takes the whole object to be wanted of it) */
export function isSpread(node: ts.Expression): boolean {
  const parent = node.parent;
  if (ts.isSpreadAssignment(parent)) return true;
  if (ts.isParenthesizedExpression(parent)) return isSpread(parent);
  if (ts.isConditionalExpression(parent)) return parent.condition !== node && isSpread(parent);
  return ts.isBinaryExpression(parent) && isSpread(parent) &&
    (OR.has(parent.operatorToken.kind) || parent.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken && parent.right === node);
}

const OR = new Set([ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken]);

/** The literals an expression comes to be one of: undefined for what is none, and left out for nothing */
function literalsOf(node: ts.Expression): Array<ts.ObjectLiteralExpression | undefined> {
  if (ts.isParenthesizedExpression(node)) return literalsOf(node.expression);
  if (ts.isObjectLiteralExpression(node)) return [node];
  if (ts.isConditionalExpression(node)) return [...literalsOf(node.whenTrue), ...literalsOf(node.whenFalse)];
  if (ts.isBinaryExpression(node) && OR.has(node.operatorToken.kind)) return [...literalsOf(node.left), ...literalsOf(node.right)];
  if (node.kind === ts.SyntaxKind.NullKeyword || ts.isIdentifier(node) && node.text === 'undefined') return [];
  return [undefined];
}

function returnedBy(body: ts.ConciseBody, yielded: boolean): ts.Expression[] {
  if (!ts.isBlock(body)) return [body];
  const found: ts.Expression[] = [];
  const visit = (node: ts.Node): void => {
    const given = !yielded ? ts.isReturnStatement(node) && node.expression : ts.isYieldExpression(node) && !node.asteriskToken && node.expression;
    if (given) found.push(given);
    if (!ts.isFunctionLike(node) && !ts.isClassLike(node)) ts.forEachChild(node, visit);
  };
  visit(body);
  return found;
}
