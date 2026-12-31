// The lighthouse, drawn small and scaled up. A running session aims its beam at the counter;
// a pause puts everything out. The beam's reach past the counter is the length of your session.
export const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map(v => (v + .5) / 16);
export const hex = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
export const C = Object.fromEntries(Object.entries({
  sky0: '#101f38', sky1: '#15294a', sky2: '#1b365c', sea0: '#123049', sea1: '#0e253b', sea2: '#0a1a2b',
  star: '#9fb6cc', lit1: '#3f5463', lit2: '#94906a', lit3: '#f5e4a0', white: '#e6eaea', shade: '#a8b4bd', deep: '#73838f',
  red: '#d5513c', redd: '#9c3a32', reddd: '#6b2a2b', rock: '#060f1a', rock2: '#0d1d2f', rock3: '#1a3047', lamp: '#fff6cf',
  off: '#5b6f80', glass: '#1d3448', iron: '#22303d', night: '#03070c',
}).map(([k, v]) => [k, hex(v)]));
export const rnd = i => { const x = Math.sin(i * 127.1 + 11.7) * 43758.5453; return x - Math.floor(x); };
const mix = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t));

// power: how lit the lamp is. dark: how far the scene fades to night. swing: how far off the counter the beam is.
const LOOK = { idle: { power: 0, dark: .3, swing: 1 }, running: { power: 1, dark: 0, swing: 0 }, paused: { power: 0, dark: .82, swing: 0 } };

export function createScene(canvas, clock, text) {
  const ctx = canvas.getContext('2d');
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  let W = 0, H = 0, px = 4, img, visible = true, last = 0, looping = false, t0 = 0, sweepAt = 0;
  let view = { mode: 'idle', minutes: 15, count: 0 }, now = { ...LOOK.idle };

  function size() {
    const r = canvas.getBoundingClientRect();
    if (!r.width) return; // another page is showing
    px = innerWidth <= 820 ? 3 : 4;
    W = canvas.width = Math.ceil(r.width / px);
    H = canvas.height = Math.ceil(r.height / px);
    img = ctx.createImageData(W, H);
    for (let i = 3; i < img.data.length; i += 4) img.data[i] = 255;
    draw();
  }
  const put = (i, c) => { img.data[i] = c[0]; img.data[i + 1] = c[1]; img.data[i + 2] = c[2]; };
  const dot = (x, y, c) => {
    x = Math.round(x); y = Math.round(y);
    if (x >= 0 && y >= 0 && x < W && y < H) put((y * W + x) * 4, c);
  };
  const box = (x, y, w, h, c) => { for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) dot(x + i, y + j, c); };
  // one row of something round, shaded towards the right
  const round = (cx, half, y, [light, mid, dark]) => {
    for (let x = -half; x <= half; x++) {
      const s = (x / half + 1) * 1.25 - .55 + (BAYER[(y & 3) * 4 + ((cx + x) & 3)] - .5) * .5;
      dot(cx + x, y, s > 1.45 ? dark : s > .75 ? mid : light);
    }
  };
  // where the page has put the counter, in scene pixels
  function area(els, box0) {
    const rs = els.map(e => e.getBoundingClientRect()).filter(r => r.width);
    if (!rs.length) return { l: W * .45, r: W * .8, t: H * .15, b: H * .3 };
    return { l: (Math.min(...rs.map(r => r.left)) - box0.left) / px, r: (Math.max(...rs.map(r => r.right)) - box0.left) / px,
      t: (Math.min(...rs.map(r => r.top)) - box0.top) / px, b: (Math.max(...rs.map(r => r.bottom)) - box0.top) / px };
  }

  function draw() {
    const narrow = px === 3, frame = canvas.getBoundingClientRect();
    if (!frame.width) return;
    const face = area([...clock.children], frame), words = area([...text.children].slice(1), frame);
    const sea = Math.round(H * (narrow ? .58 : .7)), foot = Math.round(H * (narrow ? .775 : .95));
    const lx = Math.round(W * (narrow ? .27 : .2)), ly = Math.round(narrow ? H * .51 : (face.t + face.b) / 2);
    const top = Math.round(narrow ? W * .1 : Math.min(W * .055, H * .11)), bottom = Math.round(top * 1.6);
    const glassH = Math.round(top * .62), glassW = Math.round(top * .72);

    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const b = BAYER[(y & 3) * 4 + (x & 3)];
      let c;
      if (y < sea) { const v = y / sea * 2.4 + b * .8; c = v > 2.2 ? C.sky2 : v > 1.1 ? C.sky1 : C.sky0; }
      else { const v = (y - sea) / (H - sea) * 2.6 + b * .9; c = v > 1.9 ? C.sea2 : v > .8 ? C.sea1 : C.sea0; }
      put((y * W + x) * 4, c);
    }
    for (let i = 0; i < 46; i++) {
      const x = rnd(i) * W, y = rnd(i + 90) * H * .5;
      if (x < Math.min(face.l, words.l) - 3 || y > words.b + 3 || y < face.t - 4) dot(x, y, i % 4 ? C.sky2 : C.star);
    }

    // three buoys: one lights for each finished session towards the next length
    const gap = Math.max(9, Math.round(W * .045)), bx = Math.round(W * .93) - gap * 2;
    for (let i = 0; i < 3; i++) { const x = bx + i * gap; box(x - 1, sea + 1, 3, 2, i < view.count ? C.red : C.redd); dot(x, sea, C.shade); box(x, sea - 2, 1, 2, C.off); }
    // rock
    const rw = Math.round(W * (narrow ? .4 : .215)), rise = Math.round(H * .055);
    for (let x = lx - rw; x <= lx + rw; x++) {
      const k = 1 - Math.abs((x - lx) / rw) ** 2.4, crest = Math.round(foot - k * rise - rnd(Math.floor(x / 4)) * 4 * k + 3);
      for (let y = crest; y < foot + 9 * k + 3; y++) {
        const facet = rnd(Math.floor((x + y * .7) / 6) * 13 + Math.floor(y / 4));
        dot(x, y, y === crest ? C.rock3 : facet > .72 && y < foot + 2 ? C.rock2 : C.rock);
      }
    }
    // tower
    const deck = ly + glassH + 1, base = foot - Math.round(rise * .7), th = base - deck;
    const WHITE = [C.white, C.shade, C.deep], RED = [C.red, C.redd, C.reddd], IRON = [C.deep, C.off, C.iron];
    for (let y = 0; y < th; y++) round(lx, Math.round(top * .86 + (bottom - top * .86) * (y / th) ** 1.25), deck + y, Math.floor(y / th * 5) % 2 ? WHITE : RED);
    for (let i = 0; i < 3; i++) { // windows, alternating sides
      const wy = Math.round(deck + th * (.2 + i * .2)), wx = lx + (i % 2 ? 1 : -1) * Math.round(top * .22);
      box(wx - 1, wy, 3, 5, C.iron); box(wx - 2, wy + 5, 5, 1, C.shade); dot(wx - 1, wy, C.off);
    }
    const dw = Math.max(2, Math.round(top * .24)), dh = Math.round(dw * 3.2);
    for (let y = 0; y < dh; y++) for (let x = -dw; x <= dw; x++) if (y > dw || Math.hypot(x, dw - y) <= dw + .4) dot(lx + x, base - dh + y, C.rock);
    for (let y = 0; y < 3; y++) round(lx, bottom + 2 + y, base + y, IRON);
    // gallery and railing
    const rail = Math.round(top * 1.28);
    for (let y = 0; y < 3; y++) round(lx, rail - y * 2, deck + y, IRON);
    for (let x = -rail; x <= rail; x += 4) box(lx + x, deck - 5, 1, 5, C.off);
    box(lx - rail, deck - 5, rail * 2 + 1, 1, C.shade);
    // lantern room and dome
    box(lx - glassW, ly - glassH, glassW * 2 + 1, glassH * 2 + 1, C.glass);
    const dome = Math.round(glassW * .85), roof = ly - glassH;
    round(lx, glassW + 2, roof, IRON);
    for (let y = 1; y <= dome; y++) round(lx, Math.max(1, Math.round((glassW + 1) * Math.sqrt(1 - (y / (dome + 1)) ** 2))), roof - y, RED);
    box(lx - 1, roof - dome - 2, 3, 2, C.shade); box(lx, roof - dome - 5, 1, 3, C.deep);

    // night falls over everything drawn so far
    const d = img.data, k = now.dark;
    if (k > 0) for (let i = 0; i < d.length; i += 4) for (let j = 0; j < 3; j++) d[i + j] += (C.night[j] - d[i + j]) * k;
    document.documentElement.style.setProperty('--ground', `rgb(${mix(C.sea2, C.night, k)})`);

    const p = now.power * (view.mode === 'running' && !calm.matches ? .97 + .03 * Math.sin(t0 / 700) : 1);
    if (p > .01) {
      const cx = (face.l + face.r) / 2, cy = (face.t + face.b) / 2;
      const aim = Math.atan2(cy - ly, cx - lx) - now.swing * .85, ca = Math.cos(aim), sa = Math.sin(aim);
      const far = Math.hypot(cx - lx, cy - ly), near = narrow ? far : face.l - lx;
      const cover = narrow ? (face.r - face.l) * .5 : (face.b - face.t) * .5 + 7;
      const spread = Math.max(.05, (cover - glassH * .8) / near);
      const past = narrow ? far * 1.5 : face.r - lx, reach = past * 1.12 + Math.max(20, W - lx - past) * (.3 + .75 * (Math.min(120, view.minutes) - 15) / 105);
      const bright = narrow ? ly - words.b : near; // past this it only needs to be a soft wash
      const inDome = (dx, y) => y <= roof && y >= roof - dome && Math.abs(dx) <= (glassW + 1) * Math.sqrt(1 - ((roof - y) / (dome + 1)) ** 2) + 1;
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const dx = x - lx, dy = y - ly, along = dx * ca + dy * sa, off = Math.abs(dy * ca - dx * sa);
        let light = 0;
        if (y < sea && along > glassW * .5 && along < reach) {
          const edge = off / (glassH * .8 + along * spread);
          if (edge < 1) {
            light = (1 - edge ** 3 * .75) * (1 - (along / reach) ** 3) * p;
            // stay soft behind the counter and its caption so they're easy to read
            const from = r => Math.hypot(Math.max(r.l - x, 0, x - r.r), Math.max(r.t - y, 0, y - r.b));
            light = Math.min(light, .33 + (along < bright ? Math.max(0, Math.min(from(face), from(words)) - 2) * .022 : 0));
          }
        } else if (y >= sea && dx > 0) { // broken reflection on the water
          const row = (y - sea) / (H - sea);
          if (row < .5 && rnd(y * 31 + Math.floor((x + t0 / 260) / 5)) > .45 + row) light = .55 * (1 - row * 2) * (1 - dx / W) * p;
        }
        const glow = Math.hypot(dx, dy) / (glassW * 2.3);
        if (glow < 1) light = Math.max(light, (1 - glow) * .75 * p);
        const v = Math.floor(light * 3 + BAYER[(y & 3) * 4 + (x & 3)] * .999);
        if (light > 0 && v > 0 && !(y > deck && Math.abs(dx) < bottom + 3) && !inDome(dx, y)) put((y * W + x) * 4, [C.lit1, C.lit2, C.lit3][Math.min(v, 3) - 1]);
      }
      // the lamp itself, drawn over its own glow
      box(lx - glassW, ly - glassH + 1, glassW * 2 + 1, glassH * 2, mix(C.glass, C.lit3, p));
      const lens = Math.round(glassW * .5);
      for (let y = -glassH + 2; y < glassH; y++) box(lx - lens, ly + y, lens * 2 + 1, 1, mix(C.glass, C.lamp, p));
      for (let x = -rail; x <= rail; x += 4) box(lx + x, deck - 5, 1, 5, C.iron);
      box(lx - rail, deck - 5, rail * 2 + 1, 1, C.iron);
      for (let i = 0; i < view.count; i++) { const x = bx + i * gap; box(x, sea - 2, 1, 2, C.lamp); dot(x - 1, sea - 2, C.lit2); dot(x + 1, sea - 2, C.lit2); }
    }
    for (const x of [-glassW, -Math.round(glassW * .4), Math.round(glassW * .4), glassW]) box(lx + x, roof + 1, 1, glassH * 2, mix(C.iron, C.night, k));
    ctx.putImageData(img, 0, 0);
  }

  const settled = () => { if (sweepAt) return false; const g = LOOK[view.mode]; return Object.keys(g).every(k => Math.abs(g[k] - now[k]) < .004); };
  function loop(t) {
    const done = settled();
    if (!visible || calm.matches || (done && view.mode !== 'running')) { looping = false; return; }
    const dt = t - last;
    if (dt > (done ? 110 : 30)) {
      const g = LOOK[view.mode], pull = 1 - Math.exp(-Math.min(dt, 100) / 260);
      const u = sweepAt && (t - sweepAt) / 5200; // a finished session: once across the sky and back, then out
      if (u >= 1) sweepAt = 0;
      if (sweepAt) now = { power: Math.min(1, (1 - u) * 5), dark: 0, swing: 1.7 * (1 - Math.cos(2 * Math.PI * Math.max(0, u))) };
      else for (const k in g) now[k] = done ? g[k] : now[k] + (g[k] - now[k]) * pull;
      t0 = t; last = t; draw();
      if (settled()) { now = { ...g }; draw(); }
    }
    requestAnimationFrame(loop);
  }
  function wake() {
    if (calm.matches) { now = { ...LOOK[view.mode] }; if (img) draw(); return; }
    if (!looping) { looping = true; last = performance.now(); requestAnimationFrame(loop); }
  }
  new ResizeObserver(size).observe(canvas);
  new ResizeObserver(() => img && draw()).observe(text);
  document.fonts?.ready.then(() => img && draw());
  new IntersectionObserver(([e]) => { visible = e.isIntersecting; if (visible) wake(); }).observe(canvas);
  let first = true;
  const show = next => {
    if (!first && JSON.stringify(next) === JSON.stringify(view)) return;
    if (first) now = { ...LOOK[next.mode] }; // opening the page mid-session shows it as it is
    first = false;
    view = next;
    if (view.mode !== 'idle') sweepAt = 0;
    if (img) draw();
    wake();
  };
  show.sweep = () => { if (!calm.matches && view.mode === 'idle') { sweepAt = performance.now(); wake(); } };
  return show;
}
