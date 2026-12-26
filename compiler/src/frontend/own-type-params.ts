/**
 * `class Result<T> { static ok<T>(v: T): Result<T> }`: the T of the method is another than that of
 * the class, whose name C++ does not let it take. It is given a name of its own. So is that of a
 * generic function declared inside another that has a type parameter of the same name.
 */

import type { IRProgram } from '../ir/types.js';

export function nameTypeParamsApart(program: IRProgram): IRProgram {
  for (const module of program.modules) {
    for (const cls of module.declarations) {
      if (cls.kind !== 'class' || !cls.typeParams?.length) continue;
      const taken = new Set(cls.typeParams.map(p => p.name));
      cls.methods = cls.methods.map(method => {
        const clashing = method.typeParams?.map(p => p.name).filter(name => taken.has(name)) ?? [];
        return clashing.length > 0 ? renamed(method, new Set(clashing), new Map()) as typeof method : method;
      });
    }
  }
  for (const module of program.modules) closuresApart(module, new Set());
  return program;
}

/** Renames in place those of the closures inside a node, where `taken` are the names around it */
function closuresApart(node: unknown, taken: ReadonlySet<string>): void {
  if (!node || typeof node !== 'object') return;
  const own = (node as { typeParams?: Array<{ name: string }> }).typeParams?.map(p => p.name) ?? [];
  const around = own.length > 0 ? new Set([...taken, ...own]) : taken;
  for (const [key, child] of Object.entries(node)) {
    // (a type may come round to itself, and holds no closure)
    if (['type', 'returnType', 'variableType', 'typeArgs', 'typeParams'].includes(key)) continue;
    const { kind, typeParams } = (child ?? {}) as { kind?: string; typeParams?: Array<{ name: string }> };
    let held = child;
    if (kind === 'lambda' || kind === 'functionDecl') {
      for (let clashing; (clashing = (held as { typeParams?: Array<{ name: string }> }).typeParams?.map(p => p.name).filter(n => around.has(n)) ?? []).length > 0 && typeParams;) {
        held = renamed(held, new Set(clashing), new Map());
      }
      if (held !== child) (node as Record<string, unknown>)[key] = held;
    }
    closuresApart(held, around);
  }
}

/** A copy, as a type may be shared with what is outside the method */
function renamed(node: unknown, names: Set<string>, done: Map<unknown, unknown>): unknown {
  if (!node || typeof node !== 'object') return node;
  if (done.has(node)) return done.get(node);
  const copy: Record<string, unknown> | unknown[] = Array.isArray(node) ? [] : {};
  done.set(node, copy);
  for (const [key, child] of Object.entries(node)) {
    (copy as Record<string, unknown>)[key] = key === 'typeParams'
      ? (child as Array<{ name: string }> | undefined)?.map(p => ({ ...renamed(p, names, done) as object, name: ownName(p.name, names) }))
      : renamed(child, names, done);
  }
  const { kind, name } = node as { kind?: string; name?: string };
  if (kind === 'typeParam' && name) (copy as { name: string }).name = ownName(name, names);
  return copy;
}

function ownName(name: string, names: Set<string>): string {
  return names.has(name) ? `${name}_own` : name;
}
