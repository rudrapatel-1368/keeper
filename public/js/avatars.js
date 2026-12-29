// Little harbour characters, drawn pixel by pixel: one letter is one colour.
const INK = { k: '#0b1626', n: '#24507c', y: '#f5e4a0', p: '#e3a98a', o: '#e5843a', w: '#eef2f2', s: '#a3b3bf', r: '#d5513c', d: '#8f332d', t: '#4fae9e', b: '#9fd0e6', u: '#4b86b8', h: '#6b4a3a' };
const ART = {
  keeper: ['Old keeper', '#d9c98a', '............ ...nnnnnn... ..nnnnnnnn.. ..nnnyynnn.. .kkkkkkkkkk. ..pppppppp.. ..pkppppkp.. ..pppoopppp. ..wwppppww.. ..wwwkkwww.. ...wwwwww... ....wwww....'],
  gull: ['Gull', '#2f6f8f', '............ ...wwww..... ..wwwwww.... ..wkwwww.... ooowwwww.... .oowwwwww... ...wwwwwwss. ...wwwwsssss ...wwwssssk. ....wwwww... .....o.o.... ....oo.oo...'],
  crab: ['Crab', '#e8cf86', '............ rr........rr r.rr....rr.r rrr.w..w.rrr .r..k..k..r. .rrrrrrrrrr. ..rrrrrrrr.. .rrdrrrrdrr. r.rrddddrr.r ..rrrrrrrr.. .r.r....r.r. r..r....r..r'],
  octopus: ['Octopus', '#24344f', '............ ...tttttt... ..tttttttt.. ..tttttttt.. ..twkttwkt.. ..twkttwkt.. ..tttttttt.. ...tttttt... .tttttttttt. .t.tt..tt.t. tt.t....t.tt ...tt..tt...'],
  whale: ['Whale', '#17304b', '....b.b..... ...b.b.b.... .....b...... ............ ..uuuuu...uu .uuuuuuu..uu uuuuuuuuu.u. ukuuuuuuuuu. uuuuuuuuuuu. wwwwwuuuuu.. .wwwwwwww... ............'],
  boat: ['Sailboat', '#c96a4a', '.....h...... .....hw..... .....hww.... ....yhwww... ...yyhwwww.. ..yyyhwwwww. .yyyyhwwwwww .....h...... .nnnnnnnnnn. ..nnnnnnnn.. bb.bbbb.bbb. .bbb.bbb.bbb'],
};
export const AVATARS = Object.keys(ART);
export const avatarName = id => (ART[id] || ART.keeper)[0];
export function avatar(id, size) {
  const [, ground, art] = ART[id] || ART.keeper, NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  for (const [k, v] of Object.entries({ viewBox: '-1 -1 14 14', width: size, height: size, 'shape-rendering': 'crispEdges', 'aria-hidden': 'true', class: 'avatar' })) svg.setAttribute(k, v);
  const px = (x, y, w, h, fill) => { const r = document.createElementNS(NS, 'rect'); for (const [k, v] of Object.entries({ x, y, width: w, height: h, fill })) r.setAttribute(k, v); svg.append(r); };
  px(-1, -1, 14, 14, ground);
  art.split(' ').forEach((row, y) => [...row].forEach((c, x) => INK[c] && px(x, y, 1, 1, INK[c])));
  return svg;
}
