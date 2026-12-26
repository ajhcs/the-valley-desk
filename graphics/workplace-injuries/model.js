// The yearly injury reports, joined into hospitals. A filing number changes with the account that files, so reports are joined by street address.
import { show, short, plain } from "../shared/names.js";

export const YEARS = Array.from({ length: 10 }, (_, i) => 2016 + i), FULL = 200000; // the hours 100 full-time people work in a year
export const TYPES = { general: "general hospitals", mental: "psychiatric hospitals", special: "specialty hospitals" };
/** names-system id | kind | postcode, house number and, where two hospitals share a door, a word of the name as filed */
const SITES = `jefferson-cherry-hill|general|08002 2201
jefferson-washington-township-hospital|general|08012 435
virtua-voorhees|general|08043 100
virtua-willingboro|general|08046 218 lou,08046 218 vir,08046 218 bur
virtua-marlton|general|08053 rt
virtua-mount-holly|general|08060 175
jefferson-stratford|general|08084 18
cooper-hospital|general|08103 1
virtua-lourdes|general|08103 1600,08080 1600
capital-health-hopewell|general|08534 1,08534 one
capital-health-regional|general|08638 750
rwj-hamilton|general|08691 1
st-francis-trenton|general|08629 601
doylestown-hospital|general|18901 595 doy
st-lukes-quakertown|general|18951 1021
st-lukes-grand-view|general|18960 700
jefferson-abington|general|18976 1200,19001 1200
lower-bucks|general|19007 501
bryn-mawr-hospital|general|19010 130
crozer-chester|general|19013 one
mercy-fitzgerald|general|19023 1500,019E7 1500
delaware-county-memorial|general|19026 501
moss-magee-elkins-park|general|19027 60
holy-redeemer|general|19046 1648
st-mary|general|19047 1201
jefferson-bucks|general|19047 280 ari,19047 380 ari
riddle-hospital|general|19063 1068
springfield-hospital|general|19064 190
lankenau|general|19096 100
hahnemann|general|19102 230
chop|general|19104 3401
chop+King of Prussia|general|19406 550
hospital-of-the-university-of-pennsylvania|general|19104 34th,19104 3400
penn-presbyterian|general|19104 39th,19104 51
thomas-jefferson-university-hospital|general|19107 111
pennsylvania-hospital|general|19107 800
temple-jeanes|general|19111 7600
jefferson-torresdale|general|19114 10800,19114 knights
temple-chestnut-hill|general|19118 8835
jefferson-frankford|general|19124 4900 ari,19124 frankford ari
roxborough|general|19128 5800
st-christophers-hospital|general|19134 160,19134 3601
temple-university-hospital|general|19140 3401
shriners-childrens-philadelphia|general|19140 3551
jefferson-einstein-philadelphia|general|19141 5501
hup-cedar|general|19143 501
jefferson-methodist|general|19148 2301
nazareth|general|19152 2601
paoli-hospital|general|19301 255
brandywine|general|19320 201
chester-county-hospital|general|19380 701
jennersville|general|19390 1015 jen
suburban-community|general|19401 2701
jefferson-einstein-montgomery|general|19403 559
jefferson-lansdale|general|19446 100
phoenixville|general|19460 140
pottstown|general|19464 1600
rothman-hospital|general|19020 3300
physicians-care-surgical|general|19468 454
trenton-psychiatric|mental|08628 100
hampton|mental|08060 650
foundations|mental|18901 833
horsham-clinic|mental|19002 722
brooke-glen|mental|19034 7170
friends|mental|19124 4641
temple-episcopal|mental|19125 100
fairmount|mental|19126 561
belmont|mental|19131 4200
eagleville|mental|19403 100,19408 100
avenues-valley-forge|mental|19403 1033
st-john-vianney|mental|19335 151
haven-philadelphia|mental|19129 3300
deborah-heart-and-lung-center|special|08015 200
select-willingboro|special|08046 218 acu
kessler-marlton|special|08053 92 kes
weisman|special|08053 92 wei
lawrence-rehab|special|08648 2381
st-mary-rehab|special|19047 1208
moss-magee-center-city|special|19102 1513
fox-chase|special|19111 333
kindred-philadelphia|special|19111 6129
kindred-havertown|special|19083 2000
bryn-mawr-rehab|special|19355 414
ctca|special|19124 1331`.split("\n").map((l) => {
  const [id, kind, doors] = l.split("|"), [who, town] = id.split("+");
  return { id: town ? "chop-king-of-prussia" : who, who, kind, town, doors: doors.split(","), name: town ? `${show(who)}, ${town}` : plain(who), short: town ? `${short(who)} ${town}` : short(who), by: {} };
});
/** The data marks a report whose hours cannot carry a rate, and one that repeats another. Three named reports are read otherwise:
    Rothman 2025 passes the mark, though its hours and staff are a hundred times those of 2024. HUP 2024 fails it on its staff count alone: its hours agree with 2023, and a rate uses hours.
    Two establishment numbers at Pennsylvania Hospital's door are its newborn unit, not the hospital. */
export const ROTHMAN = "3019252", HUP = "2630805", UNIT = new Set([217915, 979533]);
const whole = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
export const rateOf = (n, hours) => (n * FULL) / hours;

/** Which report stands for a hospital and year, and whether its hours can carry a rate. Nothing is corrected. */
export function build(rows) {
  const sites = SITES.map((x) => ({ ...x, by: {} })), doors = new Map(sites.flatMap((x) => x.doors.map((d) => [d, x])));
  let elsewhere = 0;
  for (const r of rows) {
    const door = `${String(r.zip).padStart(5, "0").slice(0, 5)} ${r.street.toLowerCase().replace(/[^a-z0-9 ]/g, "").split(" ")[0]}`, x = doors.get(`${door} ${r.filed.toLowerCase().replace(/[^a-z]/g, "").slice(0, 3)}`) ?? doors.get(`${door} ${r.filed.toLowerCase().slice(0, 4)}`) ?? doors.get(door);
    if (!x || UNIT.has(r.est)) { elsewhere += 1; continue; }
    x.county ??= r.county;
    const all = (x.by[r.year] ??= { year: r.year, reports: [] }).reports;
    all.push({ ...r, cases: r.injuries + r.breathing + r.other });
  }
  const reports = [];
  for (const x of sites) {
    for (const y of Object.values(x.by)) { y.reports.sort((a, b) => b.counted - a.counted || b.hours - a.hours || Number(b.id) - Number(a.id)); Object.assign(y, y.reports[0], { also: y.reports.length - 1 }); }
    const own = Object.values(x.by);
    for (const r of own) {
      r.site = x; r.summary = r.id; r.id = r.key = `${x.id}.${r.year}`;
      r.doubt = r.summary === ROTHMAN ? `${Math.round(r.hours / x.by[2024].hours)} times its 2024 report’s` : r.usable || r.summary === HUP ? "" : `${whole.format(r.hours / r.staff)} for each of ${whole.format(r.staff)} staff`;
      reports.push(r);
    }
    // What a reader has to know about the hours behind a rate that is drawn: a jump, a copy, or a staff count that does not fit.
    let last = null;
    for (const y of YEARS) { const r = x.by[y]; if (!r || r.doubt) continue;
      if (last) { r.before = last; r.change = r.hours / last.hours - 1; r.jump = Math.abs(r.change) >= .2; r.same = r.hours === last.hours; } r.unfit = !r.usable; last = r; }
  }
  return { sites: sites.filter((x) => Object.keys(x.by).length), reports, elsewhere };
}
export const PARTS = ["injuries", "breathing", "other"];
/** Exact Poisson 95% limits for a count. */
export function limits(n) {
  const below = (k, m) => { let t = -m, sum = 0; for (let i = 0; i <= k; i++) { if (i) t += Math.log(m / i); sum += Math.exp(t); } return sum; };
  const solve = (f, a, b) => { for (let i = 0; i < 60; i++) { const m = (a + b) / 2; if (f(m)) a = m; else b = m; } return (a + b) / 2; };
  return [n ? solve((m) => 1 - below(n - 1, m) < .025, 1e-9, n) : 0, solve((m) => below(n, m) > .025, n || 1e-9, n + 6 * Math.sqrt(n + 1) + 6)];
}
