// What the workers of a scheduler run right now, from the process table: true whatever ggwp version started them.
import { spawnSync } from 'node:child_process';

/** `[[dd-]hh:]mm:ss`, as ps prints it, in ms. */
export function elapsed(text) {
  const [, days, hours, minutes, seconds] = text.match(/^(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+)$/) ?? [];
  if (seconds === undefined) return 0;
  return (((Number(days ?? 0) * 24 + Number(hours ?? 0)) * 60 + Number(minutes)) * 60 + Number(seconds)) * 1000;
}

export function parseTable(text) {
  return text.split('\n').flatMap((line) => {
    const [, pid, ppid, time, command] = line.match(/^\s*(\d+)\s+(\d+)\s+(\S+)\s+(.*)$/) ?? [];
    return pid ? [{ pid: Number(pid), ppid: Number(ppid), elapsed: elapsed(time), command }] : [];
  });
}

const WRAPPER = /^(\S*\/)?(ba|z|da)?sh( |$)|^(tail|head|cat|tee|grep|sleep)( |$)/;

/** A command as a person would say it: program name first, no long paths. */
function short(command) {
  const script = command.match(/^(?:\S*\/)?node (.*\/)?(ggwp)( .*)?$/);
  if (script) return `ggwp${script[3] ?? ''}`;
  return command.replace(/(^| )\/\S*\/([^/\s]+)/g, '$1$2').replace(/-[0-9a-f]{16}\b/g, '').trim().slice(0, 120);
}

/** Per task id: whether its worker lives, and the commands under it, outermost first. */
export function workerProcesses(table, scheduler, now = Date.now()) {
  const children = Map.groupBy(table, (p) => p.ppid);
  const found = {};
  for (const worker of children.get(scheduler) ?? []) {
    // Every worker's prompt starts with its task.
    const id = worker.command.match(/ -p # (T-\d+): /)?.[1];
    if (!id) continue;
    const commands = [];
    const visit = (pid) => {
      for (const p of children.get(pid) ?? []) {
        if (!WRAPPER.test(p.command)) commands.push({ command: short(p.command), since: now - p.elapsed });
        visit(p.pid);
      }
    };
    visit(worker.pid);
    found[id] = { since: now - worker.elapsed, commands: commands.slice(0, 4) };
  }
  return found;
}

export function readTable() {
  const { status, stdout } = spawnSync('ps', ['-Ao', 'pid=,ppid=,etime=,command='], { encoding: 'utf8', maxBuffer: 32 << 20 });
  return status === 0 ? parseTable(stdout) : null;
}
