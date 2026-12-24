import type { JsonValue } from './value-gs.js';

/**
 * Typed extraction helpers for JsonValue.
 */
export class JsonTools {
  /**
   * Extract string value. Throws if not a string.
   */
  static asString(value: JsonValue): string {
    const result = JsonTools.tryAsString(value);
    if (result === null) {
      throw new Error(`Expected JSON string, got ${value.kind}`);
    }
    return result;
  }

  /**
   * Extract string value. Returns null if not a string.
   */
  static tryAsString(value: JsonValue): string | null {
    return value.kind === 'string' ? value.value : null;
  }

  /**
   * Extract number value. Throws if not a number.
   */
  static asNumber(value: JsonValue): number {
    const result = JsonTools.tryAsNumber(value);
    if (result === null) {
      throw new Error(`Expected JSON number, got ${value.kind}`);
    }
    return result;
  }

  /**
   * Extract number value. Returns null if not a number.
   */
  static tryAsNumber(value: JsonValue): number | null {
    return value.kind === 'number' ? value.value : null;
  }

  /**
   * Extract boolean value. Throws if not a boolean.
   */
  static asBoolean(value: JsonValue): boolean {
    const result = JsonTools.tryAsBoolean(value);
    if (result === null) {
      throw new Error(`Expected JSON boolean, got ${value.kind}`);
    }
    return result;
  }

  /**
   * Extract boolean value. Returns null if not a boolean.
   */
  static tryAsBoolean(value: JsonValue): boolean | null {
    return value.kind === 'boolean' ? value.value : null;
  }

  /**
   * Extract array value. Throws if not an array.
   */
  static asArray(value: JsonValue): Array<JsonValue> {
    const result = JsonTools.tryAsArray(value);
    if (result === null) {
      throw new Error(`Expected JSON array, got ${value.kind}`);
    }
    return result;
  }

  /**
   * Extract array value. Returns null if not an array.
   */
  static tryAsArray(value: JsonValue): Array<JsonValue> | null {
    return value.kind === 'array' ? value.value : null;
  }

  /**
   * Extract object value. Throws if not an object.
   */
  static asObject(value: JsonValue): Map<string, JsonValue> {
    const result = JsonTools.tryAsObject(value);
    if (result === null) {
      throw new Error(`Expected JSON object, got ${value.kind}`);
    }
    return result;
  }

  /**
   * Extract object value. Returns null if not an object.
   */
  static tryAsObject(value: JsonValue): Map<string, JsonValue> | null {
    return value.kind === 'object' ? value.value : null;
  }

  /**
   * Check if value is null.
   */
  static isNull(value: JsonValue): boolean {
    return value.kind === 'null';
  }

  /**
   * Get value from JSON object by key. Throws if not found.
   */
  static get(obj: JsonValue, key: string): JsonValue {
    const result = JsonTools.tryGet(obj, key);
    if (result === null) {
      throw new Error(`Key not found in JSON object: ${key}`);
    }
    return result;
  }

  /**
   * Get value from JSON object by key. Returns null if not found.
   */
  static tryGet(obj: JsonValue, key: string): JsonValue | null {
    if (obj.kind !== 'object') {
      return null;
    }
    return obj.value.get(key) ?? null;
  }

  /**
   * Get value from JSON object by key, or return default.
   */
  static getOrDefault(obj: JsonValue, key: string, defaultValue: JsonValue): JsonValue {
    const result = JsonTools.tryGet(obj, key);
    return result !== null ? result : defaultValue;
  }
}
