#!/usr/bin/env node
// Stands in for `claude -p` in tests: plays the next entry of GGWP_STUB_PLAN for this role and task.
import { execFileSync, spawn } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

/** Parallel workers share the counter file, so it is updated under a mkdir lock. */
function take(planPath, key) {
  const lock = `${planPath}.lock`;
  for (;;) {
    try {
      mkdirSync(lock);
      break;
    } catch (err) {
      if (err.code !== 'EEXIST') throw err;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
    }
  }
  try {
    const usedPath = `${planPath}.used`;
    const used = existsSync(usedPath) ? JSON.parse(readFileSync(usedPath, 'utf8')) : {};
    const index = used[key] ?? 0;
    const entry = JSON.parse(readFileSync(planPath, 'utf8'))[key]?.[index];
    if (entry) writeFileSync(usedPath, JSON.stringify({ ...used, [key]: index + 1 }));
    return entry;
  } finally {
    rmdirSync(lock);
  }
}

async function main(planPath) {
  const key = `${process.env.GGWP_ROLE}:${process.env.GGWP_TASK}`;
  const entry = take(planPath, key);
  // What each worker was started with, one JSON line per call.
  appendFileSync(`${planPath}.calls`, `${JSON.stringify({ key, args: process.argv.slice(2) })}\n`);
  if (!entry) {
    process.stderr.write(`stub: no entry left for ${key}\n`);
    process.exitCode = 1;
    return;
  }
  const written = [];
  for (const [path, content] of Object.entries(entry.files ?? {})) {
    const target = resolve(path);
    mkdirSync(dirname(target), { recursive: true });
    if (content === null) rmSync(target);
    else writeFileSync(target, content);
    if (!relative(process.cwd(), target).startsWith('..')) written.push(target);
  }
  if (entry.commit) {
    execFileSync('git', ['add', '--', ...written]);
    execFileSync('git', [
      '-c', 'user.name=ggwp stub', '-c', 'user.email=stub@example.invalid',
      '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null',
      'commit', '-q', ...(entry.amend ? ['--amend', '--no-edit'] : ['-m', entry.message ?? `stub ${key}`]),
    ]);
  }
  // A child that outlives the stub and keeps its output pipes open.
  if (entry.spawn_background_ms) {
    const child = spawn(process.execPath, ['-e', `setTimeout(() => {}, ${Number(entry.spawn_background_ms)})`],
      { stdio: 'inherit' });
    writeFileSync('background.pid', String(child.pid));
    child.unref();
  }
  for (const event of entry.events ?? []) process.stdout.write(`${JSON.stringify(event)}\n`);
  if (entry.sleep_ms) await sleep(entry.sleep_ms);
  process.stdout.write(entry.raw ?? JSON.stringify({
    type: 'result', is_error: !!entry.is_error, structured_output: entry.result, ...entry.totals,
  }));
  process.exitCode = entry.exit ?? 0;
}

// Without a plan there is nothing to play (the test runner may load this file too).
if (process.env.GGWP_STUB_PLAN) await main(process.env.GGWP_STUB_PLAN);
