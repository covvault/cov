# HANDOFF: COV backend

## Yang udah jadi
COV = **Covenant**, vault warisan post-quantum. KONSEP di prompt kosong, jadi gw pilih konsep ini dari 3 usulan di `PLAN.md` (alasannya di `DECISIONS.md` D1).

**Kontrak** (`chain/`):
- **`Covenant.sol`:** satu vault per owner, dikontrol key ML-DSA-65. Isinya ping, transfer ETH/ERC-20, ganti heir, ganti periode, rotasi key. Heir mulai klaim → masa grace → open → tiap heir narik bagiannya sendiri (pull).
- **`CovenantFactory.sol`:** deploy pakai CREATE2. Alamat bisa diprediksi dan terikat ke semua parameter, dan factory ikut mendaftarkan key ke verifier.
- **Verifier ML-DSA-65:** disalin dari Vex tanpa perubahan, dengan setting compiler yang sama.

**SDK** (`sdk/`): JavaScript tanpa dependency. Isinya bikin key, tanda tangan, digest, calldata, dan baca state. Fungsinya ada di `docs/API.md`.

**Script:**
- `chain/script/Deploy.s.sol`: nolak chain selain anvil, kecuali `COV_ALLOW_LIVE=1`.
- `sdk/scripts/make-fixtures.mjs`: bikin signature asli buat test.
- `sdk/scripts/smoke-anvil.mjs`: tes end-to-end di node beneran.

**Dokumen:** `README.md`, `docs/API.md`, `docs/THREAT-MODEL.md`, `docs/AUDIT.md`, `docs/GAS.md`, `PLAN.md`, `DECISIONS.md`.

**Git:** branch `dev`, 5 commit lokal. Belum di-push ke mana pun.

## Hasil test (dijalankan ulang dari `forge clean`)
```
forge build  → Compiler run successful (cuma warning lint)
forge test   → Ran 6 test suites: 92 tests passed, 0 failed, 0 skipped
               Covenant 56 · Factory 9 · E2E real ML-DSA 8 · Verifier (NIST ACVP etc.) 16 · Invariant 1 suite/6 invariants · Deploy 2
node --test  → tests 22, pass 22, fail 0
smoke anvil  → deploy + create + ping + transfer + 30 hari diam + klaim + open + claim: semua ✓
fixtures     → deterministik (generate ulang, file nggak berubah)
```
**Uji mutasi:** 6 bug sengaja ditanam (nonce nggak naik, klaim nggak batal, cek open dimatiin, `released` nggak dicatat, reentrancy guard dicopot, grace meleset 1 detik). Semuanya bikin test gagal. Invariant juga terbukti nyampe ke state Open.

## Gas penting
| | Tx gas |
|---|---|
| `create` key baru (termasuk registrasi ML-DSA) | 15,325,022 (91% dari cap 16.77M) |
| `create` key yang udah terdaftar | 1,473,645 |
| aksi owner (`execute`, signature ML-DSA asli) | 3,813,645 |
| `startClaim` | ~51k |
| `claim` | ~45k–131k |

## Keputusan yang perlu lu cek
- **D1 konsep.** Kalau lu maunya konsep lain (multisig PQ atau escrow PQ), bilang aja.
- **D6 vault yang udah open itu final.** Owner yang balik telat nggak bisa batalin lagi.
- **D2 verifier Vex dipakai ulang.** Di mainnet, COV bisa nunjuk ke verifier Vex `0x1Cebe732cDD9349A269ed90F22E0e03Fc6D79AdF`, jadi nggak perlu deploy verifier baru. Script-nya ngecek code hash dulu.

## Yang belum dikerjakan
- Frontend/desain (sesuai rencana, nyusul). Daftar layar yang dibutuhin ada di `docs/API.md`.
- ~~Slither~~ udah dijalanin tanggal 2026-12-09, dan nggak ada temuan yang beneran bug. Review kedua dari AI juga udah: hasilnya 2 Low + 5 Info, 2 di antaranya udah dibenerin (lihat D17). Detailnya ada di `docs/AUDIT.md`.
- Audit independen dari manusia/firma profesional. Ini masih **belum** dilakukan.
- Notifikasi/pengingat ping buat owner. Itu kerjaan app atau bot, bukan kontrak.

## Fungsi SDK buat desain
- **Key:** `randomSeed`, `keygen`, `keyHash`
- **Aksi:** `signAction` (Ping, TransferETH, TransferERC20, SetHeirs, SetPeriods, RotateKey)
- **Calldata:** `encodeCreate`, `encodeStartClaim`, `encodeClaim`, `encodeRegister`
- **Validasi form:** `validateHeirs`, `validatePeriods`
- **Baca:** `readCovenant`, `pending`, `predictAddress`, `chainId`
- **Konstanta:** `KIND`, `STATE`, `ETH`, `DAY`, `LIMITS`

## Yang butuh lu
**1. Tes mainnet.** Contoh di Robinhood Chain (4663), cek dulu chain-nya udah support EVM Prague. Pakai keystore, jangan tulis private key di file:
```sh
cast wallet import cov-deployer --interactive        # sekali, simpan key terenkripsi
cd chain
MLDSA_VERIFIER=0x1Cebe732cDD9349A269ed90F22E0e03Fc6D79AdF COV_ALLOW_LIVE=1 \
  forge script script/Deploy.s.sol --rpc-url <RPC_4663> --broadcast --account cov-deployer
```
Hasilnya ditulis ke `chain/deployments/4663.json`. Abis itu tes dulu pakai jumlah kecil.

**2. Push ke GitHub.** Kasih tahu gw nama repo-nya, terus gw push branch `dev`.

**3. Link X.** Kirim ke gw, nanti gw masukin ke README dan web.
