// COV landing: hero lattice field, a live ML-DSA-65 signing demo (real keys, in this page only), the "one kind of
// lock" net, the exposure illustration, counters and small motions. The only import is the COV SDK.
import { keygen, randomSeed, signDigest, verifyDigest, keccak, toHex } from '/sdk/src/index.js';
import { LINKS, TOKEN_CA } from './config.js';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
const sleep = (ms) => new Promise((r) => setTimeout(r, reduced ? 0 : ms));
const enc = new TextEncoder();
const hexGroups = (u8, n = 64) => toHex(u8).slice(2, 2 + n).match(/.{1,4}/g).join(' ');

/* ── links, contract address, copy buttons (all from config.js) ────── */
for (const a of $$('[data-soc]')) { const href = LINKS[a.dataset.soc]; if (href) a.href = href; } // icons stay visible; linked once set
for (const a of $$('[data-link]')) { const href = LINKS[a.dataset.link]; if (href) { a.href = href; a.hidden = false; } }
// Contract addresses are listed in the app's Docs only, so the home page shows no address but the token's.
// The CA comes from config.js or, failing that, from token.json, which the site's admin page writes on the server.
{
  const showCa = (ca) => { // the CA strip is the token's address, not the vault factory's
    if (!/^0x[0-9a-fA-F]{40}$/.test(ca ?? '')) return;
    $('#ca-addr').textContent = ca; $('#ca-copy').hidden = false; $('#ca-copy').dataset.text = ca;
    $('#ca-dot').classList.add('on');
  };
  if (TOKEN_CA) showCa(TOKEN_CA);
  else fetch('token.json', { cache: 'no-cache' }).then((r) => (r.ok ? r.json() : null)).then((j) => showCa(j?.ca)).catch(() => {});
}
const copyLabel = (b, t) => { b.textContent = t; };
for (const b of $$('button.copy, button.mh__copybtn')) {
  b.addEventListener('click', async () => {
    const text = b.dataset.text ?? $(`#${b.dataset.copy}`)?.textContent ?? '';
    try { await navigator.clipboard.writeText(text.trim()); } catch { return; }
    b.classList.add('done'); copyLabel(b, 'Copied');
    setTimeout(() => { b.classList.remove('done'); copyLabel(b, 'Copy'); }, 1600);
  });
}

/* ── nav, progress, reveal, counters ───────────────────────────────── */
if (!CSS.supports('animation-timeline: scroll()')) {
  const bar = $('.progress');
  addEventListener('scroll', () => { const h = document.documentElement.scrollHeight - innerHeight; bar.style.transform = `scaleX(${h > 0 ? scrollY / h : 0})`; }, { passive: true });
}
const io = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); } }), { threshold: 0.15 });
$$('.reveal').forEach((n) => (reduced ? n.classList.add('in') : io.observe(n)));
// A fast scroll can jump past an element without it ever intersecting: show anything already scrolled past.
addEventListener('scroll', () => { for (const n of document.querySelectorAll('.reveal:not(.in)')) if (n.getBoundingClientRect().top < innerHeight) { n.classList.add('in'); io.unobserve(n); } }, { passive: true });
const countIO = new IntersectionObserver((es) => es.forEach((e) => {
  if (!e.isIntersecting) return;
  countIO.unobserve(e.target);
  const to = Number(e.target.dataset.count), dec = String(e.target.dataset.count).includes('.') ? 1 : 0, suf = e.target.dataset.suffix ?? '';
  const t0 = performance.now(), dur = reduced ? 0 : 1100;
  const tick = (t) => { const k = dur ? Math.min(1, (t - t0) / dur) : 1; const v = to * (1 - (1 - k) ** 3); e.target.textContent = (dec ? v.toFixed(1) : Math.round(v).toLocaleString('en-US')) + suf; if (k < 1) requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
}), { threshold: 0.6 });
$$('[data-count]').forEach((n) => countIO.observe(n));
{
  const links = $$('.vx-links a[href^="#"]');
  const secIO = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) links.forEach((a) => a.classList.toggle('on', a.getAttribute('href') === `#${e.target.id}`)); }), { rootMargin: '-45% 0px -50% 0px' });
  ['see', 'keys', 'proof'].forEach((id) => secIO.observe(document.getElementById(id)));
}

/* ── canvas helper: draws only while visible ───────────────────────── */
function animated(cv, draw) {
  const ctx = cv.getContext('2d');
  const S = { W: 0, H: 0, t: 0, raf: 0, vis: true, mx: -1e4, my: -1e4 };
  const size = () => { const d = Math.min(devicePixelRatio || 1, 2); S.W = cv.clientWidth; S.H = cv.clientHeight; cv.width = S.W * d; cv.height = S.H * d; ctx.setTransform(d, 0, 0, d, 0, 0); };
  const loop = () => { S.t += 0.016; ctx.clearRect(0, 0, S.W, S.H); draw(ctx, S); S.raf = S.vis ? requestAnimationFrame(loop) : 0; };
  size();
  addEventListener('resize', () => { size(); if (reduced) { ctx.clearRect(0, 0, S.W, S.H); draw(ctx, S); } });
  if (reduced) { draw(ctx, S); return S; }
  new IntersectionObserver(([e]) => { S.vis = e.isIntersecting; if (S.vis && !S.raf) S.raf = requestAnimationFrame(loop); }).observe(cv);
  S.raf = requestAnimationFrame(loop);
  return S;
}

/* ── 1. live signing demo: a real, disposable ML-DSA-65 key ────────── */
let demoKey = null;
const keyReady = (async () => { await sleep(50); demoKey = keygen(randomSeed()); const t = $('#d-key'); t.textContent = 'Disposable key ready'; t.classList.add('ok'); return demoKey; })();
{
  const text = $('#d-text'), hashEl = $('#d-hash'), sigEl = $('#d-sig'), ok = $('#d-ok'), len = $('#d-len'), note = $('#d-note');
  let signed = null;
  async function sign() {
    const k = await keyReady;
    const digest = keccak(enc.encode(text.value));
    hashEl.textContent = toHex(digest);
    ok.className = 'verdict'; ok.textContent = 'Signing…';
    await sleep(120);
    const sig = signDigest(k.sk, digest);
    signed = { sig };
    len.textContent = `· ${sig.length.toLocaleString('en-US')} bytes`;
    sigEl.textContent = hexGroups(sig, 360);
    check();
  }
  function check() {
    if (!signed) return;
    const digest = keccak(enc.encode(text.value));
    hashEl.textContent = toHex(digest);
    const valid = verifyDigest(demoKey.pk, digest, signed.sig);
    ok.className = `verdict ${valid ? 'ok' : 'bad'}`;
    ok.textContent = valid ? '✓ Signature valid. The vault would act.' : '✕ Signature does not match. The vault would refuse.';
    note.textContent = valid ? 'Only the matching key can produce a signature that passes.' : 'The action changed after it was signed, so the old signature is worthless. Sign again to make a new one.';
  }
  $('#d-sign').addEventListener('click', sign);
  $('#d-tamper').addEventListener('click', () => {
    const s = text.value; if (!s) return;
    const i = Math.max(0, s.search(/[a-z]/i));
    const c = s[i];
    text.value = s.slice(0, i) + (c === c.toUpperCase() ? c.toLowerCase() : c.toUpperCase()) + s.slice(i + 1);
    check();
  });
  text.addEventListener('input', check);
  const demoIO = new IntersectionObserver(([e]) => { if (e.isIntersecting) { demoIO.disconnect(); sign(); } }, { threshold: 0.4 });
  demoIO.observe($('#demo'));
}

/* ── 2. one kind of lock: wallets tied by the same curve, cursor-reactive ── */
{
  const cv = $('#net');
  const N = 110;
  const pts = Array.from({ length: N }, () => ({ x: Math.random(), y: Math.random(), vx: (Math.random() - 0.5) * 0.0004, vy: (Math.random() - 0.5) * 0.0004 }));
  const S = animated(cv, (ctx, s) => {
    const { W, H } = s;
    for (const p of pts) { p.x = (p.x + p.vx + 1) % 1; p.y = (p.y + p.vy + 1) % 1; }
    const P = pts.map((p) => {
      let x = p.x * W, y = p.y * H;
      const dx = x - s.mx, dy = y - s.my, d = Math.hypot(dx, dy);
      if (d < 140) { const k = (140 - d) / 140; x += (dx / (d || 1)) * k * 40; y += (dy / (d || 1)) * k * 40; }
      return { x, y, near: d < 160 };
    });
    for (let i = 0; i < N; i++) for (let j = i + 1; j < N; j++) {
      const a = P[i], b = P[j], d = Math.hypot(a.x - b.x, a.y - b.y);
      if (d > 120) continue;
      const hot = a.near || b.near;
      ctx.globalAlpha = (1 - d / 120) * (hot ? 0.6 : 0.18);
      ctx.strokeStyle = '#2b3a30';
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
    }
    for (const p of P) { ctx.globalAlpha = p.near ? 1 : 0.55; ctx.fillStyle = p.near ? '#2b3a30' : '#6b746c'; ctx.beginPath(); ctx.arc(p.x, p.y, p.near ? 2.4 : 1.6, 0, 6.283); ctx.fill(); }
    ctx.globalAlpha = 1;
  });
  const sec = $('#web');
  sec.addEventListener('pointermove', (e) => { const r = cv.getBoundingClientRect(); S.mx = e.clientX - r.left; S.my = e.clientY - r.top; });
  sec.addEventListener('pointerleave', () => { S.mx = S.my = -1e4; });
}

/* ── 3. exposure illustration ──────────────────────────────────────── */
{
  const run = $('#attack-run');
  const eTag = $('#e-tag'), mTag = $('#m-tag'), ePriv = $('#e-priv'), eBar = $('#e-bar'), mBar = $('#m-bar'), mSig = $('#m-sig'), mPriv = $('#m-priv');
  let busy = false;
  run.addEventListener('click', async () => {
    if (busy) return; busy = true; run.disabled = true;
    const k = await keyReady;
    const sig = signDigest(k.sk, keccak(enc.encode('COV demo: proof of life')));
    mSig.textContent = `pk ${hexGroups(k.pk, 40)} … · sig ${hexGroups(sig, 40)} …`;
    eTag.className = 'tag Claiming'; eTag.textContent = 'Shor running';
    mTag.className = 'tag'; mTag.textContent = 'Shor running';
    mPriv.textContent = 'searching…';
    const rnd = () => Math.floor(Math.random() * 65536).toString(16).padStart(4, '0');
    const target = Array.from({ length: 8 }, rnd);
    const shown = Array(8).fill('····');
    for (let step = 1; step <= 40; step++) {
      await sleep(70);
      eBar.style.width = mBar.style.width = `${(step / 40) * 100}%`;
      const i = Math.floor((step / 40) * 8) - 1;
      for (let j = 0; j <= i; j++) shown[j] = target[j];
      if (i < 7) shown[i + 1] = rnd();
      ePriv.textContent = shown.join(' ');
    }
    eTag.textContent = 'Key recovered';
    mTag.className = 'tag Active'; mTag.textContent = 'Nothing found';
    mPriv.textContent = 'no known quantum shortcut · key holds';
    run.textContent = 'Run it again'; run.disabled = false; busy = false;
  });
}

// hero and footer ("meridian" design): current year, and each video plays only while it is on screen
{
  const year = document.getElementById('year');
  if (year) year.textContent = new Date().getFullYear();
  for (const video of document.querySelectorAll('.mh__video, .footer__video')) {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
      video.removeAttribute('autoplay');
      video.pause();
    } else if ('IntersectionObserver' in window) {
      new IntersectionObserver((entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) video.play()?.catch?.(() => {});
          else video.pause();
        }
      }, { threshold: 0.15 }).observe(video);
    }
  }
}
