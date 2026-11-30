// overlay.js: the numbered pop-up bubbles and the slide cards. Ported from the video's OVERLAY (take.py), so the live Story and the recorded video look
// the same. It draws and clears; it never decides what to show (engine.js does) and it never makes a network call. All text goes in with textContent,
// never innerHTML with data. Vendor to web/src/story/overlay.js, byte-for-byte; never edit a lab's copy.
//
//   const overlay = createOverlay({ scale: 1 });          // scale: 1 normal; the video's monitor profile uses a larger one for large text; follow: false (the video) draws once and never redraws
//   overlay.cap({ n, total, title, text, target, lines, prefer, place });   // a bubble pointing at `target` (an Element or a CSS selector)
//   overlay.slide({ title, lead, colA:{heading,lines}, colB:{heading,lines}, verdict, image, wide });
//   overlay.slide({ ..., style: 'receipt' });   // the run receipt: the lines of both columns become timestamped rows, each with its origin tag (logged / simulated / reply / not logged)
//   overlay.rail({ scenes:[{ key, label, weight }], index, step, steps, elapsed });   // the chapter rail (the video): one segment per scene, the current one filling; rail() with no scenes removes it
//   overlay.scrollSlide();  overlay.clear();  overlay.destroy();

export const OVERLAY_Z = 2147483640;   // the Story bar sits above this (OVERLAY_Z + 7)

export function createOverlay({ scale = 1, follow = true, doc = (typeof document !== 'undefined' ? document : null) } = {}) {
  if (!doc) throw new Error('createOverlay needs a document');
  const S = scale; const px = (n) => `${Math.round(n * S)}px`; const z = OVERLAY_Z;
  const css = `
  .story-hl{position:fixed;z-index:${z + 4};border:3px solid #ff3b57;border-radius:10px;box-shadow:0 0 0 9999px rgba(8,10,13,.28);pointer-events:none;transition:all .25s}
  .story-bub{box-sizing:border-box;position:fixed;z-index:${z + 5};width:${px(470)};max-width:calc(100vw - 24px);background:#f7f8fc;color:#14202e;border:3px solid #e3002b;border-radius:20px;padding:${px(14)} ${px(20)} ${px(14)} ${px(64)};font:${px(18)}/1.4 system-ui,sans-serif;box-shadow:0 14px 36px rgba(0,0,0,.55)}
  .story-bub .n{position:absolute;left:${px(14)};top:${px(14)};width:${px(36)};height:${px(36)};border-radius:50%;background:#e3002b;color:#fff;font:700 ${px(19)}/${px(36)} system-ui;text-align:center}
  .story-bub h3{margin:0 0 4px;font-size:${px(19)};color:#14202e !important;font-weight:800}
  .story-bub p{margin:0;color:#233044}
  .story-bub ul{margin:8px 0 0;padding:0;list-style:none}
  .story-bub li{margin:6px 0;padding:6px 9px;background:#e8ebf3;border-radius:6px;font:${px(15)}/1.5 ui-monospace,Menlo,monospace;color:#051727;font-weight:600;word-break:break-word;overflow-wrap:anywhere}
  .story-bub .of{position:absolute;right:14px;top:10px;font-size:${px(12)};color:#5b667a}
  .story-tail{position:absolute;width:22px;height:22px;background:#f7f8fc;border:3px solid #e3002b;transform:rotate(45deg)}
  .story-slide{box-sizing:border-box;position:fixed;z-index:${z + 6};inset:0;display:flex;align-items:center;justify-content:center;background:#051727;font:17px/1.5 system-ui,sans-serif;padding:24px}
  .story-slide .card{zoom:${S};box-sizing:border-box;width:min(1100px,calc(94vw / ${S}));max-height:calc(92vh / ${S});overflow-y:auto;background:#0f2236;color:#f2f4f7;border:3px solid #e3002b;border-radius:24px;padding:32px 40px;box-shadow:0 24px 60px rgba(0,0,0,.6)}
  .story-slide h1{margin:0 0 10px;font-size:32px;font-weight:800;color:#fff}
  .story-slide .header{margin:0 0 8px;font-size:22px;font-weight:800;letter-spacing:.04em;text-transform:uppercase;color:#ff6b81}
  .story-slide .lead{margin:0 0 20px;color:#c7d0dc;font-size:19px}
  .story-slide .cols{display:grid;grid-template-columns:1fr 1fr;gap:28px}
  @media (max-width:760px){ .story-slide .cols{grid-template-columns:1fr} }
  .story-slide .card.withimg{width:min(1400px,calc(98vw / ${S}))}
  .story-slide .card.withimg h1{font-size:28px;margin-bottom:6px}.story-slide .card.withimg .lead{margin-bottom:12px}
  .story-slide .split{display:grid;grid-template-columns:1.25fr 1fr;gap:26px;align-items:start;margin-bottom:6px}
  .story-slide .split img{width:100%;border-radius:10px;border:1px solid #2a3b52;background:#fff}
  .story-slide .col h2{margin:0 0 8px;font-size:19px;color:#8fbcff}
  .story-slide .col.colb h2{color:#ffb4a8}
  .story-slide .col ul{margin:0;padding-left:20px}
  .story-slide .col li{margin:7px 0;font-size:18px}
  .story-slide .verdict{margin:22px 0 0;padding-top:16px;border-top:1px solid #2a3b52;font-weight:700;color:#fff;font-size:18px}
  .story-slide .receipt{width:100%;border-collapse:collapse;margin:4px 0 0;background:var(--surface,#fffdf7);color:var(--text,#1a2430);border-radius:6px;font:${px(13)}/1.4 ui-monospace,Menlo,monospace;box-shadow:0 8px 24px rgba(0,0,0,.45)}
  .story-slide .receipt caption{caption-side:top;text-align:center;font:800 ${px(15)} system-ui,sans-serif;letter-spacing:.16em;text-transform:uppercase;color:var(--text,#1a2430);background:var(--surface,#fffdf7);padding:10px 12px 8px;border-radius:6px 6px 0 0}
  .story-slide .receipt td{padding:4px 12px;border-top:1px dashed color-mix(in srgb,var(--muted,#5b6776) 45%,transparent);vertical-align:top}
  .story-slide .receipt td.t{color:var(--muted,#5b6776);white-space:nowrap;width:1%}
  .story-slide .receipt td.w{white-space:nowrap;width:1%;font-weight:700}
  .story-slide .receipt td.tg{text-align:right;white-space:nowrap;width:1%}
  .story-slide .receipt .tag{display:inline-block;font:700 ${px(11)} system-ui,sans-serif;letter-spacing:.06em;text-transform:uppercase;padding:1px 7px;border-radius:4px;color:var(--tg);background:color-mix(in srgb,var(--tg) 12%,var(--surface,#fffdf7))}
  .story-slide .receipt .tag.logged{--tg:var(--status-ok,#1d7a43)}.story-slide .receipt .tag.simulated{--tg:var(--status-warn,#8a5a00)}
  .story-slide .receipt .tag.reply{--tg:var(--status-info,#12538d)}.story-slide .receipt .tag.not-logged{--tg:var(--muted,#556070)}
  .story-slide .receipt tfoot td{border-top:2px solid var(--text,#1a2430);font-weight:700;padding:8px 12px}
  .story-rail{box-sizing:border-box;position:fixed;left:0;right:0;bottom:0;z-index:${z + 3};padding:${px(10)} ${px(18)} ${px(10)};background:rgba(5,23,39,.95);border-top:${px(2)} solid rgba(255,255,255,.25);color:#fff;font:${px(14)}/1.3 system-ui,sans-serif;pointer-events:none}
  .story-rail .now{display:flex;justify-content:space-between;gap:12px;margin:0 0 ${px(7)};font-weight:700}
  .story-rail .now .t{font-family:ui-monospace,Menlo,monospace;white-space:nowrap;opacity:.85}
  .story-rail .trk,.story-rail .lbl{display:flex;gap:${px(4)}}
  .story-rail .seg{position:relative;height:${px(6)};border-radius:99px;background:rgba(255,255,255,.3);overflow:hidden}
  .story-rail .seg.cur{height:${px(8)};margin-top:${px(-1)};outline:${px(1)} solid rgba(255,255,255,.9);outline-offset:${px(1)}}
  .story-rail .seg i{position:absolute;inset:0;background:#fff;transform-origin:left;border-radius:99px}
  .story-rail .lbl{margin-top:${px(6)}}
  .story-rail .lbl span{font-size:${px(12)};white-space:nowrap;overflow:hidden;text-overflow:ellipsis;opacity:.7}
  .story-rail .lbl span.cur{opacity:1;font-weight:700}`;
  const root = () => doc.documentElement;
  const els = [];
  const ensure = () => {
    if (!root() || doc.getElementById('story-style')) return;
    const st = doc.createElement('style'); st.id = 'story-style'; st.textContent = css; (doc.head || root()).appendChild(st);
  };
  const wipe = () => { while (els.length) els.pop().remove(); };
  let lastCap = null; let raf = null;
  let tick = null; let lastKey = null;
  const stopTick = () => { if (tick !== null) { clearInterval(tick); tick = null; } };
  const clear = () => { lastCap = null; stopTick(); wipe(); };   // an explicit clear also stops the bubble following scrolls
  const el = (tag, cls, text) => { const e = doc.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
  const view = doc.defaultView || globalThis;
  // A target is a selector, an Element or a function returning one, found again on every redraw: a page that re-renders replaces its nodes.
  const resolve = (t) => { const v = typeof t === 'function' ? t() : t; const e = typeof v === 'string' ? doc.querySelector(v) : v || null; return e && e.isConnected !== false ? e : null; };

  // The run receipt: both columns' lines, "HH:MM:SS[.mmm]  layer  [tag]  message" (what build_obs_slide.py writes), as timestamped rows in time order, each with
  // its origin tag, and a total that counts the tags. Nothing is added: a line that does not parse is kept as a plain row, never dropped or invented.
  const LINE = /^(\d\d:\d\d:\d\d(?:\.\d+)?)\s+(.+?)\s+\[([a-z -]+)\]\s+(.*)$/;
  const TAGS = { logged: ['logged', 'Logged'], simulated: ['simulated', 'Simulated'], response: ['reply', 'Reply'], reply: ['reply', 'Reply'], 'not logged': ['not-logged', 'Not logged'], 'not-logged': ['not-logged', 'Not logged'] };
  function receipt(o) {
    const rows = [...o.colA.lines, ...o.colB.lines].map((l) => { const m = LINE.exec(l); return m ? { t: m[1], who: m[2], tag: TAGS[m[3]] || null, text: m[4] } : { t: '', who: '', tag: null, text: l }; });
    rows.sort((a, b) => (a.t && b.t ? (a.t < b.t ? -1 : a.t > b.t ? 1 : 0) : 0));   // stable: an unparsed row keeps its place
    const tb = el('table', 'receipt'); tb.append(el('caption', '', 'Run receipt'));
    const body = el('tbody');
    rows.forEach((r) => {
      const tr = el('tr'); tr.append(el('td', 't', r.t), el('td', 'w', r.who), el('td', '', r.text));
      const td = el('td', 'tg'); if (r.tag) td.append(el('span', `tag ${r.tag[0]}`, r.tag[1])); tr.append(td); body.append(tr);
    });
    const count = (k) => rows.filter((r) => r.tag && r.tag[0] === k).length;
    const foot = el('tfoot'); const ftr = el('tr'); const fd = el('td', '', `${count('logged')} logged · ${count('simulated')} simulated · ${count('reply')} reply · ${count('not-logged')} not logged`); fd.colSpan = 4; ftr.append(fd); foot.append(ftr);
    tb.append(body, foot); return tb;
  }

  function slide(o) {
    lastCap = null; ensure(); wipe();
    const card = el('div', 'card');
    const cols = o.style === 'receipt' ? receipt(o) : el('div', 'cols');
    const col = (cls, c) => { const d = el('div', `col ${cls}`); d.append(el('h2', '', c.heading)); const ul = el('ul'); c.lines.forEach((l) => ul.append(el('li', '', l))); d.append(ul); return d; };
    if (o.style !== 'receipt') cols.append(col('cola', o.colA), col('colb', o.colB));
    if (o.header) card.append(el('p', 'header', o.header));   // what the demo is (rule 29: every first page has a title)
    card.append(el('h1', '', o.title), el('p', 'lead', o.lead), cols, el('p', 'verdict', o.verdict));
    // An image is shown only when the page was given one (a local, gitignored assets folder). Nothing ships in the repo; a broken one is removed.
    if (o.image) {
      card.classList.add('withimg');
      const split = el('div', 'split'); const im = el('img'); im.src = o.image; im.alt = '';
      // A missing image removes only the image: the columns go back into the card where they were.
      im.addEventListener('error', () => { cols.style.gridTemplateColumns = ''; card.insertBefore(cols, split); split.remove(); card.classList.remove('withimg'); });
      if (o.wide) { split.style.gridTemplateColumns = '1fr'; cols.parentNode.insertBefore(split, cols); split.append(im); }
      else { cols.style.gridTemplateColumns = '1fr'; cols.parentNode.insertBefore(split, cols); split.append(im, cols); }
    }
    card.style.maxHeight = `${Math.round((view.innerHeight || 800) * 0.88 / S)}px`;
    const wrap = el('div', 'story-slide'); wrap.setAttribute('role', 'dialog'); wrap.setAttribute('aria-label', o.title); wrap.append(card);
    root().appendChild(wrap); els.push(wrap);
  }

  // The chapter rail (the recorded video): one segment per scene, sized by `weight` (default 1), done scenes full, the current one filling by step/steps, the label of the current scene
  // above it with the elapsed time the caller formats. It sits under the bubbles and under every slide card (z + 3), so the opening and closing slides stay clean, and
  // it is not part of what a caption or a slide wipes: it stays until rail() is called with no scenes (or destroy). It never takes a click.
  let railEl = null;
  function rail(o) {
    if (railEl) { railEl.remove(); railEl = null; }
    if (!o || !Array.isArray(o.scenes) || !o.scenes.length) return;
    ensure();
    const n = o.scenes.length; const idx = Math.max(0, Math.min(n - 1, o.index | 0));
    const frac = o.steps > 0 ? Math.max(0, Math.min(1, (o.step || 0) / o.steps)) : 0;
    const w = (s) => (s.weight > 0 ? s.weight : 1);
    const bar = el('div', 'story-rail'); bar.setAttribute('role', 'group'); bar.setAttribute('aria-label', 'Chapters');
    const now = el('div', 'now'); now.append(el('span', '', `Scene ${idx + 1} of ${n} · ${o.scenes[idx].label}`)); if (o.elapsed) now.append(el('span', 't', o.elapsed));
    const trk = el('div', 'trk'); const lbl = el('div', 'lbl');
    o.scenes.forEach((s, i) => {
      const seg = el('div', i === idx ? 'seg cur' : 'seg'); seg.style.flex = `${w(s)} 1 0px`; if (i === idx) seg.setAttribute('aria-current', 'step');
      const fill = el('i'); fill.style.transform = `scaleX(${i < idx ? 1 : i === idx ? frac : 0})`; seg.append(fill); trk.append(seg);
      const l = el('span', i === idx ? 'cur' : '', s.label); l.style.flex = `${w(s)} 1 0px`; lbl.append(l);
    });
    bar.append(now, trk, lbl); root().appendChild(bar); railEl = bar;
  }

  // The highlight and the bubble are measured when drawn; they are measured again when the page scrolls or the window is resized.
  // `follow: false` (the recorded video) draws a caption ONCE and leaves it exactly there: no re-measuring on scroll or resize, no watching the bar. Live Story follows.
  const reflow = () => { if (!follow) return; if (raf !== null || !lastCap) return; raf = (view.requestAnimationFrame || ((f) => view.setTimeout(f, 16)))(() => { raf = null; if (lastCap) draw(lastCap, false); }); };
  const listen = () => { if (!follow) return; view.addEventListener('resize', reflow); view.addEventListener('scroll', reflow, true); };
  const unlisten = () => { view.removeEventListener('resize', reflow); view.removeEventListener('scroll', reflow, true); };

  // The bar changes size as its message changes, and may not be mounted yet when the first bubble is drawn: watch it, and draw once more on the next frame.
  let ro = null; let watched = null;
  const watch = (bar) => { if (watched === bar || typeof ResizeObserver === 'undefined') return; if (!ro) ro = new ResizeObserver(() => reflow()); ro.observe(bar); watched = bar; };

  // A target that moves or resizes with nothing scrolling (a modal that opens with an animation or grows when its device list loads, a floating panel that is dragged)
  // would leave the red box where the target WAS. While a caption is up, look at the target's box a few times a second and redraw when it changed.
  const boxKey = (o) => { const t = resolve(o.target); if (!t) return ''; const r = t.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map(Math.round).join(','); };
  const startTick = () => { if (!follow || tick !== null) return; tick = view.setInterval(() => { if (!lastCap) return stopTick(); if (boxKey(lastCap) !== lastKey) draw(lastCap, false); }, 120); };
  function cap(o) { lastCap = o; listen(); draw(o, true); reflow(); startTick(); }

  function draw(o, scroll) {
    ensure(); wipe();
    const vw = view.innerWidth || 1200; const vh = (view.innerHeight || 800) - (railEl ? railEl.getBoundingClientRect().height : 0); let W = Math.round(470 * S);   // the chapter rail is the bottom edge: a highlight or bubble never sits under it
    const GAP = 26; const M = 12;
    const t = resolve(o.target); lastKey = boxKey(o);
    if (scroll && t && t.scrollIntoView) t.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });   // instant: a smooth scroll would be measured half way
    const r0 = t ? t.getBoundingClientRect() : null;
    // Clamp the highlight to the viewport: a target wider or taller than the screen (a floating panel dragged
    // partly off-screen, a modal that hangs over an edge) drew a red box cut off by the screen, which reads
    // as "the box is too small / off". What stays visible is exactly what is on screen.
    const r = r0 ? { left: Math.max(r0.left, 0), top: Math.max(r0.top, 0), right: Math.min(r0.right, view.innerWidth || 1200), bottom: Math.min(r0.bottom, vh) } : null;
    if (r) {
      const h = el('div', 'story-hl'); h.style.cssText = `left:${r.left - 5}px;top:${r.top - 5}px;width:${r.right - r.left + 10}px;height:${r.bottom - r.top + 10}px`;
      root().appendChild(h); els.push(h);
    }
    const b = el('div', 'story-bub'); b.setAttribute('role', 'status');
    const n = el('span', 'n', String(o.n)); const of = el('span', 'of', `${o.n} of ${o.total}`);
    b.append(n, of, el('h3', '', o.title), el('p', '', o.text));
    if (o.lines && o.lines.length) { const ul = el('ul'); o.lines.forEach((l) => ul.append(el('li', '', l))); b.append(ul); }
    b.style.visibility = 'hidden'; root().appendChild(b); els.push(b);
    const br = b.getBoundingClientRect(); const H = br.height; if (br.width) W = br.width;   // measured: on a narrow screen the bubble is narrower than 470
    let left; let top; let side = null;
    if (o.place === 'bl') { left = M + 8; top = vh - H - 24; }
    else if (!r) { left = (vw - W) / 2; top = vh - H - 40; }
    else {
      const fits = { right: r.right + GAP + W + M <= vw, left: r.left - GAP - W >= M, below: r.bottom + GAP + H + M <= vh, above: r.top - GAP - H >= M };
      const order = o.prefer ? [o.prefer, 'right', 'left', 'below', 'above'] : ['right', 'left', 'below', 'above'];
      side = order.find((s) => fits[s]) || (vw - r.right > r.left ? 'right' : 'left');
      if (side === 'right') { left = r.right + GAP; top = r.top + (r.bottom - r.top) / 2 - H / 2; }
      else if (side === 'left') { left = r.left - GAP - W; top = r.top + (r.bottom - r.top) / 2 - H / 2; }
      else if (side === 'below') { left = (r.left + r.right) / 2 - W / 2; top = r.bottom + GAP; }
      else { left = (r.left + r.right) / 2 - W / 2; top = r.top - GAP - H; }
    }
    left = Math.max(M, Math.min(vw - W - M, left)); top = Math.max(M, Math.min(vh - H - M, top));
    // The Story bar sits on top of everything. A bubble that would run under it moves to the nearest place that clears the bar and, if it can, the highlighted
    // target too; with no room it stays (nothing better exists). The bubble's side of its target follows where it ended up, so the tail points at the target,
    // or is left off when the bubble sits on it.
    const bar = doc.querySelector('.story-bar'); const bb = bar ? bar.getBoundingClientRect() : null;
    if (bar) watch(bar);
    const hit = (a, c) => !!a && !!c && a.left < c.right && a.right > c.left && a.top < c.bottom && a.bottom > c.top;
    const box = (l, t2) => ({ left: l, top: t2, right: l + W, bottom: t2 + H });
    const ring = r ? { left: r.left - 5, top: r.top - 5, right: r.right + 5, bottom: r.bottom + 5 } : null;    if (bb && bb.width && hit(box(left, top), bb)) {
      const tries = [[left, bb.top - 8 - H], [bb.left - 8 - W, top], [bb.left - 8 - W, bb.top - 8 - H], [left, bb.bottom + 8], [bb.right + 8, top], [left, M], [M, top]];   // above, beside, below and the far side of the bar, then the screen's edges
      const clearsBar = (c) => c[0] >= M && c[1] >= M && c[0] + W <= vw - M && c[1] + H <= vh - M && !hit(box(c[0], c[1]), bb);
      const pick = tries.find((c) => clearsBar(c) && !hit(box(c[0], c[1]), ring)) || tries.find(clearsBar);
      if (pick) { left = pick[0]; top = pick[1]; }
    }
    if (r && o.place !== 'bl') {
      const fin = box(left, top);
      side = fin.left >= r.right ? 'right' : fin.right <= r.left ? 'left' : fin.top >= r.bottom ? 'below' : fin.bottom <= r.top ? 'above' : null;
    }
    b.style.left = `${left}px`; b.style.top = `${top}px`; b.style.visibility = 'visible';
    if (r && side && o.place !== 'bl') {
      const tail = el('div', 'story-tail');
      const cx = Math.max(left + 26, Math.min(left + W - 26, (r.left + r.right) / 2)); const cy = Math.max(top + 26, Math.min(top + H - 26, (r.top + r.bottom) / 2));
      if (side === 'right') { tail.style.left = '-13px'; tail.style.top = `${cy - top - 11}px`; tail.style.borderRight = 'none'; tail.style.borderTop = 'none'; }
      if (side === 'left') { tail.style.right = '-13px'; tail.style.top = `${cy - top - 11}px`; tail.style.borderLeft = 'none'; tail.style.borderBottom = 'none'; }
      if (side === 'below') { tail.style.top = '-13px'; tail.style.left = `${cx - left - 11}px`; tail.style.borderBottom = 'none'; tail.style.borderRight = 'none'; }
      if (side === 'above') { tail.style.bottom = '-13px'; tail.style.left = `${cx - left - 11}px`; tail.style.borderTop = 'none'; tail.style.borderLeft = 'none'; }
      b.appendChild(tail);
    }
  }

  // A card taller than the viewport: scroll it to its end so the verdict line is seen (the video does this halfway through a slide's hold).
  const scrollSlide = () => {
    const c = doc.querySelector('.story-slide .card');
    if (c && c.scrollHeight > c.clientHeight + 4 && c.scrollTo) c.scrollTo({ top: c.scrollHeight - c.clientHeight, behavior: 'smooth' });
  };
  const destroy = () => { unlisten(); stopTick(); if (ro) { ro.disconnect(); ro = null; watched = null; } clear(); rail(null); const st = doc.getElementById('story-style'); if (st) st.remove(); };
  return { cap, slide, clear, rail, scrollSlide, destroy };
}
