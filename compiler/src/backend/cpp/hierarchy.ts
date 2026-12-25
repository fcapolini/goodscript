/**
 * What extends and implements mean for the generated C++
 *
 * - A field is declared once, by the topmost type that has it; subtypes that
 *   declare it again only assign it
 * - Interfaces are virtual bases, so reaching one by two paths is harmless
 * - C++ cannot merge two unrelated members of the same name, as TypeScript
 *   does for properties, so that case is refused
 */

import type { IRClassDecl, IRInterfaceDecl, IRModule, IRParam, IRMethodSignature, IRType } from '../../ir/types.js';

type TypeDecl = IRClassDecl | IRInterfaceDecl;

/** A field, which an object may not have if its interface says so (optional), or if its class does (isOptional) */
type AnyField = { name: string; type: IRType; optional?: boolean; isOptional?: boolean };

export class Hierarchy {
  private types = new Map<string, TypeDecl>();
  private extended = new Set<string>();

  constructor(modules: IRModule[]) {
    for (const module of modules) {
      for (const decl of module.declarations) {
        if (decl.kind !== 'class' && decl.kind !== 'interface') continue;
        this.types.set(decl.name, decl);
        if (decl.kind === 'class' && decl.extends) this.extended.add(decl.extends);
      }
    }
  }

  /** The names a class or interface directly derives from */
  bases(decl: TypeDecl): string[] {
    const names = decl.kind === 'class'
      ? [...(decl.extends ? [decl.extends] : []), ...(decl.implements ?? [])]
      : decl.extends ?? [];
    return names.filter(name => this.types.has(name));
  }

  /** Does a class take part in any inheritance? */
  isRelated(cls: IRClassDecl): boolean {
    return this.bases(cls).length > 0 || this.extended.has(cls.name);
  }

  isExtended(cls: IRClassDecl): boolean {
    return this.extended.has(cls.name);
  }

  /** Can C++ tell at runtime which type an object of this name is? */
  isPolymorphic(name: string): boolean {
    const decl = this.types.get(name);
    if (!decl) return false;
    return decl.kind === 'class' ? this.isRelated(decl) : !!decl.isNominal;
  }

  /** Fields a type gets from its bases, so must not declare again */
  inheritedFields(decl: TypeDecl): Set<string> {
    const inherited = new Set<string>();
    for (const [field, declarers] of this.fromBases(decl)) {
      if (declarers.size > 1) {
        throw new Error(
          `Cannot compile '${decl.name}' to C++: property '${field}' is inherited from both ${[...declarers].join(' and ')}.`
        );
      }
      inherited.add(field);
    }
    return inherited;
  }

  /** The class or interface of that name the program declares */
  declaration(name: string): TypeDecl | undefined {
    return this.types.get(name);
  }

  /** Every field of a class, the inherited ones first, each once */
  allFields(decl: TypeDecl): AnyField[] {
    const seen = new Map<string, AnyField>();
    for (const name of this.bases(decl)) {
      for (const field of this.allFields(this.types.get(name)!)) if (!seen.has(field.name)) seen.set(field.name, field);
    }
    for (const field of decl.kind === 'class' ? decl.fields : decl.properties) {
      // (a class that declares what its interface says it may have has it: only its place is that one's)
      if (decl.kind === 'class' || !seen.has(field.name)) seen.set(field.name, field);
    }
    return [...seen.values()];
  }

  /** The names of the methods of a class, its own and those it inherits */
  allMethods(decl: TypeDecl): string[] {
    const inherited = this.bases(decl).flatMap(name => this.allMethods(this.types.get(name)!));
    return [...new Set([...inherited, ...decl.methods.map(m => m.name)])];
  }

  /** What an instance has from its class: its methods, and the properties that it gets or sets */
  sharedMembers(decl: TypeDecl): string[] {
    const inherited = this.bases(decl).flatMap(name => this.sharedMembers(this.types.get(name)!));
    const own = decl.kind === 'class' ? decl.methods.filter(m => !m.isStatic).map(m => m.accessor ?? m.name) : decl.methods.map(m => m.name);
    return [...new Set([...inherited, ...own])];
  }

  /** The topmost class that a class extends, or itself */
  rootClass(cls: IRClassDecl): IRClassDecl {
    const base = this.baseClass(cls);
    return base ? this.rootClass(base) : cls;
  }

  /** A field of a class, whether declared there or inherited */
  findField(typeName: string, field: string): { type: IRType } | undefined {
    const decl = this.types.get(typeName);
    if (!decl) return undefined;
    const own = (decl.kind === 'class' ? decl.fields : decl.properties).find(f => f.name === field);
    if (own) return own;
    for (const base of this.bases(decl)) {
      const found = this.findField(base, field);
      if (found) return found;
    }
    return undefined;
  }

  /** The parameters of the nearest constructor above a class */
  inheritedConstructorParams(cls: IRClassDecl): IRParam[] {
    // A generic base is given types: its T is what the class says it is
    let given = new Map<string, IRType>();
    let derived = cls;
    for (let base = this.baseClass(cls); base; base = this.baseClass(base)) {
      const next = new Map<string, IRType>();
      (base.typeParams ?? []).forEach((p, i) => {
        const arg = derived.extendsArgs?.[i] ?? p.default;
        if (arg) next.set(p.name, substitute(arg, given));
      });
      given = next;
      const ctor = constructorOf(base);
      if (ctor) return ctor.params.map(p => ({ ...p, type: substitute(p.type, given) }));
      derived = base;
    }
    return [];
  }

  /**
   * Interface methods that a class satisfies only by inheriting them. C++ does
   * not connect the two on its own, so the class has to forward the call.
   */
  forwardedMethods(cls: IRClassDecl): Array<{ method: IRMethodSignature; from: string }> {
    const own = new Set(cls.methods.map(m => m.name));
    const alreadyImplemented = new Set<string>();
    for (let base = this.baseClass(cls); base; base = this.baseClass(base)) {
      for (const name of base.implements ?? []) this.ancestors(name, alreadyImplemented);
    }

    const needed = new Set<string>();
    for (const name of cls.implements ?? []) this.ancestors(name, needed);

    const forwarded = new Map<string, { method: IRMethodSignature; from: string }>();
    for (const name of needed) {
      const iface = this.types.get(name);
      if (iface?.kind !== 'interface' || alreadyImplemented.has(name)) continue;
      for (const method of iface.methods) {
        if (own.has(method.name)) continue;
        for (let base = this.baseClass(cls); base; base = this.baseClass(base)) {
          if (base.methods.some(m => m.name === method.name && !m.isStatic)) {
            forwarded.set(method.name, { method, from: base.name });
            break;
          }
        }
      }
    }
    return [...forwarded.values()];
  }

  private baseClass(cls: IRClassDecl): IRClassDecl | undefined {
    const base = cls.extends ? this.types.get(cls.extends) : undefined;
    return base?.kind === 'class' ? base : undefined;
  }

  private ancestors(name: string, into: Set<string>): void {
    const decl = this.types.get(name);
    if (!decl || into.has(name)) return;
    into.add(name);
    this.bases(decl).forEach(base => this.ancestors(base, into));
  }

  /** Each field reachable through the bases, with the types that declare it */
  private fromBases(decl: TypeDecl): Map<string, Set<string>> {
    const merged = new Map<string, Set<string>>();
    for (const name of this.bases(decl)) {
      const base = this.types.get(name)!;
      const fields = this.fromBases(base);
      for (const field of base.kind === 'class' ? base.fields : base.properties) {
        if (!fields.has(field.name)) fields.set(field.name, new Set([base.name]));
      }
      for (const [field, declarers] of fields) {
        merged.set(field, new Set([...(merged.get(field) ?? []), ...declarers]));
      }
    }
    return merged;
  }
}

/** IR built by hand may omit the property, leaving Object's own constructor */
export function constructorOf(cls: IRClassDecl): IRClassDecl['constructor'] | undefined {
  return Object.prototype.hasOwnProperty.call(cls, 'constructor') ? cls.constructor : undefined;
}

/** A type with each type parameter in the map replaced by the type it stands for */
export function substitute(type: IRType, given: Map<string, IRType>): IRType {
  if (given.size === 0) return type;
  const again = (t: IRType) => substitute(t, given);
  switch (type.kind) {
    case 'typeParam': return given.get(type.name) ?? type;
    case 'array': case 'set': return { ...type, element: again(type.element) };
    case 'map': return { ...type, key: again(type.key), value: again(type.value) };
    case 'nullable': return { ...type, inner: again(type.inner) };
    case 'promise': return { ...type, resultType: again(type.resultType) };
    case 'generator': return { ...type, element: again(type.element) };
    case 'tuple': return { ...type, elements: type.elements.map(again) };
    case 'union': return { ...type, types: type.types.map(again) };
    case 'function': return { ...type, params: type.params.map(again), returnType: again(type.returnType) };
    case 'class': case 'interface':
      return type.typeArgs ? { ...type, typeArgs: type.typeArgs.map(again) } : type;
    default: return type;
  }
}
