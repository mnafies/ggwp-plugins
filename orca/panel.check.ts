// `orca plugin check .` draws the panel once per scenario.
import { defineCheck } from 'orca/testing'

const usage = {
  runs: 5, input_tokens: 5200, output_tokens: 48_200, cache_read_tokens: 2_400_000, cache_write_tokens: 310_000,
  cost_usd: 3.42, tools: { Read: 41, Edit: 18, Bash: 12 }, skills: {}, mcp: {}
}
const column = (...tasks: { id: string; title: string; attempts?: number; note?: string }[]) =>
  ({ count: tasks.length, tasks: tasks.map((t) => ({ attempts: 0, note: null, ...t })) })
const columns = {
  backlog: column(), todo: column(), in_progress: column(), testing: column(), review: column(), done: column(),
  blocked: column(), dropped: column()
}
const base = {
  kind: 'ok', project: 'toko-online', branch: 'main', complete: false, scheduler_running: true, dropped: 0,
  coverage: { total: 6, with_task: 6, proven: 2 }, workers: { running: 0, limit: 3 }, working: [], needs_you: [],
  progress: { percent: 0, done: 0, total: 0, eta_ms: 0, eta_basis: 0 }, columns, quota: null, waiting_on: null, recent: [],
  usage: { ...usage, runs: 0, cost_usd: 0, tools: {} }
}
const shows = (view: object) => ({ requests: { view: () => ({ ...base, ...view }) } })

export default defineCheck({
  'no project': { requests: { view: () => ({ kind: 'none' }) } },
  broken: { requests: { view: () => ({ kind: 'error', project: 'toko', message: 'agents.json: bad' }) } },
  'no tasks': shows({ scheduler_running: false }),
  running: shows({
    progress: { percent: 47, done: 2, total: 6, eta_ms: 25 * 60_000, eta_basis: 2 },
    workers: { running: 2, limit: 3 },
    working: [
      { id: 'T-04', title: 'Keranjang', status: 'in_progress', attempts: 1, role: 'developer', model: 'claude-opus-5-6',
        activity: 'Edit src/cart.ts', since: '2026-12-27T15:00:00Z', usage: { ...usage, skills: { tdd: 1 }, mcp: { github: 2 } }, check: null,
        actions: [{ at: '2026-12-27T15:03:00Z', kind: 'tool', text: 'Edit src/cart.ts' }, { at: '2026-12-27T15:02:00Z', kind: 'says', text: 'Fixing the total' }],
        process: { since: 1_798_388_000_000, commands: [{ command: 'ggwp check', since: 1_798_388_050_000 }] } },
      { id: 'T-05', title: 'Login', status: 'testing', attempts: 0, role: null, model: null, activity: null,
        since: '2026-12-27T15:04:00Z', usage,
        check: { step: 'test', started: 1_798_388_000_000, line: 'Running tests/a.rs', written: 1_798_388_100_000 }, actions: [], process: false }
    ],
    waiting_on: { id: 'T-04', tasks: 56 },
    recent: [{ task_id: 'T-04', at: '2026-12-27T15:00:00Z', kind: 'blocked', detail: 'no disk space' }, { task_id: 'T-01', at: '2026-12-27T14:00:00Z', kind: 'done', detail: null }],
    needs_you: [{ id: 'T-07', reason: 'risk approval' }],
    columns: {
      ...columns, in_progress: column({ id: 'T-04', title: 'Keranjang', attempts: 1 }), testing: column({ id: 'T-05', title: 'Login' }),
      review: column({ id: 'T-07', title: 'Checkout', note: 'risk approval' }), backlog: column({ id: 'T-06', title: 'Email' }),
      done: column({ id: 'T-01', title: 'Kerangka' }, { id: 'T-02', title: 'Skema' })
    },
    usage,
    quota: { at: '2026-12-27T15:00:00Z', windows: {
      five_hour: { utilization: 0.11, resetsAt: 4_000_000_000 }, seven_day: { utilization: 0.93, resetsAt: 4_000_000_000 } } }
  }),
  complete: shows({ complete: true, scheduler_running: false, usage,
    progress: { percent: 100, done: 1, total: 1, eta_ms: 0, eta_basis: 1 }, columns: { ...columns, done: column({ id: 'T-01', title: 'A' }) } })
})
