/**
 * A whole program of the kind a first user writes: it reads a configuration, asks a
 * server about each site, and writes a report. It uses all four library packages and
 * is built by `gsc`; what it prints is what Node prints.
 */

import { execFile } from 'child_process';
import * as fs from 'fs';
import { createServer } from 'http';
import * as os from 'os';
import * as path from 'path';
import { promisify } from 'util';
import { describe, expect, it } from 'vitest';
import { compileCommand } from '../src/cli/commands.js';

const PROGRAM = path.join(import.meta.dirname, 'programs/site-checker');
const STDLIB = path.join(import.meta.dirname, '../../stdlib');

function server() {
  return createServer((req, res) => {
    res.sendDate = false;
    if (req.url === '/') res.writeHead(200, { 'content-type': 'text/html' }).end('<title>Home</title> welcome');
    else if (req.url === '/api') res.writeHead(200, { 'content-type': 'application/json' }).end('{"version":3}');
    else if (req.url === '/slow') setTimeout(() => res.end('late'), 1500);
    else if (req.url === '/moved') res.writeHead(301, { location: '/' }).end();
    else res.writeHead(404).end('nothing here');
  });
}

describe.each(['gc', 'ownership'] as const)('the site checker (%s)', mode => {
  it('checks the sites, and says what changed since the last run', async () => {
    const web = server();
    await new Promise<void>(resolve => web.listen(0, '127.0.0.1', resolve));
    const url = `http://127.0.0.1:${(web.address() as { port: number }).port}`;
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'gs-sites-'));
    try {
      fs.cpSync(PROGRAM, directory, { recursive: true });
      fs.mkdirSync(path.join(directory, 'node_modules/@goodscript'), { recursive: true });
      for (const name of ['core', 'http', 'io', 'json']) {
        fs.symlinkSync(path.join(STDLIB, name), path.join(directory, 'node_modules/@goodscript', name));
      }
      const config = path.join(directory, 'sites.json');
      fs.writeFileSync(config, JSON.stringify({
        timeout: 500,
        sites: [
          { name: 'home', url: `${url}/`, contains: 'welcome' },
          { name: 'api', url: `${url}/api`, json: 'version' },
          { name: 'old link', url: `${url}/moved` },
          { name: 'slow', url: `${url}/slow` },
          { name: 'missing', url: `${url}/nope`, expect: 404 },
          { name: 'broken', url: `${url}/nope` },
        ],
      }));
      const binary = path.join(directory, 'app');
      const result = await compileCommand({
        files: [path.join(directory, 'main-gs.ts')], gsTarget: 'cpp', gsMemory: mode,
        outDir: path.join(directory, 'out'), output: binary,
      });
      expect(result.errors).toEqual([]);

      const run = () => promisify(execFile)(binary, [config], { timeout: 30000 })
        .then(() => { throw new Error('two sites are down, so the program fails'); },
          (error: { code: number; stdout: string }) => ({ code: error.code, lines: error.stdout.trimEnd().split('\n') }));
      const table = [
        'ok   home      200  27 chars, text/html',
        'ok   api       200  version=3',
        'ok   old link  200  27 chars, text/html',
        `FAIL slow        -  Error: Request timeout after 500ms: ${url}/slow`,
        'ok   missing   404  12 chars, no type',
        'FAIL broken    404  12 chars, no type',
        '{ up: 4, down: 2 }',
      ];
      const total = '2 of 6 down; wrote sites.report.json';
      expect(await run()).toEqual({ code: 1, lines: [...table, total] });

      const report = path.join(directory, 'sites.report.json');
      const saved = JSON.parse(fs.readFileSync(report, 'utf-8'));
      expect(saved[3]).toEqual({
        name: 'slow', outcome: 'down', status: null, detail: `Error: Request timeout after 500ms: ${url}/slow`,
      });
      saved[0].outcome = 'down';
      fs.writeFileSync(report, JSON.stringify(saved));
      expect(await run()).toEqual({ code: 1, lines: [...table, 'changed: home: down -> up', total] });
    } finally {
      web.closeAllConnections();
      web.close();
      fs.rmSync(directory, { recursive: true, force: true });
    }
  }, 300000);
});
