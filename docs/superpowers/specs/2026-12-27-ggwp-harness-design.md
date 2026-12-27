# Desain: ggwp harness (v1)

Tanggal: 2026-12-27. Status: draft setelah pemeriksaan pembangun, menunggu persetujuan pemilik.
Diagram proses bisnis dan sequence: `docs/proses-bisnis-harness.md`.
Dasar riset: `reports/SDLC agentic untuk desktop harness.md`.

Tanda **[call]** berarti keputusan penulis desain yang belum diminta pemilik secara eksplisit.

## 1. Tujuan dan alasannya

Pemilik adalah solo web developer yang membangun dengan agent AI ("vibe coding"). Masalah utamanya: rencana yang sudah didesain sering tertinggal, jadi pending, atau terlupakan, karena tidak ada yang menjaga rantai dari rencana sampai selesai.

ggwp harness mengambil peran **sistem analis**: mengubah diskusi ide jadi design doc, memecahnya jadi task, menjalankan agent secara paralel, dan baru menyatakan pekerjaan selesai kalau ada buktinya.

Aturan inti, yang menentukan semua keputusan lain:

> Agent hanya boleh **meminta** pindah status. Yang menjalankan test, memindahkan task, dan menyatakan Done adalah program harness.

## 2. Goals, non-goals, anti-goals

**Goals v1**

- G1. Dari ide sampai Done dalam satu alur dengan delapan quick command.
- G2. Setiap requirement di design doc punya minimal satu task, atau di-waive dengan alasan.
- G3. Task dikerjakan paralel, masing-masing di git worktree sendiri.
- G4. Lolos/gagal ditentukan exit code perintah build, lint, dan test, bukan penilaian model.
- G5. Task yang macet selalu terlihat (Blocked), yang dibatalkan selalu punya alasan (Dropped).
- G6. Bisa dipakai untuk proyek baru maupun proyek existing.
- G7. Jalan di Claude Code CLI dan sesi lokal aplikasi desktop Claude; di Orca lewat `claude` yang sama.
- G8. Papan kanban yang bisa dilihat di browser lokal.

**Non-goals v1**

- Agent selain Claude CLI (Codex, Gemini, OpenRouter). File setting sudah punya kolom `agent`, tapi v1 hanya menerima `claude`.
- Push, pull request, deploy. Harness tidak pernah push.
- Panel di dalam Orca, drag-and-drop di papan, mengubah setting dari papan.
- Memilih model per task secara otomatis.
- Sesi cloud (claude.ai/code), multi-user, distribusi ke orang lain.

**Anti-goals** (gagal walau "jalan")

- Agent bisa menandai pekerjaannya sendiri Done.
- Task hilang tanpa jejak: tidak Done, tidak Blocked, tidak Dropped.
- Perbaikan kecil harus lewat design doc penuh.
- Harness mengubah remote atau environment di luar repo lokal.

## 3. Batasan

- Dipakai sendiri oleh pemilik, dengan login Claude CLI yang sudah ada. Tidak mengambil atau memakai token login di luar CLI resmi.
- Semua agent Claude berbagi satu kuota langganan; paralel dibatasi.
- Hanya open source, tanpa layanan berbayar tambahan.
- Mesin: macOS, Node v26, git 2.47, Claude Code 2.1.x.
- Repo klien: hanya branch lokal.

## 4. Pendekatan yang dipertimbangkan

| Pendekatan | Kelebihan | Kekurangan |
|---|---|---|
| A. Plugin Orca | Worktree dan terminal sudah ada | Hanya jalan di Orca; kemampuan plugin jadi koordinator belum terdokumentasi |
| B. App desktop sendiri | Kendali penuh | Kerja paling banyak; membangun ulang hal yang sudah ada di Claude Code |
| C. Merangkai tool jadi (Kangentic + Spec Kit) | Hampir tanpa kode | Gate tidak bisa dipaksa; kartu tetap pindah saat test gagal |
| **D. Plugin Claude Code + papan terpisah** | Jalan di CLI, desktop, dan Orca; skill dan command jadi satu paket | Skill hanya instruksi, jadi gate harus ditegakkan program terpisah |

**Dipilih: D**, oleh pemilik, setelah menanyakan apakah plugin bisa dipakai juga di Claude Desktop. Kekurangan D ditutup dengan program `ggwp` di dalam plugin (bagian 5).

## 5. Bagian-bagiannya

```
plugin ggwp
├── skills/      8 quick command (bagian 6)
├── agents/      3 peran: developer, test-writer, reviewer
└── program ggwp (Node, tanpa dependency)   [call]
      ├── penyimpan status   .ggwp/state.db (SQLite)
      ├── penjadwal          memilih task siap, menjalankan agent
      ├── gate               menjalankan build/lint/test, merge
      └── papan              halaman web lokal, hanya baca
```

- **Skill** adalah pintu masuk untuk manusia. Skill tidak pernah mengubah status sendiri; ia memanggil program `ggwp`.
- **Program `ggwp`** adalah satu-satunya penulis status. **[call]** Bentuknya CLI Node tanpa dependency, memakai `node:sqlite`. Alasan SQLite: beberapa sesi dan proses agent menulis bersamaan, dan file JSON biasa terbukti kehilangan update di tool lain.
- **Analis** adalah sesi Claude yang sedang dipakai pemilik, dipandu skill `idea` dan `breakdown`. Bukan proses terpisah.
- **Developer, test-writer, reviewer** dijalankan penjadwal sebagai proses `claude -p` terpisah (headless), satu per task, di worktree task itu. **[call]** Penjadwalan dikerjakan kode, bukan model.
- **Agent pekerja jalan bersih** (keputusan pemilik): tidak memuat setting, plugin, skill, atau hook global pemilik. Hanya aturan proyek dan instruksi perannya. Aturan penting pemilik ditegakkan ulang oleh harness (bagian 10).

File per proyek, semuanya di `.ggwp/`:

| File | Isi | Di-commit |
|---|---|---|
| `agents.json` | agent dan model per peran, batas, area berisiko | ya |
| `project.json` | stack, perintah install/build/lint/test, branch dasar | ya |
| `state.db` | requirement, task, percobaan, bukti | tidak |
| `logs/` | log test dan laporan agent per percobaan | tidak |

## 6. Quick command

| Command | Yang dilakukan |
|---|---|
| `/ggwp:setup` | Cek git dan Claude CLI. Tanya model per peran, batas paralel dan percobaan, area berisiko. Tulis `agents.json`. Bisa diulang. |
| `/ggwp:initiate` | Wajib sekali per proyek. Existing: baca repo, tulis `project.json`, minta konfirmasi, jalankan test awal. Baru: lihat bagian 8. |
| `/ggwp:idea` | Tanya jawab sampai jelas, lalu tulis design doc dengan requirement ber-ID (`R-01`, ...). Pemilik approve. |
| `/ggwp:breakdown` | Pecah design doc yang sudah di-approve jadi task dengan ketergantungan. Program memvalidasi dan menolak kalau ada requirement tanpa task. |
| `/ggwp:run` | Mulai penjadwal di latar belakang. Menolak mulai kalau folder kerja punya perubahan yang belum di-commit. Jalan sampai tidak ada task siap. |
| `/ggwp:status` | Ringkasan per kolom, cakupan requirement, dan daftar "butuh kamu". Memberi alamat papan. |
| `/ggwp:decide` | Untuk task Blocked atau temuan baru: arahkan ulang dengan catatan, waive, atau drop dengan alasan. |
| `/ggwp:fix` | Jalur singkat: satu task tanpa design doc, tetap lewat gate test dan review. |

Urutan: `setup` → `initiate` → `idea` → `breakdown` → `run`. `status` dan `decide` kapan saja.

Nilai awal `agents.json`:

```json
{
  "analyst":     { "agent": "claude", "model": "opus" },
  "developer":   { "agent": "claude", "model": "opus" },
  "test-writer": { "agent": "claude", "model": "sonnet" },
  "reviewer":    { "agent": "claude", "model": "opus" },
  "limits":      { "parallel": 3, "retries": 3, "timeout_minutes": 30 },
  "risk_paths":  []
}
```

`risk_paths` berisi glob, diisi saat setup, contoh: `"**/auth/**"`, `"**/migrations/**"`. `timeout_minutes` adalah batas waktu satu agent pekerja **[call]**. Formatnya JSON, bukan YAML, supaya program tetap tanpa dependency **[call]**.

`analyst` dicatat untuk konsistensi, tapi di v1 analis memakai model sesi yang sedang berjalan.

## 7. Status task dan gate

Kolom: Backlog, To Do, In Progress, Testing, Review, Done, Blocked, Dropped.

| Perpindahan | Syarat, dicek program |
|---|---|
| masuk Backlog | Task punya judul, deskripsi, requirement asal, acceptance check (teks), `depends_on`, dan daftar path yang disentuh |
| Backlog → To Do | Semua `depends_on` sudah Done |
| To Do → In Progress | Ada slot (`limits.parallel`) dan path-nya tidak tumpang tindih dengan task yang sedang jalan |
| In Progress → Testing | Agent mengirim laporan (selesai, belum, penyimpangan, temuan baru) dan worktree punya commit baru |
| Testing → Review | Perintah build, lint, test dari `project.json` semua exit 0 di worktree. Log disimpan |
| Review → Done | Reviewer tidak melaporkan temuan kritis; kalau diff menyentuh `risk_paths`, pemilik approve; lalu langkah merge di bawah berhasil |
| → In Progress (ulang) | Test gagal atau ada temuan kritis: percobaan bertambah satu, log atau temuan dikirim ke developer. Konflik saat mengambil branch dasar: dikembalikan ke developer tanpa menambah percobaan **[call]** |
| → Blocked | Percobaan mencapai `limits.retries`, proses agent mati atau tidak selesai, atau agent meminta bantuan |
| → Dropped | Hanya oleh pemilik lewat `decide`, wajib dengan alasan |

Aturan tambahan:

- **Merge langsung ke branch dasar di folder kerja pemilik** (keputusan pemilik), satu per satu, dengan urutan:
  1. Di worktree task, ambil branch dasar terbaru ke branch task.
  2. Jalankan ulang build, lint, test di worktree. Gagal berarti kembali ke In Progress; branch dasar belum tersentuh.
  3. Cek folder kerja pemilik bersih. Kalau ada perubahan yang belum di-commit, merge ditunda dan masuk "butuh kamu"; task tidak dihitung gagal.
  4. Majukan branch dasar secara fast-forward saja. **[call]** Dengan urutan ini, yang masuk ke branch dasar selalu persis pohon kode yang sudah lolos test, jadi tidak perlu membatalkan merge.
- Selama penjadwal jalan, pemilik sebaiknya tidak mengedit di folder kerja itu. File di sana berubah setiap ada task yang Done.
- **Daftar path task adalah petunjuk untuk penjadwal, bukan gate.** **[call]** Perubahan di luar daftar dicatat dan ditunjukkan ke reviewer, tidak otomatis ditolak.
- **Acceptance check berupa teks**, dibaca developer dan reviewer. **[call]** "Terbukti" di papan berarti semua task requirement itu sudah Done lewat gate, bukan bahwa ada test khusus per requirement.
- **Test acceptance buatan test-writer dilindungi.** **[call]** Kalau diff developer mengubah file test itu, gate menolak pindah ke Review.
- **Test-writer** dijalankan sebelum developer hanya untuk task yang ditandai butuh test acceptance saat breakdown, dan untuk task "test dasar". Untuk task lain, developer menulis test fiturnya sendiri. **[call]**
- **Reviewer** membaca diff di sesi baru, tidak boleh mengedit, dan mengeluarkan daftar temuan dengan tingkat `critical` atau `note`. Temuan `note` disimpan di task, tidak menahan.
- **Temuan baru** dari laporan agent masuk Backlog sebagai task tanpa requirement, bertanda "perlu ditinjau", dan muncul di "butuh kamu".
- **Proyek selesai** adalah hasil hitung: semua requirement punya task, dan semua task-nya Done atau requirement-nya di-waive. Tidak ada command untuk menyatakannya.
- **Persetujuan pemilik** (approve design doc, approve area berisiko, waive, drop) hanya diterima program dari sesi interaktif. **[call]** Agent pekerja ditolak menjalankan perintah itu. Skill wajib bertanya ke pemilik secara eksplisit sebelum memanggilnya.

Perubahan setelah breakdown **[call]**:

- ID requirement unik per proyek, bukan per design doc. Boleh ada beberapa design doc sekaligus.
- Requirement yang semua task-nya Dropped dianggap belum tercakup, sampai dibuat task baru atau di-waive.
- Task yang bergantung pada task Dropped masuk "butuh kamu", tidak diam di Backlog.
- Merevisi design doc yang sudah dipecah: requirement yang berubah ditandai, dan task terbukanya masuk "butuh kamu" untuk dipertahankan, diubah, atau di-drop.

## 8. Proyek existing

- `initiate` wajib sebelum `idea`, untuk proyek existing maupun baru.
- **Proyek baru** **[call]**: `initiate` membuat commit awal kalau repo masih kosong, dan membuat task pertama wajib "kerangka proyek + test dasar". Task itu menulis perintah di `project.json`, pemilik mengonfirmasinya, dan gate-nya adalah perintah itu ada dan exit 0. Task lain bergantung padanya.
- **Test awal harus hijau.** **[call]** Kalau test yang ada gagal sebelum agent bekerja, `initiate` melaporkannya dan pemilik memilih: perbaiki dulu lewat `fix`, atau ubah perintah test di `project.json`. Ini mengganti gagasan awal "abaikan test yang sudah gagal", karena mengenali test satu per satu lintas framework terlalu rumit untuk v1.
- **Tanpa test otomatis:** `initiate` membuat task pertama "buat test dasar untuk alur utama". Task lain bergantung padanya.
- Requirement hanya mencakup perubahannya, bukan seluruh aplikasi.
- Branch dasar adalah branch yang aktif saat `initiate`, dicatat di `project.json`.

## 9. Papan

`ggwp board` menjalankan server di `127.0.0.1` dan menyajikan satu halaman hanya-baca yang memuat ulang sendiri. Isinya mengikuti mockup yang sudah dilihat pemilik:

```
Requirement punya task: 12/12   Terbukti: 5/12   Agent jalan: 3/3
Backlog | To Do | In Progress | Testing | Review | Blocked | Done
[T-04 · R-04 Keranjang · Developer · jalan 6 mnt] ...
Butuh kamu: approve design doc, T-07 gagal 3x
```

Keputusan tetap lewat `/ggwp:decide`, bukan dari papan.

## 10. Keamanan

- Agent headless berjalan dengan izin yang sudah ditentukan lebih dulu: boleh mengedit file di worktree-nya dan menjalankan perintah dari `project.json`.
- **Memasang dependency boleh** (keputusan pemilik), hanya lewat perintah install di `project.json`. Akses jaringan lain ditolak.
- Karena agent jalan bersih, harness menegakkan sendiri aturan pemilik: `git push` ditolak, `kubectl` ditolak, perintah di luar repo ditolak, dan gate menolak commit yang memuat atribusi AI.
- Reviewer berjalan tanpa izin edit.
- Server papan hanya di `127.0.0.1`.
- `state.db` dan `logs/` tidak di-commit; log bisa memuat isi kode.

## 11. Diserahkan ke pembangun

- Cara plugin mengekspos program `ggwp` ke sesi (folder `bin/` plugin, atau server MCP). Cek dokumentasi Claude Code, pilih yang paling sederhana.
- Flag `claude -p` yang tepat untuk model, izin, agent, dan output terstruktur; termasuk cara mendeteksi gagal karena limit kuota.
- Skema tabel SQLite dan format file impor task dari `breakdown`.
- Cara mendeteksi proses agent yang mati, dan batas waktunya.
- Tampilan detail halaman papan.
- Bahasa isi skill dan pesan program: Inggris, mengikuti nama command.

## 12. Cara membuktikan v1 berhasil

Di satu proyek percobaan kecil:

1. `breakdown` menolak design doc yang salah satu requirement-nya tanpa task.
2. Dua task tanpa ketergantungan berjalan bersamaan di worktree berbeda.
3. Task dengan test yang sengaja gagal tidak pernah mencapai Done, dan masuk Blocked setelah tiga percobaan.
4. Agent yang mengaku selesai tanpa commit tidak pindah ke Testing.
5. Proses agent yang dimatikan paksa membuat task-nya masuk Blocked, bukan diam di In Progress.
6. Di repo tanpa test, `initiate` membuat task test dasar dan task lain menunggunya.
7. Tidak ada `git push` yang terjadi selama seluruh percobaan.
8. `run` menolak mulai saat folder kerja kotor, dan merge ditunda (bukan gagal) kalau folder jadi kotor di tengah jalan.
9. Agent pekerja yang mencoba approve, waive, atau drop ditolak program.
10. Diff developer yang mengubah file test acceptance ditolak gate.

## 13. Risiko yang diketahui

- Belum dicoba: memuat plugin di aplikasi desktop Claude dan di Orca. Baru dari dokumentasi.
- Aturan Anthropic untuk alat pribadi yang menjalankan `claude -p` dengan langganan tidak eksplisit. Kalau harness ini nanti dibagikan, cek ulang dan pertimbangkan API key.
- Tiga agent Opus paralel bisa menghabiskan kuota cepat.
- Worktree tidak mengisolasi database, port, atau credential; task yang butuh itu bisa saling ganggu.
- Merge langsung ke branch pemilik berarti file di folder kerja berubah saat agent bekerja. Pengamannya hanya cek folder bersih dan fast-forward.
- Persetujuan pemilik bergantung pada sesi interaktif yang benar-benar bertanya. Program tidak bisa membedakan pemilik dari sesi Claude interaktif.
- Verdict reviewer tetap penilaian model. Pengaman kerasnya adalah test dan approval pemilik di area berisiko.
