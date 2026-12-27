import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  figure, figureBand, quarterStrip, ratioLedger, ratioLegend, ratioReferences, ratioScale, ratioStrips,
  type RatioRow,
} from "../src/data/commons-charts";

const hex = /#[0-9a-f]{3,8}\b/i;
const count = (text: string, pattern: RegExp) => (text.match(pattern) ?? []).length;
const lefts = (text: string, className: string) =>
  [...text.matchAll(new RegExp(`class="${className}"[^>]*style="left:([\\d.]+)%`, "g"))].map((m) => Number(m[1]));

const keytruda: RatioRow = {
  label: "Keytruda", href: "?view=drug-prices&drug=J9271", rank: 1, code: "J9271",
  range: [0.87, 2.42], marks: [{ kind: "negotiated", value: 1.04 }, { kind: "cash", value: 1.6 }, { kind: "gross", value: 3.55 }],
  value: "1.04×", tip: "Keytruda J9271\nNegotiated: 1.04× (0.87–2.42×, 14 publishers)",
};
const vaccine: RatioRow = {
  label: "Flu vaccine", rank: 2, code: "90686", awp: true, marks: [{ kind: "negotiated", value: 1.2 }], value: "1.20×", tip: "Flu vaccine 90686\nNegotiated: 1.20×",
};
const skin: RatioRow = { label: "Skin substitute", rank: 3, code: "Q4186", marks: [], value: "", tip: "Skin substitute Q4186\nBilled per cm²" };

test("ratioScale places ratios on a log axis and clamps to the domain", () => {
  const x = ratioScale();
  assert.equal(x(0.25), 0);
  assert.equal(x(40), 100);
  // 1× sits at log(4)/log(160) of the default 0.25–40 domain.
  assert.equal(x(1), Math.round((Math.log(4) / Math.log(160)) * 10000) / 100);
  assert.ok(Math.abs(x(2) - x(1) - (x(1) - x(0.5))) < 0.02, "equal ratios are equal distances");
  assert.equal(x(0.01), 0);
  assert.equal(x(1000), 100);
  assert.equal(x(0), 0);
  assert.equal(x(-3), 0);
  assert.equal(x(Number.NaN), 0);
  assert.equal(x(Number.POSITIVE_INFINITY), 100);
  const narrow = ratioScale([0.5, 2]);
  assert.equal(narrow(1), 50);
  assert.equal(narrow(0.25), 0);
  assert.equal(narrow(4), 100);
  assert.equal(ratioScale([2, 1])(1), x(1), "an invalid domain falls back to 0.25–40");
});

test("ratioReferences are the three house rules", () => {
  assert.deepEqual(ratioReferences.map((r) => [r.ratio, r.key]), [[1, "limit"], [0.9434, "asp"], [0.7311, "340b"]]);
});

test("ratioLedger draws ruled rows with a tooltip per row, the reference positions and both tick rows", () => {
  const out = ratioLedger([{ rows: [keytruda, vaccine, skin] }], {
    name: "Top Part B drugs against Medicare's limit", valueHead: "Negotiated median", caption: "Each amount per HCPCS billing unit ÷ Medicare's Part B limit.",
    legend: ["negotiated", "cash", "gross"], rangeNote: "Negotiated range",
  });
  assert.match(out, /^<figure class="viz viz-ratio" style="--ref-limit:[\d.]+%;--ref-asp:[\d.]+%;--ref-340b:[\d.]+%" aria-label="Top Part B drugs against Medicare&#39;s limit">/);
  assert.doesNotMatch(out, hex);
  const x = ratioScale();
  assert.ok(out.includes(`--ref-limit:${x(1)}%`) && out.includes(`--ref-asp:${x(0.9434)}%`) && out.includes(`--ref-340b:${x(0.7311)}%`));
  // Order: legend, head, rows, repeated ticks, caption.
  const at = (s: string) => out.indexOf(s);
  assert.ok(at('class="viz-legend rl-legend"') < at('class="rl-head"') && at('class="rl-head"') < at('<ol class="rl">') && at('<ol class="rl">') < at("rl-foot") && at("rl-foot") < at("<figcaption>"));
  assert.equal(count(out, /<li[^>]* data-tip="/g), 3, "one data-tip per row");
  assert.match(out, /data-tip="Keytruda J9271\nNegotiated: 1\.04× \(0\.87–2\.42×, 14 publishers\)"/);
  // A linked row is focused through its link; an unlinked row takes focus itself.
  assert.match(out, /<li data-tip="Keytruda[^"]*"><span class="rl-name"><span class="rl-rank">1<\/span><a href="\?view=drug-prices&amp;drug=J9271">Keytruda<\/a>/);
  assert.match(out, /<li data-tip="Skin substitute[^"]*" tabindex="0">/);
  // Hide decorative marks from assistive technology while exposing the reason a price is missing.
  assert.equal(count(out, /class="rl-strip" aria-hidden="true"/g), 2);
  assert.equal(count(out, /<span class="rl-ticks">/g), 2, "ticks repeat under the last row");
  for (const tick of ["0.25×", "0.5×", "1×", "2×", "5×", "10×", "20×", "40×"]) assert.equal(count(out, new RegExp(`>${tick.replace(".", "\\.")}</i>`, "g")), 2, tick);
  assert.match(out, /<i class="is-start" style="left:0%">0\.25×<\/i>/);
  assert.match(out, /<i class="is-end" style="left:100%">40×<\/i>/);
  for (const name of ["Medicare limit", "ASP", "ASP −22.5%"]) assert.ok(out.includes(`>${name}</i>`), name);
  // Marks at their log positions, never summed: one per kind, range from min to max.
  assert.deepEqual(lefts(out, "rl-m rl-neg"), [x(1.04), x(1.2)]);
  assert.deepEqual(lefts(out, "rl-m rl-cash"), [x(1.6)]);
  assert.deepEqual(lefts(out, "rl-m rl-gross"), [x(3.55)]);
  assert.ok(out.includes(`<i class="rl-range" style="left:${x(0.87)}%;width:${Math.round((x(2.42) - x(0.87)) * 100) / 100}%"></i>`));
  assert.match(out, /<span class="rl-valuehead">Negotiated median<\/span>/);
  assert.match(out, /<span class="rl-axisname">Per billing unit ÷ Medicare limit<\/span>/);
});

test("ratioLedger keeps a row with no amount in band and prints a dash", () => {
  const out = ratioLedger([{ rows: [skin, { ...skin, label: "Other substitute", empty: "No line of this plan type", value: "—" }] }], { name: "n", valueHead: "v", caption: "" });
  assert.match(out, /<span class="rl-strip"><span class="rl-empty">No amount in band<\/span><\/span><span class="rl-value">—<\/span>/);
  assert.match(out, /<span class="rl-empty">No line of this plan type<\/span>/);
  assert.doesNotMatch(out, /rl-m /);
  assert.doesNotMatch(out, /<figcaption>/, "no empty caption");
  // Values that cannot be drawn (missing, zero, not finite) leave the row empty rather than at an edge.
  const broken = ratioLedger([{ rows: [{ ...skin, marks: [{ kind: "negotiated", value: 0 }, { kind: "cash", value: Number.NaN }], range: [0, 2] }] }], { name: "n", valueHead: "v", caption: "" });
  assert.match(broken, /No amount in band/);
  assert.doesNotMatch(broken, /rl-range/);
});

test("ratioLedger clamps marks to the domain and keeps one mark per kind", () => {
  const row: RatioRow = { label: "Outlier", marks: [{ kind: "negotiated", value: 0.05 }, { kind: "negotiated", value: 9 }, { kind: "gross", value: 400 }], range: [0.1, 90], value: "0.05×", tip: "Outlier" };
  const out = ratioLedger([{ rows: [row] }], { name: "n", valueHead: "v", caption: "" });
  assert.deepEqual(lefts(out, "rl-m rl-neg"), [0], "the first negotiated mark only, pinned at the low end");
  assert.deepEqual(lefts(out, "rl-m rl-gross"), [100]);
  assert.match(out, /<i class="rl-range" style="left:0%;width:100%"><\/i>/);
  // A reversed range is drawn from its smaller end; a cost range is grey.
  const reversed = ratioLedger([{ rows: [{ ...row, range: [2, 0.5], rangeKind: "cost", marks: [{ kind: "cost", value: 0.93 }] }] }], { name: "n", valueHead: "v", caption: "" });
  const x = ratioScale();
  assert.ok(reversed.includes(`<i class="rl-range is-cost" style="left:${x(0.5)}%`));
  assert.deepEqual(lefts(reversed, "rl-m rl-cost"), [x(0.93)]);
});

test("ratioLedger draws only the 1× rule on AWP rows and says why in the tooltip", () => {
  const out = ratioLedger([{ rows: [keytruda, vaccine] }], { name: "n", valueHead: "v", caption: "" });
  assert.equal(count(out, /<li class="is-awp"/g), 1);
  assert.match(out, /<li class="is-awp" data-tip="Flu vaccine 90686\nNegotiated: 1\.20×\nAWP-based limit\. ASP lines do not apply\." tabindex="0">/);
  assert.match(out, /<span class="rl-code"><b class="rl-awp">AWP<\/b> 90686<\/span>/);
  assert.match(out, /<li data-tip="Keytruda/, "a non-AWP row keeps all three rules");
  // The tooltip is not repeated when the view already explains the AWP limit.
  const told = ratioLedger([{ rows: [{ ...vaccine, tip: "Flu vaccine 90686\nLimit based on AWP" }] }], { name: "n", valueHead: "v", caption: "" });
  assert.equal(count(told, /AWP-based limit/g), 0);
  const css = readFileSync(new URL("../public/commons-pricing.css", import.meta.url), "utf8");
  assert.match(css, /\.viz-ratio \.rl > li\.is-awp \.rl-strip \{ background: linear-gradient\(var\(--text\), var\(--text\)\) var\(--ref-limit\) 0 \/ 1px 100% no-repeat; \}/);
});

test("ratioLedger groups, wide labels, sparse ticks, a narrow domain and the more-row footer", () => {
  const lines = (n: number, kind: "other" | "medicare") => Array.from({ length: n }, (_, i): RatioRow => ({ label: `Payer ${i}`, marks: [{ kind, value: 1 + i / 10 }], value: `${(1 + i / 10).toFixed(2)}×`, count: i + 1, tip: `Payer ${i}` }));
  const out = ratioLedger([{ label: "Commercial and other plans · 3", rows: lines(3, "other") }, { label: "Medicare plans · 2", rows: lines(2, "medicare") }], {
    name: "Keytruda at Doylestown Hospital: every payer line", valueHead: "Median · amounts", caption: "c", wideLabels: true,
    more: '<a href="?view=drug-prices">All 113 drugs</a> · 83 more rows',
  });
  assert.match(out, /^<figure class="viz viz-ratio is-wide-labels"/);
  assert.match(out, /<p class="rl-group">Commercial and other plans · 3<\/p><ol class="rl">/);
  assert.equal(count(out, /<ol class="rl">/g), 2);
  assert.equal(count(out, /rl-m rl-medicare/g), 2);
  assert.match(out, /<span class="rl-value">1\.00× <small>1<\/small><\/span>/);
  assert.doesNotMatch(out, />0\.25×</, "sparse ticks drop 0.25");
  assert.equal(count(out, />40×</g), 2);
  assert.match(out, /<\/div><p class="rl-more"><a href="\?view=drug-prices">All 113 drugs<\/a> · 83 more rows<\/p><figcaption>c<\/figcaption><\/figure>$/);

  // Past 500 rows the ledger stops and says so.
  const many = ratioLedger([{ rows: lines(320, "other") }, { rows: lines(300, "medicare") }], { name: "n", valueHead: "v", caption: "" });
  assert.equal(count(many, /<li /g), 500);
  assert.match(many, /<p class="rl-more">First 500 of 620 rows<\/p>/);

  // Negotiated-only medians on 0.5–2×: the ticks state the domain; references outside it are parked off the strip.
  const narrow = ratioLedger([{ rows: [keytruda] }], { name: "n", valueHead: "v", caption: "", domain: [0.5, 2] });
  for (const tick of ["0.5×", "0.75×", "1×", "1.5×", "2×"]) assert.ok(narrow.includes(`>${tick}</i>`), tick);
  assert.match(narrow, /--ref-limit:50%/);
  const high = ratioLedger([{ rows: [keytruda] }], { name: "n", valueHead: "v", caption: "", domain: [0.8, 40] });
  assert.match(high, /--ref-340b:-9px/);
  assert.doesNotMatch(high, /class="is-340b"/);
  assert.match(high, /<i class="is-start" style="left:0%">0\.8×<\/i>/);

  assert.equal(ratioLedger([{ rows: [] }], { name: "n", valueHead: "v", caption: "" }), "");
});

test("ratioLegend uses the real mark shapes", () => {
  const out = ratioLegend(["other", "medicare", "medicaid", "cash", "gross", "cash"], "Negotiated range");
  assert.match(out, /^<ul class="viz-legend rl-legend">/);
  assert.equal(count(out, /<li>/g), 6, "duplicates dropped, range note added");
  for (const [cls, text] of [["rl-neg", "Commercial and other plans"], ["rl-medicare", "Medicare plans"], ["rl-medicaid", "Medicaid plans"], ["rl-cash", "Cash price"], ["rl-gross", "Gross charge"]]) {
    assert.ok(out.includes(`<b class="rl-m ${cls}"></b></span>${text}</li>`), text);
  }
  assert.match(out, /<i class="rl-range"><\/i><\/span>Negotiated range<\/li>/);
  assert.match(ratioLegend(["cost"], "Range across hospitals"), /<i class="rl-range is-cost"><\/i>/);
  assert.equal(ratioLegend([]), "");
});

test("ratioStrips draws rugs, medians, the three rules and a readout per row", () => {
  const rows = [
    { name: "Keytruda", code: "J9271", basis: "ASP", href: "?view=drug-prices&drug=J9271", a: [0.9, 1.05, 1.1, 3], c: [1.0, 1.04, 0.6], aMedian: 1.05, cMedian: 1.04 },
    { name: "A drug with a very long brand name that will not fit", code: "J9999", basis: "ASP", a: [], c: [0.4, 1.2] },
  ];
  const out = ratioStrips(rows, { name: "Median negotiated rate per price file ÷ Medicare limit" });
  assert.match(out, /^<figure class="viz viz-rugs">/);
  assert.match(out, /<svg viewBox="0 0 680 \d+" role="group" aria-label="Median negotiated rate per price file ÷ Medicare limit">/);
  assert.doesNotMatch(out, hex);
  assert.equal(count(out, /<g class="viz-row"[^>]* data-tip="/g), 2);
  assert.equal(count(out, /<title>/g), 2, "a title per row hit");
  assert.match(out, /<g class="viz-row" data-tip="Keytruda J9271\n340B: 4 files, median 1\.05×, 0 below ASP −22\.5%, 1 above 2×\nOther: 3 files, median 1\.04×, 1 below ASP −22\.5%, 0 above 2×">/);
  assert.match(out, /<a href="\?view=drug-prices&amp;drug=J9271" aria-label="Keytruda J9271 · 340B/);
  assert.match(out, /<g class="viz-row" tabindex="0" data-tip="A drug with a very long brand name that will not fit J9999\nOther: 2 files, median 0\.80×, 1 below ASP −22\.5%, 1 below 0\.5×, 0 above 2×">/);
  assert.match(out, />A drug with a very l…<\/text>/, "long names are clipped; the full name is in the readout");
  assert.equal(count(out, /class="viz-rug viz-rug-a"/g), 1);
  assert.equal(count(out, /class="viz-rug viz-rug-c"/g), 2);
  assert.equal(count(out, /class="viz-median"/g), 3);
  // Both medians printed at the right; a missing group prints a dash.
  assert.match(out, /<text class="viz-value"[^>]*>1\.05×<\/text><text class="viz-value is-muted"[^>]*>1\.04×<\/text>/);
  assert.match(out, /<text class="viz-value"[^>]*>—<\/text><text class="viz-value is-muted"[^>]*>0\.80×<\/text>/);
  // Rules: 1× main, ASP dotted (default), ASP −22.5% dashed (alt); a 3× file is pinned at the right edge.
  assert.equal(count(out, /class="viz-ref is-main"/g), 1);
  assert.equal(count(out, /class="viz-ref"/g), 1);
  assert.equal(count(out, /class="viz-ref is-alt"/g), 1);
  for (const tick of ["0.5×", "0.75×", "1×", "1.5×", "2×"]) assert.ok(out.includes(`>${tick}</text>`), tick);
  const right = 680 - 128 - 10;
  assert.ok(out.includes(`x1="${right}" x2="${right}"`), "values above the domain sit at its end");
  assert.match(out, /<i class="rug-key is-a"><\/i><\/span>340B files<\/li>/);
  assert.equal(ratioStrips([], { name: "none" }), "");
  assert.equal(count(ratioStrips(Array.from({ length: 50 }, (_, i) => ({ name: `D${i}`, code: "J0000", a: [1], c: [1] })), { name: "cap" }), /<g class="viz-row"/g), 40);
});

test("figureBand puts each figure with its trace, change and note in the unboxed band", () => {
  const out = figureBand([
    { label: "Medicare limit, median drug", value: "+6.3%", trend: [1, 1.01, 1.03, 1.063], trendName: "Median limit index", change: "▲ Up 6.3% from Jan 2025", note: "93 drugs priced in all 9 quarters" },
    { label: "Hospital files", value: "58 of 75", note: "146,568 payer lines" },
  ]);
  assert.match(out, /^<dl class="figure-band is-traced"><div><dt>Medicare limit, median drug<\/dt><dd><span class="band-figure"><strong>\+6\.3%<\/strong><svg class="viz-spark"[^>]*role="img" aria-label="Median limit index">/);
  assert.match(out, /<span class="band-change">▲ Up 6\.3% from Jan 2025<\/span><span>93 drugs priced in all 9 quarters<\/span><\/dd><\/div>/);
  assert.match(out, /<dt>Hospital files<\/dt><dd><span class="band-figure"><strong>58 of 75<\/strong><\/span><span>146,568 payer lines<\/span><\/dd>/);
  assert.doesNotMatch(out, /viz-tiles|band-change"><\/span>/);
  assert.equal(figureBand([]), "");
});

test("quarterStrip marks each quarter with a tooltip and labels the ends", () => {
  const quarters = ["2025-Q1", "2025-Q2", "2025-Q3"].map((key, i) => ({ key, label: ["Jan 2025", "Apr 2025", "Jul 2025"][i]!, inEffect: i !== 1 }));
  const out = quarterStrip(quarters, "In effect 2 of 3 quarters");
  assert.match(out, /^<svg class="viz-strip viz-quarters" viewBox="0 -3 45 26" width="45" height="26" role="img" aria-label="In effect 2 of 3 quarters">/);
  assert.equal(count(out, /class="viz-file viz-efile"[^>]*data-tip="[^"]+: in effect"><title>/g), 2);
  assert.match(out, /<circle class="viz-none"[^>]*data-tip="Apr 2025: not in effect"><title>Apr 2025: not in effect<\/title><\/circle>/);
  assert.match(out, /<text class="viz-tick" x="0" y="21">Jan 2025<\/text><text class="viz-tick" x="41" y="21" text-anchor="end">Jul 2025<\/text>/);
  assert.equal(count(quarterStrip([quarters[0]!], "One"), /class="viz-tick"/g), 1);
  assert.equal(quarterStrip([], "None"), "");
  // A quarter in effect without a Part B limit is an open square (design section 8).
  const open = quarterStrip([{ key: "2026-01", label: "Jan 2026", inEffect: true, noLimit: true }], "No limit");
  assert.match(open, /<rect class="viz-file viz-unverified viz-nolimit"[^>]*data-tip="Jan 2026: in effect, no Part B limit this quarter"><title>/);
  assert.doesNotMatch(open, /viz-efile/);
});

test("lines outside the pooled median get their own grey mark, and the cash ring is open so an equal gross charge shows", () => {
  const out = ratioLedger([{ label: "Self-pay, Medigap and military, VA and other federal programs", rows: [{ label: "SELF-PAY", marks: [{ kind: "apart", value: 3.5 }], value: "3.50×", tip: "SELF-PAY" }] }],
    { name: "Lines", valueHead: "Median", caption: "", legend: ["apart"] });
  assert.match(out, /<b class="rl-m rl-apart" style="left:/);
  assert.match(out, /<b class="rl-m rl-apart"><\/b><\/span>Self-pay, Medigap, military, VA and other federal programs \(outside the pooled median\)/);
  const css = readFileSync(new URL("../public/commons-pricing.css", import.meta.url), "utf8");
  assert.match(css, /\.rl-cash \{[^}]*background: transparent/);
  assert.match(css, /\.rl-apart \{[^}]*background: var\(--muted\)/);
});

test("figure is exported and wraps a drawing with its caption", () => {
  assert.equal(figure("x", "<svg></svg>", "Cap"), '<figure class="viz viz-x"><svg></svg><figcaption>Cap</figcaption></figure>');
  assert.equal(figure("x", "<svg></svg>", ""), '<figure class="viz viz-x"><svg></svg></figure>');
});

test("commons-pricing.css uses tokens only and none of the superseded classes", () => {
  const css = readFileSync(new URL("../public/commons-pricing.css", import.meta.url), "utf8");
  assert.doesNotMatch(css, hex);
  assert.doesNotMatch(css, /\.p3-|font-style:\s*italic|\.viz-tiles|\.data-cards|\.data-filters/);
  for (const radius of css.matchAll(/border-radius:\s*([\d.]+)(px|rem)/g)) assert.ok(radius[2] === "px" && Number(radius[1]) <= 2 || radius[1] === "50", radius[0]);
  const shared = readFileSync(new URL("../public/desk-hospitals.css", import.meta.url), "utf8");
  for (const cls of [".rr-form.is-row", ".label-row", ".band-figure", ".band-change", ".caution-line"]) assert.ok(shared.includes(cls), cls);
  for (const cls of [".viz-ratio", ".rl-strip", "li.is-awp", ".rl-neg", ".rl-medicare", ".rl-medicaid", ".rl-cash", ".rl-gross", ".rl-cost", ".rl-range", ".rl-empty", ".rl-more", ".viz-rug-a", ".viz-rug-c", ".viz-ref", "forced-color-adjust: none"]) {
    assert.ok(css.includes(cls), cls);
  }
  const assets = readFileSync(new URL("../src/ingest/public-directory-assets.ts", import.meta.url), "utf8");
  assert.match(assets, /"commons-pricing\.css"/);
});
