/* Where everything stands. The quilt is a square on its corner, so the page is laid out in the four corners it leaves free. */
export const modeOf = (W) => (W < 860 ? "phone" : W < 1100 ? "middle" : "wide");
export function layout(W, high, n, view, tellHigh, topHigh = 66) {
  const cells = 2 * n, plane = view === "districts", mode = modeOf(W);
  if (mode === "phone") {
    const m = 20, h = Math.min(20, (W - 2 * m) / cells), band = 60, ty = 12 + topHigh + 10, top = ty + tellHigh + 18, cx = W / 2, cy = top + n * h + band / 2, side = Math.min(W - 2 * m, 560);
    const foot = plane ? top + side + 42 + band : cy + n * h + band / 2;
    return { mode, W, m, h, band, cx, cy, plane: { x: (W - side) / 2, y: top + 24, w: side, h: side }, bandY: plane ? top + side + 42 + band / 2 : cy, tell: { x: m, y: ty, w: Math.min(W - 2 * m, 440) }, key: { x: m, y: foot + 22, w: W - 2 * m }, all: { x: m, w: W - 2 * m, sh: Math.max(104, Math.min(150, W / 6)) }, H: null };
  }
  if (mode === "middle") {
    const m = 28, H = Math.max(high, 650), aw = Math.min(320, Math.max(282, W * .3)), ax = W - m - aw, room = ax - 22 - m, band = 60, top = 92, ay = 14 + tellHigh + 18;
    const h = Math.min(room / cells, (H - top - band - 10) / cells), cx = ax - 22 - n * h, cy = top + n * h + band / 2;
    return { mode, W, H, m, h, band, cx, cy, bandY: plane ? H - 18 - band / 2 : cy, plane: { x: m, y: 14 + tellHigh + 24, w: room - 10, h: H - 14 - tellHigh - 24 - band - 112 }, tell: { x: W - m, y: 14, right: true }, key: plane ? { x: m, y: null, bottom: H - band - 26, w: 370 } : { x: m, y: null, bottom: H - 12, w: 176 }, views: { x: ax - 22, bottom: plane ? H - band - 26 : H - 12, right: true }, all: { x: ax, y: ay, w: aw, H: H - ay - 68 } };
  }
  const m = W >= 1400 ? 96 : 56, H = Math.max(high, 640), aw = Math.min(412, W * .29), ax = W - m - aw, band = 62, gap = W >= 1400 ? 48 : 30, y = H > 760 ? 46 : 22;
  /* the sloping sides stay clear of the longest name under the title and of the table, whichever district is chosen */
  const name = { right: m + 420, bottom: H > 760 ? 118 : 98 }, table = { right: m + 276, top: H - 26 - tellHigh }, over = (ax - gap - name.right - name.bottom + H / 2 - band / 2 - 10) / cells, under = (ax - gap - table.right + table.top - H / 2 - band / 2 - 10) / cells;
  const h = Math.min(24.5, (H - band - 18) / cells, (ax - gap - m - 86) / cells, over, under), cx = ax - gap - n * h, cy = H / 2, left = m + 292;
  return { mode, W, H, m, h, band, cx, cy, bandY: plane ? H - 28 - band / 2 : cy, plane: { x: left, y: H > 760 ? 150 : 128, w: ax - 34 - left, h: H - (H > 760 ? 150 : 128) - band - 54 }, tell: { x: m, bottom: plane ? H - band - 58 : H - 24, w: 268 }, key: plane ? { x: m, y: H > 760 ? 190 : 122, w: 280 } : { x: null, right: ax - 26, bottom: H - 18, w: 188 }, views: { x: ax - 34, y, right: true }, all: { x: ax, y, w: aw, H: H - y - 58 } };
}
