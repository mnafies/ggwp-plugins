import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { ConfigError, loadAgents, loadProject } from './config.js';
import { openDb } from './db.js';
import { TaskError, addFix, approveDoc, importPlan, status } from './tasks.js';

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

function summary({ columns, coverage, needs_you, complete }) {
  return [
    `coverage: ${coverage.with_task}/${coverage.total} with task, ${coverage.proven}/${coverage.total} proven${complete ? ' (complete)' : ''}`,
    ...Object.entries(columns).map(([name, tasks]) => `${name}: ${tasks.length}`),
    needs_you.length ? 'needs you:' : 'needs you: nothing',
    ...needs_you.map((t) => `  ${t.id} ${t.reason ?? ''}`),
  ].join('\n');
}

const text = { type: 'string' };

// args: number of positionals; owner: refused when called from a worker.
const commands = {
  init: {
    run: (dir) => withDb(dir, () => {}),
  },
  'config check': {
    run(dir) {
      loadAgents(dir);
      // project.json is written by initiate, which runs after setup's check.
      if (existsSync(join(dir, '.ggwp/project.json'))) loadProject(dir);
    },
  },
  'doc approve': {
    args: 1,
    owner: true,
    run: (dir, [path]) => withDb(dir, (db) => approveDoc(db, path)),
  },
  import: {
    args: 1,
    run(dir, [file]) {
      const plan = readPlan(resolve(dir, file));
      withDb(dir, (db) => console.log(importPlan(db, plan).tasks.join('\n')));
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
  status: {
    options: { json: { type: 'boolean' } },
    run(dir, _, { json }) {
      const result = withDb(dir, status);
      console.log(json ? JSON.stringify(result) : summary(result));
    },
  },
};

function main(argv) {
  const name = [argv.slice(0, 2).join(' '), argv[0]].find((key) => Object.hasOwn(commands, key));
  if (name === undefined) throw new UsageError();
  const { args = 0, options = {}, owner, run } = commands[name];

  let parsed;
  try {
    parsed = parseArgs({ args: argv.slice(name.split(' ').length), options, allowPositionals: true });
  } catch (err) {
    throw new UsageError(err.message);
  }
  if (parsed.positionals.length !== args) throw new UsageError(`${name}: expected ${args} argument(s)`);

  if (owner && process.env.GGWP_WORKER === '1') {
    console.error(`${name}: only the owner can do this, not a worker`);
    process.exitCode = 3;
    return;
  }
  run(process.cwd(), parsed.positionals, parsed.values);
}

try {
  main(process.argv.slice(2));
} catch (err) {
  if (err instanceof UsageError) {
    if (err.message) console.error(err.message);
    console.error(`usage: ggwp <${Object.keys(commands).join(' | ')}>`);
    process.exitCode = 2;
  } else if (err instanceof ConfigError || err instanceof TaskError) {
    console.error(err.message);
    process.exitCode = 1;
  } else {
    throw err;
  }
}
