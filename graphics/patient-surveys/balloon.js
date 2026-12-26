/* A speech balloon. Its tail ends at the figure, and the figure is written in it. */
/** Path for a balloon whose tail ends at (tx, ty) and whose body is a circle of radius r at (x, y). */
export function balloon(tx, ty, x, y, r) {
  const dx = tx - x, dy = ty - y, d = Math.hypot(dx, dy), R = (n) => Math.round(n * 100) / 100;
  if (d <= r + .3) return `M${R(x - r)},${R(y)}a${R(r)},${R(r)} 0 1 1 ${R(2 * r)},0a${R(r)},${R(r)} 0 1 1 ${R(-2 * r)},0Z`;
  const at = Math.atan2(dy, dx), side = dx <= 0 ? 1 : -1, near = .16, far = .82, a = at - side * far, b = at + side * near, p = (t, k = r) => [R(x + k * Math.cos(t)), R(y + k * Math.sin(t))];
  // The two sides of the tail bend the same way, as a drawn one does.
  const [ax, ay] = p(a), [bx, by] = p(b), bend = p(at - side * .3, r + (d - r) * .34), bend2 = p(at + side * .06, r + (d - r) * .4), from = side > 0 ? 0 : 1;
  return `M${R(tx)},${R(ty)}Q${bend[0]},${bend[1]} ${ax},${ay}A${R(r)},${R(r)} 0 1 ${from} ${bx},${by}Q${bend2[0]},${bend2[1]} ${R(tx)},${R(ty)}Z`;
}
