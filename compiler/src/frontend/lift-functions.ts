/**
 * Nested functions that call each other
 *
 * A nested function compiles to a C++ lambda, which cannot name one declared after it. Those
 * that call each other, round in a ring of two or more, and use nothing of the function around
 * them but each other, are moved to the module. This is not an optimisation: without it they
 * do not compile, whatever the level.
 */

import type { IRDeclaration, IRFunctionBody, IRFunctionDecl, IRProgram, IRStatement } from '../ir/types.js';

type Nested = Extract<IRStatement, { kind: 'functionDecl' }> & { captures?: Array<{ name: string }> };

export function liftFunctionsCallingEachOther(program: IRProgram): IRProgram {
  return {
    modules: program.modules.map(module => ({
      ...module,
      declarations: module.declarations.flatMap(lift),
    })),
  };
}

function lift(declaration: IRDeclaration): IRDeclaration[] {
  if (declaration.kind !== 'function' || !('statements' in declaration.body)) return [declaration];
  const body = declaration.body as IRFunctionBody;
  const together = callingEachOther(body.statements);
  if (together.size === 0) return [declaration];

  const lifted: IRFunctionDecl[] = [];
  const statements = body.statements.filter(stmt => {
    if (stmt.kind !== 'functionDecl' || !together.has(stmt.name)) return true;
    const { name, params, returnType, body, async } = stmt;
    lifted.push({ kind: 'function', name, params, returnType, body, async });
    return false;
  });
  return [...lifted, { ...declaration, body: { statements } }];
}

function callingEachOther(statements: IRStatement[]): Set<string> {
  const nested = new Map<string, Nested>();
  for (const stmt of statements) if (stmt.kind === 'functionDecl' && !stmt.typeParams) nested.set(stmt.name, stmt);
  const uses = (name: string) => (nested.get(name)!.captures ?? []).map(c => c.name).filter(n => n !== name);

  const reached = (from: string) => {
    const found = new Set<string>();
    const visit = (name: string) => uses(name).forEach(next => {
      if (nested.has(next) && !found.has(next)) {
        found.add(next);
        visit(next);
      }
    });
    visit(from);
    return found;
  };
  const reaches = new Map([...nested.keys()].map(name => [name, reached(name)]));

  const together = new Set<string>();
  for (const name of nested.keys()) {
    const ring = [name, ...[...reaches.get(name)!].filter(other => other !== name && reaches.get(other)!.has(name))];
    if (ring.length > 1 && ring.every(member => uses(member).every(used => ring.includes(used)))) {
      ring.forEach(member => together.add(member));
    }
  }
  return together;
}
