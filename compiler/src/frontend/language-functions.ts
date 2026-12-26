/**
 * Functions of the language given as values
 *
 * `xs.map(Number)`, `xs.map(Math.floor)` and `p.catch(console.error)` are written as `xs.map((given0) =>
 * Number(given0))` before the program is compiled, as what they are in C++ is no single function.
 */

import ts from 'typescript';

type Edit = [number, number, string];

const OWNERS = new Set(['Number', 'String', 'Boolean', 'BigInt', 'Math', 'Array', 'JSON', 'console', 'Object']);
const FUNCTIONS = new Set(['Number', 'String', 'Boolean', 'BigInt', 'parseInt', 'parseFloat', 'isNaN', 'isFinite']);

export function languageFunctionEdits(program: ts.Program): Map<string, Edit[]> {
  const checker = program.getTypeChecker();
  const edits = new Map<string, Edit[]>();

  /** Is it Number, or Math.floor, and the language's own? */
  const isOfLanguage = (node: ts.Expression): boolean => {
    const name = ts.isPropertyAccessExpression(node) ? node.expression : node;
    if (!ts.isIdentifier(name) || !(name === node ? FUNCTIONS : OWNERS).has(name.text)) return false;
    return !!checker.getSymbolAtLocation(name)?.declarations?.every(d => d.getSourceFile().isDeclarationFile);
  };

  /** A function that hands what it is given on, as many as both it and the place it is wanted in take */
  const calling = (node: ts.Expression, file: ts.SourceFile): string | undefined => {
    let place = node;
    while (ts.isParenthesizedExpression(place.parent)) place = place.parent;
    const { parent } = place;
    const isValue = ts.isCallExpression(parent) && parent.arguments.includes(place) || ts.isNewExpression(parent) && !!parent.arguments?.includes(place) ||
      ts.isVariableDeclaration(parent) || ts.isPropertyAssignment(parent) && parent.initializer === place || ts.isReturnStatement(parent) ||
      ts.isArrayLiteralExpression(parent) || ts.isConditionalExpression(parent) && parent.condition !== place || ts.isArrowFunction(parent) && parent.body === place;
    if (!isValue) return undefined;
    // (xs.filter(Boolean) is known as it is)
    if (node.getText(file) === 'Boolean' && ts.isCallExpression(parent) && ts.isPropertyAccessExpression(parent.expression) &&
        parent.expression.name.text === 'filter') return undefined;
    const context = checker.getContextualType(place);
    const [wanted] = context ? checker.getNonNullableType(context).getCallSignatures() : [];
    const own = checker.getTypeAtLocation(node).getCallSignatures();
    if (!wanted || own.length === 0) return undefined;
    const isRest = (p: ts.Symbol | undefined) => !!p?.valueDeclaration && ts.isParameter(p.valueDeclaration) && !!p.valueDeclaration.dotDotDotToken;
    if (isRest(wanted.parameters.at(-1))) return undefined;
    // (of the index and the array that map gives JSON.stringify too, it makes nothing)
    const most = node.getText(file) === 'JSON.stringify' ? 1 : own.some(s => isRest(s.parameters.at(-1))) ? Infinity : Math.max(...own.map(s => s.parameters.length));
    const given = wanted.parameters.slice(0, most).map((_, i) => `given${i}`).join(', ');
    return `(${given}) => ${node.getText(file)}(${given})`;
  };

  for (const file of program.getSourceFiles()) {
    if (file.isDeclarationFile) continue;
    const found: Edit[] = [];
    const visit = (node: ts.Node): void => {
      const text = (ts.isIdentifier(node) || ts.isPropertyAccessExpression(node)) && isOfLanguage(node) ? calling(node, file) : undefined;
      if (text) return void found.push([node.getStart(file), node.getEnd(), text]);
      ts.forEachChild(node, visit);
    };
    visit(file);
    if (found.length > 0) edits.set(file.fileName, found);
  }
  return edits;
}
