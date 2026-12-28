import { tx } from './db.js';

const now = () => new Date().toISOString();
const TARGETS = ['file_path', 'path', 'pattern', 'command', 'skill', 'description'];

/** What a tool call is about, short enough for one line. */
function describe({ name, input }) {
  const target = (TARGETS.map((k) => input?.[k]).find((v) => typeof v === 'string' && v.trim()) ?? '')
    .replace(/^cd ("[^"]*"|\S+) && /, '') // workers often repeat where they already are
    .replace(/^.*[\\/]\.ggwp[\\/]worktrees[\\/][^\\/]+[\\/]/, '');
  return `${name} ${target.split('\n', 1)[0]}`.trim().slice(0, 160);
}

const count = (counts, name) => { counts[name] = (counts[name] ?? 0) + 1; };

/**
 * Records one worker run from the CLI's event stream, so the owner can watch it live.
 * Monitoring must never break the work it watches: a failed write is dropped.
 */
export function startRun(db, taskId, role) {
  const quietly = (fn) => {
    try {
      return fn();
    } catch {
      return undefined;
    }
  };
  const id = quietly(() => db.prepare('INSERT INTO runs(task_id, role, started_at) VALUES(?, ?, ?)')
    .run(taskId, role, now()).lastInsertRowid);
  const save = (fields) => quietly(() => {
    const names = Object.keys(fields);
    db.prepare(`UPDATE runs SET ${names.map((n) => `${n} = ?`).join(', ')} WHERE id = ?`)
      .run(...Object.values(fields), id);
  });

  const act = (kind, text) => quietly(() => db.prepare('INSERT INTO actions(run_id, at, kind, text) VALUES(?, ?, ?, ?)')
    .run(id, now(), kind, text));

  const used = { tools: {}, skills: {}, mcp: {} };
  const messages = new Map(); // one message arrives as several events, each repeating its usage
  const sum = (field) => [...messages.values()].reduce((total, usage) => total + (usage[field] ?? 0), 0);

  function onEvent(event) {
    if (event.type === 'system' && event.subtype === 'init') save({ model: event.model ?? null });
    if (event.type === 'rate_limit_event') {
      const windows = event.rate_limit_info?.unifiedWindows;
      if (windows) {
        quietly(() => db.prepare("INSERT OR REPLACE INTO meta VALUES('quota', ?)")
          .run(JSON.stringify({ at: now(), windows })));
      }
    }
    if (event.type === 'assistant' && event.message) {
      const { id: message, usage, content } = event.message;
      if (usage) messages.set(message, usage);
      let activity = 'thinking';
      for (const part of Array.isArray(content) ? content : []) {
        const said = part.type === 'text' && part.text.trim().split('\n', 1)[0].slice(0, 160);
        if (said) act('says', said);
        if (part.type !== 'tool_use' || part.name === 'StructuredOutput') continue;
        activity = describe(part);
        act('tool', activity);
        if (part.name === 'Skill') count(used.skills, String(part.input?.skill ?? 'unknown'));
        else if (part.name.startsWith('mcp__')) count(used.mcp, part.name.split('__')[1]);
        else count(used.tools, part.name);
      }
      save({
        activity,
        ...Object.fromEntries(Object.entries(used).map(([k, v]) => [k, JSON.stringify(v)])),
        input_tokens: sum('input_tokens'),
        output_tokens: sum('output_tokens'),
        cache_read_tokens: sum('cache_read_input_tokens'),
        cache_write_tokens: sum('cache_creation_input_tokens'),
      });
    }
    if (event.type === 'user') save({ activity: 'thinking' }); // the tool has answered
    if (event.type === 'result') {
      const { usage, total_cost_usd, num_turns } = event;
      save({
        // The totals are exact. Along the way the output tokens are far too low: messages arrive before they are counted.
        ...(usage && {
          input_tokens: usage.input_tokens ?? 0,
          output_tokens: usage.output_tokens ?? 0,
          cache_read_tokens: usage.cache_read_input_tokens ?? 0,
          cache_write_tokens: usage.cache_creation_input_tokens ?? 0,
        }),
        cost_usd: total_cost_usd ?? null,
        turns: num_turns ?? null,
      });
    }
  }

  return {
    onEvent: (event) => quietly(() => onEvent(event)),
    end: (outcome) => save({ ended_at: now(), outcome, activity: null }),
  };
}

/** Closes the runs a dead scheduler left open. */
export const endOrphans = (db) => tx(db, () => db.prepare(
  "UPDATE runs SET ended_at = ?, outcome = 'died', activity = NULL WHERE ended_at IS NULL",
).run(now()));
