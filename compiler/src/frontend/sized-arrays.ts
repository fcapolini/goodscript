/**
 * What an array made by its length holds, where the program does not say
 *
 * `const g = Array(n)` is an any[] to TypeScript, which then knows nothing of what is read from it. What
 * the program does with the array says what it holds: what it puts there, and where the array goes. That
 * is written into the text, `Array<number[]>(n)`, before the program is compiled.
 */

import ts from 'typescript';

/** What an array holds, which nothing is among that, and where it is read and written */
type Held = { type: string; nothing?: 'null' | 'undefined'; elements: ts.ElementAccessExpression[] };
type Copy = ts.VariableDeclaration | ts.ParameterDeclaration;
type Edits = Map<string, Array<[number, number, string]>>;

const WRITES = new Set(['push', 'unshift', 'fill']);
const EITHER = new Set([ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.AmpersandAmpersandToken]);
const EITHER_ASSIGNED = new Set([ts.SyntaxKind.QuestionQuestionEqualsToken, ts.SyntaxKind.BarBarEqualsToken, ts.SyntaxKind.AmpersandAmpersandEqualsToken]);
const COMPARISONS = new Set([ts.SyntaxKind.EqualsEqualsToken, ts.SyntaxKind.EqualsEqualsEqualsToken,
  ts.SyntaxKind.ExclamationEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken]);
const LOOSE = ts.TypeFlags.Any | ts.TypeFlags.Unknown | ts.TypeFlags.Never;
const ABSENT = ts.TypeFlags.Null | ts.TypeFlags.Undefined | ts.TypeFlags.Void;

/** `Array(n)` and `new Array(n)` with a number: an array of a length, rather than of the values given */
function isSized(node: ts.Node, checker: ts.TypeChecker): node is ts.CallExpression | ts.NewExpression {
  if (!ts.isCallExpression(node) && !ts.isNewExpression(node)) return false;
  if (!ts.isIdentifier(node.expression) || node.expression.text !== 'Array' || node.arguments?.length !== 1) return false;
  return !ts.isSpreadElement(node.arguments[0]) &&
    !!(checker.getTypeAtLocation(node.arguments[0]).flags & ts.TypeFlags.NumberLike) &&
    !!checker.getSymbolAtLocation(node.expression)?.declarations?.every(d => d.getSourceFile().isDeclarationFile);
}

function outOfParentheses(node: ts.Expression): ts.Expression {
  while (ts.isParenthesizedExpression(node.parent)) node = node.parent;
  return node;
}

function withoutParentheses(node: ts.Expression): ts.Expression {
  while (ts.isParenthesizedExpression(node) || ts.isNonNullExpression(node)) node = node.expression;
  return node;
}

/** The method called on a value, as `push` in xs.push(1) */
function calledOn(node: ts.Expression): { name: string; call: ts.CallExpression } | undefined {
  const access = node.parent;
  return ts.isPropertyAccessExpression(access) && access.expression === node && ts.isCallExpression(access.parent) &&
    access.parent.expression === access ? { name: access.name.text, call: access.parent } : undefined;
}

export function sizedArrayEdits(program: ts.Program): Edits {
  const checker = program.getTypeChecker();
  const edits: Edits = new Map();
  const files = program.getSourceFiles().filter(f => !f.isDeclarationFile);
  const known = new Map<ts.Declaration, Held | undefined>();

  const isLoose = (type: ts.Type): boolean => !!(type.flags & LOOSE) ||
    (checker.isArrayType(type) || checker.isTupleType(type)) && checker.getTypeArguments(type as ts.TypeReference).some(isLoose) ||
    type.isUnion() && type.types.some(isLoose);
  const isNothing = (type: ts.Type): boolean => (type.isUnion() ? type.types : [type]).every(t => t.flags & ABSENT);
  const holds = (type: ts.Type, flag: ts.TypeFlags): boolean => (type.isUnion() ? type.types : [type]).some(t => t.flags & flag);

  /** Where a variable or a field is named, in the file that declares it or in all if it can be seen there */
  const usesOf = (declaration: ts.VariableDeclaration | ts.PropertyDeclaration | ts.ParameterDeclaration): ts.Expression[] => {
    const symbol = checker.getSymbolAtLocation(declaration.name);
    const found: ts.Expression[] = [];
    const visit = (node: ts.Node): void => {
      if (ts.isIdentifier(node) && node !== declaration.name && node.text === symbol!.name) {
        const own = ts.isShorthandPropertyAssignment(node.parent)
          ? checker.getShorthandAssignmentValueSymbol(node.parent) : checker.getSymbolAtLocation(node);
        const meant = own && own.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(own) : own;
        if (meant === symbol) {
          found.push(ts.isPropertyAccessExpression(node.parent) && node.parent.name === node ? node.parent : node);
        }
      }
      ts.forEachChild(node, visit);
    };
    let scope: ts.Node = declaration.parent;
    while (!ts.isFunctionLike(scope) && !ts.isSourceFile(scope)) scope = scope.parent;
    if (symbol) (ts.isPropertyDeclaration(declaration) || ts.isSourceFile(scope) ? files : [scope]).forEach(visit);
    return found;
  };

  /** What is known of the elements of an array, from the places that name it */
  const elementOf = (places: ts.Expression[], node: ts.Node, depth = 0): { type: string; nothing: boolean } | undefined => {
    if (depth > 3) return undefined;
    const written = (type: ts.Type): string => checker.typeToString(type, node, ts.TypeFormatFlags.NoTruncation);
    const wanted: ts.Type[] = [];
    const put: string[] = [];
    const read: ts.Type[] = [];
    const inner: ts.Expression[] = [];
    let nothing = false;
    let hasArrays = false;
    const give = (value: ts.Expression): void => {
      const bare = withoutParentheses(value);
      const made = madeOf(bare);
      if (made) {
        hasArrays = true;
        if (made.filled && !isNothing(checker.getTypeAtLocation(made.filled)) && !isLoose(checker.getTypeAtLocation(made.filled))) {
          put.push(`${bracketed(written(checker.getBaseTypeOfLiteralType(checker.getTypeAtLocation(made.filled))))}[]`);
        }
        return;
      }
      if (ts.isArrayLiteralExpression(bare) && bare.elements.length === 0) return void (hasArrays = true);
      const type = checker.getTypeAtLocation(value);
      if (isLoose(type)) return givePart(bare);
      if (isNothing(type)) return void (nothing = true);
      if (holds(type, ABSENT)) nothing = true;
      put.push(written(checker.getBaseTypeOfLiteralType(checker.getNonNullableType(type))));
    };
    /** n[i] + 1 is any to TypeScript where n[i] is, but what is added says what comes of it */
    const givePart = (value: ts.Expression): void => {
      if (ts.isIdentifier(value)) {
        // const row = Array(3); ... rows[i] = row
        const declaration = checker.getSymbolAtLocation(value)?.valueDeclaration;
        const of = declaration && ts.isVariableDeclaration(declaration) && !declaration.type && declaration.initializer &&
          madeOf(withoutParentheses(declaration.initializer)) ? heldBy(declaration, declaration.initializer) : undefined;
        if (of) put.push(`${bracketed(of.type)}[]`);
        return;
      }
      if (ts.isConditionalExpression(value)) return [value.whenTrue, value.whenFalse].forEach(give);
      if (!ts.isBinaryExpression(value)) return;
      const { kind } = value.operatorToken;
      if (EITHER.has(kind)) return [value.left, value.right].forEach(give);
      if (kind !== ts.SyntaxKind.PlusToken) return;
      const sides = [value.left, value.right].map(side => checker.getTypeAtLocation(side));
      const known = sides.find(t => t.flags & ts.TypeFlags.StringLike) ?? sides.find(t => t.flags & ts.TypeFlags.NumberLike);
      if (known) put.push(written(checker.getBaseTypeOfLiteralType(known)));
      else [value.left, value.right].map(withoutParentheses).forEach(givePart);
    };
    for (const place of places) {
      const use = outOfParentheses(place);
      const { parent } = use;
      if (ts.isElementAccessExpression(parent) && parent.expression === use) {
        const element = outOfParentheses(parent);
        inner.push(element);
        const around = element.parent;
        if (ts.isBinaryExpression(around) && around.left === element && isAssignment(around.operatorToken.kind)) give(around.right);
        else {
          const contextual = checker.getContextualType(element);
          if (contextual && !isLoose(contextual) && !(contextual.flags & ts.TypeFlags.TypeParameter)) read.push(contextual);
        }
        continue;
      }
      const called = calledOn(use);
      if (called) {
        if (WRITES.has(called.name)) {
          for (const value of called.name === 'fill' ? called.call.arguments.slice(0, 1) : called.call.arguments) {
            if (!ts.isSpreadElement(value)) give(value);
          }
        }
        continue;
      }
      // (what the array is made the value of, after it was declared)
      const other = ts.isBinaryExpression(parent) && parent.left === use && parent.operatorToken.kind === ts.SyntaxKind.EqualsToken
        ? checker.getTypeAtLocation(parent.right) : checker.getContextualType(use);
      const element = other && checker.isArrayType(checker.getNonNullableType(other))
        ? checker.getTypeArguments(checker.getNonNullableType(other) as ts.TypeReference)[0] : undefined;
      if (element && !isLoose(element) && !(element.flags & ts.TypeFlags.TypeParameter && !isInScope(element, node))) wanted.push(element);
    }
    if (wanted.length > 0) {
      // (several places may each allow more than another: the one that all of them do)
      const least = wanted.find(t => wanted.every(o => checker.isTypeAssignableTo(t, o)));
      return least && { type: written(least), nothing: holds(least, ABSENT) };
    }
    const each = [...new Set(put)];
    if (each.length === 0 && (hasArrays || inner.some(e => isArrayUsed(e)))) {
      const of = elementOf(inner, node, depth + 1);
      if (of) each.push(`${bracketed(of.type)}[]`);
    }
    if (each.length === 0) {
      const all = [...new Set(read.map(t => checker.getNonNullableType(t)).filter(t => !isNothing(t)).map(written))];
      if (all.length === 1) each.push(all[0]);
    }
    return each.length === 0 ? undefined : { type: each.map(k => each.length > 1 ? bracketed(k) : k).join(' | '), nothing };
  };

  /** Is an element used as an array itself: g[i].push(1) and g[i][j] */
  const isArrayUsed = (element: ts.Expression): boolean =>
    ts.isElementAccessExpression(element.parent) && element.parent.expression === element ||
    WRITES.has(calledOn(element)?.name ?? '');

  /** `Array(n)` or `Array(n).fill(v)`, and what it is filled with */
  const madeOf = (node: ts.Expression): { made: ts.CallExpression | ts.NewExpression; filled?: ts.Expression } | undefined => {
    if (isSized(node, checker)) return node.typeArguments ? undefined : { made: node };
    if (!ts.isCallExpression(node) || !ts.isPropertyAccessExpression(node.expression) || node.expression.name.text !== 'fill') return undefined;
    const owner = withoutParentheses(node.expression.expression);
    return isSized(owner, checker) && !owner.typeArguments ? { made: owner, filled: node.arguments[0] } : undefined;
  };

  /** g.includes(undefined), and g.filter(Boolean) */
  const asksFor = (places: ts.Expression[]): boolean => places.some(place => {
    const called = calledOn(outOfParentheses(place));
    const [given] = called?.call.arguments ?? [];
    return !!called && !!given && !WRITES.has(called.name) && isNothing(checker.getTypeAtLocation(given));
  });

  /** The elements read or written in the places that name an array */
  const elementsIn = (places: ts.Expression[]): ts.ElementAccessExpression[] => places.flatMap(place => {
    const use = outOfParentheses(place);
    return ts.isElementAccessExpression(use.parent) && use.parent.expression === use ? [use.parent] : [];
  });

  /** Does the program ask whether an element is there: g[i] === undefined, g[i] ?? 0, !g[i] */
  const isAsked = (value: ts.Expression): boolean => {
    const element = outOfParentheses(value);
    const { parent } = element;
    if (ts.isBinaryExpression(parent)) {
      const other = withoutParentheses(parent.left === element ? parent.right : parent.left);
      const { kind } = parent.operatorToken;
      if (COMPARISONS.has(kind)) return other.kind === ts.SyntaxKind.NullKeyword || ts.isIdentifier(other) && other.text === 'undefined';
      return parent.left === element && (EITHER.has(kind) || EITHER_ASSIGNED.has(kind));
    }
    return ts.isPrefixUnaryExpression(parent) && parent.operator === ts.SyntaxKind.ExclamationToken ||
      ts.isTypeOfExpression(parent) || (ts.isPropertyAccessExpression(parent) || ts.isElementAccessExpression(parent)) && !!parent.questionDotToken ||
      (ts.isIfStatement(parent) || ts.isWhileStatement(parent)) && parent.expression === element ||
      ts.isConditionalExpression(parent) && parent.condition === element;
  };

  /** What is given each element in turn: x of `for (const x of g)`, of g.map(x => ...) and of `const x = g[i]` */
  const copiesIn = (places: ts.Expression[]): Copy[] => places.flatMap((place): Copy[] => {
    const use = outOfParentheses(place);
    const { parent } = use;
    if (ts.isForOfStatement(parent) && parent.expression === use && ts.isVariableDeclarationList(parent.initializer)) return [...parent.initializer.declarations];
    if (ts.isElementAccessExpression(parent) && parent.expression === use) {
      const copy = copyOf(parent);
      return copy ? [copy] : [];
    }
    const called = calledOn(use);
    const given = called?.call.arguments[0];
    if (!called || !given || !ts.isArrowFunction(given) && !ts.isFunctionExpression(given)) return [];
    const from = called.name.startsWith('reduce') ? 1 : 0;
    return given.parameters.slice(from, from + (called.name === 'sort' ? 2 : 1));
  }).filter(d => ts.isIdentifier(d.name) && !d.type);

  /** The variable that is made of an element */
  const copyOf = (access: ts.ElementAccessExpression): ts.VariableDeclaration | undefined => {
    const element = outOfParentheses(access);
    return ts.isVariableDeclaration(element.parent) && element.parent.initializer === element && ts.isIdentifier(element.parent.name) &&
      !element.parent.type ? element.parent : undefined;
  };

  /** Is an element read where there has to be one? (Nothing says so, as TypeScript took it for an any) */
  const isNeeded = (access: ts.ElementAccessExpression): boolean => {
    const element = outOfParentheses(access);
    const { parent } = element;
    if (isAsked(access) || ts.isNonNullExpression(parent)) return false;
    if (ts.isPropertyAccessExpression(parent) || ts.isElementAccessExpression(parent) && parent.expression === element ||
        ts.isSpreadElement(parent) || ts.isForOfStatement(parent)) return true;
    if (ts.isBinaryExpression(parent)) {
      const { kind } = parent.operatorToken;
      // (`count[k] += 1` reads it as a number anyway)
      if (isAssignment(kind)) {
        if (parent.left === element) return false;
      } else if (!COMPARISONS.has(kind) && !EITHER.has(kind) && kind !== ts.SyntaxKind.CommaToken) return true;
    }
    const copy = copyOf(access);
    if (copy) return !usesOf(copy).some(isAsked);
    const contextual = checker.getContextualType(element);
    return !!contextual && !isLoose(contextual) && !holds(contextual, ABSENT);
  };

  /** What an array held by a variable or field holds, and which nothing if it may hold that */
  const heldBy = (declared: ts.VariableDeclaration | ts.PropertyDeclaration, array: ts.Expression): Held | undefined => {
    const before = known.get(declared);
    if (before || known.has(declared)) return before;
    known.set(declared, undefined);
    const filled = madeOf(withoutParentheses(array))?.filled;
    const filling = filled && checker.getTypeAtLocation(filled);
    if (filling && !isLoose(filling) && !isNothing(filling)) {
      const type = checker.typeToString(checker.getBaseTypeOfLiteralType(filling), declared, ts.TypeFormatFlags.NoTruncation);
      known.set(declared, { type, elements: [] });
      return known.get(declared);
    }
    const places = usesOf(declared);
    const element = elementOf(places, declared);
    if (!element) return undefined;
    const elements = elementsIn(places);
    const nothing = filling && !isLoose(filling) ? filling.flags & ts.TypeFlags.Null ? 'null' : 'undefined'
      : elements.some(isAsked) || element.nothing || copiesIn(places).some(c => usesOf(c).some(isAsked)) || asksFor(places) ? 'undefined' : undefined;
    const says = !nothing || new RegExp(`\\b${nothing}\\b`).test(element.type);
    const held: Held = { type: says ? element.type : `${bracketed(element.type)} | ${nothing}`, nothing, elements };
    known.set(declared, held);
    return held;
  };

  for (const file of files) {
    const say = (made: ts.CallExpression | ts.NewExpression, type: string): boolean => {
      if (/\bany\b|\bnever\b|\bimport\(|\btypeof\b/.test(type)) return false;
      const end = made.expression.getEnd();
      edits.set(file.fileName, [...edits.get(file.fileName) ?? [], [end, end, `<${type}>`]]);
      return true;
    };
    const visit = (node: ts.Node): void => {
      ts.forEachChild(node, visit);
      if (!isSized(node, checker) || node.typeArguments) return;
      // The array, once it is filled
      let array = outOfParentheses(node);
      let filled: ts.Expression | undefined;
      for (let next = calledOn(array); next?.name === 'fill' && next.call.arguments.length > 0; next = calledOn(array)) {
        filled = next.call.arguments[0];
        array = outOfParentheses(next.call);
      }
      const filling = filled && checker.getTypeAtLocation(filled);
      // (what it is filled with says what it holds, unless that is nothing)
      if (filling && !isLoose(filling) && !isNothing(filling)) return;
      const absent = !filling || !isNothing(filling) ? undefined : filling.flags & ts.TypeFlags.Null ? 'null' : 'undefined';

      const contextual = checker.getContextualType(array);
      const place = contextual && checker.getNonNullableType(contextual);
      if (place && checker.isArrayType(place)) {
        const [element] = checker.getTypeArguments(place as ts.TypeReference);
        // (one that cannot hold what it is filled with is left alone, and refused)
        if (absent && !isLoose(element) && holds(element, ABSENT)) say(node, checker.typeToString(element, node, ts.TypeFormatFlags.NoTruncation));
        if (!isLoose(element)) return;
      }

      const declared = ts.isBinaryExpression(array.parent) && array.parent.right === array &&
        array.parent.operatorToken.kind === ts.SyntaxKind.EqualsToken ? declarationOf(array.parent.left)
        : (ts.isVariableDeclaration(array.parent) || ts.isPropertyDeclaration(array.parent)) && array.parent.initializer === array ? array.parent : undefined;
      if (declared) {
        if (declared.type || ts.isVariableDeclaration(declared) && !ts.isIdentifier(declared.name)) return;
        const held = heldBy(declared, array);
        if (!held || !say(node, held.type) || !held.nothing) return;
        for (const access of held.elements.filter(isNeeded)) {
          const inFile = access.getSourceFile();
          edits.set(inFile.fileName, [...edits.get(inFile.fileName) ?? [], [access.getEnd(), access.getEnd(), '!']]);
        }
        return;
      }
      // Array(3).fill(null).map(() => 0) and [...Array(3).keys()]: there is nothing in it
      const { parent } = array;
      if (ts.isPropertyAccessExpression(parent) && parent.expression === array || ts.isSpreadElement(parent) ||
          ts.isForOfStatement(parent) && parent.expression === array ||
          ts.isCallExpression(parent) && parent.arguments[0] === array && parent.expression.getText() === 'Array.from') {
        say(node, `number | ${absent ?? 'undefined'}`);
      }
    };
    visit(file);
  }
  return edits;

  /** let g; g = Array(n) */
  function declarationOf(target: ts.Expression): ts.VariableDeclaration | ts.PropertyDeclaration | undefined {
    const name = ts.isPropertyAccessExpression(target) ? target.name : target;
    const declaration = checker.getSymbolAtLocation(name)?.valueDeclaration;
    return declaration && (ts.isVariableDeclaration(declaration) || ts.isPropertyDeclaration(declaration)) ? declaration : undefined;
  }
}

function isAssignment(kind: ts.SyntaxKind): boolean {
  return kind >= ts.SyntaxKind.FirstAssignment && kind <= ts.SyntaxKind.LastAssignment;
}

/** Can a type parameter be named at a place? */
function isInScope(type: ts.Type, node: ts.Node): boolean {
  const owners = type.symbol?.declarations?.map(d => d.parent) ?? [];
  for (let n: ts.Node | undefined = node; n; n = n.parent) if (owners.includes(n)) return true;
  return false;
}

/** (number | null)[], and not number | null[] */
function bracketed(type: string): string {
  return /^[\w.]+(\[\])*$/.test(type) ? type : `(${type})`;
}
