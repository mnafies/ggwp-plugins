import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import { loadProject } from './config.js';

const STEPS = ['install', 'build', 'lint', 'test'];
const ATTRIBUTION = /co-authored-by:.*(claude|anthropic)|generated with|🤖/i;

export function runChecks(projectDir, cwd, label) {
  // A missing project.json is "no test command"; an unreadable one is still a config error.
  const commands = existsSync(join(projectDir, '.ggwp/project.json')) ? loadProject(projectDir) : {};
  const logs = join(projectDir, '.ggwp/logs');
  mkdirSync(logs, { recursive: true });
  const stamp = new Date().toISOString().replaceAll(':', '-');
  const logPath = join(logs, `${label.replace(/[^\w.-]/g, '-')}-${stamp}.log`);

  if (!commands.test?.trim()) {
    appendFileSync(logPath, 'no test command\n');
    return { ok: false, failed: 'no test command', logPath };
  }

  // The commands write to the file directly: output stays interleaved and unbounded.
  const log = openSync(logPath, 'a');
  try {
    for (const step of STEPS.filter((s) => commands[s].trim())) {
      writeSync(log, `== ${step}: ${commands[step]}\n`);
      const r = spawnSync('sh', ['-c', commands[step]], { cwd, stdio: ['ignore', log, log] });
      if (r.status !== 0) {
        writeSync(log, `== ${step} failed: ${r.error?.message ?? r.signal ?? `exit ${r.status}`}\n`);
        return { ok: false, failed: step, logPath };
      }
    }
    return { ok: true, failed: null, logPath };
  } finally {
    closeSync(log);
  }
}

/** NUL-separated output of a git command over base..HEAD or base...HEAD. */
function gitList(cwd, base, range, ...args) {
  // An empty base would mean HEAD..HEAD: nothing to check, so everything would pass.
  if (!base) throw new Error('no base branch to compare against');
  return execFileSync('git', [...args, '-z', '--end-of-options', `${base}${range}HEAD`, '--'], {
    cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'],
  }).split('\0');
}

// --no-renames: a renamed file must also be listed under its old, possibly protected, name.
export const changedFiles = (cwd, base) =>
  gitList(cwd, base, '...', 'diff', '--name-only', '--no-renames').filter(Boolean);

export const touchesProtected = (files, protectedFiles) => files.filter((f) => protectedFiles.includes(f));

export const touchesRisk = (files, riskGlobs) => files.filter((f) => riskGlobs.some((g) => globMatch(g, f)));

export function attributionHits(cwd, base) {
  // -z with this format yields subject, message, subject, message, ...
  const fields = gitList(cwd, base, '..', 'log', '--no-show-signature', '--format=%s%x00%B');
  const hits = [];
  for (let i = 0; i + 1 < fields.length; i += 2) {
    if (ATTRIBUTION.test(fields[i + 1])) hits.push(fields[i]);
  }
  return hits;
}

// A `**` that is a whole segment may also match no segment at all.
const GLOB_TOKENS = /(?<![^/])\*\*\/|\/\*\*$|\*\*|\*|\?|[.+^${}()|[\]\\]/g;
const GLOB_PARTS = { '**/': '(?:.*/)?', '/**': '(?:/.*)?', '**': '.*', '*': '[^/]*', '?': '[^/]' };

export function globMatch(glob, path) {
  const source = glob.replace(GLOB_TOKENS, (token) => GLOB_PARTS[token] ?? `\\${token}`);
  return new RegExp(`^${source}$`, 'su').test(path);
}
