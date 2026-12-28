import { closeJob, killJob, openJob } from './jobs.js';

const WINDOWS = process.platform === 'win32';

// Live children: process-group id, and on Windows the job that stands in for the group.
// Detached groups do not get the terminal's or the parent's signals.
const running = new Map();

/** Spawn options for a child that can be killed with everything it starts. */
// Windows: a hidden console of its own keeps Ctrl+C away; a detached child would open a window for each command.
export const GROUP = WINDOWS ? { windowsHide: true } : { detached: true };
let forwarding = false;

export function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err.code === 'EPERM'; // it exists but belongs to someone else
  }
}

export function killGroup(pid) {
  if (WINDOWS) {
    // An untracked pid may already belong to another program.
    if (running.has(pid)) killJob(running.get(pid), pid);
    return;
  }
  try {
    process.kill(-pid, 'SIGKILL');
  } catch (err) {
    // The group is already gone. macOS says EPERM when only unreaped processes are left in it.
    if (err.code !== 'ESRCH' && err.code !== 'EPERM') throw err;
  }
}

export function killAll() {
  for (const pid of running.keys()) {
    killGroup(pid);
    untrack(pid);
  }
}

function forwardSignals() {
  if (forwarding) return;
  forwarding = true;
  const onSignal = (signal) => {
    killAll();
    process.kill(process.pid, signal); // `once` already removed us, so this takes the default action
  };
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.once(signal, onSignal);
}

/** Call right after a spawn with GROUP. No pid means the spawn failed: nothing to track. */
export function track(pid) {
  if (!pid) return;
  forwardSignals();
  running.set(pid, WINDOWS ? openJob(pid) : null);
}

export function untrack(pid) {
  closeJob(running.get(pid));
  running.delete(pid);
}
