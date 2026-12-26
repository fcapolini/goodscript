/**
 * What a variable holds, where the program does not say
 *
 * `let x;`, `const xs = []` and `const g = Array(n)` say nothing of it, and TypeScript either works it out
 * place by place or calls it any. What the program does with the variable says it: what it is given, what is
 * put into it and where it goes. That is written into the text, as in `const xs: string[] = []` and
 * `Array<number[]>(n)`, before the program is compiled.
 */

import ts from 'typescript';
import { isTrueByDefault } from './kept-elements.js';

type Nothing = 'null' | 'undefined';
/** What an array holds, whether that may be nothing at first, and where it is read and written */
type Held = { type: string; nothing: boolean; elements: ts.ElementAccessExpression[] };
type Declared = ts.VariableDeclaration | ts.PropertyDeclaration;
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

export function untoldTypeEdits(program: ts.Program): Edits {
  const checker = program.getTypeChecker();
  const edits: Edits = new Map();
  const files = program.getSourceFiles().filter(f => !f.isDeclarationFile);
  const known = new Map<ts.Declaration, Held | undefined>();
  const given = new Map<ts.Declaration, { type: string; nothing: boolean } | undefined>();

  const isLoose = (type: ts.Type): boolean => !!(type.flags & LOOSE) ||
    (checker.isArrayType(type) || checker.isTupleType(type)) && checker.getTypeArguments(type as ts.TypeReference).some(isLoose) ||
    type.isUnion() && type.types.some(isLoose);
  const isNothing = (type: ts.Type): boolean => (type.isUnion() ? type.types : [type]).every(t => t.flags & ABSENT);
  const holds = (type: ts.Type, flag: ts.TypeFlags): boolean => (type.isUnion() ? type.types : [type]).some(t => t.flags & flag);

  /** Where a variable or a field is named, in the file that declares it or in all if it can be seen there */
  const usesOf = (declaration: Declared | ts.ParameterDeclaration): ts.Expression[] => {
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

  const nothingsOf = (type: ts.Type): Nothing[] => [
    ...(holds(type, ts.TypeFlags.Null) ? ['null' as const] : []),
    ...(holds(type, ts.TypeFlags.Undefined | ts.TypeFlags.Void) ? ['undefined' as const] : []),
  ];

  /** The types of the values that are given to one place, as they are written at a node */
  const gather = (node: ts.Node) => {
    const written = (type: ts.Type): string => checker.typeToString(type, node, ts.TypeFormatFlags.NoTruncation);
    const put = new Set<string>();
    const seen: ts.Type[] = [];
    const nothing = new Set<Nothing>();
    // (an array, but nothing says of what)
    let hasArrays = false;
    const putType = (type: ts.Type): void => {
      nothingsOf(type).forEach(n => nothing.add(n));
      if (isNothing(type)) return;
      const held = checker.getBaseTypeOfLiteralType(checker.getNonNullableType(type));
      put.add(written(held));
      seen.push(held);
    };
    /** All of them, but of { tags: string[] } and { tags: never[] }, where [] was written, only the first */
    const all = (): string[] => {
      const isLesser = (type: ts.Type) => /\bnever\b/.test(written(type)) &&
        seen.some(o => o !== type && !/\bnever\b/.test(written(o)) && checker.isTypeAssignableTo(type, o));
      const lesser = new Set(seen.filter(isLesser).map(written));
      return [...put].filter(text => !lesser.has(text));
    };
    const give = (value: ts.Expression): void => {
      const bare = withoutParentheses(value);
      const filled = madeOf(bare)?.filled;
      const filling = filled && checker.getTypeAtLocation(filled);
      if (filling && !isNothing(filling) && !isLoose(filling)) {
        put.add(`${bracketed(written(checker.getBaseTypeOfLiteralType(filling)))}[]`);
        return;
      }
      if (madeOf(bare) || isEmptyArray(bare)) return void (hasArrays = true);
      const type = checker.getTypeAtLocation(value);
      if (isLoose(type)) givePart(bare);
      else putType(type);
    };
    /** What is any to TypeScript may be made of what says more: n[i] + 1 is a number where n[i] is */
    const givePart = (value: ts.Expression): void => {
      if (ts.isIdentifier(value)) {
        // const row = Array(3); ... rows[i] = row
        const declaration = checker.getSymbolAtLocation(value)?.valueDeclaration;
        const of = declaration && ts.isVariableDeclaration(declaration) ? typeOf(declaration) : undefined;
        if (of) put.add(of);
        return;
      }
      if (ts.isConditionalExpression(value)) return [value.whenTrue, value.whenFalse].forEach(give);
      if (!ts.isBinaryExpression(value)) return;
      const { kind } = value.operatorToken;
      if (EITHER.has(kind)) return [value.left, value.right].forEach(give);
      if (kind !== ts.SyntaxKind.PlusToken) return;
      const sides = [value.left, value.right].map(side => checker.getTypeAtLocation(side));
      const plain = sides.find(t => t.flags & ts.TypeFlags.StringLike) ?? sides.find(t => t.flags & ts.TypeFlags.NumberLike);
      if (plain) put.add(written(checker.getBaseTypeOfLiteralType(plain)));
      else [value.left, value.right].map(withoutParentheses).forEach(givePart);
    };
    return { written, put, all, nothing, give, putType, hasArrays: () => hasArrays };
  };

  /** What is known of the elements of an array, from the places that name it */
  const elementOf = (places: ts.Expression[], node: ts.Node, depth = 0): { type: string; nothing: Set<Nothing>; isWanted?: boolean } | undefined => {
    if (depth > 3) return undefined;
    const { written, all: allPut, nothing, give, putType, hasArrays } = gather(node);
    const wanted: ts.Type[] = [];
    const read: ts.Type[] = [];
    const inner: ts.Expression[] = [];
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
            if (!ts.isSpreadElement(value)) {
              give(value);
              continue;
            }
            const list = checker.getTypeAtLocation(value.expression);
            if (checker.isArrayType(list) && !isLoose(list)) putType(checker.getTypeArguments(list as ts.TypeReference)[0]);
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
      return least && { type: written(least), nothing, isWanted: true };
    }
    const each = allPut();
    if (each.length === 0 && (hasArrays() || inner.some(e => isArrayUsed(e)))) {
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
  const copyOf = (access: ts.Expression): ts.VariableDeclaration | undefined => {
    const element = outOfParentheses(access);
    return ts.isVariableDeclaration(element.parent) && element.parent.initializer === element && ts.isIdentifier(element.parent.name) &&
      !element.parent.type ? element.parent : undefined;
  };

  /** Is an element, or a variable, read where there has to be one? (Nothing says so, as TypeScript took it for an any) */
  const isNeeded = (access: ts.Expression): boolean => {
    const element = outOfParentheses(access);
    const { parent } = element;
    if (isAsked(access) || ts.isNonNullExpression(parent)) return false;
    if (ts.isPropertyAccessExpression(parent) || ts.isElementAccessExpression(parent) && parent.expression === element ||
        ts.isSpreadElement(parent)) return true;
    if (ts.isForOfStatement(parent)) return parent.expression === element;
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

  /** What an array that a variable or field is made with holds, and whether that may be nothing at first */
  const heldBy = (declared: Declared, array: ts.Expression): Held | undefined => {
    if (known.has(declared)) return known.get(declared);
    known.set(declared, undefined);
    const filled = madeOf(withoutParentheses(array))?.filled;
    const filling = filled && checker.getTypeAtLocation(filled);
    if (filling && !isLoose(filling) && !isNothing(filling)) {
      const type = checker.typeToString(checker.getBaseTypeOfLiteralType(filling), declared, ts.TypeFormatFlags.NoTruncation);
      known.set(declared, { type, nothing: false, elements: [] });
      return known.get(declared);
    }
    const places = usesOf(declared);
    const element = elementOf(places, declared);
    if (!element) return undefined;
    const elements = elementsIn(places);
    const nothing = new Set(element.nothing);
    if (filling && !isLoose(filling)) nothingsOf(filling).forEach(n => nothing.add(n));
    // (an array that is empty at first holds only what is put there)
    else if (!isEmptyArray(withoutParentheses(array)) && (nothing.size > 0 || elements.some(isAsked) ||
      copiesIn(places).some(c => usesOf(c).some(isAsked)) || asksFor(places))) nothing.add('undefined');
    const held = { type: element.isWanted && isEmptyArray(withoutParentheses(array)) ? element.type : orNothing(element.type, nothing), nothing: nothing.size > 0, elements };
    known.set(declared, held);
    return held;
  };

  /** What `let x;` and `let x = null;` are given later on */
  const givenTo = (declared: ts.VariableDeclaration): { type: string; nothing: boolean } | undefined => {
    if (given.has(declared)) return given.get(declared);
    given.set(declared, undefined);
    const places = usesOf(declared);
    const { put, all, nothing, give, putType, hasArrays } = gather(declared);
    const read: ts.Expression[] = [];
    for (const place of places) {
      const use = outOfParentheses(place);
      const { parent } = use;
      if (ts.isBinaryExpression(parent) && parent.left === use && (parent.operatorToken.kind === ts.SyntaxKind.EqualsToken ||
          EITHER_ASSIGNED.has(parent.operatorToken.kind))) give(parent.right);
      else if (ts.isForOfStatement(parent) && parent.initializer === use) {
        const list = checker.getTypeAtLocation(parent.expression);
        if (!checker.isArrayType(list) || isLoose(list)) return undefined;
        putType(checker.getTypeArguments(list as ts.TypeReference)[0]);
      } else read.push(place);
    }
    if (put.size === 0 && hasArrays()) {
      const element = elementOf(places, declared);
      if (element) put.add(`${bracketed(orNothing(element.type, element.isWanted ? new Set() : element.nothing))}[]`);
    }
    if (put.size === 0) return undefined;
    if (declared.initializer) nothingsOf(checker.getTypeAtLocation(declared.initializer)).forEach(n => nothing.add(n));
    // (TypeScript knows where it is read before it is given anything, but not inside another function)
    else if (read.some(place => {
      const type = checker.getTypeAtLocation(place);
      return isLoose(type) ? isAsked(place) || !isNeeded(place) : holds(type, ts.TypeFlags.Undefined);
    })) nothing.add('undefined');
    const types = all();
    const type = orNothing(types.map(k => types.length > 1 ? bracketed(k) : k).join(' | '), nothing);
    given.set(declared, { type, nothing: nothing.size > 0 });
    return given.get(declared);
  };

  /** Is it a `let` that is given its value later on? */
  const isGivenLater = (node: ts.VariableDeclaration): boolean => {
    if (node.type || !ts.isIdentifier(node.name) || !ts.isVariableDeclarationList(node.parent) ||
        node.parent.flags & ts.NodeFlags.Const || ts.isForOfStatement(node.parent.parent) || ts.isForInStatement(node.parent.parent)) return false;
    return !node.initializer || isNothing(checker.getTypeAtLocation(withoutParentheses(node.initializer))) && isWrittenNothing(withoutParentheses(node.initializer));
  };

  /** The type of a variable that says none, if it is one of those */
  const typeOf = (declared: ts.VariableDeclaration): string | undefined => {
    if (declared.type || !ts.isIdentifier(declared.name)) return undefined;
    if (isGivenLater(declared)) return givenTo(declared)?.type;
    const made = declared.initializer && withoutParentheses(declared.initializer);
    const held = made && (madeOf(made) || isEmptyArray(made)) ? heldBy(declared, made) : undefined;
    return held && `${bracketed(held.type)}[]`;
  };

  const insert = (place: ts.Node, text: string): void => {
    const { fileName } = place.getSourceFile();
    edits.set(fileName, [...edits.get(fileName) ?? [], [place.getEnd(), place.getEnd(), text]]);
  };
  const isTold = (type: string): boolean => !/\bany\b|\bnever\b|\bimport\(|\btypeof\b/.test(type);
  const say = (made: ts.CallExpression | ts.NewExpression, type: string): boolean => {
    if (isTold(type)) insert(made.expression, `<${type}>`);
    return isTold(type);
  };

  /** `let x = xs[i]` that is given others later, and asked whether there was one: a T | undefined, for the T it is */
  const mayRunOut = (node: ts.VariableDeclaration): string | undefined => {
    if (node.type || !node.initializer || !ts.isIdentifier(node.name) || node.parent.flags & ts.NodeFlags.Const) return undefined;
    const read = withoutParentheses(node.initializer);
    if (!ts.isElementAccessExpression(read) || read.questionDotToken || ts.isNonNullExpression(node.initializer) ||
        !checker.isArrayType(checker.getTypeAtLocation(read.expression))) return undefined;
    const type = checker.getTypeAtLocation(node.name);
    if (isLoose(type) || holds(type, ABSENT)) return undefined;
    const places = usesOf(node);
    const isGiven = (place: ts.Expression): boolean => {
      const { parent } = outOfParentheses(place);
      return ts.isBinaryExpression(parent) && parent.left === outOfParentheses(place) && parent.operatorToken.kind === ts.SyntaxKind.EqualsToken;
    };
    // (an instance of a class is null where there is none, which says so by itself)
    return isTrueByDefault(type) && places.some(isGiven) && places.some(isAsked)
      ? orNothing(checker.typeToString(type, node, ts.TypeFormatFlags.NoTruncation), new Set(['undefined'])) : undefined;
  };

  for (const file of files) {
    const visit = (node: ts.Node): void => {
      ts.forEachChild(node, visit);
      const running = ts.isVariableDeclaration(node) ? mayRunOut(node) : undefined;
      if (running && isTold(running)) insert((node as ts.VariableDeclaration).name, `: ${running}`);
      if (ts.isVariableDeclaration(node) && isGivenLater(node)) {
        const later = givenTo(node);
        if (!later || !isTold(later.type)) return;
        insert(node.name, `: ${later.type}`);
        if (later.nothing) {
          usesOf(node).filter(place => isLoose(checker.getTypeAtLocation(place)) && isNeeded(place)).forEach(place => insert(place, '!'));
        }
        return;
      }
      if ((ts.isVariableDeclaration(node) || ts.isPropertyDeclaration(node)) && !node.type && ts.isIdentifier(node.name) &&
          node.initializer && isEmptyArray(withoutParentheses(node.initializer))) {
        const held = heldBy(node, node.initializer);
        if (held && isTold(held.type)) insert(node.name, `: ${bracketed(held.type)}[]`);
        return;
      }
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
        held.elements.filter(isNeeded).forEach(access => insert(access, '!'));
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
  function declarationOf(target: ts.Expression): Declared | undefined {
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

/** `[]` */
function isEmptyArray(node: ts.Expression): boolean {
  return ts.isArrayLiteralExpression(node) && node.elements.length === 0;
}

/** `null` or `undefined`, and not something of that type */
function isWrittenNothing(node: ts.Expression): boolean {
  return node.kind === ts.SyntaxKind.NullKeyword || ts.isIdentifier(node) && node.text === 'undefined';
}

/** The type with the nothings that it does not name yet */
function orNothing(type: string, nothing: ReadonlySet<Nothing>): string {
  const missing = [...nothing].filter(n => !new RegExp(`\\b${n}\\b`).test(type));
  return missing.length === 0 ? type : [bracketed(type), ...missing].join(' | ');
}

/** (number | null)[], and not number | null[] */
function bracketed(type: string): string {
  return /^[\w.]+(\[\])*$/.test(type) ? type : `(${type})`;
}
