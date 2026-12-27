import { createServer } from 'node:http';
import { loadAgents } from './config.js';
import { openDb } from './db.js';
import { schedulerPid, status } from './tasks.js';

const CSP = "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'";

const PAGE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>ggwp board</title>
<style>
:root { color-scheme: light dark; --bg: #fff; --panel: #f0f1f3; --card: #fff; --text: #1a1c1f; --muted: #555b63; --line: #c9cdd3; --alert: #9a3412; }
@media (prefers-color-scheme: dark) {
  :root { --bg: #16181b; --panel: #202328; --card: #2a2e34; --text: #e8eaed; --muted: #b0b6be; --line: #434952; --alert: #fdba74; }
}
body { margin: 0; padding: 1rem; background: var(--bg); color: var(--text); font: 0.9375rem/1.45 system-ui, sans-serif; overflow-wrap: anywhere; }
h1 { font-size: 1.25rem; margin: 0; }
h2 { font-size: 0.9375rem; margin: 0 0 0.5rem; }
p { margin: 0.25rem 0; }
ul { list-style: none; margin: 0; padding: 0; }
#error, .alert { color: var(--alert); }
.needs { margin: 1rem 0; }
.board { display: flex; gap: 0.75rem; overflow-x: auto; align-items: flex-start; padding-bottom: 0.75rem; }
.column { flex: 0 0 15rem; background: var(--panel); border-radius: 6px; padding: 0.75rem; }
.card { background: var(--card); border: 1px solid var(--line); border-radius: 4px; padding: 0.5rem; margin-top: 0.5rem; }
.meta { color: var(--muted); font-size: 0.8125rem; }
</style>
</head>
<body>
<h1>ggwp board</h1>
<noscript><p>This board requires JavaScript.</p></noscript>
<p id="summary"></p>
<p id="error" role="status"></p>
<section class="needs" aria-labelledby="needs-title">
<h2 id="needs-title">Needs you</h2>
<ul id="needs"></ul>
</section>
<main class="board" id="board" tabindex="0" aria-label="Task columns"></main>
<script>
const COLUMNS = [['backlog', 'Backlog'], ['todo', 'To Do'], ['in_progress', 'In Progress'],
  ['testing', 'Testing'], ['review', 'Review'], ['blocked', 'Blocked'], ['done', 'Done']];
const byId = (id) => document.getElementById(id);

function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function statusLine(task) {
  if (task.needs_you) return 'needs you: ' + task.needs_you;
  if (task.status === 'blocked') return 'blocked: ' + task.reason;
  if (task.attempts > 0 && task.status !== 'done') return 'attempt ' + task.attempts;
  return '';
}

function card(task) {
  const node = el('li', undefined, 'card');
  node.append(el('p', task.id + ' · ' + (task.requirements.join(', ') || 'no requirement'), 'meta'), el('p', task.title));
  const line = statusLine(task);
  if (line) node.append(el('p', line, task.needs_you || task.status === 'blocked' ? 'alert' : 'meta'));
  return node;
}

function render({ columns, coverage, needs_you, workers, dropped }) {
  byId('summary').textContent = 'Requirements with a task: ' + coverage.with_task + '/' + coverage.total
    + ' · Proven: ' + coverage.proven + '/' + coverage.total
    + ' · Workers running: ' + workers.running + '/' + workers.limit
    + ' · Dropped: ' + dropped;
  const needs = needs_you.map((n) => el('li', n.id + ': ' + n.reason));
  byId('needs').replaceChildren(...(needs.length ? needs : [el('li', 'Nothing')]));
  byId('board').replaceChildren(...COLUMNS.map(([key, title]) => {
    const column = el('section', undefined, 'column');
    const list = el('ul');
    list.append(...columns[key].map(card));
    column.append(el('h2', title + ' (' + columns[key].length + ')'), list);
    return column;
  }));
}

let shown;
async function poll() {
  try {
    const response = await fetch('/api/status');
    const body = await response.text();
    if (!response.ok) throw new Error(body);
    // Unchanged data is left alone, so a text selection survives the poll.
    if (body !== shown) render(JSON.parse(body));
    shown = body;
    byId('error').textContent = '';
  } catch (err) {
    byId('error').textContent = 'Cannot refresh: ' + err.message;
  }
  setTimeout(poll, 3000);
}
poll();
</script>
</body>
</html>
`;

function send(res, code, type, body, headers = {}) {
  res.writeHead(code, { 'content-type': `${type}; charset=utf-8`, 'x-content-type-options': 'nosniff', ...headers });
  res.end(body);
}

export function startBoard(projectDir, port = 4477) {
  loadAgents(projectDir); // a broken config fails at start, not on the first poll
  const db = openDb(projectDir);

  const server = createServer((req, res) => {
    // Any other Host is a foreign page that rebound its DNS name to loopback.
    const bound = server.address().port;
    if (![`127.0.0.1:${bound}`, `localhost:${bound}`].includes(req.headers.host)) {
      return send(res, 403, 'text/plain', 'forbidden');
    }
    if (req.method === 'GET' && req.url === '/') {
      return send(res, 200, 'text/html', PAGE, { 'content-security-policy': CSP });
    }
    if (req.method !== 'GET' || req.url !== '/api/status') return send(res, 404, 'text/plain', 'not found');
    try {
      const result = status(db);
      const running = schedulerPid(db) === null
        ? 0 : db.prepare('SELECT COUNT(*) AS n FROM tasks WHERE pid IS NOT NULL').get().n;
      return send(res, 200, 'application/json', JSON.stringify({
        ...result,
        workers: { running, limit: loadAgents(projectDir).limits.parallel },
        dropped: result.columns.dropped.length,
      }));
    } catch (err) {
      return send(res, 500, 'text/plain', err.message);
    }
  });
  server.on('close', () => db.close());
  return server.listen(port, '127.0.0.1');
}
