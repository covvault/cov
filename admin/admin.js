// COV admin page: check a token address on Robinhood Chain, publish it to the home page's CA strip, or clear it.
const $ = (s) => document.querySelector(s);
const ADDR = /^0x[0-9a-fA-F]{40}$/;
const EXPLORER = 'https://robinhoodchain.blockscout.com/address/';
let checked = null, armed = null;

async function api(path, body) {
  const r = await fetch('/admin/api/' + path, body === undefined ? {} : {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-cov-admin': '1' }, body: JSON.stringify(body),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
  return j;
}
const msg = (id, text, kind = 'ok') => { const m = $(id); m.className = 'msg ' + kind; m.textContent = text; };
const fmt = (iso) => new Date(iso).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' });

async function load() {
  const { current, history } = await api('state');
  $('#nowDot').classList.toggle('on', !!current);
  $('#nowCa').textContent = current ? current.ca : 'coming soon (belum ada CA)';
  $('#nowAt').textContent = current ? 'dipasang ' + fmt(current.at) : '';
  const h = $('#hist'); h.replaceChildren();
  if (!history.length) h.innerHTML = '<li><span style="color:var(--dim)">Belum ada perubahan.</span></li>';
  for (const e of history) {
    const li = document.createElement('li');
    const a = document.createElement('span'); a.className = 'addr'; a.textContent = e.ca ?? 'dihapus (coming soon)';
    const t = document.createElement('span'); t.className = 'mono'; t.textContent = fmt(e.at);
    li.append(a, t); h.append(li);
  }
}

function disarm() { armed = null; $('#publish').textContent = 'Publish ke web'; $('#clear').textContent = 'Hapus CA dari web'; }

$('#ca').addEventListener('input', () => { checked = null; $('#publish').disabled = true; $('#info').hidden = true; $('#checkMsg').textContent = ''; disarm(); });

$('#check').addEventListener('click', async () => {
  const ca = $('#ca').value.trim();
  if (!ADDR.test(ca)) return msg('#checkMsg', 'Format salah: alamat harus 0x diikuti 40 karakter hex.', 'warn');
  $('#check').disabled = true; msg('#checkMsg', 'Membaca kontrak di Robinhood Chain…');
  try {
    const i = await api('check', { ca });
    const dl = $('#info'); dl.replaceChildren(); dl.hidden = false;
    const row = (k, v) => { const dt = document.createElement('dt'); dt.textContent = k; const dd = document.createElement('dd'); dd.textContent = v ?? '—'; dl.append(dt, dd); };
    if (!i.contract) { dl.hidden = true; checked = null; $('#publish').disabled = true; return msg('#checkMsg', 'Tidak ada kontrak di alamat ini di Robinhood Chain. Cek lagi alamatnya.', 'warn'); }
    row('Nama', i.name); row('Ticker', i.symbol); row('Desimal', i.decimals); row('Total supply', i.totalSupply);
    const link = document.createElement('a'); link.href = EXPLORER + ca; link.target = '_blank'; link.rel = 'noopener'; link.textContent = 'Buka di explorer';
    const dt = document.createElement('dt'); dt.textContent = 'Explorer'; const dd = document.createElement('dd'); dd.append(link); dl.append(dt, dd);
    checked = ca; $('#publish').disabled = false;
    if (i.symbol?.toUpperCase() === 'COV') msg('#checkMsg', 'Kontrak ditemukan dan tickernya COV. Siap dipublish.');
    else msg('#checkMsg', `Hati-hati: ticker kontrak ini "${i.symbol ?? 'tidak terbaca'}", bukan COV. Pastikan alamatnya benar sebelum publish.`, 'warn');
  } catch (e) { msg('#checkMsg', 'Gagal: ' + e.message, 'warn'); }
  finally { $('#check').disabled = false; }
});

// Publish and clear ask for a second click, so a stray click changes nothing.
$('#publish').addEventListener('click', async () => {
  if (!checked) return;
  if (armed !== 'publish') { disarm(); armed = 'publish'; $('#publish').textContent = 'Yakin? Klik lagi untuk publish'; return; }
  disarm(); $('#publish').disabled = true; msg('#pubMsg', 'Memasang…');
  try { await api('set', { ca: checked }); msg('#pubMsg', 'Sudah live. Buka covvault.xyz (refresh) untuk melihatnya.'); await load(); }
  catch (e) { msg('#pubMsg', 'Gagal: ' + e.message, 'warn'); }
  finally { $('#publish').disabled = !checked; }
});
$('#clear').addEventListener('click', async () => {
  if (armed !== 'clear') { disarm(); armed = 'clear'; $('#clear').textContent = 'Yakin? Klik lagi untuk menghapus'; return; }
  disarm();
  try { await api('clear', {}); msg('#clearMsg', 'CA dihapus. Halaman utama kembali menampilkan "coming soon".'); await load(); }
  catch (e) { msg('#clearMsg', 'Gagal: ' + e.message, 'warn'); }
});

load().catch((e) => { $('#nowCa').textContent = 'Gagal memuat: ' + e.message; });
