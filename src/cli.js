import { once } from 'node:events';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { startBoard } from './board.js';
import { ConfigError, loadAgents, loadProject } from './config.js';
import { openDb } from './db.js';
import { logTail, runChecks } from './gate.js';
import { overview } from './progress.js';
import { AlreadyRunning, runScheduler } from './scheduler.js';
import {
  TaskError, addFix, approveDoc, approveRisk, drop, importPlan, keep, record, redirect, waive,
} from './tasks.js';

class UsageError extends Error {}

function withDb(dir, fn) {
  const db = openDb(dir);
  try {
    return fn(db);
  } finally {
    db.close();
  }
}

function readPlan(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (err) {
    throw new TaskError(`${path}: ${err.message}`);
  }
}

function monitor(dir) {
  // Setup writes agents.json after init, and status must work before that.
  const { limits } = existsSync(join(dir, '.ggwp/agents.json')) ? loadAgents(dir) : { limits: { parallel: 1 } };
  return withDb(dir, (db) => overview(db, limits));
}

function summary({ columns, coverage, needs_you, complete, progress, usage }) {
  const { percent, done, total, eta_ms } = progress;
  const left = eta_ms ? `, about ${Math.ceil(eta_ms / 60_000)} min of work left` : '';
  return [
    `progress: ${percent}% (${done}/${total} tasks done${left})`,
    `usage: ${usage.runs} worker runs, ${usage.output_tokens} output tokens, $${usage.cost_usd.toFixed(2)} at API prices`,
    `coverage: ${coverage.with_task}/${coverage.total} with task, ${coverage.proven}/${coverage.total} proven${complete ? ' (complete)' : ''}`,
    ...Object.entries(columns).map(([name, tasks]) => `${name}: ${tasks.length}`),
    needs_you.length ? 'needs you:' : 'needs you: nothing',
    ...needs_you.map((t) => `  ${t.id} ${t.reason ?? ''}`),
  ].join('\n');
}

const text = { type: 'string' };

const decisions = {
  redirect: { option: 'note', act: redirect },
  drop: { option: 'reason', act: drop },
  'approve-risk': { act: approveRisk },
  keep: { act: keep },
};

function required(name, values, option) {
  if (!values[option]?.trim()) throw new UsageError(`${name} needs --${option}`);
  return values[option];
}

// args: number of positionals; creates: runs without the state database.
const commands = {
  init: {
    creates: true,
    run: (dir) => withDb(dir, () => {}),
  },
  'config check': {
    creates: true,
    run(dir) {
      loadAgents(dir);
      // project.json is written by initiate, which runs after setup's check.
      if (existsSync(join(dir, '.ggwp/project.json'))) loadProject(dir);
    },
  },
  'doc approve': {
    args: 1,
    run: (dir, [path]) => withDb(dir, (db) => approveDoc(db, path, dir)),
  },
  import: {
    args: 1,
    run(dir, [file]) {
      const plan = readPlan(resolve(dir, file));
      withDb(dir, (db) => console.log(importPlan(db, plan, dir).tasks.join('\n')));
    },
  },
  fix: {
    options: { title: text, description: text, acceptance: text, paths: text },
    run(dir, _, { title, description, acceptance, paths }) {
      if (!title || !description || !acceptance) {
        throw new UsageError('fix needs --title, --description and --acceptance');
      }
      const list = paths?.split(',').map((p) => p.trim()).filter(Boolean);
      withDb(dir, (db) => console.log(addFix(db, { title, description, acceptance, paths: list })));
    },
  },
  decide: {
    args: 2,
    options: { note: text, reason: text },
    run(dir, [id, action], values) {
      if (!Object.hasOwn(decisions, action)) {
        throw new UsageError(`decide: action must be one of ${Object.keys(decisions).join(', ')}`);
      }
      const { option, act } = decisions[action];
      const value = option && required(`decide ${action}`, values, option);
      withDb(dir, (db) => act(db, id, value));
    },
  },
  waive: {
    args: 1,
    options: { reason: text },
    run(dir, [id], values) {
      const reason = required('waive', values, 'reason');
      withDb(dir, (db) => waive(db, id, reason));
    },
  },
  check: {
    creates: true, // a worker's worktree has no state database
    async run(dir) {
      const projectDir = process.env.GGWP_PROJECT_DIR || dir;
      loadProject(projectDir);
      const { ok, failed, logPath } = await runChecks(projectDir, dir, `check-${process.env.GGWP_TASK || 'manual'}`);
      if (ok) {
        console.log('checks passed');
        return;
      }
      console.error(`checks failed: ${failed}\n${logTail(logPath)}`);
      process.exitCode = 1;
    },
  },
  baseline: {
    async run(dir) {
      const { ok, failed, logPath } = await runChecks(dir, dir, 'baseline');
      withDb(dir, (db) => record(db, null, 'baseline', failed, logPath));
      if (!ok) {
        console.error(`baseline failed: ${failed} (log: ${logPath})`);
        process.exitCode = 1;
      }
    },
  },
  run: {
    async run(dir) {
      const { stopped, reason } = await runScheduler(dir);
      console.log(reason ? `${stopped}: ${reason.replace(/\s+/g, ' ')}` : stopped);
      console.log(summary(monitor(dir)));
    },
  },
  board: {
    options: { port: text },
    async run(dir, _, { port }) {
      if (port !== undefined && !(/^\d+$/.test(port) && Number(port) <= 65535)) {
        throw new UsageError('board: --port must be a number from 0 to 65535');
      }
      const server = startBoard(dir, port === undefined ? undefined : Number(port));
      try {
        await once(server, 'listening');
      } catch (err) {
        throw new TaskError(err.code === 'EADDRINUSE'
          ? `board: port ${err.port} is already in use; choose another with --port`
          : `board: ${err.message}`);
      }
      console.log(`http://127.0.0.1:${server.address().port}`);
    },
  },
  status: {
    options: { json: { type: 'boolean' } },
    run(dir, _, { json }) {
      const result = monitor(dir);
      console.log(json ? JSON.stringify(result) : summary(result));
    },
  },
};

async function main(argv) {
  const name = [argv.slice(0, 2).join(' '), argv[0]].find((key) => Object.hasOwn(commands, key));
  if (name === undefined) throw new UsageError();
  const { args = 0, options = {}, creates, run } = commands[name];

  let parsed;
  try {
    parsed = parseArgs({ args: argv.slice(name.split(' ').length), options, allowPositionals: true });
  } catch (err) {
    throw new UsageError(err.message);
  }
  if (parsed.positionals.length !== args) throw new UsageError(`${name}: expected ${args} argument(s)`);

  // Task state and owner decisions are out of a worker's reach.
  if (process.env.GGWP_WORKER === '1' && name !== 'check') {
    console.error(`${name}: workers may only run "ggwp check", the rest is for the owner`);
    process.exitCode = 3;
    return;
  }
  // Opening the database would create it: a wrong directory must not become a project.
  if (!creates && !existsSync(join(process.cwd(), '.ggwp/state.db'))) {
    throw new TaskError('no ggwp project here: run "ggwp init" first');
  }
  await run(process.cwd(), parsed.positionals, parsed.values);
}

try {
  await main(process.argv.slice(2));
} catch (err) {
  if (err instanceof UsageError) {
    if (err.message) console.error(err.message);
    console.error(`usage: ggwp <${Object.keys(commands).join(' | ')}>`);
    process.exitCode = 2;
  } else if (err instanceof ConfigError || err instanceof TaskError) {
    console.error(err.message);
    process.exitCode = 1;
  } else if (err instanceof AlreadyRunning) {
    console.error(err.message);
    process.exitCode = 4;
  } else {
    throw err;
  }
}
