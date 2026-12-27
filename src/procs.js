// Live child process-group ids. Detached groups do not get the terminal's or the parent's signals.
const running = new Set();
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
  try {
    process.kill(-pid, 'SIGKILL');
  } catch (err) {
    // The group is already gone. macOS says EPERM when only unreaped processes are left in it.
    if (err.code !== 'ESRCH' && err.code !== 'EPERM') throw err;
  }
}

export function killAll() {
  for (const pid of running) killGroup(pid);
  running.clear();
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

/** Call right after a detached spawn. No pid means the spawn failed: nothing to track. */
export function track(pid) {
  if (!pid) return;
  forwardSignals();
  running.add(pid);
}

export const untrack = (pid) => running.delete(pid);
