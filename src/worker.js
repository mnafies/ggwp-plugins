// CLI contract, checked against Claude Code 2.1.358: --output-format stream-json (needs --verbose) prints one
// JSON event per line. The last, `type: "result"`, has the --json-schema object under `structured_output`
// (`result` holds the same as a string, or the error text when `is_error` is true).
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { delimiter, resolve as resolvePath } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadAgents, loadProject } from './config.js';
import { GROUP, killGroup, track, untrack } from './procs.js';

const BIN_DIR = fileURLToPath(new URL('../bin', import.meta.url));

const object = (properties) =>
  ({ type: 'object', properties, required: Object.keys(properties) });
const array = (items) => ({ type: 'array', items });
const string = { type: 'string' };
const strings = array(string);

const REPORT = object({
  done: strings,
  not_done: strings,
  deviations: strings,
  discovered: array(object({ title: string, description: string })),
  needs_help: { type: ['string', 'null'] },
  test_files: strings,
});
const REVIEW = object({
  findings: array(object({ severity: { type: 'string', enum: ['critical', 'note'] }, file: string, summary: string })),
});

const WRITE_TOOLS = ['Read', 'Glob', 'Grep', 'Edit', 'Write',
  'Bash(git add *)', 'Bash(git commit *)', 'Bash(git status*)', 'Bash(git diff*)', 'Bash(git log*)',
  'Bash(ggwp check)'];
const READ_TOOLS = ['Read', 'Glob', 'Grep'];
// What the reviewer is denied on top: --tools already leaves these out, this is the second lock.
const CHANGE_TOOLS = ['Edit', 'Write', 'NotebookEdit', 'Bash'];
const DENIED_TOOLS = ['Bash(git push*)', 'Bash(kubectl*)', 'WebFetch', 'WebSearch'];

function allowedTools(role, project) {
  if (role === 'reviewer') return READ_TOOLS;
  const commands = ['install', 'build', 'lint', 'test'].map((k) => project[k]).filter((c) => c?.trim());
  return [...WRITE_TOOLS, ...commands.flatMap((c) => [`Bash(${c} *)`, `Bash(${c})`])];
}

const schemaFor = (role) => (role === 'reviewer' ? REVIEW : REPORT);

export function workerArgs(role, { model, prompt, systemPrompt, project, addDirs = [] }) {
  const readOnly = role === 'reviewer';
  return [
    '-p', prompt,
    '--model', model,
    '--output-format', 'stream-json',
    '--verbose',
    '--json-schema', JSON.stringify(schemaFor(role)),
    // Clean run: none of the owner's user settings, plugins, hooks or MCP servers.
    '--setting-sources', 'project',
    '--strict-mcp-config',
    ...addDirs.flatMap((dir) => ['--add-dir', dir]),
    // acceptEdits also auto-approves rm, mv and sed, so the reviewer must not run with it.
    '--permission-mode', readOnly ? 'manual' : 'acceptEdits',
    '--permission-prompts', 'none',
    '--append-system-prompt', systemPrompt,
    // --allowedTools only pre-approves; --tools is what removes the others.
    '--tools', (readOnly ? READ_TOOLS : ['Read', 'Glob', 'Grep', 'Edit', 'Write', 'Bash']).join(','),
    '--allowedTools', allowedTools(role, project).join(' '),
    '--disallowedTools', [...DENIED_TOOLS, ...(readOnly ? CHANGE_TOOLS : [])].join(' '),
  ];
}

/** Just enough of JSON Schema for the two schemas above: the CLI's output is not trusted. */
function matches(value, { type, properties, required, items, enum: values }) {
  if (values && !values.includes(value)) return false;
  if (type === 'array') return Array.isArray(value) && value.every((v) => matches(v, items));
  if (type === 'object') {
    return value !== null && typeof value === 'object' && !Array.isArray(value)
      && required.every((k) => matches(value[k], properties[k]));
  }
  return [type].flat().includes(value === null ? 'null' : typeof value);
}

const rolePrompt = (role) =>
  readFileSync(new URL(`../agents/${role}.md`, import.meta.url), 'utf8')
    .replace(/^---\n[\s\S]*?\n---\n/, '').trim();

const failure = (message) => ({ kind: 'error', message });
const brief = (text) => String(text).trim().slice(0, 200);

/** Calls `onEvent` for each JSON line; `rest` keeps the end of what was not an event, for the error text. */
function eventReader(onEvent) {
  let line = '';
  const reader = {
    rest: '',
    write(text) {
      const lines = (line + text).split('\n');
      line = lines.pop();
      lines.forEach(reader.read);
    },
    end: () => reader.read(line),
    read(text) {
      let event;
      try {
        event = JSON.parse(text);
      } catch {
        // not an event
      }
      if (typeof event?.type === 'string') onEvent(event);
      else reader.rest = `${reader.rest}${text}\n`.slice(-2000);
    },
  };
  return reader;
}

function toResult(role, { code, signal, out, stdout, stderr }) {
  if (code !== 0 || out?.is_error) {
    const status = code === 0 ? 'claude error' : `exit ${code ?? signal}`;
    return failure(`${status}: ${brief(out?.result || stderr || out?.subtype || stdout)}`);
  }
  if (!out) return failure(`unreadable output: ${brief(stdout || stderr)}`);
  const data = out.structured_output;
  if (!matches(data, schemaFor(role))) {
    return failure(`unexpected structured output: ${brief(JSON.stringify(data) ?? out.result ?? 'none')}`);
  }
  return role === 'reviewer' ? { kind: 'review', findings: data.findings } : { kind: 'report', report: data };
}

function launch(role, { task, cwd, projectDir, prompt, addDirs, onEvent }) {
  const agents = loadAgents(projectDir);
  const args = workerArgs(role, {
    model: agents[role].model, prompt, systemPrompt: rolePrompt(role), project: loadProject(projectDir), addDirs,
  });
  const bin = process.env.GGWP_CLAUDE_BIN || 'claude';
  // Windows cannot start a script by its shebang line.
  const [file, ...script] = bin.endsWith('.js') ? [process.execPath, bin] : [bin];
  // GROUP: the worker leads its own process group, so a timeout can kill its children too.
  const child = spawn(file, [...script, ...args], {
    cwd,
    env: {
      ...process.env,
      GGWP_WORKER: '1',
      GGWP_ROLE: role,
      GGWP_TASK: String(task.id),
      GGWP_PROJECT_DIR: resolvePath(projectDir),
      PATH: [BIN_DIR, process.env.PATH].filter(Boolean).join(delimiter),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
    ...GROUP,
  });
  track(child.pid);

  const done = new Promise((resolve) => {
    let out;
    const events = eventReader((event) => {
      if (event.type === 'result') out = event;
      onEvent?.(event);
    });
    let stderr = '';
    let timedOut = false;
    child.stdout?.setEncoding('utf8').on('data', events.write);
    child.stderr?.setEncoding('utf8').on('data', (d) => { stderr += d; });
    // Node fires a delay above 2^31-1 ms immediately.
    const timer = setTimeout(() => {
      // After an exit only a child that left the process group can still hold the pipes: keep the result.
      if (child.exitCode === null && child.signalCode === null) {
        timedOut = true;
        killGroup(child.pid);
      }
      child.stdout.destroy();
      child.stderr.destroy();
    }, Math.min(agents.limits.timeout_minutes * 60_000, 2 ** 31 - 1));
    const finish = (result) => {
      clearTimeout(timer);
      untrack(child.pid);
      resolve(result);
    };
    child.on('error', (err) => finish(failure(brief(err.message))));
    child.on('exit', () => {
      killGroup(child.pid); // a background child left behind would hold the pipes until the timeout
      untrack(child.pid);
    });
    // 'close', not 'exit': the output is only complete once the pipes are.
    child.on('close', (code, signal) => {
      events.end();
      finish(timedOut ? failure('timeout') : toResult(role, { code, signal, out, stdout: events.rest, stderr }));
    });
  });
  return { pid: child.pid, done };
}

/** Starts one headless worker; `onEvent` gets each event of the CLI's stream. `done` never rejects: every failure is a `{kind: 'error'}` result. */
export function startWorker(role, options) {
  try {
    return launch(role, options);
  } catch (err) {
    return { pid: undefined, done: Promise.resolve(failure(brief(err.message))) };
  }
}
