import { File } from '@goodscript/io';
import { JSON, JsonTools } from '@goodscript/json';
import type { JsonValue } from '@goodscript/json';

export enum Outcome {
  Up = 'up',
  Down = 'down',
}

export interface Result {
  name: string;
  outcome: Outcome;
  status: number | null;
  detail: string;
}

function toJson(result: Result): JsonValue {
  const fields = new Map<string, JsonValue>();
  fields.set('name', { kind: 'string', value: result.name });
  fields.set('outcome', { kind: 'string', value: result.outcome });
  if (result.status !== null) {
    fields.set('status', { kind: 'number', value: result.status });
  } else {
    fields.set('status', { kind: 'null' });
  }
  fields.set('detail', { kind: 'string', value: result.detail });
  return { kind: 'object', value: fields };
}

export class Report {
  private readonly results: Result[] = [];

  constructor(public readonly path: string) {}

  add(result: Result): void {
    this.results.push({ ...result });
  }

  get failures(): number {
    return this.results.filter(r => r.outcome === Outcome.Down).length;
  }

  /** The outcomes written by the last run, by name */
  previous(): Map<string, string> {
    const outcomes = new Map<string, string>();
    const text = File.trySyncReadText(this.path);
    if (text === null) {
      return outcomes;
    }
    const parsed = JSON.tryParse(text);
    if (parsed === null) {
      console.log(`ignoring ${this.path}: not JSON`);
      return outcomes;
    }
    for (const entry of JsonTools.asArray(parsed)) {
      const name = JsonTools.asString(JsonTools.get(entry, 'name'));
      outcomes.set(name, JsonTools.asString(JsonTools.get(entry, 'outcome')));
    }
    return outcomes;
  }

  changes(): string[] {
    const before = this.previous();
    const changed: string[] = [];
    for (const { name, outcome } of this.results) {
      const was = before.get(name);
      if (was !== undefined && was !== outcome) {
        changed.push(`${name}: ${was} -> ${outcome}`);
      }
    }
    return changed;
  }

  save(): void {
    const value: JsonValue = { kind: 'array', value: this.results.map(toJson) };
    File.syncWriteText(this.path, JSON.stringify(value, true) + '\n');
  }

  print(): void {
    const width = Math.max(...this.results.map(r => r.name.length));
    for (const r of this.results) {
      const mark = r.outcome === Outcome.Up ? 'ok  ' : 'FAIL';
      console.log(`${mark} ${r.name.padEnd(width)}  ${String(r.status ?? '-').padStart(3)}  ${r.detail}`);
    }
    const counts = this.results.reduce((acc, r) => {
      acc[r.outcome] = (acc[r.outcome] ?? 0) + 1;
      return acc;
    }, {} as Record<string, number>);
    console.log(counts);
  }
}
