import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { spawn, spawnSync } from 'node:child_process';
import { request } from 'node:http';
import { fileURLToPath } from 'node:url';
import { startBoard } from '../src/board.js';
import { openDb } from '../src/db.js';
import { overview } from '../src/progress.js';
import { block, drop, status, update } from '../src/tasks.js';
import { R, T, ggwp, importFile, ready, tmpProject, writeAgents } from './helpers.js';

const BIN = fileURLToPath(new URL('../bin/ggwp', import.meta.url));

let dir, db, server, port, url;

const setScheduler = (pid) => db.prepare("INSERT OR REPLACE INTO meta VALUES('scheduler_pid', ?)").run(String(pid));

before(async () => {
  ({ dir, db } = ready());
  const plan = { requirements: [R('R-1'), R('R-2')], tasks: [T('a', ['R-1', 'R-2']), T('b', ['R-2']), T('c', ['R-1'])] };
  assert.equal(importFile(dir, plan).code, 0);
  update(db, 'T-01', { pid: process.pid });
  setScheduler(process.pid);
  block(db, 'T-02', 'gate broke');
  drop(db, 'T-03', 'not needed');
  writeAgents(dir, { limits: { parallel: 5 } });
  server = startBoard(dir, 0);
  await once(server, 'listening');
  port = server.address().port;
  url = `http://127.0.0.1:${port}/`;
});

after(() => {
  server?.closeAllConnections();
  server?.close();
  db?.close();
});

/** fetch does not let a caller choose the Host header. */
function get(path, host) {
  return new Promise((resolve, reject) => {
    request({ host: '127.0.0.1', port, path, headers: { host } }, (res) => {
      let body = '';
      res.on('data', (chunk) => { body += chunk; });
      res.on('end', () => resolve({ status: res.statusCode, body }));
    }).on('error', reject).end();
  });
}

test('status api returns coverage, workers and dropped count', async () => {
  const response = await fetch(`${url}api/status`);
  assert.match(response.headers.get('content-type'), /^application\/json/);
  const body = await response.json();
  assert.equal(body.coverage.total, 2);
  assert.deepEqual(body.workers, { running: 1, limit: 5 });
  assert.equal(body.dropped, 1);
  // Time spent moves on between the two reads.
  const still = (o) => JSON.parse(JSON.stringify(o, (k, v) => (k === 'spent_ms' ? 0 : v)));
  assert.deepEqual(still(body), still(overview(db, { parallel: 5 })));
});

test('no worker is running when the scheduler is dead', async () => {
  setScheduler(spawnSync('true').pid);
  try {
    assert.equal((await (await fetch(`${url}api/status`)).json()).workers.running, 0);
  } finally {
    setScheduler(process.pid);
  }
});

test('server binds to loopback only', () => assert.equal(server.address().address, '127.0.0.1'));

test('page is self-contained', async () => {
  const html = await (await fetch(url)).text();
  assert.doesNotMatch(html, /https?:\/\/(?!127\.0\.0\.1)/);
  assert.doesNotMatch(html, /innerHTML/);
  assert.match(html, /<noscript><p>[^<]*requires JavaScript/);
  // The script is inside a template string: check that what is served still parses.
  new Function(html.match(/<script>([\s\S]*)<\/script>/)[1]);
});

test('page carries security headers', async () => {
  const { headers } = await fetch(url);
  assert.equal(headers.get('content-security-policy'),
    "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'");
  assert.equal(headers.get('x-content-type-options'), 'nosniff');
});

test('writes are refused', async () => {
  for (const method of ['POST', 'PUT', 'DELETE', 'HEAD', 'OPTIONS']) {
    for (const target of [url, `${url}api/status`]) {
      assert.equal((await fetch(target, { method })).status, 404, `${method} ${target}`);
    }
  }
});

test('other paths are not found', async () => {
  for (const path of ['favicon.ico', 'api', 'api/status/', '.ggwp/state.db']) {
    assert.equal((await fetch(url + path)).status, 404, path);
  }
});

test('a foreign Host header is refused', async () => {
  for (const host of ['evil.example', `evil.example:${port}`, '127.0.0.1', `127.0.0.1:${port + 1}`]) {
    const { status: code, body } = await get('/api/status', host);
    assert.equal(code, 403, host);
    assert.doesNotMatch(body, /coverage/);
  }
  for (const host of [`127.0.0.1:${port}`, `localhost:${port}`]) {
    assert.equal((await get('/api/status', host)).status, 200, host);
  }
});

test('status reads while another process holds the write lock', () => {
  const writer = openDb(dir);
  const reader = openDb(dir);
  try {
    reader.exec('PRAGMA busy_timeout=0');
    writer.exec('BEGIN IMMEDIATE');
    assert.equal(status(reader).coverage.total, 2);
    assert.equal(reader.isTransaction, false);
  } finally {
    writer.close();
    reader.close();
  }
});

test('a broken config answers 500 and the board keeps serving', async () => {
  writeAgents(dir, { limits: { parallel: 0 } });
  try {
    const response = await fetch(`${url}api/status`);
    assert.equal(response.status, 500);
    assert.match(await response.text(), /limits\.parallel/);
  } finally {
    writeAgents(dir, { limits: { parallel: 5 } });
  }
  assert.equal((await fetch(`${url}api/status`)).status, 200);
});

test('ggwp board prints its url and serves until interrupted', { timeout: 30_000 }, async () => {
  const child = spawn(process.execPath, [BIN, 'board', '--port', '0'], { cwd: dir, env: { ...process.env, GGWP_WORKER: '' } });
  try {
    const [line] = await once(child.stdout, 'data');
    const printed = String(line).trim();
    assert.match(printed, /^http:\/\/127\.0\.0\.1:\d+$/);
    assert.equal((await fetch(`${printed}/api/status`)).status, 200);
  } finally {
    child.kill('SIGINT');
    await once(child, 'exit');
  }
});

test('ggwp board fails clearly on a busy port, a bad port or no project', () => {
  const busy = ggwp(dir, 'board', '--port', String(port));
  assert.equal(busy.code, 1);
  assert.match(busy.stderr, new RegExp(`port ${port} is already in use`));
  assert.equal(ggwp(dir, 'board', '--port', 'abc').code, 2);
  assert.equal(ggwp(dir, 'board', '--port', '70000').code, 2);
  assert.equal(ggwp(tmpProject(), 'board').code, 1);
});
