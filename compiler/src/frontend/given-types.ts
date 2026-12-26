/**
 * What the type parameters of a generic function stand for where it is used as a value
 *
 * `[1, 2].map(id)` wants a function of a number. TypeScript finds out that the T of id is a number to
 * check it, but only says so of a call.
 */

import ts from 'typescript';
import type { IRType } from '../ir/types.js';

/** The types that a generic function is wanted with, in the order of its type parameters, if they can all be told */
export function givenTypes(generic: ts.Signature, wanted: ts.Signature, node: ts.Node, checker: ts.TypeChecker): ts.Type[] | undefined {
  const params = generic.typeParameters ?? [];
  const found = new Map<ts.Type, ts.Type>();
  const comparing = new Set<ts.Type>();

  const match = (own: ts.Type, asked: ts.Type): void => {
    if (params.includes(own as ts.TypeParameter)) {
      const before = found.get(own);
      // (f(a: T, b: T) given a number and a number | null: the T that both are)
      if (!before || before !== asked && !checker.isTypeAssignableTo(asked, before) && checker.isTypeAssignableTo(before, asked)) found.set(own, asked);
      return;
    }
    if (comparing.has(own)) return;
    comparing.add(own);
    matchParts(own, asked);
    comparing.delete(own);
  };

  const matchParts = (own: ts.Type, asked: ts.Type): void => {
    if (own.isUnion()) {
      // T | null of a number | null: T is the number
      const members = asked.isUnion() ? asked.types : [asked];
      const left = members.filter(t => !own.types.some(o => o === t || !!(o.flags & t.flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Null | ts.TypeFlags.Void))));
      const [param] = own.types.filter(t => params.includes(t as ts.TypeParameter));
      for (const t of own.types) if (t !== param) for (const l of left) if (l.symbol === t.symbol) match(t, l);
      const plain = left.filter(l => !own.types.some(t => t !== param && !!t.symbol && t.symbol === l.symbol));
      if (param && plain.length === 1) match(param, plain[0]);
      else if (param && plain.length > 1) match(param, plain.length === members.length ? asked : checker.getNonNullableType(asked));
      return;
    }
    const [mine, theirs] = [own, asked].map(t => (t as ts.TypeReference).target ? checker.getTypeArguments(t as ts.TypeReference) : []);
    if (mine.length > 0 && ((own as ts.TypeReference).target === (asked as ts.TypeReference).target || own.symbol === asked.symbol)) {
      mine.forEach((t, i) => theirs[i] && match(t, theirs[i]));
      return;
    }
    const [call] = own.getCallSignatures();
    const [answer] = asked.getCallSignatures();
    if (call && answer) return matchSignatures(call, answer);
    // a list given where any iterable is asked, or the other way round
    const element = checker.getIndexTypeOfType(own, ts.IndexKind.Number) ?? checker.getIndexTypeOfType(own, ts.IndexKind.String);
    const held = checker.getIndexTypeOfType(asked, ts.IndexKind.Number) ?? checker.getIndexTypeOfType(asked, ts.IndexKind.String);
    if (element && held) return match(element, held);
    for (const property of own.getProperties()) {
      const other = checker.getPropertyOfType(asked, property.name);
      if (other) match(checker.getTypeOfSymbolAtLocation(property, node), checker.getTypeOfSymbolAtLocation(other, node));
    }
  };

  const matchSignatures = (own: ts.Signature, asked: ts.Signature): void => {
    own.parameters.forEach((p, i) => {
      const other = asked.parameters[i];
      if (other) match(checker.getTypeOfSymbolAtLocation(p, node), checker.getTypeOfSymbolAtLocation(other, node));
    });
    const said = new Map(found);
    match(own.getReturnType(), asked.getReturnType());
    // (what the parameters say goes before what is wanted back)
    for (const [param, type] of said) found.set(param, type);
  };

  matchSignatures(generic, wanted);
  const given = params.map(p => found.get(p));
  // (a T of a function called here that is not known either is of no use)
  const isKnown = (t: ts.Type | undefined): t is ts.Type => !!t && !(t.flags & ts.TypeFlags.Any) &&
    (!(t.flags & ts.TypeFlags.TypeParameter) || !!t.symbol?.declarations?.some(d => contains(d.parent, node)));
  return given.every(isKnown) ? given : undefined;
}

function contains(outer: ts.Node, inner: ts.Node): boolean {
  for (let n: ts.Node | undefined = inner; n; n = n.parent) if (n === outer) return true;
  return false;
}

/** A type with each type parameter in the map replaced by what it stands for, also in plain objects */
export function withGiven(type: IRType, given: ReadonlyMap<string, IRType>, inside: ReadonlySet<IRType> = new Set()): IRType {
  if (type.kind === 'typeParam') return given.get(type.name) ?? type;
  if (inside.has(type)) return type;
  const within = new Set(inside).add(type);
  const again = (t: IRType): IRType => withGiven(t, given, within);
  switch (type.kind) {
    case 'array': case 'set': return { ...type, element: again(type.element) };
    case 'generator': return { ...type, element: again(type.element) };
    case 'map': return { ...type, key: again(type.key), value: again(type.value) };
    case 'nullable': return { ...type, inner: again(type.inner) };
    case 'promise': return { ...type, resultType: again(type.resultType) };
    case 'tuple': return { ...type, elements: type.elements.map(again) };
    case 'struct': return { ...type, fields: type.fields.map(f => ({ ...f, type: again(f.type) })) };
    case 'function': return { ...type, params: type.params.map(again), returnType: again(type.returnType) };
    case 'class': case 'interface': return type.typeArgs ? { ...type, typeArgs: type.typeArgs.map(again) } : type;
    case 'union': return { ...type, types: type.types.map(again).flatMap(t => t.kind === 'union' ? t.types : [t]) };
    default: return type;
  }
}
