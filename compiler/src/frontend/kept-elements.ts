/**
 * An element that is not there reads as the default of its type, so a variable
 * given one cannot tell afterwards whether there was one. Where the program asks,
 * the answer is taken down next to the variable, in the text:
 *
 *   const x = xs[9];    const x = xs[9]; const gs_had_x_6 = xs[9] !== undefined;
 *   x === undefined     !gs_had_x_6
 *   x ?? y ?? d         (gs_had_x_6 ? x : (gs_had_y_9 ? y : d))
 *   `${x}`              `${(gs_had_x_6 ? x : undefined)}`  (and console.log(x), String(x), 'a' + x)
 *
 * A variable declared as one that may be absent is given undefined to begin with:
 *
 *   let n: number | undefined = (xs[9] !== undefined ? xs[9] : undefined);
 *
 * A variable that is given another value later is left alone, and lowering refuses
 * the question.
 */

import ts from 'typescript';
import { isAssigned } from './closures.js';
import { recordValue } from './rename-locals.js';

type Edit = [number, number, string];

/** The edits for the variables of each file whose element is asked after: file name -> [start, end, text] */
export function keptElementEdits(program: ts.Program): Map<string, Edit[]> {
  const checker = program.getTypeChecker();
  const edits = new Map<string, Edit[]>();
  for (const file of program.getSourceFiles()) {
    if (file.isDeclarationFile) continue;
    const found = editsOf(file, checker);
    if (found.length > 0) edits.set(file.fileName, found);
  }
  return edits;
}

function skipped(node: ts.Expression): ts.Expression {
  while (ts.isParenthesizedExpression(node)) node = node.expression;
  return node;
}

/** `x === undefined` and the like: the name asked about */
function absenceTest(node: ts.BinaryExpression): ts.Identifier | undefined {
  const kind = node.operatorToken.kind;
  if (kind !== ts.SyntaxKind.EqualsEqualsEqualsToken && kind !== ts.SyntaxKind.ExclamationEqualsEqualsToken) return undefined;
  const isAbsent = (n: ts.Expression) => n.kind === ts.SyntaxKind.NullKeyword ||
    ts.isIdentifier(n) && n.text === 'undefined';
  const asked = isAbsent(node.right) ? node.left : isAbsent(node.left) ? node.right : undefined;
  const name = asked && skipped(asked);
  return name && ts.isIdentifier(name) ? name : undefined;
}

/** Is an expression only asked whether it is true: `if (x)`, `!x`, `while (x && y)`? */
export function isCondition(node: ts.Node): boolean {
  while (ts.isParenthesizedExpression(node.parent)) node = node.parent;
  const { parent } = node;
  if (ts.isPrefixUnaryExpression(parent)) return parent.operator === ts.SyntaxKind.ExclamationToken;
  if (ts.isIfStatement(parent) || ts.isWhileStatement(parent) || ts.isDoStatement(parent)) return parent.expression === node;
  if (ts.isForStatement(parent) || ts.isConditionalExpression(parent)) return parent.condition === node;
  return ts.isBinaryExpression(parent) && isCondition(parent) &&
    [ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.BarBarToken].includes(parent.operatorToken.kind);
}

/**
 * Is what an element of the type reads as, where there is none, taken for one that is there? An empty string and 0
 * are not true, and an instance of a class is null, but a pair, an array or a plain object is
 */
export function isTrueByDefault(type: ts.Type): boolean {
  if (type.isUnion()) return type.types.some(isTrueByDefault);
  if (type.flags & (ts.TypeFlags.TypeParameter | ts.TypeFlags.NonPrimitive)) return true;
  return !!(type.flags & ts.TypeFlags.Object) && !type.isClass() && !(type.symbol?.flags & ts.SymbolFlags.Class);
}

function isStringRaw(called: ts.Expression): boolean {
  return ts.isPropertyAccessExpression(called) && ts.isIdentifier(called.expression) &&
    called.expression.text === 'String' && called.name.text === 'raw';
}

/**
 * Is what the expression gives turned into text, where one that is not there reads as
 * "undefined"? console.log() prints it as it is; a template, String() and + make a string.
 */
export function shownAs(node: ts.Expression, checker: ts.TypeChecker): 'printed' | 'string' | undefined {
  while (ts.isParenthesizedExpression(node.parent)) node = node.parent;
  const parent = node.parent;
  if (ts.isCallExpression(parent) && parent.arguments.includes(node)) {
    const called = parent.expression;
    if (isStringRaw(called)) return node === parent.arguments[0] ? undefined : 'string';
    if (ts.isPropertyAccessExpression(called) && ts.isIdentifier(called.expression) &&
        called.expression.text === 'console') return 'printed';
    return ts.isIdentifier(called) && called.text === 'String' &&
      checker.getSymbolAtLocation(called)?.declarations?.every(d => d.getSourceFile().isDeclarationFile)
      ? 'string' : undefined;
  }
  if (ts.isTemplateSpan(parent)) {
    const template = parent.parent.parent;
    return ts.isTaggedTemplateExpression(template) && !isStringRaw(template.tag) ? undefined : 'string';
  }
  if (!ts.isBinaryExpression(parent)) return undefined;
  const operator = parent.operatorToken.kind;
  const joins = operator === ts.SyntaxKind.PlusToken ||
    operator === ts.SyntaxKind.PlusEqualsToken && parent.right === node;
  const isString = (side: ts.Expression) =>
    !!(checker.getNonNullableType(checker.getTypeAtLocation(side)).flags & ts.TypeFlags.StringLike);
  return joins && (isString(parent.left) || isString(parent.right)) ? 'string' : undefined;
}

function isCoalesce(node: ts.Node): node is ts.BinaryExpression {
  return ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken;
}

/** Does evaluating it a second time give the same, and change nothing? */
function isRepeatable(node: ts.Node): boolean {
  if (ts.isCallExpression(node) || ts.isNewExpression(node) || ts.isAwaitExpression(node) ||
      ts.isYieldExpression(node) || ts.isPostfixUnaryExpression(node) ||
      ts.isArrayLiteralExpression(node) || ts.isObjectLiteralExpression(node) ||
      ts.isPrefixUnaryExpression(node) && (node.operator === ts.SyntaxKind.PlusPlusToken ||
        node.operator === ts.SyntaxKind.MinusMinusToken) ||
      ts.isBinaryExpression(node) && node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
        node.operatorToken.kind <= ts.SyntaxKind.LastAssignment) return false;
  return !ts.forEachChild(node, child => !isRepeatable(child) || undefined);
}

function editsOf(file: ts.SourceFile, checker: ts.TypeChecker): Edit[] {
  const asked = new Set<ts.Declaration>();
  const assigned = new Set<ts.Declaration>();
  const tests: Array<[ts.Identifier, ts.BinaryExpression]> = [];
  const chains: ts.BinaryExpression[] = [];
  const printed: ts.Identifier[] = [];
  const conditions: ts.Identifier[] = [];
  const declarationOf = (name: ts.Identifier) => checker.getSymbolAtLocation(name)?.valueDeclaration;
  const ask = (name: ts.Identifier) => {
    const declaration = declarationOf(name);
    if (declaration) asked.add(declaration);
  };

  const visit = (node: ts.Node): void => {
    if (ts.isIdentifier(node) && shownAs(node, checker)) {
      ask(node);
      printed.push(node);
    }
    // (x && f(x) as a value comes to x where it is not true)
    const isLeft = ts.isIdentifier(node) && ts.isBinaryExpression(node.parent) && node.parent.left === node && !isCondition(node) &&
      [ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.BarBarToken].includes(node.parent.operatorToken.kind);
    if (ts.isIdentifier(node) && (isLeft || isCondition(node)) && isTrueByDefault(checker.getTypeAtLocation(node))) {
      ask(node);
      (isLeft ? printed : conditions).push(node);
    }
    if (ts.isBinaryExpression(node)) {
      const tested = absenceTest(node);
      if (tested) {
        ask(tested);
        tests.push([tested, node]);
      }
      if (isCoalesce(node)) {
        const left = skipped(node.left);
        if (ts.isIdentifier(left)) ask(left);
        // (a ?? b ?? d is taken as a whole, from the last ?? of it: b is asked about too)
        const inner = isCoalesce(node.parent) && node.parent.left === node;
        const right = skipped(node.right);
        if (inner && ts.isIdentifier(right)) ask(right);
        if (!inner) chains.push(node);
      }
    }
    if (ts.isIdentifier(node)) {
      // (also as part of what is taken apart into: [x, y] = [y, x])
      let target: ts.Node = node;
      while (ts.isArrayLiteralExpression(target.parent) || ts.isObjectLiteralExpression(target.parent) ||
             ts.isShorthandPropertyAssignment(target.parent) || ts.isPropertyAssignment(target.parent) ||
             ts.isSpreadElement(target.parent)) target = target.parent;
      const destructured = target !== node && ts.isBinaryExpression(target.parent) &&
        target.parent.left === target && target.parent.operatorToken.kind === ts.SyntaxKind.EqualsToken;
      const declaration = (destructured || isAssigned(node)) && declarationOf(node);
      if (declaration) assigned.add(declaration);
    }
    ts.forEachChild(node, visit);
  };
  visit(file);

  const edits: Edit[] = [];
  /** The variable that says whether there was an element for the declared one */
  const hads = new Map<ts.Declaration, string>();

  /** May what is read from here not be there, though its type does not say so? */
  const holdsElements = (object: ts.Expression): boolean => {
    const holds = (type: ts.Type): boolean => type.isUnion() ? type.types.every(holds) :
      checker.isArrayType(type) || type.symbol?.name === 'ArrayLike' ||
      !!(type.flags & ts.TypeFlags.StringLike) || !!recordValue(type);
    return holds(checker.getNonNullableType(checker.getTypeAtLocation(object)));
  };

  const saysAbsent = (name: ts.Node): boolean => {
    const type = checker.getTypeAtLocation(name);
    return (type.isUnion() ? type.types : [type]).some(t => t.flags &
      (ts.TypeFlags.Null | ts.TypeFlags.Undefined | ts.TypeFlags.Any | ts.TypeFlags.Unknown));
  };

  const statements = (node: ts.Node): void => {
    ts.forEachChild(node, statements);
    if (!ts.isVariableStatement(node)) return;
    const list = node.declarationList.declarations;
    const notes: string[] = [];
    const before: string[] = [];

    /** The text to read again; what cannot be is kept in a variable of its own, ahead */
    const again = (part: ts.Expression, label: string, inPlace = true): string | undefined => {
      const text = part.getText(file);
      if (isRepeatable(part)) return text;
      // (ahead of the statement is too early for what follows another declaration)
      if (list.length > 1) return undefined;
      const name = `gs_${label}_${part.getStart(file)}`;
      before.push(`const ${name} = ${text}; `);
      if (inPlace) edits.push([part.getStart(file), part.getEnd(), name]);
      return name;
    };

    const note = (declaration: ts.Declaration, name: ts.Identifier, read: () => string | undefined) => {
      if (!asked.has(declaration) || assigned.has(declaration) || saysAbsent(name)) return;
      const element = read();
      if (element === undefined) return;
      const had = `gs_had_${name.text}_${name.getStart(file)}`;
      hads.set(declaration, had);
      notes.push(`const ${had} = ${element} !== undefined;`);
    };

    for (const declaration of list) {
      if (!declaration.initializer) continue;
      const initializer = skipped(declaration.initializer);
      if (ts.isIdentifier(declaration.name) && declaration.type && saysAbsent(declaration.name)) {
        if (!ts.isElementAccessExpression(initializer) || initializer.questionDotToken ||
            !holdsElements(initializer.expression) || saysAbsent(initializer)) continue;
        const object = again(initializer.expression, 'from', false);
        const index = object === undefined ? undefined : again(initializer.argumentExpression, 'at', false);
        if (index === undefined) continue;
        const read = `${object}[${index}]`;
        edits.push([initializer.getStart(file), initializer.getEnd(), `(${read} !== undefined ? ${read} : undefined)`]);
      } else if (ts.isIdentifier(declaration.name)) {
        if (!ts.isElementAccessExpression(initializer) || initializer.questionDotToken ||
            !holdsElements(initializer.expression)) continue;
        note(declaration, declaration.name, () => {
          const object = again(initializer.expression, 'from');
          const index = object === undefined ? undefined : again(initializer.argumentExpression, 'at');
          return index === undefined ? undefined : `${object}[${index}]`;
        });
      } else if (ts.isArrayBindingPattern(declaration.name) && holdsElements(initializer)) {
        let object: string | undefined;
        declaration.name.elements.forEach((element, i) => {
          if (!ts.isBindingElement(element) || !ts.isIdentifier(element.name) ||
              element.initializer || element.dotDotDotToken) return;
          note(element, element.name, () => {
            object ??= again(declaration.initializer!, 'from');
            return object === undefined ? undefined : `${object}[${i}]`;
          });
        });
      }
    }

    if (before.length > 0) edits.push([node.getStart(file), node.getStart(file), before.join('')]);
    if (notes.length > 0) {
      const ended = node.getText(file).endsWith(';');
      edits.push([node.getEnd(), node.getEnd(), `${ended ? ' ' : '; '}${notes.join(' ')}`]);
    }
  };
  statements(file);

  const hadOf = (name: ts.Identifier) => {
    const declaration = declarationOf(name);
    return declaration && hads.get(declaration);
  };

  for (const [name, test] of tests) {
    const had = hadOf(name);
    if (!had) continue;
    const unequal = test.operatorToken.kind === ts.SyntaxKind.ExclamationEqualsEqualsToken;
    edits.push([test.getStart(file), test.getEnd(), unequal ? had : `!${had}`]);
  }

  for (const name of conditions) {
    const had = hadOf(name);
    if (had) edits.push([name.getStart(file), name.getEnd(), `(${had} && ${name.text})`]);
  }

  for (const name of printed) {
    const had = hadOf(name);
    if (had) edits.push([name.getStart(file), name.getEnd(), `(${had} ? ${name.text} : undefined)`]);
  }

  for (const chain of chains) {
    // (in (a ?? b) ?? d, what is in parentheses cannot say that b was missing: left to be refused)
    let outer: ts.Node = chain;
    while (ts.isParenthesizedExpression(outer.parent)) outer = outer.parent;
    if (outer !== chain && isCoalesce(outer.parent) && outer.parent.left === outer) continue;
    const operands: ts.Expression[] = [chain.right];
    let rest: ts.Expression = chain;
    while (isCoalesce(rest)) {
      rest = rest.left;
      operands.unshift(isCoalesce(rest) ? rest.right : rest);
    }
    operands.slice(0, -1).forEach((operand, i) => {
      const name = skipped(operand);
      const had = ts.isIdentifier(name) && hadOf(name);
      if (!had) return;
      edits.push([operand.getStart(file), operands[i + 1].getStart(file), `(${had} ? ${(name as ts.Identifier).text} : `]);
      edits.push([chain.getEnd(), chain.getEnd(), ')']);
    });
  }
  return edits;
}
