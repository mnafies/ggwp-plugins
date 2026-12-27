# Proses bisnis dan sequence harness

Status: draft diskusi, belum disetujui. Versi pertama hanya memakai Claude CLI untuk semua peran.

Aturan inti: agent hanya boleh *meminta* pindah status. Yang memindahkan kartu, menjalankan test, dan menyatakan Done adalah harness.

## Proses bisnis

```mermaid
flowchart TD
  Z{"Proyek baru atau existing?"}
  Z -- baru --> N0["Harness: commit awal, task pertama kerangka + test dasar"]
  N0 --> A["Kamu: sampaikan ide atau perubahan"]
  Z -- existing --> X["Analis AI: baca repo, catat stack, cara build dan test, konvensi"]
  X --> Y["Harness: jalankan test yang ada, simpan hasil awal"]
  Y --> A
  A --> B["Analis AI: tanya jawab"]
  B --> C["Analis AI: tulis design doc, tiap requirement punya ID"]
  C --> D{"Kamu approve?"}
  D -- revisi --> B
  D -- ya --> E["Analis AI: pecah jadi task + ketergantungan"]
  E --> F{"Harness: semua requirement punya task?"}
  F -- belum --> E
  F -- ya --> G["Backlog"]
  G --> H{"Ketergantungan selesai dan slot tersedia?"}
  H -- belum --> G
  H -- ya --> I["To Do lalu In Progress: Developer agent di worktree sendiri"]
  I --> J["Agent minta pindah ke Testing + laporan"]
  J -. temuan baru .-> G
  J --> K["Testing: harness jalankan build, lint, test"]
  K --> L{"Lolos?"}
  L -- "gagal, belum 3 kali" --> I
  L -- "gagal 3 kali" --> M["Blocked: butuh kamu"]
  L -- ya --> N["Review: sesi Claude baru, hanya melapor"]
  N --> O{"Ada temuan kritis?"}
  O -- ya --> I
  O -- tidak --> P{"Area berisiko?"}
  P -- ya --> Q["Kamu approve"]
  P -- tidak --> R["Ambil branch dasar, test ulang, lalu fast-forward branch dasar"]
  Q --> R
  R -- gagal --> I
  R -- lolos --> S["Done, bukti tersimpan"]
  S --> T{"Semua requirement punya bukti?"}
  T -- belum --> G
  T -- ya --> U["Proyek selesai"]
  M --> V{"Keputusan kamu"}
  V -- "arahkan ulang" --> I
  V -- "batalkan, dengan alasan" --> W["Dropped"]
```

## Sequence

```mermaid
sequenceDiagram
  autonumber
  actor U as Kamu
  participant A as Analis AI (Claude)
  participant H as Harness
  participant D as Developer (Claude)
  participant R as Reviewer (Claude, sesi baru)

  opt Proyek existing, sekali di awal (initiate)
    H->>A: Minta baca repo
    A->>H: Profil proyek: stack, cara build dan test, konvensi
    H->>H: Jalankan test yang ada, simpan hasil awal
    H->>U: Minta konfirmasi profil proyek
    U->>H: Konfirmasi
  end
  U->>A: Sampaikan ide atau perubahan
  loop Sampai jelas
    A->>U: Pertanyaan
    U->>A: Jawaban
  end
  A->>H: Design doc, requirement ber-ID
  H->>U: Minta approve
  U->>H: Approve
  H->>A: Minta pecah jadi task
  A->>H: Daftar task + ketergantungan
  H->>H: Cek tiap requirement punya task

  par Tiap task yang siap, maksimal 3 sekaligus
    H->>D: Mulai task di worktree sendiri
    D->>H: Minta pindah ke Testing + laporan
    H->>H: Jalankan build, lint, test
    alt Gagal, belum 3 kali
      H->>D: Kirim log, coba lagi
    else Gagal 3 kali
      H->>U: Blocked, minta keputusan
    else Lolos
      H->>R: Minta review, hanya baca
      R->>H: Daftar temuan
      alt Ada temuan kritis
        H->>D: Perbaiki
      else Bersih
        opt Area berisiko
          H->>U: Minta approve
          U->>H: Approve
        end
        H->>H: Ambil branch dasar, test ulang, fast-forward, tandai Done
      end
    end
  end

  H->>H: Cek semua requirement punya bukti
  H->>U: Proyek selesai + ringkasan bukti
```

## Catatan

- Kolom papan: Backlog, To Do, In Progress, Testing, Review, Done, ditambah Blocked dan Dropped.
- Angka 3 (batas percobaan dan jumlah agent paralel) adalah titik awal, bisa diubah.
- Proyek existing: requirement hanya untuk perubahannya, bukan seluruh aplikasi. Test yang sudah gagal sejak hasil awal tidak dihitung sebagai kegagalan task.
- Proyek existing tanpa test otomatis: task pertama selalu "buat test dasar untuk alur utama", sebelum perubahan lain dikerjakan.
- Harness tidak pernah push. Hasil task yang lolos langsung masuk ke branch dasar di folder kerja pemilik, secara fast-forward, hanya kalau folder itu bersih.
- Dasar riset: `reports/SDLC agentic untuk desktop harness.md`.

## Quick command (plugin Claude Code)

| Command | Fungsi |
|---|---|
| `/ggwp:setup` | Sekali per proyek: cek prasyarat (git, Claude CLI), pilih agent dan model per peran, batas paralel dan percobaan; hasilnya `.ggwp/agents.json` |
| `/ggwp:initiate` | Wajib sekali per proyek. Existing: catat profil, jalankan test awal; tanpa test, buat task test dasar. Baru: commit awal dan task kerangka + test dasar |
| `/ggwp:idea` | Diskusi dengan analis sampai jadi design doc dengan requirement ber-ID |
| `/ggwp:breakdown` | Pecah design doc jadi task, cek semua requirement punya task |
| `/ggwp:run` | Kerjakan task yang siap secara paralel, lengkap dengan test dan review |
| `/ggwp:status` | Ringkasan papan: yang jalan, yang macet, yang butuh keputusan |
| `/ggwp:decide` | Tangani task Blocked: arahkan ulang atau batalkan dengan alasan |
| `/ggwp:fix` | Jalur singkat untuk perbaikan kecil, tanpa design doc |

## Agent per kolom (usulan, belum disetujui)

Diatur per proyek di `.ggwp/agents.json`. Kolom tanpa model dijalankan kode harness.

| Kolom | Peran | Agent / model awal |
|---|---|---|
| (sebelum papan) | analyst | claude / opus |
| Backlog, To Do | penjadwal | tanpa model |
| In Progress | developer | claude / opus |
| Testing | menjalankan test | tanpa model |
| Testing | test-writer | claude / sonnet |
| Review | reviewer, hanya baca | claude / opus, sesi baru |
| Blocked | keputusan | manusia |
| Done | cek bukti | tanpa model |
