import { countyGeometry, countyViewBox } from "./public-directory-counties";
import { counties } from "./public-directory-data";

type Point = [number, number];

/** Douglas–Peucker: drops the points that sit within `tolerance` of the line through their neighbours. */
function simplify(points: Point[], tolerance: number): Point[] {
  if (points.length < 3) return points;
  const [ax, ay] = points[0];
  const [bx, by] = points.at(-1)!;
  const length = Math.hypot(bx - ax, by - ay) || 1;
  let far = 0;
  let index = 0;
  for (let i = 1; i < points.length - 1; i++) {
    const [x, y] = points[i];
    const distance = Math.abs((bx - ax) * (ay - y) - (ax - x) * (by - ay)) / length;
    if (distance > far) (far = distance), (index = i);
  }
  if (far <= tolerance) return [points[0], points.at(-1)!];
  return [...simplify(points.slice(0, index + 1), tolerance).slice(0, -1), ...simplify(points.slice(index), tolerance)];
}

/** A county's outline with a handful of points: enough to recognise at the size of a letter. */
function outline(path: string) {
  const ring = path.split("Z")[0];
  const points = [...ring.matchAll(/(-?[\d.]+),(-?[\d.]+)/g)].map((m): Point => [Number(m[1]), Number(m[2])]);
  // A closed ring starts and ends at one point, so it is simplified as two halves.
  const middle = points.length >> 1;
  const kept = [...simplify(points.slice(0, middle + 1), 5).slice(0, -1), ...simplify(points.slice(middle), 5)];
  return "M" + kept.map(([x, y]) => `${Math.round(x)},${Math.round(y)}`).join("L") + "Z";
}

const slug = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, "-");
const bySlug = new Map<string, (typeof counties)[number]>(counties.map((county) => [slug(county.name), county]));

/**
 * The nine county outlines, drawn once per page. Each listing's glyph points back at them, so a
 * page of listings carries the shapes once however many rows show them.
 */
export const countyGlyphShapes = `<svg class="county-glyph-shapes" width="0" height="0" aria-hidden="true" focusable="false"><defs><g id="cg">${counties
  .map((county) => `<path id="cg-${county.fips}" d="${outline(countyGeometry[county.fips].path)}"/>`)
  .join("")}</g></defs></svg>`;

/**
 * A small map of the region with the counties a listing names filled in. It says at a glance
 * where the work is, and whether it spans counties. Nothing is drawn for a listing with no county.
 */
export function countyGlyph(names: string[]) {
  const found = [...new Set(names.map((name) => bySlug.get(slug(name))).filter((county) => !!county))];
  if (!found.length) return "";
  const label =
    found.length === counties.length
      ? "All nine counties"
      : found.map((county) => county.name).join(", ") + (found.length === 1 ? " County" : " counties");
  return `<svg class="county-glyph" viewBox="${countyViewBox}" role="img" aria-label="${label}"><title>${label}</title><use href="#cg"/>${found
    .map((county) => `<use class="on" href="#cg-${county.fips}"/>`)
    .join("")}</svg>`;
}
