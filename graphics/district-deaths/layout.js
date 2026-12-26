// Where everything stands: the city, or the two years against each other. Sizes in px, the city in shares of its own width.
import { tall, districts } from "./data.js";

/** Names stand outside the city, on open ground, tied to their district by a line: [across, down, which side of the text is at that point]. "in" stands on the district itself. */
export const SPOTS = {
  "lower-northwest": [.115, .165, "e"], "upper-northwest": [.215, .15, "m"], "upper-north": [.375, .15, "m"], "lower-northeast": [.5, .253, "m"], "central-northeast": [.555, .128, "m"], "upper-far-northeast": [.655, .008, "e"], "lower-far-northeast": [1.012, .295, "s"], "north-delaware": [.905, .485, "s"],
  "river-wards": [.655, .675, "s"], "lower-north": [0, 0, "in"], north: [0, 0, "in"], central: [.52, .775, "s"], south: [.5, .87, "s"], "lower-south": [.475, .965, "s"], "west-park": [.045, .505, "m"], west: [.05, .745, "e"], "university-southwest": [.06, .845, "e"], "lower-southwest": [.03, .965, "e"],
};
/** On a phone the city is too small to hold a name: each of the two chosen is named on the nearest open ground outside it, clear of the other. */
let ground = null;
const outsideCity = (map, W, m) => {
  const k = `${map.x}|${map.y}|${map.w}`; if (ground?.k === k) return ground;
  const step = 6, cols = Math.ceil(W / step), top = map.y - 26, rowsN = Math.ceil((map.w * tall + 40) / step), land = new Uint8Array(cols * rowsN), rings = districts.map((d) => d.ring.map(([a, b]) => [map.x + a * map.w, map.y + b * map.w]));
  for (let j = 0; j < rowsN; j++) for (let i = 0; i < cols; i++) { const x = i * step, y = top + j * step; land[j * cols + i] = rings.some((r) => { let on = false; for (let a = 0, b = r.length - 1; a < r.length; b = a++) if ((r[a][1] > y) !== (r[b][1] > y) && x < (r[b][0] - r[a][0]) * (y - r[a][1]) / (r[b][1] - r[a][1]) + r[a][0]) on = !on; return on; }) ? 1 : 0; }
  return (ground = { k, step, cols, rowsN, top, land });
};
export function openSpots(map, W, m, d, wide, high, taken) {
  const g = outsideCity(map, W, m), cx = map.x + d.x * map.w, cy = map.y + d.y * map.w, cells = new Map();
  for (let y = g.top; y + high <= g.top + (g.rowsN - 1) * g.step; y += g.step) for (let x = m; x + wide <= W - m; x += 4) {
    const dx = Math.max(x - cx, 0, cx - x - wide), dy = Math.max(y - cy, 0, cy - y - high), far = Math.hypot(dx, dy) + (dx < 1 ? 0 : 4); if (taken.some((t) => x - 8 < t[2] && x + wide + 8 > t[0] && y - 6 < t[3] && y + high + 6 > t[1])) continue;
    let on = false; for (let j = Math.floor((y - 4 - g.top) / g.step); !on && j <= Math.ceil((y + high + 4 - g.top) / g.step); j++) for (let i = Math.floor((x - 5) / g.step); i <= Math.ceil((x + wide + 5) / g.step); i++) if (j >= 0 && j < g.rowsN && g.land[j * g.cols + i]) { on = true; break; }
    if (on) continue; const k = `${Math.round(x / 26)}|${Math.round(y / 20)}`, was = cells.get(k); if (!was || far < was.far) cells.set(k, { x, y, far });
  }
  return [...cells.values()].sort((a, b) => a.far - b.far).slice(0, 70).map(({ x, y, far }) => { const side = x > cx ? "s" : x + wide < cx ? "e" : "m"; return { far, box: [x, y, x + wide, y + high], at: [side === "s" ? x : side === "e" ? x + wide : x + wide / 2, y + high / 2, side] }; });
}
/** The line from a name to its district. */
export function tie([x, y, side], f, tall, p, map, d, reach) {
  const above = side === "m" && map.y + d.y * map.w > y, sx = side === "m" ? x : side === "e" ? x + 6 : x - 6, sy = side === "m" ? (above ? y + tall / 2 + 3 : y - tall / 2 - 3) : y - tall / 2 + f.big * .55; return [[sx, sy], reach(p, d, sx, sy)];
}
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
/** W, H of the page; head: bottom of the title; pair: size of the figures; key, views: their sizes. */
export function layout({ W, H, city, head, pair, key, views, away = { w: 0, h: 0 }, years, spare }) {
  const phone = W < 700, wide = W >= 1100, m = phone ? 20 : clamp(W * .078, 36, 112), L = { W, phone, wide, m, city };
  if (phone) {
    const w = W - 2 * m; L.pair = { x: m, y: head + 14, w }; const top = head + 14 + pair.h + 20;
    if (city) { const c = Math.min(w - 62, 420); L.views = { x: m, y: top - 4 }; L.map = { x: W - m - c, y: top + 76, w: c }; L.next = top + 76 + c * tall + 26; }
    else { L.views = { x: m, y: top - 4 }; const s = w - 34; L.plot = { x: m + 34, y: top + 86, s }; L.next = top + 86 + s + 52 + spare(w); }
    L.key = { x: m, y: L.next, w }; L.away = { x: m, y: L.next + key.h + 24, w }; const u = L.away.y + (away.h ? away.h + 28 : 0); L.years = { x: m, y: u, w, h: 176 }; L.H = u + 176 + 76; return L;
  }
  if (!wide && away.h) { key = { ...key, own: key.h, h: key.h + 18 + away.h }; }
  const left = wide ? 236 : 212; L.H = wide ? Math.max(H, 640) : Math.max(H, head + 24 + views.h + pair.h + 18 + key.h + 54); L.pair = { x: m, y: head + (wide ? 26 : 22 + views.h), w: wide ? left + 4 : left - 14 }; const under = L.pair.y + pair.h + (wide ? 18 : 20), column = under + key.h + 16 + views.h + 48, beside = wide && W >= 1300 && column > L.H; if (wide && !beside) L.H = Math.max(L.H, column);
  const right = W - m, side = wide ? 224 : 0, px = m + left + (wide ? 48 : 40), most = right - side - (wide ? 28 : 12) - px, above = head + (wide ? 46 : 44), foot = 50 + spare(most) + (wide ? 0 : 186);
  if (!city) L.H = Math.max(L.H, above + Math.min(most, 380) + foot + 62); // two years are not told apart on a small square
  const low = L.H - 62;
  // in a short window the two pictures stay in sight, right under the figures
  L.views = { x: m, y: wide ? Math.max(L.pair.y + pair.h + 24, beside ? 0 : city && wide ? under + key.h + 16 : 0, Math.min(low - views.h + 14, beside || !city ? H - views.h - 18 : Infinity)) : head + 8 };
  if (city) {
    const w = Math.min(wide ? (low - 110) / tall : Infinity, right - m - left - (wide ? 88 : 104)), room = right - 66 - (m + left) - w, x = m + left + (wide ? Math.max(22, room * .42) : 62), h = wide ? 210 : 176;
    // beside a list the city stands right under the title, clear of its names, and the years go beneath it where there is no room at its side
    const high = head + 34 - w * .15, below = !wide && right - Math.max(x + w * .5 + 110, x + w * .655 + 108) < 190; if (!wide) L.H = Math.max(L.H, high + w * tall + (below ? h + 36 : 0) + 62);
    const foot = L.H - 62; L.map = { x, y: wide ? Math.max(72, foot - 18 - w * tall) : high, w };
    const beneath = wide && foot - h - 14 > L.map.y + w * .675 + 34, cx = below ? x + 24 : Math.max(x + w * .5 + 110, beneath ? 0 : x + w * .655 + 108, right - 430); /* clear of the name of River Wards */ L.years = { x: cx, y: below ? Math.min(foot - h - 14, high + w * tall + 56) : foot - h - 14, w: right - cx, h };
    L.key = beside ? { x: right - key.w, y: 28, w: key.w } : { x: m, y: wide ? Math.max(under, L.views.y - 28 - key.h) : under - 6, w: key.w };
  } else {
    const s = Math.min(most, low - above - foot), x = px + (most - s) * .5; L.plot = { x, y: above, s };
    L.years = wide ? { x: right - side, y: low - 210, w: side, h: 196 } : { x: x - 40, y: low - 176, w: right - x + 40, h: 170 }; L.key = wide ? { x: right - key.w, y: 62, w: key.w } : { x: m, y: under - 6, w: key.w };
  }
  // what is in no district stands in the open beside the map, over the years; in a narrow window, under the key
  L.away = wide ? { x: L.years.x + L.years.w - away.w, y: L.years.y - away.h - 34, w: away.w } : { x: m, y: L.key.y + (key.own ?? key.h) + 18, w: away.w };
  return L;
}
