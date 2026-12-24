import type { JsonValue } from './value-gs.js';

export type { JsonValue } from './value-gs.js';
export { JsonTools } from './tools-gs.js';

/**
 * JSON operations with dual error handling pattern.
 * 
 * Note: In the future, this will dispatch to backend-specific implementations:
 * - Haxe backend → haxe.Json
 * - C++ backend → nlohmann/json or similar
 * 
 * Current implementation uses JavaScript's built-in JSON.
 */
export class JSON {
  /**
   * Parse JSON string. Throws on invalid JSON.
   */
  static parse(text: string): JsonValue {
    const result = JSON.tryParse(text);
    if (result === null) {
      throw new Error('Failed to parse JSON');
    }
    return result;
  }

  /**
   * Parse JSON string. Returns null on invalid JSON.
   */
  static tryParse(text: string): JsonValue | null {
    try {
      const raw = globalThis.JSON.parse(text);
      return JSON.fromJavaScript(raw);
    } catch {
      return null;
    }
  }

  /**
   * Convert JsonValue to JSON string. Throws on error.
   */
  static stringify(value: JsonValue, pretty: boolean = false): string {
    const result = JSON.tryStringify(value, pretty);
    if (result === null) {
      throw new Error('Failed to stringify JSON');
    }
    return result;
  }

  /**
   * Convert JsonValue to JSON string. Returns null on error.
   */
  static tryStringify(value: JsonValue, pretty: boolean = false): string | null {
    try {
      const raw = JSON.toJavaScript(value);
      return pretty 
        ? globalThis.JSON.stringify(raw, null, 2)
        : globalThis.JSON.stringify(raw);
    } catch {
      return null;
    }
  }

  /**
   * Convert JavaScript value to JsonValue.
   * Internal helper for parse().
   */
  private static fromJavaScript(raw: unknown): JsonValue {
    if (raw === null) {
      return { kind: 'null' };
    }
    
    if (typeof raw === 'boolean') {
      return { kind: 'boolean', value: raw };
    }
    
    if (typeof raw === 'number') {
      return { kind: 'number', value: raw };
    }
    
    if (typeof raw === 'string') {
      return { kind: 'string', value: raw };
    }
    
    if (Array.isArray(raw)) {
      return {
        kind: 'array',
        value: raw.map(item => JSON.fromJavaScript(item))
      };
    }
    
    if (typeof raw === 'object') {
      const map = new Map<string, JsonValue>();
      for (const [key, value] of Object.entries(raw)) {
        map.set(key, JSON.fromJavaScript(value));
      }
      return { kind: 'object', value: map };
    }
    
    throw new Error(`Unsupported JSON value type: ${typeof raw}`);
  }

  /**
   * Convert JsonValue to JavaScript value.
   * Internal helper for stringify().
   */
  private static toJavaScript(value: JsonValue): unknown {
    switch (value.kind) {
      case 'null':
        return null;
      
      case 'boolean':
        return value.value;
      
      case 'number':
        return value.value;
      
      case 'string':
        return value.value;
      
      case 'array':
        return value.value.map(item => JSON.toJavaScript(item));
      
      case 'object':
        // (not obj[key] = ..., which for "__proto__" sets the prototype instead)
        return Object.fromEntries(
          Array.from(value.value, ([key, val]) => [key, JSON.toJavaScript(val)])
        );
    }
  }
}
