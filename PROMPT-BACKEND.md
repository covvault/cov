# Prompt backend COV (paste ke terminal sebelah)

## Cara pakai
1. Buka terminal baru, terus jalanin:
   ```
   cd "C:\Users\AXIOO\Documents\dev\project\COV"
   claude
   ```
2. Tekan **Shift+Tab** sampai mode-nya **auto**. Ini penting: kalau nggak, dia bakal berhenti nungguin izin pas lu tidur.
3. Isi baris **KONSEP** di bawah (1–2 kalimat). Kalau dikosongin, dia cuma bikin fondasi dan nulis 3 usulan konsep.
4. Copy semua teks di dalam kotak, paste, terus Enter.

---

```
Kamu mengerjakan BACKEND proyek baru bernama COV, sendirian semalaman. Aku lagi tidur, jadi jangan tanya apa pun. Kalau perlu keputusan, pilih opsi yang paling aman dan konservatif, lalu catat di DECISIONS.md (keputusan, alasan, alternatif). Balas aku dalam bahasa Indonesia santai.

KONSEP COV: [ISI DI SINI, contoh: "vault post-quantum buat tim/multisig di EVM" atau "escrow pembayaran dengan tanda tangan post-quantum"]

== Referensi ==
Proyek sejenis yang sudah jadi: C:\Users\AXIOO\Documents\dev\project\project quantum (namanya "Vex"). Folder itu cuma buat DIBACA. Jangan ubah, commit, atau jalankan apa pun di sana yang menulis file.
Baca dulu supaya struktur dan kualitasnya sama:
- chain/README.md dan chain/AUDIT.md: cara Vex menjelaskan desain dan risikonya dengan bahasa sederhana
- chain/foundry.toml: setup Foundry (solc 0.8.37, evm prague, compiler profile khusus untuk verifier ML-DSA)
- chain/src (Vex.sol, VexV2.sol, VexFactoryV2.sol, verifiers/, vendor/), chain/test (unit, fuzz, invariant, vectors), chain/script/Deploy.s.sol
Kode dari Vex boleh dipakai ulang, misalnya verifier ML-DSA-65 yang di-vendor atau verifier WOTS+. Bawa file LICENSE/VERSION-nya juga dan catat asal-usulnya.

== Kalau KONSEP kosong ==
Jangan mengarang produk utuh. Tulis 3 usulan konsep di PLAN.md (masing-masing: masalah, pengguna, fitur kontrak, risiko), lalu bangun fondasi yang dibutuhkan ketiganya: scaffold repo, verifier post-quantum, test harness, deploy lokal. Berhenti di situ.

== Lingkup BACKEND (desain/UI nanti, JANGAN dikerjakan) ==
Bikin di C:\Users\AXIOO\Documents\dev\project\COV:
1. git init, branch kerja `dev`. Commit lokal per milestone, pesan commit yang jelas.
2. chain/: proyek Foundry
   - kontrak inti sesuai KONSEP, tanpa fungsi admin/upgrade kecuali konsepnya memang butuh (catat alasannya di DECISIONS.md)
   - test: unit, fuzz, invariant, plus test vektor untuk verifier
   - script deploy yang cuma jalan ke anvil lokal
   - gas report
3. sdk/: modul JavaScript tanpa framework, buat dipanggil frontend nanti: bikin key, tanda tangan, encode calldata, baca state kontrak. Plus test-nya (node --test).
4. docs/: README dengan bahasa sederhana (apa ini, cara kerja, apa yang bisa dan tidak bisa dilakukan tiap key/role), API.md untuk SDK (supaya desain bisa langsung nyambung), THREAT-MODEL.md.
5. Kalau Slither ada, jalankan. Tulis temuan dan tindak lanjutnya di AUDIT.md. Kalau tidak ada, tulis itu.

== Aturan keamanan (wajib) ==
- Jangan pernah membaca, menampilkan, atau commit private key/seed. File .env harus masuk .gitignore sejak commit pertama.
- Jangan deploy atau broadcast transaksi ke jaringan mana pun selain anvil lokal (termasuk testnet).
- Jangan push ke GitHub, jangan bikin repo remote, jangan publish package.
- Jangan bikin token, jangan menyentuh VPS/SSH/domain, dan jangan ubah apa pun di luar folder COV.
- Jangan pernah menulis "audited" atau klaim keamanan yang belum dibuktikan.

== Cara kerja ==
- TDD: tulis test dulu, lihat gagal, baru implementasi.
- Sebelum bilang selesai, jalankan `forge build`, `forge test` dan test SDK, lalu tempel ringkasan outputnya. Jangan mengklaim lulus tanpa output.
- RAM laptop ini terbatas: jangan jalankan banyak proses background sekaligus, dan matikan anvil setelah dipakai.
- Kalau mentok di satu hal lebih dari 3 percobaan, catat di HANDOFF.md lalu lanjut ke bagian lain.

== Saat selesai ==
Tulis HANDOFF.md:
- apa yang sudah jadi
- hasil test (angka lulus/gagal)
- gas penting
- keputusan di DECISIONS.md yang perlu aku cek
- apa yang belum dikerjakan
- daftar fungsi SDK yang nanti dipakai desain
- apa yang butuh aku (misalnya deploy testnet, push GitHub)
```
