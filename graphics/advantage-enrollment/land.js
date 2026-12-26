// The two shores. Every county's area is its members, on the same scale as the companies' circles, with the river's real bend.
// s runs down the river, t runs across it from Pennsylvania to New Jersey. A wide page puts t left to right; a phone turns the whole map a quarter turn.
/** Counties in order down the river. The first of each shore faces upstream. */
export const SHORES = [{ code: "42", name: "5 PA counties", state: "Pennsylvania", counties: ["42017", "42091", "42101", "42029", "42045"] }, { code: "34", name: "4 NJ counties", state: "New Jersey", counties: ["34021", "34005", "34007", "34015"] }];

/** The state line from Trenton to Marcus Hook, smoothed over 1.5 km, as a part of its own length. */
const BEND = [-0.0118,-0.0069,0.0015,0.0147,0.0276,0.0327,0.0316,0.0276,0.0219,0.015,0.0085,0.0049,0.0052,0.008,0.0114,0.0138,0.0151,0.0152,0.0132,0.0082,0.0022,-0.0021,-0.0049,-0.0071,-0.0095,-0.013,-0.0168,-0.0179,-0.0177,-0.0173,-0.0167,-0.016,-0.0155,-0.0162,-0.018,-0.02,-0.0204,-0.0187,-0.0155,-0.0123,-0.0103,-0.0101,-0.0117,-0.0147,-0.0179,-0.0191,-0.0166,-0.0095,0.0022,0.0157,0.0277,0.0378,0.0458,0.0508,0.051,0.0453,0.0377,0.0335,0.032,0.0314,0.0305,0.0289,0.026,0.0217,0.0166,0.0107,0.0027,-0.0074,-0.0168,-0.0236,-0.0287,-0.0327,-0.0355,-0.0371,-0.0376,-0.0366,-0.0356,-0.0354,-0.0355,-0.0357,-0.0359];
const bend = (p) => { const i = Math.max(0, Math.min(1, p)) * (BEND.length - 1), a = Math.min(BEND.length - 2, Math.floor(i)); return BEND[a] + (BEND[a + 1] - BEND[a]) * (i - a); };
const STEPS = 240;

/** ribbon: New Jersey's far edge follows its shore, so its four counties keep even widths on a phone.
    unit: square pixels for one member. back: how deep Montgomery's land runs, when it needs room for its name. */
export function land({ S, T, unit, members, amp = .8, back = 0, ribbon = false }) {
  const sum = (fs) => fs.reduce((a, f) => a + members[f], 0), [deep, thin] = SHORES.map((x) => sum(x.counties) * unit / S), wide = T - deep - thin;
  const mean = Array.from({ length: STEPS }, (_, i) => bend((i + .5) / STEPS)).reduce((a, b) => a + b, 0) / STEPS, wave = (s) => (bend(s / S) - mean) * S * amp;
  const shore = [(s) => deep + wave(s), (s) => T - thin + wave(s)], edge = (s) => (ribbon ? T + wave(s) : T), depth = (side, s) => (side ? edge(s) - shore[1](s) : shore[0](s));
  const area = (side, a, b) => { let sum = 0; const d = (b - a) / 60; for (let i = 0; i < 60; i++) sum += depth(side, a + (i + .5) * d) * d; return sum; };
  /** How far down the river this many members reach. */
  const reach = (side, from, n) => { let lo = from, hi = S; for (let i = 0; i < 40; i++) { const m = (lo + hi) / 2; if (area(side, from, m) < n * unit) lo = m; else hi = m; } return (lo + hi) / 2; };
  const line = (g, a, b) => { const n = Math.max(2, Math.round((b - a) / 5)); return Array.from({ length: n + 1 }, (_, i) => { const v = a + (b - a) * i / n; return [v, g(v)]; }); };
  /** s0 to s1 along the river, t0 to t1 across it (a shore where t is null). points draws it; roomy is where a name fits best. */
  const blocks = {}, put = (f, side, s0, s1, o = {}) => { blocks[f] = { f, side, s0, s1, inner: false, roomy: [s0, s1], ...o }; };
  const [bucks, mont, phila, chester, dela] = SHORES[0].counties, s1 = reach(0, 0, members[bucks]), s2 = reach(0, s1, members[mont] + members[phila]);
  put(bucks, 0, 0, s1, { points: [[s1, 0], [0, 0], ...line(shore[0], 0, s1)], t: (s) => [0, shore[0](s)] });
  // Montgomery lies behind Philadelphia, and Chester behind Delaware County.
  const even = members[mont] * unit / (s2 - s1), d = Math.max(even, back), sm = Math.min(s2, s1 + members[mont] * unit / d);
  put(mont, 0, s1, sm, { inner: true, points: [[s1, 0], [sm, 0], [sm, d], [s1, d]], t: () => [0, d] });
  put(phila, 0, s1, s2, { points: [[s2, 0], ...(sm < s2 - 1 ? [[sm, 0]] : []), [sm, sm < s2 - 1 ? d : 0], [s1, d], ...line(shore[0], s1, s2)], t: (s) => [s < sm ? d : 0, shore[0](s)], roomy: sm < s2 - 40 ? [sm, s2] : [s1, s2] });
  if (sm >= s2 - 1) blocks[phila].points.splice(0, 2, [s2, d]);
  const e = members[chester] * unit / (S - s2);
  put(chester, 0, s2, S, { inner: true, points: [[s2, 0], [S, 0], [S, e], [s2, e]], t: () => [0, e] });
  put(dela, 0, s2, S, { points: [[S, e], [s2, e], ...line(shore[0], s2, S)], t: (s) => [e, shore[0](s)] });
  let s = 0; for (const f of SHORES[1].counties) { const end = f === SHORES[1].counties.at(-1) ? S : reach(1, s, members[f]); put(f, 1, s, end, { points: [...line(edge, s, end).reverse(), ...line(shore[1], s, end)], t: (v) => [shore[1](v), edge(v)] }); s = end; }
  return { S, T, deep, thin, wide, shore, blocks, line, unit, place: (v, q) => shore[0](v) + q * wide };
}

/** Which way the river runs for this much room: across a wide page, down a phone or a tall window. */
export const turned = (W, H) => W < 724 || (W < 1100 && H > W * 1.1);
/** The one scale land and circles share: the largest company is a set part of the river's length. top and foot are what the words above and the key below need. */
export function plan(W, H, members, largest, { top, foot }) {
  const phone = turned(W, H), small = W < 600, inset = phone ? 0 : Math.round(Math.max(36, W * .045));
  const S = phone ? W : H - top - foot, T = phone ? H - top - foot : W - 2 * inset, r = Math.min(S * (phone ? .178 : .19), T * .135), unit = Math.PI * r * r / largest;
  return { W, H, phone, small, inset, top, foot, unit, map: land({ S, T, unit, members, amp: phone ? .3 : .72, back: phone ? 0 : 92, ribbon: small }) };
}
