// Windows has no process groups. A job object holds a process and everything it starts, even after the parent is gone:
// taskkill /T follows parent ids, which Git Bash breaks for its children.
import { spawnSync } from 'node:child_process';

const KILL_ON_JOB_CLOSE = 0x2000;
const EXTENDED_LIMITS = 9; // JobObjectExtendedLimitInformation
const SET_QUOTA_AND_TERMINATE = 0x0101;

function load() {
  const { emitWarning } = process;
  process.emitWarning = () => {}; // node:ffi announces itself as experimental on stderr
  try {
    return process.getBuiltinModule('node:ffi')?.dlopen('kernel32.dll', {
      CreateJobObjectW: { arguments: ['pointer', 'pointer'], return: 'pointer' },
      SetInformationJobObject: { arguments: ['pointer', 'i32', 'buffer', 'u32'], return: 'i32' },
      OpenProcess: { arguments: ['u32', 'i32', 'u32'], return: 'pointer' },
      AssignProcessToJobObject: { arguments: ['pointer', 'pointer'], return: 'i32' },
      TerminateJobObject: { arguments: ['pointer', 'u32'], return: 'i32' },
      CloseHandle: { arguments: ['pointer'], return: 'i32' },
    }).functions;
  } catch {
    return undefined;
  } finally {
    process.emitWarning = emitWarning;
  }
}

let api;

/** Puts a process that was just started in a job of its own; null when that is not possible. */
export function openJob(pid) {
  api ??= load() ?? null;
  if (!api) return null;
  const job = api.CreateJobObjectW(0n, 0n);
  if (!job) return null;
  // Windows closes the handle however this process ends, so nothing outlives it.
  const limits = Buffer.alloc(144);
  limits.writeUInt32LE(KILL_ON_JOB_CLOSE, 16);
  const child = api.OpenProcess(SET_QUOTA_AND_TERMINATE, 0, pid);
  const ok = child && api.SetInformationJobObject(job, EXTENDED_LIMITS, limits, limits.length)
    && api.AssignProcessToJobObject(job, child);
  if (child) api.CloseHandle(child);
  if (ok) return job;
  api.CloseHandle(job);
  return null;
}

/** Without a job only the children that are still linked to a living parent are found. */
export function killJob(job, pid) {
  if (job) api.TerminateJobObject(job, 1);
  else spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
}

export const closeJob = (job) => job && api.CloseHandle(job);
