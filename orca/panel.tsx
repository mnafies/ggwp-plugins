import {
  atom, Badge, Callout, Card, Collapsible, EmptyState, Heading, KeyValue, List, ListItem, plugin, Progress, read,
  RelativeTime, Row, set, Skeleton, Spinner, Stack, Text, type PanelContext, type Tone
} from 'orca'

type Counts = Record<string, number>
type Usage = {
  runs: number; input_tokens: number; output_tokens: number; cache_read_tokens: number; cache_write_tokens: number
  cost_usd: number; tools: Counts; skills: Counts; mcp: Counts
}
type Working = {
  id: string; title: string; status: string; attempts: number; role: string | null; model: string | null
  activity: string | null; since: string | null; usage: Usage
  check: { step: string | null; started: number; line: string; written: number } | null
  actions: { at: string; kind: string; text: string }[]
  process: { since: number; commands: { command: string; since: number }[] } | false | null
}
type Column = { count: number; tasks: { id: string; title: string; attempts: number; note: string | null }[] }
type View =
  | { kind: 'none' }
  | { kind: 'error'; project: string; message: string }
  | {
      kind: 'ok'; elsewhere?: boolean; project: string; branch: string | null; complete: boolean; scheduler_running: boolean
      progress: { percent: number; done: number; total: number; eta_ms: number | null; eta_basis: number }
      coverage: { total: number; with_task: number; proven: number }
      workers: { running: number; limit: number }; working: Working[]; dropped: number
      waiting_on: { id: string; tasks: number } | null
      recent: { task_id: string; at: string; kind: string; detail: string | null }[]
      needs_you: { id: string; reason: string }[]; columns: Record<string, Column>; usage: Usage
      quota: { at: string; windows: Record<string, { utilization: number; resetsAt: number }> } | null
    }
type Ok = Extract<View, { kind: 'ok' }>

const COLUMNS = [
  ['in_progress', 'Dikerjakan'], ['testing', 'Pengecekan'], ['review', 'Review'], ['blocked', 'Macet'],
  ['todo', 'Siap dikerjakan'], ['backlog', 'Backlog'], ['done', 'Selesai']
] as const
const ROLES: Record<string, string> = { developer: 'Developer', 'test-writer': 'Penulis test', reviewer: 'Reviewer' }
// Without a worker the program itself is busy with the task.
const STAGES: Record<string, string> = {
  in_progress: 'Menyiapkan agent', testing: 'Menjalankan pengecekan proyek', review: 'Menggabungkan ke branch'
}
const STEPS: Record<string, string> = { install: 'pasang dependency', build: 'build', lint: 'lint', test: 'test' }
const EVENTS: Record<string, string> = {
  todo: 'siap dikerjakan', in_progress: 'mulai dikerjakan', testing: 'masuk pengecekan', review: 'masuk review',
  done: 'selesai', blocked: 'macet', dropped: 'dibatalkan', report: 'agent melapor', 'checks-passed': 'pengecekan lolos',
  'tests-written': 'test penerimaan ditulis', waiting: 'menunggu kamu', 'review-notes': 'catatan review', error: 'error'
}
const WINDOWS: Record<string, string> = { five_hour: 'Kuota 5 jam', seven_day: 'Kuota mingguan' }

const view = atom<View | null>(null)
const failure = atom<string | null>(null)

const compact = new Intl.NumberFormat('id-ID', { notation: 'compact', maximumFractionDigits: 1 })
const tokens = (n: number) => compact.format(n)
/** Without the output of a running worker, which is only known once it ends. */
const processed = (u: Usage) => u.input_tokens + u.output_tokens + u.cache_read_tokens + u.cache_write_tokens
const actions = (u: Usage) => Object.values(u.tools).reduce((a, b) => a + b, 0)
const dollars = (n: number) => `$${n.toFixed(2)}`
const names = (counts: Counts) =>
  Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([name, n]) => `${name} ${n}×`).join(', ')

function duration(ms: number) {
  const minutes = Math.max(1, Math.ceil(ms / 60_000))
  return minutes < 60 ? `${minutes} menit` : `${Math.floor(minutes / 60)} jam ${minutes % 60} menit`
}

export function setup(ctx: PanelContext): void {
  ctx.subscriptions.push(plugin.on('view', (next) => {
    set(view, next as View)
    set(failure, null)
  }))
  plugin.request('view').then(
    (next) => set(view, next as View),
    (err: Error) => set(failure, err.message)
  )
}

function state(v: Ok): [string, Tone] {
  if (v.complete) return ['Selesai', 'success']
  if (v.workers.running) return ['Berjalan', 'accent']
  if (v.needs_you.length) return ['Menunggu kamu', 'warning']
  if (!v.progress.total) return ['Belum ada task', 'neutral']
  return [v.scheduler_running ? 'Bersiap' : 'Berhenti', 'neutral']
}

function timeLeft({ progress: { eta_ms, eta_basis, total, done }, scheduler_running }: Ok) {
  if (!total || total === done) return null
  if (eta_ms === null) return 'Estimasi muncul setelah task pertama selesai'
  return `${scheduler_running ? 'Sisa' : 'Sisa kerja kalau dijalankan'} ±${duration(eta_ms)}, dihitung dari ${eta_basis} task selesai`
}

function Summary({ v }: { v: Ok }) {
  const [label, tone] = state(v)
  const { percent, done, total } = v.progress
  const left = timeLeft(v)
  return (
    <Stack gap="xs">
      <Row justify="between">
        <Heading level={2}>{v.project}</Heading>
        <Badge tone={tone}>{label}</Badge>
      </Row>
      <Progress label={`${percent.toLocaleString('id-ID')}% · ${done} dari ${total} task selesai`} value={percent} />
      {left && <Text size="sm">{left}</Text>}
      {v.waiting_on && <Text size="sm">{v.waiting_on.tasks} task menunggu {v.waiting_on.id} selesai</Text>}
      <Text size="xs" muted>
        Requirement terbukti {v.coverage.proven}/{v.coverage.total} · agent {v.workers.running}/{v.workers.limit}
        {v.branch ? ` · ${v.branch}` : ''}
      </Text>
      {v.elsewhere && <Text size="xs" muted>Berjalan di workspace lain; yang sedang terbuka tidak memakai ggwp.</Text>}
    </Stack>
  )
}

function doing(w: Working) {
  if (w.role) return w.activity === 'thinking' ? 'Berpikir' : w.activity ?? 'Memulai'
  if (w.process) return w.process.commands.length ? 'Agent menunggu perintah selesai' : 'Agent berpikir atau mengedit file'
  return STAGES[w.status] ?? w.status
}

/** Proof of life: a worker's process, the program's own step, or neither. */
function Pulse({ w }: { w: Working }) {
  // Checks and merges are the program's work; between two workers there is briefly no process either.
  const alive = w.process || !w.role
  if (w.process === null) return null
  return alive ? (
    <Row gap="xs">
      <Spinner label="Hidup" labelHidden />
      <Text size="xs" tone="success">{w.process ? 'Agent hidup sejak ' : 'ggwp bekerja'}</Text>
      {w.process ? <Text size="xs"><RelativeTime at={w.process.since} format="short" tone="success" /></Text> : null}
    </Row>
  ) : <Text size="xs" tone="danger">Proses agent tidak ditemukan. Kalau tetap begini lebih dari semenit, kemungkinan macet.</Text>
}

function Commands({ w }: { w: Working }) {
  if (!w.process || !w.process.commands.length) return null
  return (
    <Stack gap="none">
      <Text size="xs" weight="medium">Perintah yang sedang jalan</Text>
      {w.process.commands.map((c, i) => (
        <Text key={i} size="xs"><RelativeTime at={c.since} format="duration" muted />{` · ${c.command}`}</Text>
      ))}
    </Stack>
  )
}

function Actions({ w }: { w: Working }) {
  if (!w.actions.length) return null
  return (
    <Stack gap="none">
      <Text size="xs" weight="medium">Aksi terakhir</Text>
      {w.actions.map((a, i) => (
        <Text key={i} size="xs" muted><RelativeTime at={Date.parse(a.at)} format="short" muted />{` · ${a.kind === 'says' ? `“${a.text}”` : a.text}`}</Text>
      ))}
    </Stack>
  )
}

function Recent({ v }: { v: Ok }) {
  return (
    <Collapsible title="Aktivitas terakhir" defaultOpen>
      <Stack gap="xs">
        {v.recent.map((e, i) => (
          <Text key={i} size="xs" muted={e.kind !== 'blocked' && e.kind !== 'done'}>
            <RelativeTime at={Date.parse(e.at)} format="short" muted />
            {` · ${e.task_id} ${EVENTS[e.kind] ?? e.kind}`}
            {e.detail && ['blocked', 'error', 'waiting', 'in_progress'].includes(e.kind) ? `: ${e.detail}` : ''}
          </Text>
        ))}
      </Stack>
    </Collapsible>
  )
}

function Worker({ w }: { w: Working }) {
  const used = [names(w.usage.skills) && `Skill: ${names(w.usage.skills)}`, names(w.usage.mcp) && `MCP: ${names(w.usage.mcp)}`]
  return (
    <Card title={`${w.id} · ${w.title}`} description={w.role ? `${ROLES[w.role] ?? w.role} · ${w.model ?? 'memulai'}` : undefined}>
      <Stack gap="xs">
        <Pulse w={w} />
        <Text size="sm">{doing(w)}</Text>
        <Commands w={w} />
        {w.check && (
          <Text size="xs" muted>
            {`Pengecekan${w.check.step ? ` (${STEPS[w.check.step]})` : ''} sejak `}
            <RelativeTime at={w.check.started} format="short" muted />
            {w.check.line ? ` · ${w.check.line} · ` : ' · '}
            <RelativeTime at={w.check.written} format="short" muted />
          </Text>
        )}
        <Text size="xs" muted>
          {w.since ? <RelativeTime at={Date.parse(w.since)} format="duration" muted /> : '-'}
          {w.usage.runs ? ` · ${actions(w.usage)} aksi · ${tokens(processed(w.usage))} token diproses` : ''}
          {w.attempts ? ` · percobaan ke-${w.attempts + 1}` : ''}
        </Text>
        <Actions w={w} />
        {used.filter(Boolean).map((line) => <Text key={String(line)} size="xs" muted>{line}</Text>)}
      </Stack>
    </Card>
  )
}

function Tasks({ v }: { v: Ok }) {
  return (
    <Stack gap="xs">
      <Heading level={3}>Papan</Heading>
      {COLUMNS.filter(([key]) => v.columns[key].count).map(([key, title]) => (
        <Collapsible key={key} title={`${title} (${v.columns[key].count})`} defaultOpen={key !== 'done' && key !== 'backlog'}>
          <List label={title}>
            {v.columns[key].tasks.map((t) => (
              <ListItem key={t.id} title={`${t.id} · ${t.title}`} description={t.note ?? undefined} />
            ))}
          </List>
        </Collapsible>
      ))}
      {v.dropped ? <Text size="xs" muted>Dibatalkan: {v.dropped}</Text> : null}
    </Stack>
  )
}

function Quota({ quota }: { quota: NonNullable<Ok['quota']> }) {
  const open = Object.entries(quota.windows).filter(([key, w]) => key in WINDOWS && w.resetsAt * 1000 > Date.now())
  if (!open.length) return null
  return (
    <Stack gap="xs">
      {open.map(([key, w]) => {
        const reset = new Date(w.resetsAt * 1000)
          .toLocaleString('id-ID', { weekday: 'short', hour: '2-digit', minute: '2-digit' })
        const percent = Math.round(w.utilization * 100)
        return <Progress key={key} label={`${WINDOWS[key]} ${percent}% · reset ${reset}`} value={Math.min(100, percent)} />
      })}
      <Text size="xs" muted>
        Kuota langganan Claude, dicatat <RelativeTime at={Date.parse(quota.at)} muted />
      </Text>
    </Stack>
  )
}

function UsageSection({ v }: { v: Ok }) {
  const u = v.usage
  return (
    <Collapsible title="Pemakaian" defaultOpen>
      <Stack gap="sm">
        {v.quota && <Quota quota={v.quota} />}
        {u.runs ? (
          <KeyValue
            label="Pemakaian agent"
            items={[
              { label: 'Agent dijalankan', value: `${u.runs} kali` },
              { label: 'Token keluar', value: tokens(u.output_tokens) },
              { label: 'Token masuk', value: tokens(u.input_tokens + u.cache_write_tokens) },
              { label: 'Token dari cache', value: tokens(u.cache_read_tokens) },
              { label: 'Setara harga API', value: dollars(u.cost_usd) },
              { label: 'Alat', value: names(u.tools) || 'belum ada' },
              { label: 'Skill', value: names(u.skills) || 'tidak dipakai' },
              { label: 'MCP', value: names(u.mcp) || 'tidak dipakai' }
            ]}
          />
        ) : <Text size="sm" muted>Belum ada agent yang tercatat.</Text>}
        <Text size="xs" muted>
          Token keluar dan biaya bertambah setiap satu agent selesai. Hanya agent yang dijalankan ggwp, bukan sesi Claude yang kamu pakai. Dengan langganan, angka dolar bukan tagihan.
        </Text>
      </Stack>
    </Collapsible>
  )
}

export default function Panel() {
  const v = read(view)
  const error = read(failure)
  if (error) return <Callout tone="danger" title="Panel tidak bisa membaca data">{error}</Callout>
  if (!v) return <Skeleton label="Memuat progres ggwp" />
  if (v.kind === 'none') {
    return (
      <EmptyState
        title="Proyek ini belum memakai ggwp"
        description="Jalankan /ggwp:setup lalu /ggwp:initiate di sesi Claude, atau buka workspace yang sudah memakainya."
        icon="gauge"
      />
    )
  }
  if (v.kind === 'error') return <Callout tone="danger" title={`${v.project}: data tidak terbaca`}>{v.message}</Callout>
  return (
    <Stack gap="md">
      <Summary v={v} />
      {v.needs_you.length ? (
        <Callout tone="warning" title={`Butuh kamu (${v.needs_you.length})`}>
          <Stack gap="xs">
            {v.needs_you.map((n) => <Text key={`${n.id} ${n.reason}`} size="sm">{n.id}: {n.reason}</Text>)}
            <Text size="xs" muted>Putuskan dengan /ggwp:decide di sesi Claude.</Text>
          </Stack>
        </Callout>
      ) : null}
      {v.working.length ? (
        <Stack gap="sm">
          <Heading level={3}>Sedang dikerjakan</Heading>
          {v.working.map((w) => <Worker key={w.id} w={w} />)}
        </Stack>
      ) : null}
      {v.progress.total || v.dropped || v.columns.backlog.count
        ? <Tasks v={v} />
        : <Text size="sm" muted>Kartu muncul setelah /ggwp:breakdown atau /ggwp:fix.</Text>}
      {v.recent.length ? <Recent v={v} /> : null}
      <UsageSection v={v} />
    </Stack>
  )
}
