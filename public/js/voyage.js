// Goals page: three boats cross the water as you near your day, week and month targets.
import { BAYER, C, rnd } from './scene.js';
const INK = { h: [122, 90, 68], y: C.lit3, w: C.white, s: C.shade, n: [58, 110, 150], r: C.red, o: [178, 104, 58], k: C.rock2 };
const BOATS = {
  month: '.....h......h...... ...wwwww..wwwww.... ..wwwwww.wwwwww.... ..wwwwww.wwwwww..h. .....h......h...h.. ..wwwwww.wwwwww.h.. .wwwwwww.wwwwwwh... .wwwwwww.wwwwwwh... .....h......h.h.... ooooooooooooooooooo .okyokyokyokyokyoo. .ooooooooooooooooo. ..ooooooooooooooo..',
  week: '......h...... ......hw..... .....shw..... ....sshww.... ...ssshwww... ..sssshwwww.. .ssssshwwwww. ......h...... rrrrrrrrrrrrr .rrrrrrrrrrr. ..rrrrrrrrr..',
  day: '....h.... ....hy... ....hyy.. ....hyyy. ....h.... nnnnnnnnn .nnnnnnn.',
};
const LANES = { month: .5, week: .72, day: .93 };
const NAMES = { day: 'Today', week: 'This week', month: 'This month' };

export function createVoyage(canvas, labels) {
  const ctx = canvas.getContext('2d'), calm = matchMedia('(prefers-reduced-motion: reduce)');
  let W = 0, H = 0, px = 4, img, trips = { day: 0, week: 0, month: 0 }, t = 0, visible = false, timer;
  const tags = Object.fromEntries(Object.keys(LANES).map(k => { const el = document.createElement('span'); el.textContent = NAMES[k]; labels.append(el); return [k, el]; }));

  const dot = (x, y, c) => {
    x = Math.round(x); y = Math.round(y);
    if (x < 0 || y < 0 || x >= W || y >= H) return;
    const i = (y * W + x) * 4; img.data[i] = c[0]; img.data[i + 1] = c[1]; img.data[i + 2] = c[2];
  };
  const box = (x, y, w, h, c) => { for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) dot(x + i, y + j, c); };

  function draw() {
    const r = canvas.getBoundingClientRect();
    if (!r.width) return;
    px = innerWidth <= 820 ? 3 : 4;
    const w = Math.ceil(r.width / px), h = Math.ceil(r.height / px);
    if (w !== W || h !== H) { W = canvas.width = w; H = canvas.height = h; img = ctx.createImageData(W, H); for (let i = 3; i < img.data.length; i += 4) img.data[i] = 255; }
    const sea = Math.round(H * .3), lx = Math.round(W * .91), ly = Math.round(H * .17), foot = Math.round(H * .66), lit = trips.day >= 1;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const b = BAYER[(y & 3) * 4 + (x & 3)];
      let c;
      if (y < sea) c = y / sea * 1.6 + b * .8 > 1.4 ? C.sky2 : y / sea * 1.6 + b * .8 > .7 ? C.sky1 : C.sky0;
      else {
        const v = (y - sea) / (H - sea) * 2.3 + b * .9; c = v > 1.9 ? C.sea2 : v > .8 ? C.sea1 : C.sea0;
        if (rnd(y * 17 + Math.floor((x + t * (1 + (y % 3))) / 6)) > .955) c = C.sky2; // small waves
      }
      if (lit) {
        const d = lx - x, off = Math.abs(y - ly), glow = 1 - Math.hypot(d, y - ly) / 13;
        let light = d > 0 && y < sea ? (1 - off / (3 + d * .07)) * (1 - d / W) * 1.1 : 0;
        light = Math.max(light, glow * .9);
        const v = Math.floor(light * 3 + b * .99);
        if (light > 0 && v > 0) c = [C.lit1, C.lit2, C.lit3][Math.min(v, 3) - 1];
      }
      const i = (y * W + x) * 4; img.data[i] = c[0]; img.data[i + 1] = c[1]; img.data[i + 2] = c[2];
    }
    for (let i = 0; i < 26; i++) if (!lit || i % 2) dot(rnd(i + 3) * W * .85, rnd(i + 60) * sea * .8, i % 3 ? C.sky2 : C.star);

    // rock and lighthouse
    const rw = Math.max(13, Math.round(W * .06));
    for (let x = -rw; x <= rw; x++) { const k = 1 - Math.abs(x / rw) ** 2.2, top = Math.round(foot - k * 5 - rnd(Math.floor((x + 40) / 3)) * 2 * k); for (let y = top; y < foot + 4 * k + 1; y++) dot(lx + x, y, y === top ? C.rock3 : C.rock); }
    const deck = ly + 4, base = foot - 4;
    for (let y = deck; y < base; y++) {
      const f = (y - deck) / (base - deck), half = 3 + Math.round(f * 3), white = Math.floor(f * 5) % 2;
      for (let x = -half; x <= half; x++) dot(lx + x, y, white ? (x > half - 2 ? C.shade : C.white) : (x > half - 2 ? C.redd : C.red));
    }
    box(lx - 1, base - 4, 3, 4, C.rock);
    box(lx - 5, deck - 1, 11, 1, C.shade); box(lx - 2, ly - 2, 5, 5, lit ? C.lamp : C.glass);
    box(lx - 3, ly - 2, 1, 5, C.iron); box(lx + 3, ly - 2, 1, 5, C.iron);
    box(lx - 3, ly - 3, 7, 1, C.redd); box(lx - 2, ly - 4, 5, 1, C.red); box(lx - 1, ly - 5, 3, 1, C.red); dot(lx, ly - 6, C.shade);

    // routes and boats
    for (const k of Object.keys(LANES)) {
      const art = BOATS[k].split(' '), bw = art[0].length, y = Math.round(H * LANES[k]) - 3, from = Math.round(W * .04), to = lx - rw - bw - 2;
      const x = Math.round(from + (to - from) * Math.min(1, trips[k])), bob = calm.matches ? 0 : Math.round(Math.sin(t / 5 + bw) * .7);
      for (let i = x + bw + 3; i < to + bw; i += 6) dot(i, y, C.off); // still to go
      for (let i = from; i < x - 1; i++) if ((i + (y & 1)) % 3) dot(i, y + (i % 4 ? 0 : 1), C.lit2); // wake
      art.forEach((row, j) => [...row].forEach((c, i) => INK[c] && dot(x + i, y - art.length + 2 + j + bob, INK[c])));
      const left = x + bw / 2 > W * .5; // name sits on the open side
      tags[k].style.cssText = `top:${(y - 7) * px}px;${left ? `right:${r.width - (x - 3) * px}px` : `left:${(x + bw + 3) * px}px`}`;
    }
    ctx.putImageData(img, 0, 0);
  }
  new ResizeObserver(draw).observe(canvas);
  new IntersectionObserver(([e]) => {
    visible = e.isIntersecting; clearInterval(timer);
    if (visible) { draw(); if (!calm.matches) timer = setInterval(() => { t++; draw(); }, 220); }
  }).observe(canvas);
  return next => { if (JSON.stringify(next) !== JSON.stringify(trips)) { trips = next; if (visible) draw(); } };
}
