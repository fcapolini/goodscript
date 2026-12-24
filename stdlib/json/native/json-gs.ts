import type { JsonValue } from '../src/value-gs.js';

// Text nested deeper than this is refused: reading it would run out of stack
const DEEPEST = 3000;

/** Is it a key that JavaScript lists ahead of the others, in numeric order? */
function isIndex(key: string): boolean {
  if (!/^(0|[1-9][0-9]{0,9})$/.test(key)) {
    return false;
  }
  return Number(key) < 4294967295;
}

/** The keys in the order a JavaScript object would have them */
function orderedKeys(map: Map<string, JsonValue>): Array<string> {
  const indices: Array<string> = [];
  const names: Array<string> = [];
  for (const key of map.keys()) {
    if (isIndex(key)) {
      indices.push(key);
    } else {
      names.push(key);
    }
  }
  if (indices.length === 0) {
    return names;
  }
  indices.sort((a, b) => Number(a) - Number(b));
  return indices.concat(names);
}

class Parser {
  private at: number = 0;
  private depth: number = 0;

  constructor(private readonly text: string) {}

  document(): JsonValue {
    const value = this.value();
    this.space();
    if (this.at < this.text.length) {
      throw this.failure();
    }
    return value;
  }

  private failure(): SyntaxError {
    return new SyntaxError(`Unexpected input in JSON at position ${this.at}`);
  }

  private code(): number {
    return this.at < this.text.length ? this.text.charCodeAt(this.at) : -1;
  }

  private space(): void {
    let c = this.code();
    while (c === 32 || c === 9 || c === 10 || c === 13) {
      this.at++;
      c = this.code();
    }
  }

  private take(c: string): boolean {
    this.space();
    if (this.at < this.text.length && this.text.charAt(this.at) === c) {
      this.at++;
      return true;
    }
    return false;
  }

  private word(word: string): void {
    if (!this.text.startsWith(word, this.at)) {
      throw this.failure();
    }
    this.at += word.length;
  }

  private value(): JsonValue {
    this.space();
    const c = this.code();
    if (c === 34) {
      return { kind: 'string', value: this.string() };
    }
    if (c === 123) {
      return this.object();
    }
    if (c === 91) {
      return this.array();
    }
    if (c === 110) {
      this.word('null');
      return { kind: 'null' };
    }
    if (c === 116) {
      this.word('true');
      return { kind: 'boolean', value: true };
    }
    if (c === 102) {
      this.word('false');
      return { kind: 'boolean', value: false };
    }
    return { kind: 'number', value: this.number() };
  }

  private digits(): void {
    let c = this.code();
    if (c < 48 || c > 57) {
      throw this.failure();
    }
    while (c >= 48 && c <= 57) {
      this.at++;
      c = this.code();
    }
  }

  private number(): number {
    const start = this.at;
    if (this.code() === 45) {
      this.at++;
    }
    if (this.code() === 48) {
      this.at++;
    } else {
      this.digits();
    }
    if (this.code() === 46) {
      this.at++;
      this.digits();
    }
    if (this.code() === 101 || this.code() === 69) {
      this.at++;
      if (this.code() === 43 || this.code() === 45) {
        this.at++;
      }
      this.digits();
    }
    return Number(this.text.slice(start, this.at));
  }

  private string(): string {
    this.at++;
    const pieces: Array<string> = [];
    let start = this.at;
    while (true) {
      const c = this.code();
      if (c === 34) {
        break;
      }
      if (c < 32) {
        throw this.failure();
      }
      if (c === 92) {
        pieces.push(this.text.slice(start, this.at));
        this.at++;
        pieces.push(this.escaped());
        start = this.at;
      } else {
        this.at++;
      }
    }
    pieces.push(this.text.slice(start, this.at));
    this.at++;
    return pieces.join('');
  }

  private escaped(): string {
    const c = this.at < this.text.length ? this.text.charAt(this.at) : '';
    this.at++;
    switch (c) {
      case '"':
        return '"';
      case '\\':
        return '\\';
      case '/':
        return '/';
      case 'b':
        return '\b';
      case 'f':
        return '\f';
      case 'n':
        return '\n';
      case 'r':
        return '\r';
      case 't':
        return '\t';
      case 'u': {
        const hex = this.text.slice(this.at, this.at + 4);
        if (!/^[0-9a-fA-F]{4}$/.test(hex)) {
          throw this.failure();
        }
        this.at += 4;
        return String.fromCharCode(Number.parseInt(hex, 16));
      }
      default:
        throw this.failure();
    }
  }

  private enter(): void {
    this.at++;
    this.depth++;
    if (this.depth > DEEPEST) {
      throw this.failure();
    }
  }

  private array(): JsonValue {
    this.enter();
    const items: Array<JsonValue> = [];
    if (!this.take(']')) {
      items.push(this.value());
      while (this.take(',')) {
        items.push(this.value());
      }
      if (!this.take(']')) {
        throw this.failure();
      }
    }
    this.depth--;
    return { kind: 'array', value: items };
  }

  private object(): JsonValue {
    this.enter();
    const entries = new Map<string, JsonValue>();
    if (!this.take('}')) {
      this.member(entries);
      while (this.take(',')) {
        this.member(entries);
      }
      if (!this.take('}')) {
        throw this.failure();
      }
    }
    this.depth--;
    const map = new Map<string, JsonValue>();
    for (const key of orderedKeys(entries)) {
      const value = entries.get(key);
      if (value !== undefined) {
        map.set(key, value);
      }
    }
    return { kind: 'object', value: map };
  }

  private member(entries: Map<string, JsonValue>): void {
    this.space();
    if (this.code() !== 34) {
      throw this.failure();
    }
    const key = this.string();
    if (!this.take(':')) {
      throw this.failure();
    }
    entries.set(key, this.value());
  }
}

/** A string as JSON writes it */
function quoted(s: string): string {
  const pieces: Array<string> = ['"'];
  let start = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    let written = '';
    if (c === 34) {
      written = '\\"';
    } else if (c === 92) {
      written = '\\\\';
    } else if (c === 8) {
      written = '\\b';
    } else if (c === 9) {
      written = '\\t';
    } else if (c === 10) {
      written = '\\n';
    } else if (c === 12) {
      written = '\\f';
    } else if (c === 13) {
      written = '\\r';
    } else if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length &&
        s.charCodeAt(i + 1) >= 0xdc00 && s.charCodeAt(i + 1) <= 0xdfff) {
      // a surrogate pair is one character, written as it is
      i++;
    } else if (c < 32 || (c >= 0xd800 && c <= 0xdfff)) {
      written = '\\u' + c.toString(16).padStart(4, '0');
    }
    if (written !== '') {
      pieces.push(s.slice(start, i), written);
      start = i + 1;
    }
  }
  pieces.push(s.slice(start), '"');
  return pieces.join('');
}

/** A value as JSON text; `indent` is what each level is set in by, or '' for one line */
function written(value: JsonValue, indent: string, margin: string, depth: number): string {
  if (depth > DEEPEST) {
    throw new RangeError('The JSON value is nested too deeply');
  }
  const inner = margin + indent;
  switch (value.kind) {
    case 'null':
      return 'null';
    case 'boolean':
      return value.value ? 'true' : 'false';
    case 'number':
      return Number.isFinite(value.value) ? String(value.value) : 'null';
    case 'string':
      return quoted(value.value);
    case 'array': {
      const items: Array<string> = [];
      for (const item of value.value) {
        items.push(written(item, indent, inner, depth + 1));
      }
      if (items.length === 0) {
        return '[]';
      }
      return indent === '' ? `[${items.join(',')}]`
        : `[\n${inner}${items.join(',\n' + inner)}\n${margin}]`;
    }
    case 'object': {
      const members: Array<string> = [];
      const colon = indent === '' ? ':' : ': ';
      for (const key of orderedKeys(value.value)) {
        const member = value.value.get(key);
        if (member !== undefined) {
          members.push(quoted(key) + colon + written(member, indent, inner, depth + 1));
        }
      }
      if (members.length === 0) {
        return '{}';
      }
      return indent === '' ? `{${members.join(',')}}`
        : `{\n${inner}${members.join(',\n' + inner)}\n${margin}}`;
    }
  }
}

export class JSON {
  static parse(text: string): JsonValue {
    const result = JSON.tryParse(text);
    if (result === null) {
      throw new Error('Failed to parse JSON');
    }
    return result;
  }

  static tryParse(text: string): JsonValue | null {
    try {
      return new Parser(text).document();
    } catch {
      return null;
    }
  }

  static stringify(value: JsonValue, pretty: boolean = false): string {
    const result = JSON.tryStringify(value, pretty);
    if (result === null) {
      throw new Error('Failed to stringify JSON');
    }
    return result;
  }

  static tryStringify(value: JsonValue, pretty: boolean = false): string | null {
    try {
      return written(value, pretty ? '  ' : '', '', 0);
    } catch {
      return null;
    }
  }
}
