import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ConfigError, loadAgents, loadProject } from './config.js';
import { openDb } from './db.js';

const IGNORED = 'state.db*\nlogs/\nworktrees/\ntmp/\n';

const commands = {
  init(dir) {
    openDb(dir).close();
    const ignore = join(dir, '.ggwp/.gitignore');
    if (!existsSync(ignore)) writeFileSync(ignore, IGNORED);
  },
  'config check'(dir) {
    loadAgents(dir);
    // project.json is written by initiate, which runs after setup's check.
    if (existsSync(join(dir, '.ggwp/project.json'))) loadProject(dir);
  },
};

const args = process.argv.slice(2);
const command = commands[args.join(' ')];

if (!command) {
  console.error(`usage: ggwp <${Object.keys(commands).join(' | ')}>`);
  process.exitCode = 2;
} else {
  try {
    command(process.cwd());
  } catch (err) {
    if (!(err instanceof ConfigError)) throw err;
    console.error(err.message);
    process.exitCode = 1;
  }
}
