import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  checkoutState, createWorktree, discardUncommitted, fastForward, hasNewCommits, mergeBaseIn,
  onTaskBranch, removeWorktree,
} from '../src/git.js';
import { git, ready, tmpProject } from './helpers.js';

function commit(dir, file, content) {
  writeFileSync(join(dir, file), content);
  git(dir, 'add', '-f', file);
  git(dir, 'commit', '-q', '-m', `edit ${file}`);
}

const head = (dir) => git(dir, 'rev-parse', 'HEAD');
const merging = (dir) => {
  try {
    git(dir, 'rev-parse', '-q', '--verify', 'MERGE_HEAD');
    return true;
  } catch {
    return false;
  }
};

test('worktree is created on its own branch and reused', () => {
  const p = tmpProject();
  const first = createWorktree(p, 'T-01', 'master');
  assert.deepEqual(first, { dir: join(p, '.ggwp/worktrees/T-01'), branch: 'ggwp/T-01' });
  assert.equal(git(first.dir, 'branch', '--show-current'), 'ggwp/T-01');
  writeFileSync(join(first.dir, 'wip.txt'), 'wip');

  assert.deepEqual(createWorktree(p, 'T-01', 'master'), first);
  assert.equal(readFileSync(join(first.dir, 'wip.txt'), 'utf8'), 'wip');
});

test('a lost worktree directory is re-attached to the existing branch', () => {
  const p = tmpProject();
  const { dir, branch } = createWorktree(p, 'T-01', 'master');
  commit(dir, 'a.txt', 'a');
  const tip = head(dir);
  rmSync(dir, { recursive: true });
  commit(p, 'b.txt', 'b');

  assert.deepEqual(createWorktree(p, 'T-01', 'master'), { dir, branch });
  assert.equal(git(dir, 'branch', '--show-current'), branch);
  assert.equal(head(dir), tip);
});

test('createWorktree throws with git stderr on an unknown base', () => {
  assert.throws(() => createWorktree(tmpProject(), 'T-01', 'nope'), /invalid reference: nope/);
});

test('removeWorktree drops the directory and branch, and is safe to repeat', () => {
  const p = tmpProject();
  const { dir } = createWorktree(p, 'T-01', 'master');
  commit(dir, 'a.txt', 'a'); // unmerged
  writeFileSync(join(dir, 'wip.txt'), 'wip'); // untracked

  removeWorktree(p, 'T-01');
  assert.equal(existsSync(dir), false);
  assert.equal(git(p, 'branch', '--list', 'ggwp/T-01'), '');
  removeWorktree(p, 'T-01');
});

test('removeWorktree deletes the branch when the directory is already gone', () => {
  const p = tmpProject();
  rmSync(createWorktree(p, 'T-01', 'master').dir, { recursive: true });
  removeWorktree(p, 'T-01');
  assert.equal(git(p, 'branch', '--list', 'ggwp/T-01'), '');
});

test('hasNewCommits', () => {
  const p = tmpProject();
  const { dir } = createWorktree(p, 'T-01', 'master');
  commit(p, 'b.txt', 'b');
  assert.equal(hasNewCommits(dir, 'master'), false);
  commit(dir, 'a.txt', 'a');
  assert.equal(hasNewCommits(dir, 'master'), true);
  assert.throws(() => hasNewCommits(dir, 'nope'), /nope/);
});

test('mergeBaseIn merges base and is ok when already up to date', () => {
  const p = tmpProject();
  const { dir } = createWorktree(p, 'T-01', 'master');
  assert.equal(mergeBaseIn(dir, 'master'), 'ok');
  commit(dir, 'a.txt', 'a');
  commit(p, 'b.txt', 'b');
  git(p, 'config', 'merge.ff', 'only');

  assert.equal(mergeBaseIn(dir, 'master'), 'ok');
  assert.equal(readFileSync(join(dir, 'b.txt'), 'utf8'), 'b');
  assert.equal(git(dir, 'log', '-1', '--format=%cn'), 'ggwp test');
});

test('mergeBaseIn falls back to the ggwp identity when none is configured', (t) => {
  const p = tmpProject();
  const { dir } = createWorktree(p, 'T-01', 'master');
  commit(dir, 'a.txt', 'a');
  commit(p, 'b.txt', 'b');
  git(p, 'config', '--unset', 'user.name');
  git(p, 'config', '--unset', 'user.email');
  // Hide the owner's global identity; child processes only see keys set on process.env itself.
  Object.assign(process.env, { GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' });
  t.after(() => {
    delete process.env.GIT_CONFIG_GLOBAL;
    delete process.env.GIT_CONFIG_NOSYSTEM;
  });

  assert.equal(mergeBaseIn(dir, 'master'), 'ok');
  assert.equal(git(dir, 'log', '-1', '--format=%cn <%ce>'), 'ggwp <ggwp@localhost>');
});

test('mergeBaseIn reports conflict and leaves no merge in progress', () => {
  const p = tmpProject();
  const { dir } = createWorktree(p, 'T-01', 'master');
  commit(dir, 'same.txt', 'task\n');
  commit(p, 'same.txt', 'base\n');
  const tip = head(dir);

  assert.equal(mergeBaseIn(dir, 'master'), 'conflict');
  assert.equal(merging(dir), false);
  assert.equal(head(dir), tip);
  assert.equal(git(dir, 'status', '--porcelain'), '');
});

test('mergeBaseIn throws on a failure that is not a conflict', () => {
  const p = tmpProject();
  const { dir } = createWorktree(p, 'T-01', 'master');
  assert.throws(() => mergeBaseIn(dir, 'nope'), /nope/);
  commit(dir, 'a.txt', 'a');
  commit(p, 'b.txt', 'b');
  writeFileSync(join(dir, 'b.txt'), 'untracked'); // merge would overwrite it

  assert.throws(() => mergeBaseIn(dir, 'master'), /overwritten/);
  assert.equal(readFileSync(join(dir, 'b.txt'), 'utf8'), 'untracked');
});

test('checkoutState', () => {
  const p = tmpProject();
  assert.equal(checkoutState(p, 'master'), 'clean');
  git(p, 'config', 'status.showUntrackedFiles', 'no');
  writeFileSync(join(p, 'x.txt'), 'x');
  assert.equal(checkoutState(p, 'master'), 'dirty');
  git(p, 'checkout', '-q', '-b', 'other');
  assert.equal(checkoutState(p, 'master'), 'wrong-branch'); // branch is checked first
  git(p, 'stash', '-q', '-u');
  assert.equal(checkoutState(p, 'master'), 'wrong-branch');
  git(p, 'checkout', '-q', '--detach', 'master');
  assert.equal(checkoutState(p, 'master'), 'wrong-branch');
});

test('ignored ggwp files do not make the checkout dirty', () => {
  const { dir } = ready();
  mkdirSync(join(dir, '.ggwp/logs'), { recursive: true });
  writeFileSync(join(dir, '.ggwp/logs/x.log'), 'x');
  createWorktree(dir, 'T-01', 'master');
  assert.equal(existsSync(join(dir, '.ggwp/state.db')), true);
  assert.equal(checkoutState(dir, 'master'), 'clean');
});

test('fastForward moves base only when it can', () => {
  const p = tmpProject();
  const { dir, branch } = createWorktree(p, 'T-01', 'master');
  commit(dir, 'a.txt', 'a');
  commit(p, 'b.txt', 'b');
  const before = head(p);

  const refused = fastForward(p, branch); // diverged
  assert.equal(refused.ok, false);
  assert.match(refused.reason, /^fatal: Not possible to fast-forward/);
  assert.equal(head(p), before);
  assert.equal(git(p, 'diff', 'HEAD'), '');

  assert.equal(mergeBaseIn(dir, 'master'), 'ok');
  assert.equal(fastForward(p, branch).ok, true);
  assert.equal(head(p), head(dir));
});

test('fastForward never overwrites an ignored file of the owner', () => {
  const p = tmpProject();
  commit(p, '.gitignore', '.env\n');
  const { dir, branch } = createWorktree(p, 'T-01', 'master');
  commit(dir, '.env', 'worker');
  writeFileSync(join(p, '.env'), 'owner');
  const before = head(p);

  const { ok, reason } = fastForward(p, branch);
  assert.equal(ok, false);
  assert.match(reason, /overwritten[\s\S]*\.env/);
  assert.equal(head(p), before);
  assert.equal(readFileSync(join(p, '.env'), 'utf8'), 'owner');
});

test('fastForward really moves HEAD when the owner configured squash merges', () => {
  const p = tmpProject();
  commit(p, '.gitignore', '.ggwp/worktrees/\n');
  const { dir, branch } = createWorktree(p, 'T-01', 'master');
  commit(dir, 'a.txt', 'a');
  git(p, 'config', 'branch.master.mergeoptions', '--squash');

  assert.equal(fastForward(p, branch).ok, true);
  assert.equal(head(p), head(dir));
  assert.equal(git(p, 'status', '--porcelain'), '');
});

test('fastForward is not ok when the merge succeeds but HEAD does not contain the branch', () => {
  const p = tmpProject();
  const { dir, branch } = createWorktree(p, 'T-01', 'master');
  commit(dir, 'a.txt', 'a');
  const before = head(p);
  // git ignores the post-merge exit status, so the merge still reports success.
  writeFileSync(join(p, '.git/hooks/post-merge'), '#!/bin/sh\ngit reset -q --hard ORIG_HEAD\n', { mode: 0o755 });

  assert.deepEqual(fastForward(p, branch), { ok: false, reason: 'the merge succeeded but HEAD does not contain it' });
  assert.equal(head(p), before);
});

test('onTaskBranch', () => {
  const p = tmpProject();
  assert.equal(onTaskBranch(p, 'T-01'), false);
  const { dir } = createWorktree(p, 'T-01', 'master');
  assert.equal(onTaskBranch(p, 'T-01'), true);
  git(dir, 'checkout', '-q', '-b', 'side');
  assert.equal(onTaskBranch(p, 'T-01'), false);
  git(dir, 'checkout', '-q', '--detach');
  assert.equal(onTaskBranch(p, 'T-01'), false);
  rmSync(dir, { recursive: true });
  assert.equal(onTaskBranch(p, 'T-01'), false);
});

test('discardUncommitted keeps commits and ignored files, and never touches the owner repository', () => {
  const p = tmpProject();
  commit(p, '.gitignore', 'deps\n');
  const { dir } = createWorktree(p, 'T-01', 'master');
  commit(dir, 'a.txt', 'committed');
  for (const file of ['a.txt', 'stray.txt', 'deps']) writeFileSync(join(dir, file), 'x');
  discardUncommitted(p, 'T-01');
  assert.equal(readFileSync(join(dir, 'a.txt'), 'utf8'), 'committed');
  assert.deepEqual([existsSync(join(dir, 'stray.txt')), existsSync(join(dir, 'deps'))], [false, true]);

  // Without .git the directory belongs to the owner's repository as far as git can tell.
  rmSync(join(dir, '.git'));
  writeFileSync(join(p, '.gitignore'), 'edited by the owner');
  assert.throws(() => discardUncommitted(p, 'T-01'), /not on its task branch/);
  assert.equal(readFileSync(join(p, '.gitignore'), 'utf8'), 'edited by the owner');
});

test('mergeBaseIn can leave a conflict in progress', () => {
  const p = tmpProject();
  const { dir } = createWorktree(p, 'T-01', 'master');
  commit(dir, 'a.txt', 'worker');
  commit(p, 'a.txt', 'owner');
  assert.equal(mergeBaseIn(dir, 'master', { keepConflict: true }), 'conflict');
  assert.match(readFileSync(join(dir, 'a.txt'), 'utf8'), /^<<<<<<< /);
  discardUncommitted(p, 'T-01');
  assert.equal(readFileSync(join(dir, 'a.txt'), 'utf8'), 'worker');
  assert.equal(mergeBaseIn(dir, 'master'), 'conflict');
  assert.equal(git(dir, 'status', '--porcelain'), '');
});
