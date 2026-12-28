import { spawnSync } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import { join } from 'node:path';

/** Runs git and returns its result; any exit status not listed in `ok` throws with git's stderr. */
function run(cwd, args, ok = [0]) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (r.error) throw r.error;
  if (!ok.includes(r.status)) {
    throw new Error(`git ${args.join(' ')} failed: ${(r.stderr || r.stdout).trim() || r.signal}`);
  }
  return r;
}

const paths = (projectDir, taskId) => ({
  dir: join(projectDir, '.ggwp/worktrees', taskId),
  branch: `ggwp/${taskId}`,
});

const branchExists = (cwd, branch) =>
  run(cwd, ['show-ref', '--verify', '--quiet', `refs/heads/${branch}`], [0, 1]).status === 0;

function isWorktree(projectDir, dir) {
  if (!existsSync(dir)) return false;
  // git lists resolved paths, on Windows with forward slashes.
  const real = (path) => existsSync(path) && realpathSync.native(path);
  const wanted = real(dir);
  return run(projectDir, ['worktree', 'list', '--porcelain', '-z']).stdout.split('\0')
    .some((line) => line.startsWith('worktree ') && real(line.slice(9)) === wanted);
}

export function createWorktree(projectDir, taskId, base) {
  const { dir, branch } = paths(projectDir, taskId);
  run(projectDir, ['worktree', 'prune']);
  if (!isWorktree(projectDir, dir)) {
    // An existing branch holds earlier work: attach it as it is, never reset it.
    const from = branchExists(projectDir, branch) ? [dir, branch] : ['-b', branch, dir, base];
    run(projectDir, ['worktree', 'add', ...from]);
  }
  return { dir, branch };
}

/** A worker can switch branches, which leaves its commits outside ggwp/<taskId>. */
export function onTaskBranch(projectDir, taskId) {
  const { dir, branch } = paths(projectDir, taskId);
  // Exit 1 is a detached HEAD.
  return isWorktree(projectDir, dir)
    && run(dir, ['symbolic-ref', '-q', 'HEAD'], [0, 1]).stdout.trim() === `refs/heads/${branch}`;
}

export function removeWorktree(projectDir, taskId) {
  const { dir, branch } = paths(projectDir, taskId);
  run(projectDir, ['worktree', 'prune']);
  if (isWorktree(projectDir, dir)) run(projectDir, ['worktree', 'remove', '--force', dir]);
  if (branchExists(projectDir, branch)) run(projectDir, ['branch', '-D', branch]);
}

export const hasNewCommits = (cwd, base) =>
  Number(run(cwd, ['rev-list', '--count', '--end-of-options', `${base}..HEAD`, '--']).stdout) > 0;

export const headOf = (cwd) => run(cwd, ['rev-parse', '--verify', 'HEAD']).stdout.trim();

/** Leaves exactly what is committed, plus ignored files such as installed dependencies. */
export function discardUncommitted(projectDir, taskId) {
  // Without its .git file the worktree directory resolves to the owner's repository.
  if (!onTaskBranch(projectDir, taskId)) throw new Error(`${taskId}: worktree is not on its task branch`);
  const { dir } = paths(projectDir, taskId);
  run(dir, ['reset', '-q', '--hard']);
  run(dir, ['clean', '-ffdq']);
}

export function writeDiff(cwd, base, path) {
  run(cwd, ['diff', '--no-color', '--no-ext-diff', `--output=${path}`, '--end-of-options', `${base}...HEAD`, '--']);
}

/** keepConflict leaves a conflicting merge in progress, for a worker that may commit but not merge. */
export function mergeBaseIn(cwd, base, { keepConflict = false } = {}) {
  const fallback = { 'user.name': 'ggwp', 'user.email': 'ggwp@localhost' };
  const identity = Object.entries(fallback).flatMap(([key, value]) =>
    run(cwd, ['config', key], [0, 1]).status === 0 ? [] : ['-c', `${key}=${value}`]);
  const merging = () => run(cwd, ['rev-parse', '-q', '--verify', 'MERGE_HEAD'], [0, 1]).status === 0;
  const wasMerging = merging();

  // --ff: the owner's merge.ff=only would refuse every merge of a diverged base.
  const args = [
    ...identity, 'merge', '--ff', '--no-edit', '--no-rerere-autoupdate', '--end-of-options', base,
  ];
  const r = run(cwd, args, [0, 1, 2, 128]);
  if (r.status === 0) return 'ok';

  // A merge that was already in progress is not ours to abort.
  const conflict = !wasMerging && run(cwd, ['diff', '--name-only', '--diff-filter=U']).stdout !== '';
  if (!wasMerging && merging() && !(conflict && keepConflict)) run(cwd, ['merge', '--abort']);
  if (conflict) return 'conflict';
  throw new Error(`git ${args.join(' ')} failed: ${(r.stderr || r.stdout).trim()}`);
}

export function checkoutState(projectDir, base) {
  // Exit 1 is a detached HEAD.
  const head = run(projectDir, ['symbolic-ref', '-q', 'HEAD'], [0, 1]).stdout.trim();
  if (head !== `refs/heads/${base}`) return 'wrong-branch';
  // Explicit flag: status.showUntrackedFiles=no must not hide the owner's new files.
  const status = run(projectDir, ['status', '--porcelain', '--untracked-files=normal']).stdout;
  return status === '' ? 'clean' : 'dirty';
}

/** Tracked files that differ from HEAD, as git status lists them. */
export const changedTracked = (cwd) =>
  run(cwd, ['status', '--porcelain', '--untracked-files=no', '--no-renames']).stdout
    .split('\n').filter(Boolean).map((line) => line.slice(3));

/**
 * Moves whatever is checked out in projectDir: call checkoutState first.
 * Returns `ok`, and git's `reason` when base did not move to the branch.
 */
export function fastForward(projectDir, branch) {
  // Ignored files are overwritten by default, and autostash would rewrite uncommitted work.
  // --no-squash: branch.<name>.mergeoptions=--squash exits 0 with HEAD unmoved and files staged.
  // Without the advice git's error comes first.
  const args = [
    '-c', 'advice.diverging=false', 'merge', '--ff-only', '--no-squash', '--no-overwrite-ignore', '--no-autostash',
    '--end-of-options', branch,
  ];
  const r = run(projectDir, args, [0, 1, 2, 128]);
  if (r.status !== 0) return { ok: false, reason: (r.stderr || r.stdout).trim() };
  // Exit 0 is not proof: the branch must really be in HEAD (a post-merge hook can move it back).
  const landed = ['merge-base', '--is-ancestor', '--end-of-options', branch, 'HEAD'];
  if (run(projectDir, landed, [0, 1]).status === 0) return { ok: true };
  return { ok: false, reason: 'the merge succeeded but HEAD does not contain it' };
}
