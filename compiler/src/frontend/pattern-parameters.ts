/**
 * Parameters that are patterns with a default value
 *
 * `function f({ a = 1 }: Options = {}) { ... }` is written as
 * `function f(given: Options = {}) { const { a = 1 } = given; ... }` before the program is compiled. So is a
 * pattern that a record is given to, which is taken apart in the body (see record-patterns.ts).
 */

import ts from 'typescript';
import { recordPatterns } from './record-patterns.js';

type Edit = [number, number, string];

const ASSIGNMENTS = (kind: ts.SyntaxKind): boolean =>
  kind >= ts.SyntaxKind.FirstAssignment && kind <= ts.SyntaxKind.LastAssignment;

function namesOf(pattern: ts.BindingPattern): string[] {
  return pattern.elements.flatMap(e =>
    ts.isOmittedExpression(e) ? [] : ts.isIdentifier(e.name) ? [e.name.text] : namesOf(e.name));
}

/** The a of { a: 1 } and of x.a, which is no variable */
function isPropertyName(name: ts.Identifier): boolean {
  const parent = name.parent;
  return ts.isPropertyAssignment(parent) && parent.name === name || ts.isPropertyAccessExpression(parent) && parent.name === name;
}

/** Whether a name is met anywhere in a node, whatever it means there */
function mentions(node: ts.Node, names: string[], where: (id: ts.Identifier) => boolean = () => true): boolean {
  return ts.isIdentifier(node) && names.includes(node.text) && !isPropertyName(node) && where(node) ||
    !!ts.forEachChild(node, child => mentions(child, names, where) || undefined);
}

function isAssigned(name: ts.Identifier): boolean {
  const parent = name.parent;
  return ts.isBinaryExpression(parent) && parent.left === name && ASSIGNMENTS(parent.operatorToken.kind) ||
    ts.isPostfixUnaryExpression(parent) ||
    ts.isPrefixUnaryExpression(parent) &&
      (parent.operator === ts.SyntaxKind.PlusPlusToken || parent.operator === ts.SyntaxKind.MinusMinusToken);
}

export function patternParameterEdits(program: ts.Program): Map<string, Edit[]> {
  const checker = program.getTypeChecker();
  const edits = new Map<string, Edit[]>();
  for (const file of program.getSourceFiles()) {
    if (file.isDeclarationFile) continue;
    const found: Edit[] = [];

    const rewrite = (owner: ts.FunctionLikeDeclaration): ts.Node[] => {
      const { body } = owner;
      const taken = owner.parameters.filter(p => !ts.isIdentifier(p.name) && !p.dotDotDotToken &&
        (p.initializer || recordPatterns(p.name, checker).length > 0));
      if (!body || taken.length === 0) return [];
      const names = taken.flatMap(p => namesOf(p.name as ts.BindingPattern));
      // (a default value that needs what a pattern before it gives: that is only there in the body)
      if (owner.parameters.some(p => p.initializer && mentions(p.initializer, names))) return [];
      // (and one that super(...) needs, which comes first)
      const first = ts.isConstructorDeclaration(owner) ? owner.body!.statements[0] : undefined;
      const parent = first && ts.isExpressionStatement(first) && ts.isCallExpression(first.expression) &&
        first.expression.expression.kind === ts.SyntaxKind.SuperKeyword ? first : undefined;
      if (parent && mentions(parent, names)) return [];

      let declarations = '';
      for (const p of taken) {
        let given = `given${owner.parameters.indexOf(p)}`;
        while (file.text.includes(given)) given = `_${given}`;
        const isKnown = p.type || (ts.isArrowFunction(owner) || ts.isFunctionExpression(owner)) && checker.getContextualType(owner);
        const type = isKnown ? '' : `: ${checker.typeToString(checker.getTypeAtLocation(p), owner, ts.TypeFormatFlags.NoTruncation)}`;
        const own = namesOf(p.name as ts.BindingPattern);
        declarations += `${mentions(body, own, isAssigned) ? 'let' : 'const'} ${p.name.getText(file)} = ${given}; `;
        found.push([p.name.getStart(file), p.name.getEnd(), given + type]);
      }
      if (ts.isBlock(body)) {
        const start = parent ? parent.getEnd() : body.getStart(file) + 1;
        found.push([start, start, ` ${declarations}`]);
      } else {
        found.push([body.getStart(file), body.getStart(file), `{ ${declarations}return `], [body.getEnd(), body.getEnd(), '; }']);
      }
      return taken.map(p => p.name);
    };

    const moved = new Set<ts.Node>();
    const visit = (node: ts.Node): void => {
      // What is inside a pattern moves with it, and has its turn when the edits are looked for again
      if (moved.has(node)) return;
      if (ts.isFunctionLike(node) && 'body' in node) rewrite(node as ts.FunctionLikeDeclaration).forEach(n => moved.add(n));
      ts.forEachChild(node, visit);
    };
    visit(file);
    if (found.length > 0) edits.set(file.fileName, found);
  }
  return edits;
}
