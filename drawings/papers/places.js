// Where each institution stands: a diagram, not a map. New Jersey is on the right, the western suburbs on the left and
// Center City between; the rest is placed so that the heavy ropes run clear. [x, y]. Wide is drawn on 1440 by 900, tall on 390 by 640.
export const WIDE = {
  size: [1440, 900],
  at: {
    upenn: [700, 520], chop: [212, 590], "philadelphia-va-medical-center": [452, 775], "penn-medicine": [385, 345],
    drexel: [800, 262], "temple-university": [1010, 178], "temple-health": [1150, 330], "thomas-jefferson-university": [1016, 584],
    "jefferson-health": [945, 408], "wills-eye-hospital": [772, 782], "cooper-health": [1282, 528], "rowan-university": [1010, 770], "princeton-university": [1262, 208],
    wistar: [556, 330], monell: [640, 690], "st-christophers-hospital": [520, 262], "saint-josephs-university": [356, 436], pcom: [262, 338], "main-line-health": [176, 352],
    "villanova-university": [196, 462], "bryn-mawr-college": [116, 412], "haverford-college": [112, 506], "west-chester-university": [118, 704], "swarthmore-college": [216, 742], nemours: [392, 842],
    "penn-state": [108, 306], "alexs-lemonade-stand": [452, 268], "trinity-health-mid-atlantic": [108, 604], "city-of-philadelphia": [856, 664], "college-of-physicians-of-philadelphia": [884, 716],
    "johnson-and-johnson": [908, 98], gsk: [1040, 74], merck: [1158, 158], "blumberg-institute": [905, 208], "bristol-myers-squibb": [1306, 96],
    rutgers: [1336, 160], "the-college-of-new-jersey": [1336, 286], "capital-health": [1250, 336], "deborah-heart-and-lung-center": [1336, 420], "virtua-health": [1334, 640], coriell: [1290, 738],
    "camden-cancer-research-center": [1150, 470], "inspira-health": [900, 836], "shriners-childrens-philadelphia": [314, 692], "vitara-biomedical": [1164, 806],
  },
};
export const TALL = {
  size: [390, 640],
  at: {
    upenn: [244, 312], chop: [50, 378], "philadelphia-va-medical-center": [122, 524], "penn-medicine": [70, 238],
    drexel: [168, 184], "temple-university": [262, 148], "temple-health": [336, 206], "thomas-jefferson-university": [326, 416],
    "jefferson-health": [348, 286], "wills-eye-hospital": [206, 436], "cooper-health": [342, 504], "rowan-university": [272, 584], "princeton-university": [344, 116],
    wistar: [172, 246], monell: [122, 440], "st-christophers-hospital": [106, 146], "saint-josephs-university": [28, 306], pcom: [62, 162], "main-line-health": [24, 206],
    "villanova-university": [102, 300], "bryn-mawr-college": [20, 140], "haverford-college": [18, 256], "west-chester-university": [22, 478], "swarthmore-college": [58, 552], nemours: [18, 524],
    "penn-state": [44, 98], "alexs-lemonade-stand": [94, 104], "trinity-health-mid-atlantic": [18, 434], "city-of-philadelphia": [196, 500], "college-of-physicians-of-philadelphia": [226, 520],
    "johnson-and-johnson": [186, 64], gsk: [254, 44], merck: [306, 72], "blumberg-institute": [150, 110], "bristol-myers-squibb": [362, 46],
    rutgers: [374, 80], "the-college-of-new-jersey": [374, 160], "capital-health": [377, 230], "deborah-heart-and-lung-center": [374, 340], "virtua-health": [372, 548], coriell: [344, 594],
    "camden-cancer-research-center": [374, 480], "inspira-health": [184, 604], "shriners-childrens-philadelphia": [78, 470], "vitara-biomedical": [148, 574],
  },
};
const HEAVY = ["chop~upenn", "philadelphia-va-medical-center~upenn", "thomas-jefferson-university~upenn", "thomas-jefferson-university~wills-eye-hospital", "drexel~upenn", "temple-university~upenn", "cooper-health~rowan-university", "chop~penn-medicine"].map((k) => k.split("~"));
const off = ([a, b], [c, d], x, y) => { const u = c - a, v = d - b, t = Math.max(0, Math.min(1, ((x - a) * u + (y - b) * v) / (u * u + v * v))); return Math.hypot(a + t * u - x, b + t * v - y); };
/** An institution that has no place yet stands where there is most room, clear of the heavy bands, and always the same for the same places. */
export function seat(plan, id) {
  if (plan.at[id]) return; const [w, h] = plan.size, taken = Object.values(plan.at), tall = w < h; let best = null, most = -1;
  for (let x = w * .06; x <= w * .94; x += w / 60) for (let y = tall ? 40 : 60; y <= h - 60; y += h / 60) { if (!tall && x < w * .55 && y < 280) continue; const d = Math.min(...taken.map(([a, b]) => Math.hypot(a - x, b - y)), ...HEAVY.map(([a, b]) => off(plan.at[a], plan.at[b], x, y))); if (d > most) { most = d; best = [Math.round(x), Math.round(y)]; } }
  plan.at[id] = best;
}
// Beside an open list the drawing is narrow: the two largest stand further apart, so that the subjects fit between them.
export const NARROW = { upenn: [768, 520], chop: [182, 590] };
