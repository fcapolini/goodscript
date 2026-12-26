/**
 * A test file of someone else's as a program that prints what it tests, and code written the
 * way GoodScript takes it. Node runs the same converted text, so the two can be compared.
 */

import ts from 'typescript';

/** describe, it and expect of a jest or vitest file written out: what is expected of is printed */
export function testsWrittenOut(text: string): string {
  const sf = ts.createSourceFile('t.ts', text, ts.ScriptTarget.ES2022, true);
  const calleeName = (c: ts.CallExpression): string => c.expression.getText(sf).replace(/\s+/g, '').replace(/^\(?(it|test|describe)(\.only|\.concurrent)?/, '$1');
  const bodyOf = (fn: ts.Node | undefined, hooks: string[]): string => {
    if (!fn) return '';
    if (!ts.isArrowFunction(fn) && !ts.isFunctionExpression(fn)) return `(${fn.getText(sf)})();`;
    if (!ts.isBlock(fn.body)) return (ts.isCallExpression(fn.body) ? test(fn.body, hooks) : undefined) ?? emit(fn.body, hooks).replace(/^;/, '') + ';';
    return statements(fn.body.statements, hooks);
  };
  const statements = (list: ts.NodeArray<ts.Statement>, outer: string[]): string => {
    const hooks = [...outer];
    for (const s of list) {
      if (ts.isExpressionStatement(s) && ts.isCallExpression(s.expression) && ['beforeEach', 'beforeAll'].includes(calleeName(s.expression))) hooks.push(bodyOf(s.expression.arguments[0], []));
    }
    return list.map(s => {
      if (ts.isImportDeclaration(s) && /^['"](vitest|@jest\/globals|mocha|chai)['"]$/.test(s.moduleSpecifier.getText(sf))) return '';
      if (ts.isExpressionStatement(s) && ts.isCallExpression(s.expression) && ['beforeEach', 'beforeAll', 'afterEach', 'afterAll'].includes(calleeName(s.expression))) return '';
      return emit(s, hooks);
    }).join('\n');
  };
  /** the text of a node with the test calls in it written out */
  const emit = (node: ts.Node, hooks: string[]): string => {
    const edits: Array<[number, number, string]> = [];
    const visit = (n: ts.Node): void => {
      const call = ts.isExpressionStatement(n) ? (ts.isAwaitExpression(n.expression) ? n.expression.expression : n.expression) : n;
      if (ts.isCallExpression(call)) {
        const done = test(call, hooks);
        if (done !== undefined) { edits.push([n.getStart(sf), n.getEnd(), done]); return; }
      }
      ts.forEachChild(n, visit);
    };
    const own = ts.isCallExpression(node) ? test(node, hooks) : undefined;
    if (own !== undefined) return own;
    visit(node);
    let out = node.getText(sf); const base = node.getStart(sf);
    for (const [a, b, t] of edits.sort((x, y) => y[0] - x[0])) out = out.slice(0, a - base) + t + out.slice(b - base);
    return out;
  };
  const test = (call: ts.CallExpression, hooks: string[]): string | undefined => {
    const name = calleeName(call);
    if (['it', 'test', 'describe'].includes(name)) {
      const isTest = name !== 'describe';
      return `{ console.log(${call.arguments[0].getText(sf)});\n${isTest ? hooks.join('\n') : ''}\n{ ${bodyOf(call.arguments[1], isTest ? [] : hooks)}\n} }`;
    }
    if (/^(it|test|describe)\.each/.test(name) && ts.isCallExpression(call.expression) && call.expression.arguments.length === 1) {
      const fn = call.arguments[1] as ts.ArrowFunction;
      const table = call.expression.arguments[0];
      const isTest = !name.startsWith('describe');
      const body = () => (isTest ? hooks.join('\n') : '') + '\n' + bodyOf(fn, isTest ? [] : hooks);
      if (ts.isArrayLiteralExpression(table)) {
        return table.elements.map(row => {
          const given = ts.isArrayLiteralExpression(row) ? row.elements.map(e => e.getText(sf)) : [row.getText(sf)];
          return `{ ${fn.parameters.map((p, i) => `const ${p.getText(sf)} = ${given[i] ?? 'undefined'};`).join(' ')}\n${body()}\n}`;
        }).join('\n');
      }
      const [only] = fn.parameters;
      const ps = fn.parameters.map(p => p.name.getText(sf));
      const whole = fn.parameters.length === 1 && (only.dotDotDotToken || ts.isObjectBindingPattern(only.name) || ts.isIdentifier(table));
      return `for (const ${whole ? ps[0] : `[${ps.join(', ')}]`} of ${table.getText(sf)}) {\n${body()}\n}`;
    }
    if (name === 'expect' && call.arguments.length === 1 && !ts.isPropertyAccessExpression(call.parent)) return `console.log(${call.arguments[0].getText(sf)});`;
    if (!ts.isPropertyAccessExpression(call.expression)) return undefined;
    let on: ts.Expression = call.expression.expression;
    let resolves = '';
    while (ts.isPropertyAccessExpression(on)) { if (['resolves', 'rejects'].includes(on.name.text)) resolves = on.name.text; on = on.expression; }
    if (!ts.isCallExpression(on) || on.expression.getText(sf) !== 'expect' || on.arguments.length === 0) return undefined;
    const [value] = on.arguments;
    const matcher = call.expression.name.text;
    if (matcher.startsWith('toThrow')) {
      const run = ts.isArrowFunction(value) ? (ts.isBlock(value.body) ? statements(value.body.statements, []) : value.body.getText(sf) + ';') : `(${value.getText(sf)})();`;
      return `try { ${run}\nconsole.log('no error'); } catch (e) { console.log('threw', e instanceof Error ? e.message : 'something else'); }`;
    }
    return `console.log(${resolves ? 'await ' : ''}${value.getText(sf)});`;
  };
  return statements(sf.statements, []) + '\nexport {};\n';
}

/** The same random numbers in Node and compiled */
export function seeded(text: string): string {
  if (!text.includes('Math.random()')) return text;
  return '\nlet seedOfRandom = 7;\nfunction seededRandom(): number { seedOfRandom = (seedOfRandom * 16807) % 2147483647; return seedOfRandom / 2147483647; }\n' + text.replaceAll('Math.random()', 'seededRandom()');
}

/** Written without what the language leaves out on purpose: == and !=, for (k in o) */
export function inTheLanguage(text: string): string {
  const sf = ts.createSourceFile('t.ts', text, ts.ScriptTarget.ES2022, true);
  const edits: Array<[number, number, string]> = [];
  const visit = (n: ts.Node): void => {
    if (ts.isBinaryExpression(n) && [ts.SyntaxKind.EqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsToken].includes(n.operatorToken.kind)) {
      const not = n.operatorToken.kind === ts.SyntaxKind.ExclamationEqualsToken;
      if (n.right.kind === ts.SyntaxKind.NullKeyword) {
        const l = n.left.getText(sf);
        edits.push([n.getStart(sf), n.getEnd(), not ? `(${l} !== null && ${l} !== undefined)` : `(${l} === null || ${l} === undefined)`]);
        return;
      }
      edits.push([n.operatorToken.getStart(sf), n.operatorToken.getEnd(), not ? '!==' : '===']);
    }
    if (ts.isForInStatement(n)) {
      const of = n.getChildren(sf).find(c => c.kind === ts.SyntaxKind.InKeyword)!;
      edits.push([of.getStart(sf), of.getEnd(), 'of Object.keys('], [n.expression.getEnd(), n.expression.getEnd(), ')']);
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  for (const [a, b, t] of edits.sort((x, y) => y[0] - x[0])) text = text.slice(0, a) + t + text.slice(b);
  return text;
}
