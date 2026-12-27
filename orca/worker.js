import { pickWorkspace, readView } from './view.js';

const POLL_MS = 3000;
// Which checkout has ggwp state can change while the same workspace stays focused.
const LOCATE_EVERY = 10;

function statusBar(view) {
  if (view.kind !== 'ok' || !view.progress.total) return { visible: false };
  const waiting = view.needs_you.length;
  const parts = [`${view.elsewhere ? view.project : 'ggwp'} ${view.progress.percent.toLocaleString('id-ID')}%`];
  if (view.workers.running) parts.push(`${view.workers.running} jalan`);
  if (waiting) parts.push(`${waiting} butuh kamu`);
  return {
    visible: true,
    text: parts.join(' · ').slice(0, 64),
    tone: waiting ? 'warning' : view.complete ? 'success' : view.workers.running ? 'accent' : 'neutral',
    tooltip: `${view.project}: ${view.progress.done} dari ${view.progress.total} task selesai`.slice(0, 256),
  };
}

let timer;
let stopped;

export default function activate(orca) {
  stopped = false;
  let workspace = null;
  let elsewhere = false; // shown because it runs, not because it is open
  let view = { kind: 'none' };
  let shown;
  let bar;
  let polls = 0;
  const known = new Map(); // per project: what the owner has been told already

  async function locate() {
    const context = await orca.host.call('workspace.readContext', {});
    const { workspaces } = await orca.host.call('workspace.list', {});
    workspace = pickWorkspace(workspaces, context?.workspaceId);
    elsewhere = workspace !== null && !workspaces.some((w) => w.id === context?.workspaceId && w.projectId === workspace.projectId);
  }

  const notify = (title, body) => orca.host.call('notifications.show', { title, body: body.slice(0, 300) })
    .catch((err) => orca.log(`notification: ${err.message}`));

  function tell() {
    if (view.kind !== 'ok') return;
    const now = new Set(view.needs_you.map((n) => `${n.id}: ${n.reason}`));
    const before = known.get(workspace.path);
    known.set(workspace.path, { needs: now, complete: view.complete });
    if (!before) return; // the first look is not news
    const fresh = [...now].filter((n) => !before.needs.has(n));
    if (fresh.length) notify(`ggwp ${view.project}: butuh kamu`, fresh.join('\n'));
    if (view.complete && !before.complete) notify(`ggwp ${view.project}: selesai`, `${view.progress.done} task selesai`);
  }

  async function refresh() {
    view = { ...readView(workspace), elsewhere };
    tell();
    const body = JSON.stringify(view);
    if (body !== shown) orca.panels.post('view', view);
    shown = body;
    const item = JSON.stringify(statusBar(view));
    if (item !== bar) await orca.host.call('statusBar.update', { id: 'progress', ...JSON.parse(item) });
    bar = item;
  }

  async function poll() {
    try {
      if (polls++ % LOCATE_EVERY === 0) await locate();
      await refresh();
    } catch (err) {
      orca.log(`refresh: ${err.message}`);
    }
    if (!stopped) timer = setTimeout(poll, POLL_MS); // stopped while this poll was under way
  }

  orca.panels.handle('view', async () => {
    await locate();
    view = { ...readView(workspace), elsewhere };
    return view;
  });
  orca.events.on('workspace.changed', async () => {
    try {
      await locate();
      await refresh();
    } catch (err) {
      orca.log(`workspace: ${err.message}`);
    }
  });
  poll();
}

export function deactivate() {
  stopped = true;
  clearTimeout(timer);
}
