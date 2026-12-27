import { execFileSync, spawn } from 'node:child_process';
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import { loadAgents, loadProject } from './config.js';

const STEPS = ['install', 'build', 'lint', 'test'];
const ATTRIBUTION = /co-authored-by:.*(claude|anthropic)|generated with|🤖/i;

export async function runChecks(projectDir, cwd, label) {
  // A missing project.json is "no test command"; an unreadable one is still a config error.
  const commands = existsSync(join(projectDir, '.ggwp/project.json')) ? loadProject(projectDir) : {};
  const logs = join(projectDir, '.ggwp/logs');
  mkdirSync(logs, { recursive: true });
  const stamp = new Date().toISOString().replaceAll(':', '-');
  const logPath = join(logs, `${label.replace(/[^\w.-]/g, '-')}-${stamp}.log`);

  if (!commands.test?.trim()) {
    appendFileSync(logPath, 'no test command\n');
    return { ok: false, failed: 'no test command', logPath, infra: false };
  }

  const timeout = loadAgents(projectDir).limits.timeout_minutes * 60_000;

  // The commands write to the file directly: output stays interleaved and unbounded.
  const log = openSync(logPath, 'a');
  try {
    for (const step of STEPS.filter((s) => commands[s].trim())) {
      writeSync(log, `== ${step}: ${commands[step]}\n`);
      const { kind, reason } = await runCommand(commands[step], cwd, log, timeout);
      if (reason) {
        writeSync(log, `== ${step} failed: ${reason}\n`);
        const failed = kind ? `${kind}: ${step}` : step;
        return { ok: false, failed, logPath, infra: kind === 'infrastructure' };
      }
    }
    return { ok: true, failed: null, logPath, infra: false };
  } finally {
    closeSync(log);
  }
}

// Live child process-group ids. Detached groups do not get the terminal's or the parent's signals.
const running = new Set();
let forwarding = false;

function killGroup(pid) {
  try {
    process.kill(-pid, 'SIGKILL');
  } catch (err) {
    if (err.code !== 'ESRCH') throw err; // the group is already gone
  }
}

export function killRunningChecks() {
  for (const pid of running) killGroup(pid);
  running.clear();
}

function forwardSignals() {
  if (forwarding) return;
  forwarding = true;
  const onSignal = (signal) => {
    killRunningChecks();
    process.kill(process.pid, signal); // `once` already removed us, so this takes the default action
  };
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.once(signal, onSignal);
}

/** Resolves to {} on exit 0, else {reason} plus a kind for anything but a plain failure. */
function runCommand(command, cwd, log, timeout) {
  return new Promise((resolve) => {
    forwardSignals(); // before the spawn, so no child ever runs unguarded
    let child;
    try {
      // detached: the shell leads its own process group, so a timeout can kill its children too.
      child = spawn('sh', ['-c', command], { cwd, stdio: ['ignore', log, log], detached: true });
    } catch (err) {
      resolve({ kind: 'infrastructure', reason: err.message });
      return;
    }
    if (child.pid) running.add(child.pid); // no pid: the spawn failed and 'error' follows
    let timedOut = false;
    // Node fires a delay above 2^31-1 ms immediately.
    const timer = setTimeout(() => {
      timedOut = true;
      killGroup(child.pid);
    }, Math.min(timeout, 2 ** 31 - 1));
    const done = (result) => {
      clearTimeout(timer);
      running.delete(child.pid);
      resolve(result);
    };
    child.on('error', (err) => done({ kind: 'infrastructure', reason: err.message }));
    child.on('exit', (code, signal) => {
      if (timedOut) done({ kind: 'timeout', reason: 'timeout' });
      else done(code === 0 ? {} : { reason: signal ?? `exit ${code}` });
    });
  });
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
