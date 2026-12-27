import { existsSync, realpathSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import {
  attributionHits, changedFiles, changedSince, isAncestor, logTail, runChecks, touchesProtected, touchesRisk,
} from './gate.js';
import {
  checkoutState, createWorktree, discardUncommitted, fastForward, hasNewCommits, headOf, mergeBaseIn, onTaskBranch,
  removeWorktree, writeDiff,
} from './git.js';
import { addDiscovered, block, fail, getTask, move, record, requeue, update } from './tasks.js';
import { startWorker } from './worker.js';

const LEFT_BRANCH = 'worker left the task branch';

/**
 * Takes one task as far as it can go: done, blocked, or waiting for the owner.
 * `resume` continues a reviewed task at the merge. Resolves to a reason when the scheduler must pause.
 */
export async function runTask(ctx, id, { resume }) {
  const { db, projectDir, base } = ctx;
  update(db, id, resume ? { pid: process.pid, needs_you: null } : { pid: process.pid });
  try {
    const job = { ...ctx, ctx, id, cwd: createWorktree(projectDir, id, base).dir };
    if (resume) await land(job);
    else move(db, id, 'in_progress');
    // Each step returns false once it has sent the task back or stopped it; the status says which.
    if (statusOf(job) === 'in_progress') await work(job);
    return undefined;
  } catch (err) {
    return giveBack(db, id, err.message);
  } finally {
    update(db, id, { pid: null });
  }
}

const statusOf = ({ db, id }) => getTask(db, id).status;

async function work(job) {
  const { db, id, projectDir, base, cwd } = job;
  if (!onTaskBranch(projectDir, id)) {
    block(db, id, LEFT_BRANCH);
    return;
  }
  const { acceptance_tests, protected_files } = getTask(db, id);
  // Once only, whatever `attempts` says: a second baseline would hide what the developer changed since the first.
  let needsTests = acceptance_tests && !lastDetail(job, 'tests-written');
  // Commits of an earlier run count once: the developer may find nothing left to do.
  const known = JSON.parse(protected_files ?? '[]');
  job.earlierWork = changedFiles(cwd, base).some((f) => !known.includes(f));

  while (statusOf(job) === 'in_progress') {
    if (needsTests) {
      if (!await writeTests(job)) continue;
      needsTests = false;
    }
    if (await develop(job) && await verify(job) && await review(job)) await land(job);
  }
}

/** An error that is nobody's failed attempt: the task goes back to todo and waits for the owner. */
function giveBack(db, id, message) {
  const { status, note } = getTask(db, id);
  if (['done', 'dropped', 'blocked'].includes(status)) {
    // The owner dropped it meanwhile, or only the cleanup failed.
    record(db, id, 'error', message);
    return undefined;
  }
  // The code will change again, so an approval must not survive: requeue resets it.
  if (status === 'review') requeue(db, id, note);
  if (status !== 'todo') move(db, id, 'todo', { detail: message });
  update(db, id, { needs_you: message });
  return message;
}

function waitForOwner({ db, id }, why) {
  update(db, id, { needs_you: why });
  record(db, id, 'waiting', why);
  return false;
}

function failed({ db, id, limits }, detail, logPath) {
  fail(db, id, detail, logPath, limits.retries);
  return false;
}

/** Runs a worker that reports; returns its report, or null when the task was blocked. */
async function runWriter(job, role, prompt) {
  const { db, id, cwd, projectDir } = job;
  const result = await startWorker(role, { task: { id }, cwd, projectDir, prompt }).done;
  if (result.kind === 'error') throw new Error(result.message);
  const { report } = result;
  record(db, id, 'report', JSON.stringify({ role, ...report }));
  for (const item of report.discovered) addDiscovered(db, item);

  const problem = report.needs_help?.trim() || (onTaskBranch(projectDir, id) ? null : LEFT_BRANCH);
  if (!problem) return report;
  block(db, id, problem);
  return null;
}

async function writeTests(job) {
  const { db, id, base, cwd } = job;
  const report = await runWriter(job, 'test-writer', taskPrompt(getTask(db, id)));
  if (!report) return false;
  if (!hasNewCommits(cwd, base)) return failed(job, 'no commit');

  const root = realpathSync(cwd);
  const files = report.test_files.map((f) => relative(root, resolve(root, f)));
  update(db, id, { protected_files: JSON.stringify(files) });
  // The developer's changes to these files are measured from here.
  record(db, id, 'tests-written', headOf(cwd));
  return true;
}

async function develop(job) {
  const { base, cwd, earlierWork } = job;
  const before = headOf(cwd);
  if (!await runWriter(job, 'developer', developerPrompt(job))) return false;
  job.earlierWork = false;
  const committed = hasNewCommits(cwd, base) && (earlierWork || headOf(cwd) !== before);
  return committed || failed(job, 'no commit');
}

/** Runs the project's checks on exactly what is committed, and remembers which commit passed. */
async function passesChecks(job) {
  const { db, id, projectDir, cwd } = job;
  discardUncommitted(projectDir, id);
  const commit = headOf(cwd);
  const result = await runChecks(projectDir, cwd, id);
  if (result.infra) throw new Error(result.failed);
  if (!result.ok) return failed(job, `checks failed: ${result.failed}`, result.logPath);
  record(db, id, 'checks-passed', commit, result.logPath);
  return true;
}

async function verify(job) {
  const { db, id, base, cwd } = job;
  move(db, id, 'testing');
  if (!await passesChecks(job)) return false;
  const attributed = attributionHits(cwd, base);
  if (attributed.length) return failed(job, `ai attribution in commit: ${attributed.join(', ')}`);
  const written = lastDetail(job, 'tests-written');
  const protectedFiles = JSON.parse(getTask(db, id).protected_files ?? '[]');
  const changed = written ? touchesProtected(changedSince(cwd, written), protectedFiles) : [];
  if (written && !isAncestor(cwd, written)) changed.push('history with the acceptance tests was rewritten');
  return !changed.length || failed(job, `changed protected tests: ${changed.join(', ')}`);
}

const listFindings = (findings) => findings.map((f) => `- ${f.file}: ${f.summary}`).join('\n');

async function review(job) {
  const { db, id, projectDir, base, cwd } = job;
  move(db, id, 'review');
  const { n } = db.prepare("SELECT COUNT(*) AS n FROM events WHERE task_id = ? AND kind = 'review'").get(id);
  const logs = join(projectDir, '.ggwp/logs');
  const diff = join(logs, `${id}-review-${n}.diff`);
  writeDiff(cwd, base, diff);

  const { done } = startWorker('reviewer', {
    task: { id }, cwd, projectDir, prompt: reviewerPrompt(getTask(db, id), diff), addDirs: [logs],
  });
  const result = await done;
  if (result.kind === 'error') throw new Error(result.message);
  const of = (severity) => result.findings.filter((f) => f.severity === severity);
  if (of('note').length) record(db, id, 'review-notes', listFindings(of('note')));
  return !of('critical').length || failed(job, `critical review findings:\n${listFindings(of('critical'))}`);
}

async function land(job) {
  const { ctx, db, id, base, cwd, risk_paths } = job;
  if (!hasNewCommits(cwd, base)) return failed(job, 'no commit'); // the branch was lost while waiting
  if (touchesRisk(changedFiles(cwd, base), risk_paths).length && !getTask(db, id).risk_approved) {
    return waitForOwner(job, 'risk approval');
  }
  const merged = ctx.merges.then(() => merge(job));
  ctx.merges = merged.catch(() => {}); // a failed merge must not stop the queue
  return merged;
}

/** Only ever runs alone. Base moves to the very commit whose checks passed. */
async function merge(job) {
  const { db, id, projectDir, base, cwd } = job;
  if (statusOf(job) !== 'review') return false; // dropped while it stood in the queue
  discardUncommitted(projectDir, id);
  if (mergeBaseIn(cwd, base, { keepConflict: true }) === 'conflict') {
    requeue(db, id, `merge conflict with ${base}: the merge is in progress in your working directory. `
      + 'Resolve the conflict markers, `git add` the files and finish with `git commit --no-edit`.');
    return false;
  }
  const commit = headOf(cwd);
  if (commit !== lastDetail(job, 'checks-passed') && !await passesChecks(job)) return false;

  const state = checkoutState(projectDir, base);
  if (state !== 'clean') return waitForOwner(job, `merge deferred: ${state}`);
  if (statusOf(job) !== 'review') return false; // dropped during the checks
  if (!fastForward(projectDir, commit)) return waitForOwner(job, 'merge deferred: fast-forward failed');
  move(db, id, 'done', { detail: commit });
  removeWorktree(projectDir, id);
  return true;
}

const lastDetail = ({ db, id }, kind) => db.prepare(
  'SELECT detail FROM events WHERE task_id = ? AND kind = ? ORDER BY id DESC LIMIT 1',
).get(id, kind)?.detail;

const section = (title, body) => (body ? `\n\n## ${title}\n${body}` : '');

const taskPrompt = (task) => `# ${task.id}: ${task.title}${section('Description', task.description)}`
  + `${section('Acceptance', task.acceptance)}${section('Note', task.note)}`;

/** Why the task last came back: what failed, with the end of its log. */
function lastFailure({ db, id }, note) {
  const last = db.prepare(`SELECT detail, log_path FROM events WHERE task_id = ? AND detail IS NOT NULL
    AND kind IN ('in_progress', 'blocked') ORDER BY id DESC LIMIT 1`).get(id);
  if (!last || last.detail === note) return ''; // a requeue: the note says it already
  // The prompt is one process argument: no NUL, and a line can be any length.
  const log = last.log_path && existsSync(last.log_path)
    ? `\n\nEnd of the log:\n${logTail(last.log_path).replaceAll('\0', '').slice(-8000)}` : '';
  return last.detail + log;
}

function developerPrompt(job) {
  const task = getTask(job.db, job.id);
  const files = JSON.parse(task.protected_files ?? '[]').map((f) => `- ${f}`).join('\n');
  return taskPrompt(task)
    + section('Acceptance tests: do not modify these files', files)
    + section('The previous attempt was sent back', lastFailure(job, task.note));
}

const reviewerPrompt = (task, diff) => `# ${task.id}: ${task.title}${section('Acceptance', task.acceptance)}`
  + section('Diff to review', diff)
  + section('Planned paths (a hint, changes elsewhere are allowed)', JSON.parse(task.paths).join('\n'));
