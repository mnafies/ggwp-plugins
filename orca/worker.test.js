// `orca plugin test .`: the worker over a mock Orca, with a real ggwp project on disk.
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { openDb } from '../src/db.js'
import { addFix, block } from '../src/tasks.js'
import * as main from './worker.js'

const agent = { agent: 'claude', model: 'opus' }

test('shows the project, updates the status bar, and notifies about new needs only', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ggwp '))
  mkdirSync(join(dir, '.ggwp'))
  writeFileSync(join(dir, '.ggwp/agents.json'), JSON.stringify(
    { analyst: agent, developer: agent, 'test-writer': agent, reviewer: agent, limits: {}, risk_paths: [] }))
  const db = openDb(dir)
  const id = addFix(db, { title: 't', description: 'd', acceptance: 'a' })
  const context = { workspaceId: 'w', branch: 'main', displayName: 'toko', terminals: [] }
  const host = mockHost({ results: {
    'workspace.readContext': context,
    'workspace.list': { truncated: false, workspaces: [{ id: 'w', kind: 'worktree', name: 'toko', project: 'toko', projectId: 'P', path: dir, branch: 'main', hostId: 'local' }] },
    'statusBar.update': { ok: true }, 'notifications.show': { delivered: true }
  } })
  const worker = await mountWorker(main, { host })
  const changed = () => worker.emit('workspace.changed', { context })

  await changed()
  assert.equal((await worker.request('view')).progress.total, 1)
  assert.equal(host.callsOf('notifications.show').length, 0)
  block(db, id, 'which database?')
  await changed()
  await changed()
  assert.equal(host.callsOf('notifications.show').length, 1)
  assert.match(JSON.stringify(host.callsOf('statusBar.update').at(-1)), /ggwp 0% · 1 butuh kamu/)
  assert.equal(worker.posts.at(-1).payload.needs_you[0].reason, 'which database?')
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
  db.close()
})
