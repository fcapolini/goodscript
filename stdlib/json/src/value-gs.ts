/**
 * JSON value type using discriminated unions.
 * 
 * This provides type-safe JSON representation where each value
 * explicitly declares its kind.
 */
export type JsonValue =
  | { kind: 'null' }
  | { kind: 'boolean'; value: boolean }
  | { kind: 'number'; value: number }
  | { kind: 'string'; value: string }
  | { kind: 'array'; value: Array<JsonValue> }
  | { kind: 'object'; value: Map<string, JsonValue> };
