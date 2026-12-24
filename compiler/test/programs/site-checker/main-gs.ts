import { ArrayTools } from '@goodscript/core';
import { Http } from '@goodscript/http';
import { File, Path } from '@goodscript/io';
import { JSON, JsonTools } from '@goodscript/json';
import type { JsonValue } from '@goodscript/json';
import { Outcome, Report } from './report-gs.js';
import type { Result } from './report-gs.js';

interface Site {
  name: string;
  url: string;
  expect: number;
  contains?: string;
  json?: string;
}

interface Config {
  timeout: number;
  sites: Site[];
}

class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigError';
  }
}

function text(entry: JsonValue, key: string): string | undefined {
  const found = JsonTools.tryGet(entry, key);
  if (found === null) return undefined;
  return JsonTools.asString(found);
}

function loadConfig(file: string): Config {
  const source = File.trySyncReadText(file);
  if (source === null) {
    throw new ConfigError(`cannot read ${file}`);
  }
  const root = JSON.parse(source);
  const sites = JsonTools.asArray(JsonTools.get(root, 'sites')).map((entry, i): Site => {
    const name = text(entry, 'name') ?? `site ${i + 1}`;
    const url = text(entry, 'url');
    if (url === undefined) {
      throw new ConfigError(`${name} has no url`);
    }
    const expected = JsonTools.tryGet(entry, 'expect');
    return {
      name,
      url,
      expect: expected !== null ? JsonTools.asNumber(expected) : 200,
      contains: text(entry, 'contains'),
      json: text(entry, 'json'),
    };
  });
  return { timeout: JsonTools.asNumber(JsonTools.getOrDefault(root, 'timeout', { kind: 'number', value: 5000 })), sites };
}

function describeBody(site: Site, body: string): string | null {
  if (site.contains !== undefined && !body.includes(site.contains)) {
    return `no "${site.contains}" in the page`;
  }
  if (site.json !== undefined) {
    const value = JSON.tryParse(body);
    if (value === null) return 'not JSON';
    const field = JsonTools.tryGet(value, site.json);
    if (field === null) return `no ${site.json}`;
    return `${site.json}=${JSON.stringify(field)}`;
  }
  return null;
}

async function check(site: Site, timeout: number): Promise<Result> {
  const reply = await Http.tryFetch(site.url, { timeout });
  if (!reply.success) {
    return { name: site.name, outcome: Outcome.Down, status: null, detail: reply.error };
  }
  const { status, body, headers } = reply.response;
  const found = describeBody(site, body);
  const up = status === site.expect && (found === null || !found.startsWith('no'));
  const type = headers.get('content-type') ?? 'no type';
  return {
    name: site.name,
    outcome: up ? Outcome.Up : Outcome.Down,
    status,
    detail: found ?? `${body.length} chars, ${type}`,
  };
}

async function main(args: string[]): Promise<number> {
  const configFile = args[0] ?? 'sites.json';
  const config = loadConfig(configFile);
  const reportFile = Path.join(Path.dirname(configFile), Path.stem(configFile) + '.report.json');
  const report = new Report(reportFile);

  // a few at a time
  for (const batch of ArrayTools.chunk(config.sites, 3)) {
    const results = await Promise.all(batch.map(site => check(site, config.timeout)));
    for (const result of results) {
      report.add(result);
    }
  }

  report.print();
  for (const change of report.changes()) {
    console.log(`changed: ${change}`);
  }
  report.save();
  console.log(`${report.failures} of ${config.sites.length} down; wrote ${Path.basename(reportFile)}`);
  return report.failures > 0 ? 1 : 0;
}

main(process.argv.slice(2))
  .then(code => process.exit(code))
  .catch(error => {
    console.error(`${(error as Error).name}: ${(error as Error).message}`);
    process.exit(2);
  });
