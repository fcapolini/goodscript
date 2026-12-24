/**
 * @goodscript/json compiled natively, where it parses and writes JSON itself.
 * The expected lines are what Node prints, with JSON.parse doing the work.
 */

import { afterAll, describe, expect, it } from 'vitest';
import { CppHarness } from './helpers/cpp.js';

const PROGRAM = `
import { JSON, JsonTools } from '@goodscript/json';
import type { JsonValue } from '@goodscript/json';
const texts = ['null', 'true', ' -0 ', '1.5e3', '"a\\\\u0041\\\\n\\\\t\\\\"\\\\\\\\\\\\/\\\\ud83d\\\\ude00"', '[]', '{}', '[1,[2,3],{"a":null}]',
  '{"b":1,"2":2,"a":3,"1":4,"b":5}', '{"__proto__":1}', '01', '1.', '.5', '+1', '[1,]', '{"a":1,}', "{'a':1}", '"\\u0001"', '"\\\\x"', 'tru', '', '1 2', 'NaN', '[', '"abc'];
for (const t of texts) {
  const v = JSON.tryParse(t);
  if (v === null) console.log('bad');
  else console.log(JSON.stringify(v));
}
const v = JSON.parse('{"name":"x","list":[1,true,"s",[],{}],"o":{"n":1e21,"m":-1.5e-7}}');
console.log(JSON.stringify(v, true));
console.log(v);
const odd: JsonValue = { kind: 'array', value: [{ kind: 'number', value: 0 / 0 }, { kind: 'number', value: -0 }, { kind: 'string', value: '\\ud800x\\udc00\\u001f\\u007f\\u2028' }] };
console.log(JSON.stringify(odd));
console.log(JsonTools.asString(JsonTools.get(v, 'name')), JsonTools.tryGet(v, 'nope') === null, JsonTools.asArray(JsonTools.get(v, 'list')).length, JsonTools.asObject(v).size);
console.log(JsonTools.getOrDefault(v, 'zz', { kind: 'boolean', value: true }), JsonTools.isNull({ kind: 'null' }), JsonTools.asNumber({ kind: 'number', value: 3 }), JsonTools.asBoolean({ kind: 'boolean', value: false }));
try { JsonTools.asString(v); } catch (e) { console.log((e as Error).message); }
try { JSON.parse('x'); } catch (e) { console.log((e as Error).message); }
console.log(JSON.tryParse('['.repeat(1000) + ']'.repeat(1000)) === null);
`;

describe.each(['gc', 'ownership'] as const)('standard library: json (%s)', mode => {
  const harness = new CppHarness();
  afterAll(() => harness.dispose());

  it('parses and writes as JSON.parse and JSON.stringify do', () => {
    expect(harness.run({ 'main.ts': PROGRAM }, mode)).toEqual([
      "null",
      "true",
      "0",
      "1500",
      "\"aA\\n\\t\\\"\\\\/\ud83d\ude00\"",
      "[]",
      "{}",
      "[1,[2,3],{\"a\":null}]",
      "{\"1\":4,\"2\":2,\"b\":5,\"a\":3}",
      "{\"__proto__\":1}",
      "bad",
      "bad",
      "bad",
      "bad",
      "bad",
      "bad",
      "bad",
      "bad",
      "bad",
      "bad",
      "bad",
      "bad",
      "bad",
      "bad",
      "bad",
      "{",
      "  \"name\": \"x\",",
      "  \"list\": [",
      "    1,",
      "    true,",
      "    \"s\",",
      "    [],",
      "    {}",
      "  ],",
      "  \"o\": {",
      "    \"n\": 1e+21,",
      "    \"m\": -1.5e-7",
      "  }",
      "}",
      "{",
      "  kind: 'object',",
      "  value: Map(3) {",
      "    'name' => { kind: 'string', value: 'x' },",
      "    'list' => { kind: 'array', value: [Array] },",
      "    'o' => { kind: 'object', value: [Map] }",
      "  }",
      "}",
      "[null,0,\"\\ud800x\\udc00\\u001f\u007f\u2028\"]",
      "x true 5 3",
      "{ kind: 'boolean', value: true } true 3 false",
      "Expected JSON string, got object",
      "Failed to parse JSON",
      "false",
    ]);
  }, 120000);
});
