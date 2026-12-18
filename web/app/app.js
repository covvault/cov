// COV app: create, open and operate a Covenant (owner), claim from one (heir), scan, docs.
// Owner keys are ML-DSA-65, made from a 32-byte seed in this page and kept only in memory and in an encrypted kit.
import {
  readCovenant, pending, predictAddress, rpc, call, encodeCall, decode, keygen, keyHash, randomSeed, signAction,
  encodeCreate, encodeStartClaim, encodeClaim, encodeRegister, validateHeirs, validatePeriods, KIND, ETH, DAY, toHex, fromHex,
} from '/sdk/src/index.js';
import { CHAINS, CHAIN_ORDER, DEFAULT_CHAIN, VERIFIER_SHARED, SCAN_RPCS, GAS, loadLocal } from '../config.js';
import { sealKit, openKit, download } from './lib/kit.js';
import { signers, connect, disconnect, current, onWalletChange, send, isCovenant } from './lib/wallet.js';

/* ── helpers ───────────────────────────────────────────────────────── */
const $ = (s, r = document) => r.querySelector(s);
const el = (tag, attrs = {}, ...kids) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') n.className = v; else if (k === 'text') n.textContent = v; else if (k === 'html') n.innerHTML = v;
    else if (k.startsWith('on')) n.addEventListener(k.slice(2), v); else if (v === true) n.setAttribute(k, ''); else n.setAttribute(k, v);
  }
  for (const c of kids.flat(Infinity)) if (c != null && c !== false) n.append(c);
  return n;
};
const svgI = (d) => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('class', 'i'); s.setAttribute('aria-hidden', 'true'); s.innerHTML = d; return s; };
const IC = { copy: '<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>', check: '<path d="M20 6 9 17l-5-5"/>', x: '<path d="M18 6 6 18M6 6l12 12"/>', plus: '<path d="M12 5v14M5 12h14"/>' };
const short = (a) => (a ? `${a.slice(0, 6)}…${a.slice(-4)}` : '—');
const isAddr = (a) => /^0x[0-9a-fA-F]{40}$/.test(String(a ?? '').trim());
const fmtUnits = (v, d = 18, max = 6) => { const s = (Number(v) / 10 ** d).toLocaleString('en-US', { maximumFractionDigits: max }); return s; };
function parseUnits(s, d = 18) {
  s = String(s).trim();
  if (!/^\d+(\.\d+)?$/.test(s)) throw new Error('Enter an amount like 0.5');
  const [i, f = ''] = s.split('.');
  if (f.length > d) throw new Error(`At most ${d} decimals`);
  return BigInt(i) * 10n ** BigInt(d) + BigInt((f + '0'.repeat(d)).slice(0, d) || '0');
}
const fmtSpan = (sec) => {
  const s = Math.max(0, Number(sec)), d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  if (d && !h && !m) return `${d} days`;
  return d ? `${d} d ${h} h` : h ? `${h} h ${m} min` : `${m} min ${Math.floor(s % 60)} s`;
};
const fmtDate = (ts) => new Date(Number(ts) * 1000).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
function copyBtn(text, label = 'Copy') {
  const b = el('button', { class: 'copy', type: 'button', 'aria-label': `Copy ${text}` }, svgI(IC.copy), el('span', { text: label }));
  b.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(text); } catch { return; }
    b.classList.add('done'); b.replaceChildren(svgI(IC.check), el('span', { text: 'Copied' }));
    setTimeout(() => { b.classList.remove('done'); b.replaceChildren(svgI(IC.copy), el('span', { text: label })); }, 1600);
  });
  return b;
}
const field = (label, input, hint) => el('label', { class: 'f' }, el('span', { text: label }), input, hint && el('small', { text: hint }));
const kv = (rows) => el('dl', { class: 'kv' }, rows.filter(Boolean).map(([k, v, cls]) => el('div', {}, el('dt', { text: k }), el('dd', { class: cls ?? '' }, v))));
const msg = (text = '', cls = '') => el('p', { class: `msg ${cls}`, text });

/* ── state ─────────────────────────────────────────────────────────── */
const state = { chainId: DEFAULT_CHAIN, session: null, create: null, rotate: null };
const chain = () => CHAINS[state.chainId];
async function chainNow() { return BigInt((await rpc(chain().rpc, 'eth_getBlockByNumber', ['latest', false])).timestamp); }
function needChain() {
  const c = chain();
  if (c.key === 'local' || state.chainId === 31337) { if (!c.live) return 'The local node is not running, or COV is not deployed on it. Start anvil and run the deploy script (see Docs).'; }
  else if (!c.factory) return `COV is not deployed on ${c.name} yet.` + (CHAIN_ORDER.includes(31337) ? ' Switch to Local (anvil) to try it.' : '');
  return null;
}

/* ── header: network + wallet ─────────────────────────────────────── */
const netSel = $('#chain'), signerSel = $('#signer');
const narrow = matchMedia('(max-width: 640px)').matches;
for (const [id, c] of CHAIN_ORDER.map((i) => [String(i), CHAINS[i]])) netSel.append(el('option', { value: id, text: narrow ? c.short : c.name }));
netSel.value = String(state.chainId);
async function refreshSigners() {
  const list = await signers(state.chainId);
  const cur = current();
  signerSel.replaceChildren(el('option', { value: '', text: cur.account ? short(cur.account) : narrow ? 'Wallet' : 'Connect wallet' }),
    ...list.map((s) => el('option', { value: s.id, text: s.name })),
    ...(list.length ? [] : [el('option', { value: '__none', disabled: true, text: 'No wallet found: install one (MetaMask, OKX, Rabby…)' })]),
    ...(cur.account ? [el('option', { value: '__off', text: 'Disconnect' })] : []));
  signerSel.value = '';
  $('#netpick').classList.toggle('off', !!needChain());
}
signerSel.addEventListener('change', async () => {
  const v = signerSel.value;
  try { if (v === '__off') disconnect(); else if (v) await connect(v); } catch (e) { alertLine(e.message); }
  refreshSigners(); route();
});
netSel.addEventListener('change', async () => {
  state.chainId = Number(netSel.value); state.session = null; disconnect();
  await refreshSigners(); renderBar(); route();
});
onWalletChange(() => refreshSigners());
function alertLine(text) { const s = $('#screen'); s.prepend(el('div', { class: 'warnbox', text })); }

/* ── vault bar (open session) ─────────────────────────────────────── */
let barTimer;
async function renderBar() {
  const bar = $('#vaultbar');
  clearInterval(barTimer);
  if (!state.session) { bar.hidden = true; bar.replaceChildren(); return; }
  bar.hidden = false;
  const s = state.session;
  let v;
  try { v = await readCovenant(chain().rpc, s.vault); } catch (e) { bar.replaceChildren(el('span', { class: 'msg err', text: `Could not read the vault: ${e.message}` })); return; }
  s.v = v;
  const now0 = await chainNow(), t0 = Date.now();
  const cd = el('span', { class: 'mono' });
  const tick = () => {
    const now = now0 + BigInt(Math.floor((Date.now() - t0) / 1000));
    cd.textContent = v.state === 'Active' ? `claim possible in ${fmtSpan(v.claimableAt - now)}` : v.state === 'Claiming' ? `opens in ${fmtSpan(v.opensAt - now)}` : 'open for heirs';
  };
  tick(); barTimer = setInterval(tick, 1000);
  bar.replaceChildren(
    el('b', { text: 'Your vault' }), el('span', { class: 'mono', text: short(s.vault) }), copyBtn(s.vault),
    el('span', { class: `tag ${v.state}`, text: v.state }), cd, el('span', { class: 'muted mono', text: `${fmtUnits(v.balance)} ETH` }),
    el('span', { class: 'sp' },
      state.chainId === 31337 && el('button', { class: 'btn dark sm', type: 'button', text: 'Skip 30 days (anvil)', title: 'Local test chain only: moves the node clock forward', onclick: async () => { await rpc(chain().rpc, 'evm_increaseTime', [30 * 86400]); await rpc(chain().rpc, 'evm_mine'); renderBar(); route(); } }),
      el('button', { class: 'btn dark sm', type: 'button', text: 'Refresh', onclick: () => { renderBar(); route(); } }),
      el('button', { class: 'btn dark sm', type: 'button', text: 'Lock', onclick: () => { state.session = null; renderBar(); location.hash = '#open'; route(); } })));
}

/* ── transactions ──────────────────────────────────────────────────── */
/** A button that builds a tx (async), sends it and reports each step under itself. */
function txButton(label, build, { done, cls = 'btn light' } = {}) {
  const out = el('div', { class: 'txs' });
  const b = el('button', { class: cls, type: 'button', text: label });
  b.addEventListener('click', async () => {
    b.disabled = true; out.replaceChildren();
    const line = el('p', {}, el('span', { class: 'spin' }), el('span', { text: 'Preparing…' }));
    out.append(line);
    const step = (t) => { line.lastChild.textContent = t; };
    try {
      const tx = await build(step);
      if (!tx) { line.remove(); b.disabled = false; return; }
      const r = await send(state.chainId, tx, step);
      const okText = `${label}: done in block ${Number(r.blockNumber)} · gas ${Number(r.gasUsed).toLocaleString('en-US')}`;
      line.className = 'ok'; line.replaceChildren(svgI(IC.check), el('span', { text: okText }));
      // `done` often re-renders the screen, which would drop this line: keep it as a note for the next render of this screen.
      state.flash = { screen: currentScreen(), text: okText, at: Date.now() };
      if (done) await done(r);
    } catch (e) {
      line.className = 'err'; line.replaceChildren(svgI(IC.x), el('span', { text: e.message || String(e) }));
    }
    b.disabled = false;
  });
  return el('div', { class: 'txwrap' }, b, out);
}
/** Signs an owner action with the open session's key, at the vault's current nonce, valid for one hour of chain time. */
async function ownerTx(kind, fields, step) {
  const s = state.session;
  step('Reading the vault nonce…');
  const v = await readCovenant(chain().rpc, s.vault);
  if (v.state === 'Open') throw new Error('The vault is open: owner actions are over for good.');
  step('Signing with your ML-DSA-65 key…');
  await new Promise((r) => setTimeout(r, 30));
  const a = signAction({ sk: s.sk, pk: s.pk, chainId: state.chainId, covenant: s.vault, nonce: v.nonce, validUntil: (await chainNow()) + 3600n, kind, fields });
  return { to: s.vault, data: a.data, gas: GAS.execute };
}

/* ── shared widgets ────────────────────────────────────────────────── */
function codeView(seedHex) {
  const groups = seedHex.slice(2).match(/.{4}/g);
  const box = el('div', { class: 'code blur', 'aria-label': 'Recovery code' }, groups.map((g) => el('span', { text: g })));
  const toggle = el('button', { class: 'btn dark sm', type: 'button', text: 'Show recovery code', onclick: () => { box.classList.toggle('blur'); toggle.textContent = box.classList.contains('blur') ? 'Show recovery code' : 'Hide recovery code'; } });
  return el('div', { class: 'f' }, box, el('div', { class: 'row' }, toggle, copyBtn(seedHex, 'Copy code')));
}
function heirsEditor(initial, onChange) {
  const rows = el('div', { class: 'f' });
  const list = initial.length ? initial.map((h) => ({ ...h })) : [{ addr: '', pct: '100' }];
  const note = msg();
  const render = () => {
    rows.replaceChildren(...list.map((h, i) => el('div', { class: 'heir-row' },
      el('input', { class: 'in mono', placeholder: `Heir ${i + 1} address (0x…)`, value: h.addr, 'aria-label': `Heir ${i + 1} address`, oninput: (e) => { h.addr = e.target.value.trim(); check(); } }),
      el('span', { class: 'pct' }, el('input', { class: 'in mono', value: h.pct, inputmode: 'decimal', 'aria-label': `Heir ${i + 1} share`, oninput: (e) => { h.pct = e.target.value; check(); } })),
      el('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Remove heir', disabled: list.length === 1, onclick: () => { list.splice(i, 1); render(); } }, svgI(IC.x)))),
    list.length < 8 ? el('button', { class: 'btn dark sm', type: 'button', onclick: () => { list.push({ addr: '', pct: '' }); render(); } }, svgI(IC.plus), 'Add heir') : null, note);
    check();
  };
  const value = () => ({ heirs: list.map((h) => h.addr), bps: list.map((h) => Math.round(Number(h.pct) * 100)) });
  const check = (vault) => {
    const { heirs, bps } = value();
    let err = null;
    if (heirs.some((a) => !isAddr(a))) err = 'Each heir needs a full address (0x + 40 hex characters).';
    else if (bps.some((b) => !Number.isFinite(b))) err = 'Shares must be numbers.';
    else { try { validateHeirs(heirs, bps, vault ?? state.session?.vault); } catch (e) { err = e.message; } }
    const sum = bps.reduce((a, b) => a + (Number.isFinite(b) ? b : 0), 0) / 100;
    const blank = heirs.every((x) => !x);
    note.className = `msg ${err && !blank ? 'err' : err ? '' : 'ok'}`;
    note.textContent = blank ? 'Paste each heir\'s wallet address. Shares must add up to 100%.' : err ? `${err} (total now ${sum}%)` : `${list.length} heir${list.length > 1 ? 's' : ''}, total 100%. The contract would accept this.`;
    onChange?.(!err, value());
    return !err;
  };
  render();
  return { node: rows, value, check };
}
function periodsEditor(inact, grace, onChange) {
  const i = el('input', { class: 'in mono', type: 'number', min: 30, max: 3650, value: inact });
  const g = el('input', { class: 'in mono', type: 'number', min: 2, max: 90, value: grace });
  const note = msg();
  const value = () => ({ inactivity: BigInt(Math.floor(Number(i.value) || 0)) * DAY, grace: BigInt(Math.floor(Number(g.value) || 0)) * DAY });
  const check = () => {
    let err = null;
    try { const v = value(); validatePeriods(v.inactivity, v.grace); } catch (e) { err = e.message; }
    note.className = `msg ${err ? 'err' : 'ok'}`;
    note.textContent = err ?? `Heirs may start a claim after ${i.value} silent days; you then have ${g.value} days to cancel.`;
    onChange?.(!err, value());
    return !err;
  };
  i.addEventListener('input', check); g.addEventListener('input', check);
  const node = el('div', { class: 'f' }, el('div', { class: 'row' }, field('Inactivity (days)', i, '30 to 3,650'), field('Grace (days)', g, '2 to 90')), note);
  setTimeout(check);
  return { node, value, check };
}
function needSession(screen) {
  screen.append(el('div', { class: 'card box' }, el('h2', { text: 'Open your vault first' }), el('p', { text: 'This action is signed with the owner key. Open your vault with its kit file and password, or create a new one.' }),
    el('div', { class: 'row' }, el('a', { class: 'btn light', href: '#open', text: 'Open vault' }), el('a', { class: 'btn dark', href: '#create', text: 'Create vault' }))));
}
function vaultFacts(v, now) {
  return kv([
    ['State', v.state === 'Active' ? 'Active: the owner is in control' : v.state === 'Claiming' ? 'Claiming: grace is running' : 'Open: heirs can claim', v.state === 'Claiming' ? 'warn' : v.state === 'Active' ? 'ok' : ''],
    ['Balance', `${fmtUnits(v.balance)} ETH`, 'mono'],
    ['Last proof of life', `${fmtDate(v.lastProof)} · ${v.nonce} owner action${v.nonce === 1n ? '' : 's'}`],
    v.state === 'Active' ? ['Claim possible', `${fmtDate(v.claimableAt)} (in ${fmtSpan(v.claimableAt - now)})`] : ['Opens', v.opensAt ? `${fmtDate(v.opensAt)}${v.state === 'Claiming' ? ` (in ${fmtSpan(v.opensAt - now)})` : ''}` : '—', v.state === 'Claiming' ? 'warn' : ''],
    ['Inactivity / grace', `${fmtSpan(v.inactivity)} / ${fmtSpan(v.grace)}`, 'mono'],
    ['Heirs', el('span', { class: 'heirs-l' }, v.heirs.map((h) => el('span', { text: `${short(h.address)} · ${h.bps / 100}%` })))],
    ['Owner key hash', el('span', {}, short(v.keyHash), ' ', copyBtn(v.keyHash))],
  ]);
}
const header = (title, sub) => el('div', { class: 'scr-h' }, el('h1', { html: title }), sub && el('p', { text: sub }));

/* ── screens ───────────────────────────────────────────────────────── */
const SCREENS = {};

SCREENS.create = (S) => {
  S.append(header('Create a <em>vault.</em>', 'Four steps: make your owner key, save it, choose heirs and periods, then deploy. Nothing is sent anywhere until the last step.'));
  const block = needChain();
  if (block) { S.append(el('div', { class: 'warnbox', text: block })); return; }
  const C = state.create ??= { seed: null, pk: null, kh: null, pw: '', saved: false, heirs: [], inact: 180, grace: 30, salt: toHex(randomSeed()) };
  let heirsOk = false, periodsOk = false, hv, pv;
  const status = msg(), predicted = el('span', { class: 'mono', text: '—' });
  let deploy = null;

  // 1 · key
  const keyBox = el('div', { class: 'card box' }, el('p', { class: 'step-n', text: 'Step 1 · Owner key' }), el('h2', { text: 'Make your ML-DSA-65 key' }));
  const pw1 = el('input', { class: 'in', type: 'password', autocomplete: 'new-password', placeholder: 'At least 10 characters' });
  const pw2 = el('input', { class: 'in', type: 'password', autocomplete: 'new-password', placeholder: 'Repeat it' });
  const savedCb = el('input', { type: 'checkbox', checked: C.saved });
  const renderKey = () => {
    keyBox.replaceChildren(keyBox.children[0], keyBox.children[1]);
    if (!C.seed) {
      keyBox.append(el('p', { text: 'Your browser makes a random 32-byte seed and derives the key from it. The seed is the recovery code: whoever has it controls the vault.' }),
        el('button', { class: 'btn light', type: 'button', text: 'Generate owner key', onclick: () => { const s = randomSeed(); const k = keygen(s); Object.assign(C, { seed: toHex(s), pk: k.pk, kh: keyHash(k.pk) }); renderKey(); update(); } }));
      return;
    }
    keyBox.append(el('p', { text: 'Write the recovery code on paper and keep it offline. Then seal it into a kit file with a password: the app opens your vault with the kit.' }),
      codeView(C.seed), kv([['Key hash', short(C.kh), 'mono']]),
      field('Kit password', pw1), field('Repeat password', pw2),
      el('button', { class: 'btn dark', type: 'button', text: 'Download kit file', onclick: async (e) => {
        if (pw1.value.length < 10 || pw1.value !== pw2.value) { status.className = 'msg err'; status.textContent = 'The passwords must match and be at least 10 characters.'; return; }
        e.target.disabled = true; e.target.textContent = 'Sealing…';
        C.pw = pw1.value;
        download(`cov-kit-${C.kh.slice(2, 10)}.txt`, await sealKit({ v: 1, chainId: state.chainId, vault: null, seed: C.seed }, C.pw));
        e.target.disabled = false; e.target.textContent = 'Download kit file again';
        status.className = 'msg ok'; status.textContent = 'Kit saved. After the vault is created you can download it again with the vault address inside.';
      } }),
      el('label', { class: 'check' }, savedCb, el('span', { text: 'I saved the kit file and wrote down the recovery code. Without them nobody can act as the owner, and the vault will open for my heirs after the silence period.' })), status);
  };
  savedCb.addEventListener('change', () => { C.saved = savedCb.checked; update(); });
  renderKey();

  // 2 · heirs, 3 · periods
  const he = heirsEditor(C.heirs, (ok, v) => { heirsOk = ok; hv = v; C.heirs = v.heirs.map((a, i) => ({ addr: a, pct: String(v.bps[i] / 100) })); update(); });
  const pe = periodsEditor(C.inact, C.grace, (ok, v) => { periodsOk = ok; pv = v; C.inact = Number(v.inactivity / DAY); C.grace = Number(v.grace / DAY); update(); });
  const heirsBox = el('div', { class: 'card box' }, el('p', { class: 'step-n', text: 'Step 2 · Heirs' }), el('h2', { text: 'Who inherits, and how much' }), el('p', { text: 'Up to 8 ordinary wallets. Shares are percentages and must add up to exactly 100%.' }), he.node);
  const perBox = el('div', { class: 'card box' }, el('p', { class: 'step-n', text: 'Step 3 · Periods' }), el('h2', { text: 'How long you may stay silent' }), pe.node);

  // 4 · deploy
  const ready = () => C.seed && C.saved && C.pw && heirsOk && periodsOk;
  deploy = txButton('Create vault', async (step) => {
    if (!ready()) throw new Error('Finish steps 1 to 3 first (generate the key, download the kit, tick the box, valid heirs and periods).');
    step('Computing the vault address…');
    C.predicted = await predictAddress(chain().rpc, chain().factory, { keyHash: C.kh, heirs: hv.heirs, bps: hv.bps, inactivity: pv.inactivity, grace: pv.grace, salt: C.salt });
    return { to: chain().factory, data: encodeCreate({ pk: C.pk, heirs: hv.heirs, bps: hv.bps, inactivity: pv.inactivity, grace: pv.grace, salt: C.salt }), gas: GAS.create };
  }, { done: async () => {
    const vault = C.predicted;
    if (!(await isCovenant(state.chainId, vault))) throw new Error('The transaction went through, but no vault is registered at the expected address.');
    const kit = await sealKit({ v: 1, chainId: state.chainId, vault, seed: C.seed }, C.pw);
    const k = keygen(fromHex(C.seed, 32));
    state.session = { vault, sk: k.sk, pk: k.pk, kh: C.kh };
    state.create = null;
    download(`cov-kit-${vault.slice(2, 10)}.txt`, kit);
    if (state.flash) state.flash.screen = 'open';
    await renderBar();
    location.hash = '#open';
  } });
  const deployBox = el('div', { class: 'card box' }, el('p', { class: 'step-n', text: 'Step 4 · Deploy' }), el('h2', { text: 'Create it on ' + chain().name }),
    el('p', { text: 'One transaction registers your key at the ML-DSA verifier and deploys the vault. With a new key it uses about 15.3M gas. When it is done the app downloads your kit again, now with the vault address inside, and opens the vault.' }),
    kv([['Vault address (predicted)', predicted, 'mono'], ['Network', chain().name]]), deploy);
  async function update() {
    if (!deploy) return;
    deploy.firstChild.disabled = !ready();
    if (C.kh && heirsOk && periodsOk) {
      try { predicted.textContent = await predictAddress(chain().rpc, chain().factory, { keyHash: C.kh, heirs: hv.heirs, bps: hv.bps, inactivity: pv.inactivity, grace: pv.grace, salt: C.salt }); } catch { predicted.textContent = '—'; }
    } else predicted.textContent = '—';
  }
  S.append(el('div', { class: 'grid2' }, el('div', { class: 'f' }, keyBox, heirsBox, perBox), deployBox));
  update();
};

SCREENS.open = async (S) => {
  const block = needChain();
  if (state.session) {
    S.append(header('Your <em>vault.</em>', 'Everything below is read from the chain. Any action you sign resets the clock.'));
    const v = await readCovenant(chain().rpc, state.session.vault);
    S.append(el('div', { class: 'grid2' }, vaultFacts(v, await chainNow()),
      el('div', { class: 'card box' }, el('h2', { text: 'What next' }),
        el('div', { class: 'f' }, el('a', { class: 'btn light', href: '#ping', text: 'Ping: I am still here' }), el('a', { class: 'btn dark', href: '#deposit', text: 'Deposit' }), el('a', { class: 'btn dark', href: '#transfer', text: 'Transfer out' }), el('a', { class: 'btn dark', href: '#settings', text: 'Change heirs or periods' })),
        v.state === 'Claiming' ? el('div', { class: 'warnbox', text: 'An heir started a claim. Any signed action from you, a ping included, cancels it.' }) : null)));
    return;
  }
  S.append(header('Open a <em>vault.</em>', 'Use your kit file and its password to act as the owner, or look any vault up read-only.'));
  if (block) S.append(el('div', { class: 'warnbox', text: block }));
  const file = el('input', { type: 'file', accept: '.txt,text/plain' });
  const text = el('textarea', { placeholder: 'CV1.600000.… (or choose the file above)', spellcheck: 'false' });
  file.addEventListener('change', async () => { if (file.files[0]) text.value = (await file.files[0].text()).trim(); });
  const pw = el('input', { class: 'in', type: 'password', autocomplete: 'current-password' });
  const addr = el('input', { class: 'in mono', placeholder: 'Only needed if the kit has no vault address', spellcheck: 'false' });
  const out = msg();
  const go = el('button', { class: 'btn light', type: 'button', text: 'Open vault', onclick: async () => {
    go.disabled = true; out.className = 'msg'; out.textContent = 'Unlocking the kit (this takes a second)…';
    try {
      const kit = await openKit(text.value, pw.value);
      const vault = kit.vault ?? addr.value.trim();
      if (!isAddr(vault)) throw new Error('This kit has no vault address in it: paste the vault address.');
      if (kit.chainId && Number(kit.chainId) !== state.chainId) throw new Error(`This kit is for chain ${kit.chainId}. Switch the network (top right) first.`);
      if (!(await isCovenant(state.chainId, vault))) throw new Error('That address is not a vault made by the COV factory on this network.');
      const k = keygen(fromHex(kit.seed, 32)), kh = keyHash(k.pk);
      const v = await readCovenant(chain().rpc, vault);
      if (v.keyHash.toLowerCase() !== kh.toLowerCase()) throw new Error('This kit holds a different key from the vault\'s owner key (rotated since?).');
      state.session = { vault, sk: k.sk, pk: k.pk, kh };
      await renderBar(); route();
    } catch (e) { out.className = 'msg err'; out.textContent = e.message; }
    go.disabled = false;
  } });
  const look = el('input', { class: 'in mono', placeholder: '0x…', spellcheck: 'false' });
  const lookOut = el('div', { class: 'f' });
  const lookBtn = el('button', { class: 'btn dark', type: 'button', text: 'Read', onclick: async () => {
    lookOut.replaceChildren(msg('Reading…'));
    try {
      const a = look.value.trim();
      if (!isAddr(a)) throw new Error('Enter a full address.');
      if (!(await isCovenant(state.chainId, a))) throw new Error('Not a vault made by the COV factory on this network. Do not trust it as a COV vault.');
      lookOut.replaceChildren(vaultFacts(await readCovenant(chain().rpc, a), await chainNow()));
    } catch (e) { lookOut.replaceChildren(msg(e.message, 'err')); }
  } });
  const demo = chain().demoVaults ? el('p', { class: 'hint' }, 'Demo vaults on this node: ', Object.entries(chain().demoVaults).map(([n, a]) => el('button', { type: 'button', text: n, onclick: () => { look.value = a; lookBtn.click(); } }))) : null;
  S.append(el('div', { class: 'grid2' },
    el('div', { class: 'card box' }, el('h2', { text: 'Open as the owner' }), field('Kit file', file), field('…or paste the kit text', text), field('Password', pw), field('Vault address', addr), go, out),
    el('div', { class: 'card box' }, el('h2', { text: 'Look up any vault' }), el('p', { text: 'Read-only. Works for heirs, and for anyone checking a vault before trusting it.' }), el('div', { class: 'row' }, look, lookBtn), demo, lookOut)));
};

SCREENS.deposit = (S) => {
  S.append(header('Deposit <em>into a vault.</em>', 'Send ETH from your wallet. Tokens: send any ERC-20 to the vault address with your wallet as usual; the vault holds and splits them too.'));
  const block = needChain(); if (block) { S.append(el('div', { class: 'warnbox', text: block })); return; }
  const to = el('input', { class: 'in mono', value: state.session?.vault ?? '', placeholder: 'Vault address', spellcheck: 'false' });
  const amt = el('input', { class: 'in mono', placeholder: '0.1', inputmode: 'decimal' });
  S.append(el('div', { class: 'grid2' }, el('div', { class: 'card box' }, field('Vault', to), field('Amount (ETH)', amt),
    txButton('Deposit ETH', async () => {
      const a = to.value.trim();
      if (!isAddr(a) || !(await isCovenant(state.chainId, a))) throw new Error('That is not a COV vault on this network.');
      return { to: a, value: parseUnits(amt.value), gas: 100_000n };
    }, { done: () => renderBar() })),
  el('div', { class: 'card box' }, el('h2', { text: 'Before you deposit' }), el('p', { text: 'Start small: COV has not been independently audited. Fee-on-transfer, rebasing and two-address tokens are not supported for claims.' }), el('p', { text: 'Depositing is not an owner action, so it does not reset the inactivity clock.' }))));
};

SCREENS.ping = async (S) => {
  S.append(header('Ping: <em>I am still here.</em>', 'A signed action that does nothing except prove you are alive. It resets the inactivity clock and cancels a running claim.'));
  if (!state.session) return needSession(S);
  const v = state.session.v = await readCovenant(chain().rpc, state.session.vault); // fresh: an heir may have started a claim
  const now = await chainNow();
  S.append(el('div', { class: 'grid2' },
    el('div', { class: 'card box' }, el('h2', { text: v.state === 'Claiming' ? 'Cancel the claim' : 'Check in' }),
      el('p', { text: `Your browser signs the ping with your ML-DSA-65 key (about 3.3 KB), and your wallet submits it. Verifying it on-chain costs about 3.8M gas.` }),
      txButton(v.state === 'Claiming' ? 'Sign and send ping (cancels the claim)' : 'Sign and send ping', (step) => ownerTx(KIND.Ping, {}, step), { done: async () => { await renderBar(); route(); } })),
    kv([['Last proof of life', fmtDate(v.lastProof)], ['Claim possible', v.state === 'Active' ? `in ${fmtSpan(v.claimableAt - now)}` : '—'], ['State', v.state, v.state === 'Claiming' ? 'warn' : 'ok']])));
};

SCREENS.transfer = async (S) => {
  S.append(header('Transfer <em>out.</em>', 'Move ETH or a token out of the vault. It is a signed owner action, so it also counts as proof of life.'));
  if (!state.session) return needSession(S);
  const asset = el('select', { class: 'in' }, el('option', { value: 'eth', text: 'ETH' }), el('option', { value: 'erc20', text: 'ERC-20 token' }));
  const token = el('input', { class: 'in mono', placeholder: 'Token address', spellcheck: 'false' });
  const tokRow = field('Token', token); tokRow.hidden = true;
  asset.addEventListener('change', () => { tokRow.hidden = asset.value !== 'erc20'; });
  const to = el('input', { class: 'in mono', placeholder: 'Recipient 0x…', spellcheck: 'false' });
  const amt = el('input', { class: 'in mono', placeholder: '0.1', inputmode: 'decimal' });
  S.append(el('div', { class: 'grid2' }, el('div', { class: 'card box' }, field('Asset', asset), tokRow, field('To', to), field('Amount', amt),
    txButton('Sign and send transfer', async (step) => {
      if (!isAddr(to.value)) throw new Error('Enter a full recipient address.');
      if (asset.value === 'eth') return ownerTx(KIND.TransferETH, { to: to.value.trim(), amount: parseUnits(amt.value) }, step);
      if (!isAddr(token.value)) throw new Error('Enter the token address.');
      let d = 18;
      try { d = Number(decode(['uint8'], await call(chain().rpc, token.value.trim(), encodeCall('decimals()', [], [])))[0]); } catch { /* assume 18 */ }
      return ownerTx(KIND.TransferERC20, { token: token.value.trim(), to: to.value.trim(), amount: parseUnits(amt.value, d) }, step);
    }, { done: () => renderBar() })),
  el('div', { class: 'card box' }, el('h2', { text: 'Good to know' }), el('p', { text: 'The signature is bound to this vault, this network, the next nonce and a one-hour expiry. Anyone may submit it, but nobody can change the recipient or the amount.' }))));
};

SCREENS.settings = async (S) => {
  S.append(header('Heirs <em>and periods.</em>', 'Change who inherits, their shares, or how long you may stay silent. Each change is a signed owner action.'));
  if (!state.session) return needSession(S);
  const v = state.session.v = await readCovenant(chain().rpc, state.session.vault);
  let hOk = true, pOk = true, hv, pv;
  const he = heirsEditor(v.heirs.map((h) => ({ addr: h.address, pct: String(h.bps / 100) })), (ok, val) => { hOk = ok; hv = val; });
  const pe = periodsEditor(Number(v.inactivity / DAY), Number(v.grace / DAY), (ok, val) => { pOk = ok; pv = val; });
  const refresh = async () => { state.session.v = null; await renderBar(); route(); };
  S.append(el('div', { class: 'grid2' },
    el('div', { class: 'card box' }, el('h2', { text: 'Heirs' }), he.node, txButton('Sign and save heirs', (step) => { if (!hOk) throw new Error('Fix the heirs first.'); return ownerTx(KIND.SetHeirs, hv, step); }, { done: refresh })),
    el('div', { class: 'card box' }, el('h2', { text: 'Periods' }), pe.node, txButton('Sign and save periods', (step) => { if (!pOk) throw new Error('Fix the periods first.'); return ownerTx(KIND.SetPeriods, pv, step); }, { done: refresh }))));
};

SCREENS.rotate = (S) => {
  S.append(header('Rotate <em>the owner key.</em>', 'Replace the owner key with a fresh one, for example if you think the kit or the recovery code was seen. Two transactions: register the new key, then switch the vault to it with the old key.'));
  if (!state.session) return needSession(S);
  const R = state.rotate ??= { seed: null };
  const box = el('div', { class: 'card box' });
  const pw1 = el('input', { class: 'in', type: 'password', autocomplete: 'new-password', placeholder: 'At least 10 characters' });
  const pw2 = el('input', { class: 'in', type: 'password', autocomplete: 'new-password' });
  const st = msg();
  const verifier = () => chain().verifier ?? VERIFIER_SHARED;
  const render = () => {
    box.replaceChildren(el('h2', { text: 'New key' }));
    if (!R.seed) { box.append(el('p', { text: 'Never rotate back to a key you used before: its old unused signatures would become valid again.' }), el('button', { class: 'btn light', type: 'button', text: 'Generate new key', onclick: () => { const s = randomSeed(); const k = keygen(s); Object.assign(R, { seed: toHex(s), pk: k.pk, sk: k.sk, kh: keyHash(k.pk), saved: false }); render(); } })); return; }
    box.append(codeView(R.seed), field('New kit password', pw1), field('Repeat password', pw2),
      el('button', { class: 'btn dark', type: 'button', text: 'Download new kit', onclick: async () => {
        if (pw1.value.length < 10 || pw1.value !== pw2.value) { st.className = 'msg err'; st.textContent = 'The passwords must match and be at least 10 characters.'; return; }
        download(`cov-kit-${state.session.vault.slice(2, 10)}-new.txt`, await sealKit({ v: 1, chainId: state.chainId, vault: state.session.vault, seed: R.seed }, pw1.value));
        R.saved = true; st.className = 'msg ok'; st.textContent = 'New kit saved. Keep the old one until the switch is done.';
      } }), st,
      el('p', { class: 'step-n', text: '1 · Register the new key at the verifier (about 13.8M gas)' }),
      txButton('Register new key', async () => {
        if (!R.saved) throw new Error('Download the new kit first.');
        const [reg] = decode(['bool'], await call(chain().rpc, verifier(), encodeCall('isRegistered(bytes32)', ['bytes32'], [R.kh])));
        if (reg) { st.className = 'msg ok'; st.textContent = 'Already registered: go to step 2.'; return null; }
        return { to: verifier(), data: encodeRegister(R.pk), gas: GAS.register };
      }, { cls: 'btn dark' }),
      el('p', { class: 'step-n', text: '2 · Switch the vault to it (signed with the current key)' }),
      txButton('Sign and switch key', (step) => ownerTx(KIND.RotateKey, { newKeyHash: R.kh }, step), { done: async () => {
        Object.assign(state.session, { sk: R.sk, pk: R.pk, kh: R.kh, v: null });
        state.rotate = null; if (state.flash) state.flash.screen = 'open';
        await renderBar(); location.hash = '#open';
      } }));
  };
  render();
  S.append(el('div', { class: 'grid2' }, box, el('div', { class: 'card box' }, el('h2', { text: 'After rotating' }), el('p', { text: 'Only the new kit can act as the owner. Destroy the old kit and recovery code once the switch is confirmed.' }))));
};

SCREENS.claim = async (S) => {
  S.append(header('Claim <em>as an heir.</em>', 'Heirs use an ordinary wallet. Start a claim once the owner has been silent long enough, wait out the grace period, then take your share.'));
  const block = needChain(); if (block) { S.append(el('div', { class: 'warnbox', text: block })); return; }
  const addr = el('input', { class: 'in mono', placeholder: 'Vault address', value: state.claimVault ?? '', spellcheck: 'false' });
  const out = el('div', { class: 'f' });
  const load = async () => {
    const a = addr.value.trim(); state.claimVault = a;
    out.replaceChildren(msg('Reading…'));
    try {
      if (!isAddr(a) || !(await isCovenant(state.chainId, a))) throw new Error('Not a COV vault on this network.');
      const v = await readCovenant(chain().rpc, a), now = await chainNow();
      if (state.session?.vault?.toLowerCase() === a.toLowerCase()) renderBar(); // keep the owner's bar in step
      const me = current().account;
      const mine = me && v.heirs.find((h) => h.address.toLowerCase() === me.toLowerCase());
      const parts = [vaultFacts(v, now)];
      if (!me) parts.push(el('div', { class: 'warnbox', text: 'Connect the heir wallet (top right) to start a claim or take your share.' }));
      else if (!mine) parts.push(el('div', { class: 'warnbox', text: `${short(me)} is not an heir of this vault.` }));
      else if (v.state === 'Active') {
        const can = now >= v.claimableAt;
        parts.push(el('div', { class: 'card box' }, el('h2', { text: 'Start a claim' }), el('p', { text: can ? `The owner has been silent past the limit. Starting a claim begins ${fmtSpan(v.grace)} of grace, during which one owner action cancels it.` : `Not yet: the owner may stay silent until ${fmtDate(v.claimableAt)}.` }),
          can ? txButton('Start claim', async () => ({ to: a, data: encodeStartClaim(), gas: GAS.startClaim }), { done: load }) : null));
      } else if (v.state === 'Claiming') {
        parts.push(el('div', { class: 'okbox', text: `A claim is running. The vault opens on ${fmtDate(v.opensAt)} unless the owner acts first.` }));
      } else {
        const due = await pending(chain().rpc, a, ETH, me);
        const to = el('input', { class: 'in mono', value: me, spellcheck: 'false' });
        const tok = el('input', { class: 'in mono', placeholder: 'Token address (optional)', spellcheck: 'false' });
        const tokDue = msg();
        tok.addEventListener('change', async () => { try { tokDue.textContent = isAddr(tok.value) ? `Due: ${fmtUnits(await pending(chain().rpc, a, tok.value.trim(), me), 0, 0)} (raw units)` : ''; } catch (e) { tokDue.textContent = e.message; } });
        parts.push(el('div', { class: 'card box' }, el('h2', { text: `Your share: ${mine.bps / 100}%` }),
          kv([['ETH you can take now', `${fmtUnits(due)} ETH`, 'mono ok']]),
          field('Send to', to, 'A fresh address is safest: heir wallets are ordinary ECDSA.'),
          txButton('Claim ETH', async () => { if (!isAddr(to.value)) throw new Error('Enter where to send it.'); return { to: a, data: encodeClaim(ETH, to.value.trim()), gas: GAS.claim }; }, { done: load }),
          field('Token', tok), tokDue,
          txButton('Claim token', async () => { if (!isAddr(tok.value)) throw new Error('Enter the token address.'); return { to: a, data: encodeClaim(tok.value.trim(), to.value.trim()), gas: GAS.claim }; }, { done: load, cls: 'btn dark' })));
      }
      if (state.chainId === 31337) parts.push(el('div', { class: 'row' }, el('button', { class: 'btn dark sm', type: 'button', text: 'Skip 30 days (anvil only)', onclick: async () => { await rpc(chain().rpc, 'evm_increaseTime', [30 * 86400]); await rpc(chain().rpc, 'evm_mine'); load(); } })));
      out.replaceChildren(...[takeFlash('claim'), ...parts].filter(Boolean));
    } catch (e) { out.replaceChildren(msg(e.message, 'err')); }
  };
  const demo = chain().demoVaults ? el('p', { class: 'hint' }, 'Demo vaults: ', Object.entries(chain().demoVaults).map(([n, v]) => el('button', { type: 'button', text: n, onclick: () => { addr.value = v; load(); } })), state.chainId === 31337 ? ' · their heirs are anvil accounts #1 to #3.' : '') : null;
  S.append(el('div', { class: 'f' }, el('div', { class: 'row' }, addr, el('button', { class: 'btn light', type: 'button', text: 'Read vault', onclick: load })), demo, out));
  if (addr.value) load();
};

SCREENS.scan = (S) => {
  S.append(header('Has this address <em>shown its key?</em>', 'An EVM address that has sent a transaction has revealed its public key. Today that is harmless; a large quantum computer could turn it into the private key. Heirs: claim to an address that has never sent anything.'));
  const inp = el('input', { class: 'in mono', placeholder: '0x…', spellcheck: 'false' });
  const out = el('div', { class: 'scan-list' });
  const run = el('button', { class: 'btn light', type: 'button', text: 'Scan', onclick: async () => {
    const a = inp.value.trim();
    if (!isAddr(a)) { out.replaceChildren(msg('Enter a full EVM address.', 'err')); return; }
    out.replaceChildren(...SCAN_RPCS.map((r) => el('div', { 'data-n': r.name }, el('span', { text: r.name }), el('span', { class: 'msg', text: 'checking…' }))));
    await Promise.all(SCAN_RPCS.map(async (r) => {
      const row = out.querySelector(`[data-n="${r.name}"] .msg`);
      try {
        const n = Number(BigInt(await rpc(r.url, 'eth_getTransactionCount', [a, 'latest'])));
        row.className = `msg ${n > 0 ? 'err' : 'ok'}`; row.textContent = n > 0 ? `exposed · ${n} transaction${n > 1 ? 's' : ''} sent` : 'not exposed here';
      } catch (e) { row.textContent = `could not check (${e.message})`; }
    }));
  } });
  S.append(el('div', { class: 'grid2' }, el('div', { class: 'card box' }, el('div', { class: 'row' }, inp, run), out),
    el('div', { class: 'card box' }, el('h2', { text: 'What this checks' }), el('p', { text: 'Only whether the address has sent a transaction on these networks (its nonce). An off-chain signature, such as a login or a permit, also exposes the key and cannot be seen here. The address is sent to the public RPC endpoints listed; nothing is changed.' }))));
};

SCREENS.docs = (S) => {
  const sec = (id, title, ...body) => el('section', {}, el('h2', { id, text: title }), body);
  const P = (t) => el('p', { html: t });
  const nav = [['what', 'What COV is'], ['roles', 'Who can do what'], ['life', 'Lifecycle'], ['kit', 'Kit file and recovery code'], ['gas', 'Gas'], ['contracts', 'Contracts'], ['errors', 'Errors'], ['limits', 'Limits'], ['local', 'Run it locally']];
  const table = (head, rows) => el('table', {}, el('thead', {}, el('tr', {}, head.map((h) => el('th', { text: h })))), el('tbody', {}, rows.map((r) => el('tr', {}, r.map((c) => el('td', { html: c }))))));
  S.append(header('Docs', 'How COV works, what each party can do, and what it costs.'),
    el('div', { class: 'docs' }, el('nav', { 'aria-label': 'Docs' }, nav.map(([id, t]) => el('a', { href: `#docs`, text: t, onclick: (e) => { e.preventDefault(); document.getElementById(id)?.scrollIntoView({ behavior: 'smooth' }); } }))),
      el('article', {},
        sec('what', 'What COV is', P('A <code>Covenant</code> is a vault contract with one owner key, 1 to 8 heirs with fixed shares, an inactivity period and a grace period. While the owner keeps signing actions, nothing changes hands. If the owner is silent for the whole inactivity period, any heir may start a claim; if the owner still does nothing during grace, the vault opens for good and each heir withdraws its own share.'), P('The owner key is ML-DSA-65 (NIST FIPS 204). Every owner action is verified on-chain by an ML-DSA verifier with no admin. There is no owner address, no admin, no upgrade and no fee.')),
        sec('roles', 'Who can do what', table(['Party', 'Can', 'Cannot'], [
          ['Owner key (ML-DSA-65)', 'Ping, transfer ETH or tokens, change heirs and periods, rotate the key, cancel a claim', 'Act once the vault is open'],
          ['Heir (any wallet)', 'Start a claim after the silence period; withdraw its own share once open', 'Move anything before the vault opens; take another heir\'s share'],
          ['Anyone', 'Submit a signed owner action and pay its gas; deposit', 'Change a signed action, or act without a signature'],
        ])),
        sec('life', 'Lifecycle', table(['State', 'Meaning', 'Ends when'], [
          ['Active', 'The owner is in control.', 'An heir calls <code>startClaim()</code> after <code>lastProof + inactivity</code>.'],
          ['Claiming', 'Grace is running. Any owner action cancels it.', 'The owner acts (back to Active), or grace ends (Open).'],
          ['Open', 'Final. Heirs call <code>claim(token, to)</code>.', 'Never.'],
        ]), P('Each heir is owed <code>(balance + already paid) × share</code> minus what it already took, so funds that arrive after opening are split too.')),
        sec('kit', 'Kit file and recovery code', P('The recovery code is the 32-byte seed of your ML-DSA key, shown as 64 hex characters. The kit file is that seed sealed with your password (PBKDF2-SHA-256, 600,000 rounds, then AES-256-GCM), plus the network and vault address. The app needs the kit and its password to sign. Lose both and nobody can act as the owner: the vault then opens for your heirs after the silence period.')),
        sec('gas', 'Gas', table(['Action', 'Gas (measured on a local EVM)'], [
          ['Create a vault with a new key (includes key registration)', '≈ 15,325,000'], ['Create with an already registered key', '≈ 1,474,000'],
          ['Any owner action (ML-DSA verification)', '≈ 3,814,000'], ['Start a claim', '≈ 51,000'], ['Claim', '≈ 45,000 to 131,000'],
        ])),
        sec('contracts', 'Contracts', P('<b>These are the vault contracts the app talks to. They are not tokens: do not buy them or send funds to them.</b>'), P(`ML-DSA-65 verifier shared with Vex on mainnets: <code>${VERIFIER_SHARED}</code>. Factories: ${CHAIN_ORDER.filter((i) => CHAINS[i].mainnet).map((i) => `${CHAINS[i].name} <code>${CHAINS[i].factory ?? 'coming soon'}</code>`).join(', ')}.${CHAIN_ORDER.includes(31337) ? ` Local: <code>${CHAINS[31337].factory ?? 'start anvil and deploy'}</code>.` : ''}`)),
        sec('errors', 'Errors', P('<code>InvalidHeirs</code>, <code>InvalidPeriods</code>, <code>VaultOpen</code>, <code>Expired</code>, <code>WrongKey</code>, <code>BadSignature</code>, <code>NotHeir</code>, <code>NotInactive</code>, <code>ClaimAlreadyStarted</code>, <code>NotOpen</code>, <code>NothingToClaim</code>, <code>InvalidRecipient</code>, <code>TransferFailed</code>, <code>DeployFailed</code>. The app explains each one in plain words before you sign.')),
        sec('limits', 'Limits', el('ul', {}, ['Not independently audited. Slither and a second (AI) review found no high-severity issue; that is not an audit.', 'A stolen kit and password, or a stolen recovery code, can drain the vault.', 'Heir wallets are ordinary ECDSA: claim to a fresh address.', 'Opening is final. Use long periods and set reminders.', 'Fee-on-transfer, rebasing and two-address tokens are not supported for claims.', 'Every owner action costs about 3.8M gas.'].map((t) => el('li', { text: t })))),
        sec('local', 'Run it locally', P('Start <code>anvil</code>, deploy with <code>forge script script/Deploy.s.sol --rpc-url http://127.0.0.1:8545 --broadcast --unlocked --sender 0xf39F…2266</code> in <code>chain/</code>, seed demo vaults with <code>node web/dev/seed-local.mjs</code>, then serve the site with <code>node web/dev/serve.mjs</code>. On the local network the wallet menu offers anvil test accounts, so no browser wallet is needed.')))));
};

/* ── router ────────────────────────────────────────────────────────── */
let routing = 0;
function currentScreen() {
  const name = (location.hash.slice(1) || 'open').split('?')[0];
  return SCREENS[name] ? name : 'open';
}
/** The confirmation of a transaction that `done` re-rendered away, as a box for screen `key` (once, while fresh). */
function takeFlash(key) {
  const f = state.flash;
  if (!f || f.screen !== key) return null;
  state.flash = null;
  return Date.now() - f.at < 15000 ? el('div', { class: 'okbox', role: 'status' }, svgI(IC.check), el('span', { text: f.text })) : null;
}
async function route() {
  const key = currentScreen();
  document.querySelectorAll('.tabs a').forEach((a) => {
    a.toggleAttribute('aria-current', a.getAttribute('href') === `#${key}`);
    if (a.getAttribute('href') === `#${key}`) a.setAttribute('aria-current', 'page');
  });
  const S = $('#screen');
  const id = ++routing;
  const frag = el('div');
  try { await SCREENS[key](frag); } catch (e) { frag.append(el('div', { class: 'warnbox', text: e.message || String(e) })); }
  if (id !== routing) return;
  const note = takeFlash(key);
  if (note) frag.prepend(note);
  S.replaceChildren(...frag.childNodes);
}
addEventListener('hashchange', () => { route(); $('#screen').focus({ preventScroll: true }); });

await loadLocal();
await refreshSigners();
route();
