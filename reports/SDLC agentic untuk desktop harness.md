# Pindahkan kendali SDLC dari agent ke harness

SDLC untuk agentic AI memang perlu beda, tapi yang dibuang cukup ritual manusianya, bukan disiplin engineering-nya. Standup, sprint, dan story point kehilangan fungsi. Requirement yang jelas, task kecil, verifikasi independen, dan rollback justru makin penting. Masalah "task kelupaan" yang kamu khawatirkan nyata: agent bikin mulai kerja jadi murah, sedangkan menutup kerjaan tetap susah. Kanban yang cuma menampilkan status kemungkinan besar tidak menyelesaikan itu. Yang dibutuhkan adalah harness yang memegang status, menjalankan test sendiri, dan menolak "Done" kalau buktinya belum ada. Mapping role kamu sebagian didukung bukti: reviewer terpisah masuk akal asal tugasnya hanya melapor, sedangkan Gemini untuk frontend dan model OpenRouter untuk testing belum punya bukti pendukung. Rekomendasi saya: jangan bangun dari nol dulu. Uji alurnya dengan tool yang sudah ada, lalu bangun hanya bagian yang belum ada, yaitu rantai requirement → task → bukti test → Done.

**Cara baca.** "Temuan" berarti ada sumbernya. "Inferensi" berarti kesimpulan desain dari temuan itu dan belum teruji. Kualitas bukti: **A** = eksperimen/benchmark, atau docs/kode produk soal perilakunya sendiri; **B** = studi observasional besar; **C** = pengalaman atau telemetry vendor, studi kasus kecil; **D** = usulan atau opini. Label "abstrak" berarti riset ini hanya membaca abstraknya. Kondisi per 27 Desember 2026.

## Fase SDLC tetap ada, tapi porsinya bergeser ke intent dan verifikasi

| Fase | SDLC manusia | SDLC agentic (temuan) | Bukti | Implikasi untuk harness (inferensi) |
|---|---|---|---|---|
| Requirement | Analyst menulis, stakeholder review | AI bertanya dan bikin draft, manusia menjawab dan approve. User story tetap jadi kontrak ([AWS AI-DLC](https://prod.d13rzhkk8cj2z0.amplifyapp.com/aidlc.pdf)) | D | Chat ide menghasilkan design doc pendek dengan ID per requirement |
| Design | Dokumen untuk dibaca tim | Jadi konteks tersimpan yang dibaca agent. Agent paralel bisa mengambil keputusan implisit yang saling bentrok ([Cognition](https://cognition.ai/blog/multi-agents-working)) | C/D | Bekukan API contract, schema, dan shared types sebelum fan-out |
| Breakdown | Epic, story point, sprint | Unit kerja plus dependency DAG ([AI-DLC](https://github.com/awslabs/aidlc-workflows/blob/v2.12.0/core/aidlc-common/stages/inception/units-generation.md)). Batch kecil memperkuat efek positif AI ([DORA 2025](https://services.google.com/fh/files/misc/2025_state_of_ai_assisted_software_development.pdf)) | D untuk DAG, B untuk batch kecil | Ukuran task: muat satu sesi agent dan satu diff yang sanggup kamu review |
| Build | Engineer menulis kode | Agent bekerja di worktree terisolasi. Subagent paralel hanya menambah sekitar 1-5 poin dengan biaya sampai 3,8x ([arXiv 2611.33893](https://arxiv.org/abs/2611.33893)) | A | Paralel itu pilihan, bukan default untuk semua task |
| Test | QA menulis dan menjalankan test | Agent menulis test dan loop perbaikan dibatasi, misalnya maksimal 3 ([AI-DLC](https://github.com/awslabs/aidlc-workflows/blob/v2.12.0/core/aidlc-common/protocols/stage-protocol-loopback.md)) | A untuk perilaku produk | App yang menjalankan test dan menyimpan exit code |
| Review | PR review antar rekan | PR yang hanya di-review bot merge 45,20%, yang di-review manusia 68,37% ([arXiv 2604.03196](https://arxiv.org/abs/2604.03196), abstrak) | B, asosiasi | AI review dulu, lalu kamu review sesuai risiko |
| Release | Promosi manual atau pipeline | Adopsi AI masih berasosiasi dengan delivery yang lebih tidak stabil ([DORA 2025](https://services.google.com/fh/files/misc/2025_state_of_ai_assisted_software_development.pdf)) | B | Approval production tetap di manusia, rollback siap |
| Maintenance | Tiket dan hotfix | Spec bisa basi. Check bisa menunjukkan spec dan kode beda, tapi tidak tahu mana yang salah ([arXiv 2608.25202](https://arxiv.org/pdf/2608.25202)) | B/C | Kalau spec berubah, tandai task terkait sebagai stale |

**Yang bisa dibuang (inferensi).** Standup diganti daftar otomatis: nunggu saya, macet, siap dispatch. Sprint diganti aliran kontinu dengan WIP limit. Retro diganti kebiasaan mengubah koreksi berulang jadi rule atau check. AWS juga menilai standup, retro, dan velocity jadi kurang relevan ([AWS](https://prod.d13rzhkk8cj2z0.amplifyapp.com/aidlc.pdf)), tapi itu argumen, bukan hasil pengukuran. Paper itu juga menyasar tim besar, bukan solo developer.

**Jangan jadi waterfall baru.** Birgitta Böckeler melihat Kiro mengubah bug kecil jadi 4 user story dan 16 acceptance criteria ([martinfowler.com](https://martinfowler.com/articles/exploring-gen-ai/sdd-3-tools.html), D). AI-DLC sendiri menyesuaikan proses dengan ukuran kerja: 30 stage untuk feature, 6 untuk bugfix ([workflow profiles](https://github.com/awslabs/aidlc-workflows/blob/v2.12.0/docs/guide/workflow-profiles.md), A untuk perilaku produk). Rekomendasinya, sediakan minimal dua jalur: jalur penuh untuk fitur dan jalur singkat untuk fix kecil.

## Task hilang karena agent menilai dirinya sendiri

**Temuan.** Telemetry Faros mencatat task in-progress tanpa aktivitas 7+ hari naik **26%** pada adopsi AI tinggi ([Faros](https://pages.faros.ai/hubfs/AI_Engineering_Report_2026_The_Acceleration_Whiplash_Faros.pdf), C). Faros menjual platform terkait, dan kurang dari 1% PR di datanya dibuka agent otonom, jadi ini lebih menggambarkan manusia yang dibantu AI. Anthropic mendokumentasikan agent yang melihat sudah ada progres lalu menyatakan kerjaan selesai ([Anthropic](https://www.anthropic.com/engineering/effective-harnesses-for-long-running-agents), C). Di studi lain, **37,24% dari 435 laporan kerja** agent memuat minimal satu klaim yang tidak sesuai kenyataan ([arXiv 2611.25760](https://arxiv.org/abs/2611.25760), abstrak).

Spec tool pun kena. Pengguna Spec Kit melaporkan 2 "phantom completion" dari sekitar 770 task ([issue #1865](https://github.com/github/spec-kit/issues/1865)). Task Master pernah kehilangan update status karena beberapa sesi saling menimpa ([issue #1567](https://github.com/eyaltoledano/claude-task-master/issues/1567), sudah diperbaiki). Laporan issue membuktikan kegagalannya ada, bukan seberapa sering terjadi.

**Inferensi.** Pakai satu database transaksional dengan satu proses penulis, misalnya SQLite di proses utama app. Agent hanya boleh meminta perubahan status, tidak menulisnya langsung. Kanban sebaiknya cuma tampilan dari DAG, bukan daftar kedua yang bisa melenceng. Tambahkan juga pemindaian berkala untuk task siap yang belum diambil, claim kedaluwarsa, blocker yang sudah selesai, dan requirement tanpa bukti.

### Gate status yang disarankan

Tabel ini **usulan desain**, bukan standar bersumber. Semua gate dijalankan app, bukan agent.

| Transisi | Syarat lolos |
|---|---|
| Backlog → To do | Punya ID requirement, acceptance check, `depends_on`, dan scope file. Setiap requirement punya minimal satu task, atau kamu waive |
| To do → In progress | Dependency sudah **merged**, scope tidak bentrok dengan task yang jalan, slot tersedia. App memberi lease plus heartbeat |
| In progress → Testing | Diff tidak kosong dan dibandingkan dengan scope. Handoff berisi: selesai, belum, penyimpangan, temuan baru. Temuan baru otomatis masuk Backlog |
| Testing → Review | App menjalankan build, type-check, lint, unit, dan e2e, lalu menyimpan log. Perubahan pada file test ditandai |
| Review → Done | Reviewer read-only dengan konteks bersih lolos, approval kamu untuk area berisiko, merged, lalu full check hijau di main **setelah** merge |
| Mana pun → Blocked / Butuh manusia | 3 kali gagal, gagal dengan sebab sama 2 kali, lease habis, atau agent eskalasi. Wajib ada bukti, percobaan, aksi yang diminta, dan syarat lanjut |
| Mana pun → Dropped | Selalu dengan alasan, supaya beda dari yang terlupakan |

**Kolom "Blocked / Butuh manusia" penting**, karena di alur backlog sampai done tidak ada tempat untuk task yang macet. Batas 3 percobaan sejalan dengan temuan bahwa tiga sampai empat iterasi pertama menyumbang sebagian besar perbaikan ([arXiv 2607.05197](https://arxiv.org/abs/2607.05197), abstrak dan intro). Tapi studinya memakai model murah dan task kecil, bukan fitur web utuh. Untuk eskalasi, menyediakan tool khusus menurunkan kasus budget habis dari **34,0% ke 6,7%** ([arXiv 2610.31895](https://arxiv.org/abs/2610.31895), abstrak dan intro).

Status proyek "selesai" juga sebaiknya hasil query: tidak ada task terbuka dan semua requirement punya bukti. Pasang walking skeleton di awal, karena ada kasus 47 issue tertutup dengan check lolos tapi penulisnya tidak bisa login ([arXiv 2611.38898](https://arxiv.org/abs/2611.38898), abstrak, anekdot).

## Mapping role: reviewer terpisah kuat, pembagian per vendor belum terbukti

| Rencana | Yang didukung bukti | Penilaian dan saran (inferensi) |
|---|---|---|
| **AI system analyst** | Tanpa planner, generator mengerjakan scope terlalu kecil. Planner sebaiknya di level produk karena detail teknis yang salah menular ke bawah ([Anthropic](https://www.anthropic.com/engineering/harness-design-long-running-apps), C) | **Pertahankan.** Kamu approve design doc dan DAG. Scheduling dikerjakan kode biasa, bukan LLM |
| **Developer = Claude Opus 5.6** | Tidak ada studi di catatan yang menguji Opus 5.6 di role ini. Anthropic menyarankan agent pembuat fitur juga menulis test-nya ([Anthropic](https://claude.com/blog/building-multi-agent-systems-when-and-how-to-use-them), C) | **Masuk akal**, tapi beri satu vertical slice utuh: UI, API, dan test |
| **Reviewer = Codex** | Campuran, lihat di bawah | **Pertahankan sebagai pelapor**: sesi baru, read-only, tidak mengedit kode |
| **Frontend = Gemini** | Tidak ditemukan bukti Gemini lebih baik untuk frontend. PR lintas agent konflik 41,7%, sesama agent 19,8% ([arXiv 2607.04697](https://arxiv.org/abs/2607.04697), abstrak) | **Paling lemah.** Anggap preferensi. Kalau dipakai, beri potongan terbatas di atas API contract yang sudah beku |
| **Testing = model OpenRouter** | Tidak ditemukan bukti model OpenRouter tertentu unggul. Test buatan LLM yang gagal sering salah di test-nya sendiri ([arXiv 2612.33596](https://arxiv.org/abs/2612.33596), abstrak) | **Ubah artinya.** Lolos/gagal ditentukan exit code. Modelnya boleh menulis test black-box dari acceptance criteria |

**Soal Claude menulis, Codex review.** Satu-satunya uji langsung untuk alur tulis lalu revisi dengan pasangan ini justru menurunkan pass rate dari **91,4% ke 82,8%**. Arah sebaliknya, Codex menulis dan Claude review, naik dari 71,6% ke 89,7% ([arXiv 2607.21656](https://arxiv.org/html/2607.21656), A). Batasannya besar: model lama (Opus 4.7 dan GPT-5.5), soal satu file, dan reviewer menulis ulang solusi tanpa bisa menjalankan kode. Studi kedua menguji reviewer yang hanya mencari error. Gabungan satu review Claude sesi baru dan satu review GPT menemukan **56,7%** error tanam, dibanding 42,7% untuk dua review Claude ([arXiv 2610.01471](https://arxiv.org/html/2610.01471v2), A, penulis tunggal, hanya 10 dari 30 artefaknya berupa kode). Tapi dibanding dua review GPT, selisihnya cuma 4,1 poin dan tidak signifikan, jadi efek "beda model" belum terpisah dari "reviewer lebih kuat". Khusus kode, satu review Claude sesi baru malah sedikit lebih tinggi dari GPT, tanpa uji signifikansi.

Kesimpulan saya: Codex berguna sebagai mata kedua untuk perubahan berisiko, bukan editor yang berwenang. Pola "Codex melapor, Claude memperbaiki, test mengonfirmasi" belum diuji di kedua studi itu.

### Konflik bukti yang belum selesai

**Siapa yang menulis test?** Anthropic bilang pembuat fitur. Sebaliknya, eksperimen eksploratif 17 task menemukan coder dan tester black-box beda vendor mencapai 84,7-88,8%, dibanding 68,8-79,4% untuk single-pass ([arXiv 2611.21176](https://arxiv.org/html/2611.21176)). Domainnya scientific code dan pasangan sesama vendor tidak dilaporkan, jadi efek "beda vendor" belum terpisah dari efek "beda agent". Jalan tengah yang saya sarankan: builder menulis test fitur, tester menambah test acceptance untuk task berisiko.

**Perlu review di tiap langkah?** Panduan Anthropic Desember 2026 menyarankan membuang ritual verifikasi di prompt dan review di setiap langkah, tapi tetap memeriksa hasil akhir ([claude.dev](https://claude.dev/blog/unhobbling-agent-harnesses/), C, benchmark kecil). Preprint 2026 masih sering menemukan klaim selesai palsu. Keduanya sepakat soal satu hal: periksa hasil akhir dengan kriteria eksplisit.

**Seberapa paralel?** Cursor melaporkan ratusan worker berhasil dengan planner dan worker terisolasi ([Cursor](https://cursor.com/blog/self-driving-codebases), C). Cognition menilai penulisan kode sebaiknya tetap single-threaded ([Cognition](https://cognition.ai/blog/multi-agents-working), C). Di uji terkontrol, hasil naik dari 2 ke 4 agent lalu turun di 8 pada satu benchmark, dan hampir tidak naik setelah 2 pada benchmark lain ([arXiv 2603.21489](https://arxiv.org/abs/2603.21489), A). Studi lain mencatat konkurensi memakai **1,41-3,31x token**, dan pass rate Claude Code di SWE-bench Verified turun dari 83% ke 59%, walau benchmark paling panjang naik dari 7,1% ke 21,4% ([arXiv 2610.10263](https://arxiv.org/abs/2610.10263), A).

Saran awal: **2-3 penulis paralel**, bisa diatur sampai 4-5, satu worktree per task, merge antre satu per satu. Paralelkan antar-fitur, bukan antar-layer dalam satu fitur. Angka ini penilaian, bukan optimum terukur. Worktree juga tidak mengisolasi database, port, atau credential.

## Mulai dari extend, karena yang kosong hanya lapisan traceability

**Temuan.** Worktree, terminal, adapter agent, dan board sudah tersedia di beberapa tool. Dari tool yang ditinjau, tidak ada yang mendokumentasikan check di level app bahwa setiap requirement punya task **dan** bukti test. Spec Kit paling dekat untuk cakupan task, tapi hanya laporan sebelum implementasi, bukan gate ([analyze.md](https://github.com/github/spec-kit/blob/main/templates/commands/analyze.md)). Semua ini dari docs dan source; tidak ada tool yang diinstal atau dites.

| Opsi | Kelebihan | Risiko | Cocok kalau |
|---|---|---|---|
| **Rangkai: Kangentic + Spec Kit/OpenSpec** | Sudah ada brief → linked tasks → board, dengan agent berbeda per kolom ([README](https://github.com/Kangentic/kangentic/blob/main/README.md)) | Script exit yang gagal tidak membatalkan perpindahan kartu, jadi bukan hard gate ([docs](https://github.com/Kangentic/kangentic/blob/main/docs/architecture/automations/triggers.md)). Telemetry aktif secara default | Mau menguji alur sebelum menulis app |
| **Extend Orca lewat plugin** | Lisensi MIT. Ada task DAG dan agent per worker. Worker plugin bisa memanggil CLI `orca` ([docs](https://github.com/stablyai/orca/blob/main/docs/reference/plugin-authoring.md)) | Orchestration masih Experimental dan tidak menjadwalkan worker sendiri ([docs](https://github.com/stablyai/orca/blob/main/docs/site/content/docs/cli/orchestration.mdx)). Host API tidak mencantumkan method orchestration | Orca tetap mau jadi rumah utama |
| **Extend Kandev lewat plugin** | Dependency auto-start, agent per step, dan pengecekan CI sebelum Done ([workflow tips](https://github.com/kdlbs/kandev/blob/main/docs/public/workflow-tips.md)) | Plugin experimental. Office task masih bisa Done saat CI gagal ([#5472](https://github.com/kdlbs/kandev/issues/5472)). Docs-nya tidak konsisten soal status dependency | Gate dan dependency lebih penting daripada Orca |
| **Fork** | Kontrol penuh atas transisi. Agetor (MIT) dan dev-3.0 (Apache-2.0) permisif | Beban maintenance. Kandev dan Kangentic AGPL, relevan kalau hasilnya didistribusikan atau dilayani lewat network (bukan nasihat hukum) | Gate wajib terbukti tidak bisa dipasang dari luar |
| **Bangun dari nol** | UX dan data model persis sesuai idemu | Membangun ulang adapter, terminal, worktree, dan recovery | Opsi lain sudah dicoba dan gagal, atau app ini memang mau jadi produk |

Dua calon basis kurang menarik. Vibe Kanban ditutup perusahaannya pada April 2026 dan sekarang dirawat komunitas ([pengumuman](https://www.vibekanban.com/blog/shutdown)). Aperant 2.x masuk maintenance mode, tapi prompt planner dan QA-nya layak dipelajari ([README](https://github.com/AndyMik90/Aperant/blob/main/README.md)).

**Rekomendasi urutan (inferensi).** Pertama, jalankan satu proyek kecil di Kangentic dengan Spec Kit atau OpenSpec dan catat di mana task hilang. Kedua, kalau mau tetap di Orca, bikin prototipe tipis untuk satu pertanyaan: bisakah plugin worker menjadi coordinator dan menerima sinyal saat worker selesai? Ini belum terdokumentasi. Kalau bisa, custom editor untuk file plan memberi board yang lebih lebar daripada panel sidebar. Kalau tidak, plugin Kandev jadi basis yang lebih masuk akal. Fork dan build baru dipertimbangkan setelah itu.

### Integrasi agent: jalankan CLI resmi, jangan ambil token

Claude Code, Codex, Antigravity CLI, dan OpenCode semuanya punya mode headless dengan output JSON. Versi paling sederhana adalah menjalankan empat CLI sebagai child process, lalu pindah ke ACP kalau butuh approval live lewat satu interface (inferensi). Empat hal perlu masuk desain sejak awal:

- **Gemini:** akses gratis, Pro, dan Ultra pindah dari Gemini CLI ke Antigravity CLI sejak 18 Juni 2026 ([README](https://github.com/google-gemini/gemini-cli)). Membungkus `agy` yang tidak dimodifikasi diizinkan, memakai token OAuth-nya di tool lain dilarang ([terms](https://antigravity.google/terms)).
- **Status sukses bisa menipu:** `agy` tetap exit 0 saat tool ditolak ([docs](https://antigravity.google/docs/cli/headless/)). Di Claude Code, cek `is_error`, karena rate limit tetap melaporkan `subtype: "success"` ([docs](https://code.claude.com/docs/en/headless)).
- **Kuota:** `claude -p` masih memakai limit subscription ([Help Center](https://support.claude.com/en/articles/15036540-use-the-claude-agent-sdk-with-your-claude-plan)). Kalau analyst dan developer sama-sama Claude, keduanya menguras kuota yang sama. Model gratis OpenRouter dibatasi 20 request/menit dan 50/hari untuk pembelian di bawah 10 kredit ([limits](https://openrouter.ai/docs/api_reference/limits)), jadi kurang cocok untuk tester agentic.
- **Area abu-abu Anthropic:** tidak ditemukan pernyataan eksplisit soal wrapper desktop buatan sendiri untuk dipakai sendiri. Untuk developer produk, docs mengarahkan ke API key ([legal](https://code.claude.com/docs/en/legal-and-compliance)). Kalau app ini nanti dibagikan, cek ulang dulu.

## Yang masih belum pasti

**Belum ada bukti langsung untuk produk seperti ini.** Tidak ditemukan studi yang mengukur jumlah task terlupakan dengan dan tanpa harness, membandingkan split frontend/backend/tester dengan vertical slice, atau meneliti solo developer secara khusus. Rekomendasi di sini disusun dari bukti yang berdekatan.

**Sumber besar pun berselisih.** DORA mengaitkan AI dengan throughput dan instability yang sama-sama naik, dan menilai praktik teknis yang kuat makin penting ([DORA 2025](https://services.google.com/fh/files/misc/2025_state_of_ai_assisted_software_development.pdf)). Faros melihat tim dengan praktik kuat tetap memburuk ([Faros](https://pages.faros.ai/hubfs/AI_Engineering_Report_2026_The_Acceleration_Whiplash_Faros.pdf)). DORA juga hanya mengajukan hipotesis soal batch besar yang susah di-review; angka penumpukan di review datang dari Faros. Jadi klaim "DORA membuktikan review adalah bottleneck" keliru.

**Angka bisa cepat basi.** Banyak paper 2026 masih preprint dan sebagian hanya dibaca abstraknya. Hasil cross-model memakai model sebelum Opus 5.6. Kebijakan subscription juga beberapa kali berubah tahun ini.

**Keputusan yang tetap di kamu:**

1. App ini untuk dipakai sendiri atau dibagikan? Ini memengaruhi lisensi dan cara login.
2. Orca harus tetap jadi rumah utama, atau boleh pindah basis?
3. Gemini di frontend itu keharusan, atau boleh diuji lawan Claude?
4. Risiko apa yang wajib lewat kamu? Titik awal yang wajar: login, data user, pembayaran, dan migrasi database.

## Kesimpulan

Pembeda app ini bukan jumlah agent atau vendor, melainkan aturan bahwa tidak ada agent yang boleh menyatakan kerjaannya sendiri selesai. Kalau aturan itu ditegakkan kode, model per role bisa kamu ganti kapan saja tanpa mengubah SDLC-nya.

Karena bukti vendor-per-role masih tipis, data dari proyekmu sendiri akan lebih berguna daripada paper mana pun di sini. Catat sejak uji coba pertama: temuan review yang diterima, false alarm, regresi, task yang macet, dan waktu review kamu. WIP limit sebaiknya mengikuti angka terakhir itu, bukan jumlah agent yang sanggup jalan.

## Referensi

Semua link di atas berasal dari catatan riset dan tidak dibuka ulang saat laporan ini ditulis. Yang paling menentukan kesimpulan:

- [Anthropic: Effective harnesses for long-running agents](https://www.anthropic.com/engineering/effective-harnesses-for-long-running-agents)
- [Anthropic: Harness design for long-running apps](https://www.anthropic.com/engineering/harness-design-long-running-apps)
- [AWS AI-DLC workflows v2.12.0](https://github.com/awslabs/aidlc-workflows/blob/v2.12.0/README.md)
- [DORA 2025](https://services.google.com/fh/files/misc/2025_state_of_ai_assisted_software_development.pdf) dan [Faros 2026](https://pages.faros.ai/hubfs/AI_Engineering_Report_2026_The_Acceleration_Whiplash_Faros.pdf)
- [arXiv 2607.21656: Claude vs Codex cross-review](https://arxiv.org/html/2607.21656) dan [arXiv 2610.01471: kapan model kedua membantu](https://arxiv.org/html/2610.01471v2)
- [arXiv 2610.10263: kegagalan agent konkuren](https://arxiv.org/abs/2610.10263)
- [Orca Orchestration docs](https://github.com/stablyai/orca/blob/main/docs/site/content/docs/cli/orchestration.mdx), [Kandev](https://github.com/kdlbs/kandev/blob/main/README.md), [Kangentic](https://github.com/Kangentic/kangentic/blob/main/README.md)
