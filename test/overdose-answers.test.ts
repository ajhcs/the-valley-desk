import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { serveDataAnswer } from "../src/data/commons-answers";
import { overdoseAnswer } from "../src/data/overdose-answers";

const origin = "https://example.org", path = overdoseAnswer.current;
const early = "2025-04-29", late = "2026-05-11";
const read = (suffix: string, method = "GET") => serveDataAnswer(new Request(origin + path + suffix, { method }),
  origin, undefined, { publications: true, studies: true, commons: true });
const asOf = (date: string) => read("?as_of=" + date);

test("dated city evidence never backfills the preliminary decline with later findings", async () => {
  const earlier = asOf("2025-04-28");
  assert.equal(earlier.status,404);
  assert.doesNotMatch(await earlier.text(),/1,?069|18\.4%/);
  for (const page of [read("/" + early), asOf(early), asOf("2026-05-10")]) {
    assert.equal(page.status,200);
    const body = await page.text();
    assert.match(body, /Preliminary figures/);
    assert.match(body,/Not reported/);
    assert.match(body, /-103 \(-7\.3%\)/);
    assert.match(body,/overdoses\/2025-04-29\/answer.json/);
    assert.doesNotMatch(body,/1,?069|18\.4%|2026-05-11-unintentional|2026-05-11\/counts.csv/);
  }
  for (const page of [read(""),read("/" + late),asOf(late),asOf("2030-01-01")]) {
    assert.equal(page.status,200);
    const body = await page.text();
    assert.match(body,/1,069/);
    assert.match(body,/-241 \(-18\.4%\)/);
    assert.match(body,/Evidence through May 11, 2026/);
    assert.match(body,/2026-05-11-unintentional/);
    assert.match(body,/graphics\/overdose-counts/);
  }
});

test("the current state comparison stays separate from each as-of reconstruction", async () => {
  for (const page of [read(""), read("/" + late)]) {
    const body = await page.text();
    assert.match(body, /October 2025 estimate/);
    assert.match(body, /1,058/);
    assert.match(body, /CHART report/);
    assert.match(body, /OverdoseDataTechnicalNotes.pdf/);
    assert.match(body, /difference of 11/);
  }
  for (const page of [read("/" + early), asOf(early), asOf(late), asOf("2030-01-01")]) {
    assert.doesNotMatch(await page.text(), /CHART report|1,058|state-comparison/);
  }
});

test("date lookup rejects ambiguous, invalid or shifted cutoffs and handles HEAD", async () => {
  for (const suffix of ["?as_of=2025-02-29","?as_of=2026-04-31","?as_of=","?as_of=2025","?as_of=2025-04-29&as_of=2026-05-11",
    "/2025-04-29?as_of=2026-05-11", "?other=true"]) assert.equal(read(suffix).status,400,suffix);
  assert.equal(read("/2025-04-30").status,404);
  assert.equal(await read("/"+early,"HEAD").text(),"");
  assert.equal(read("", "POST").status,405);
  const page = serveDataAnswer(new Request(origin+"/discover/data/answers"),origin,undefined,{commons:true});
  assert.ok((await page.text()).includes(path));
});

test("downloaded files match the rendered counts, chronology, provenance and missingness", () => {
  for (const day of [early,late]) {
    const root = "public/data-answers/overdoses/" + day + "/";
    const raw = readFileSync(root+"answer.json","utf8");
    const data = JSON.parse(raw);
    const csv = readFileSync(root+"counts.csv","utf8").trimEnd().split("\n").slice(1).map(row=>row.split(","));
    const page = overdoseAnswer.render(new URL(origin+path+"/"+day))!;
    assert.equal(data.evidence_through,day);
    assert.equal(data.answer,page.summary);
    assert.deepEqual(data.rows.map((r:{count:number|null})=>r.count),[1413,1310,day===early?null:1069]);
    assert.equal(csv.length,3);
    for (let i=0;i<3;i++) {
      const row=data.rows[i];
      assert.equal(csv[i]![1],day);
      assert.equal(csv[i]![5],String(row.count??""));
      assert.equal(csv[i]![7],String(row.change_count??""));
      assert.equal(csv[i]![8],String(row.change_percent??""));
      assert.ok(page.content.includes(row.url));
      if(i && row.count!==null) {
        const before=data.rows[i-1].count;
        assert.equal(row.change_count,row.count-before);
        assert.equal(row.change_percent,Number((100*(row.count-before)/before).toFixed(1)));
      }
    }
    if(day===early) {
      assert.deepEqual(csv[2]!.slice(7,11),["","","direction_only_preliminary","decrease"]);
      assert.doesNotMatch(raw,/1069|2026-05-11/);
    }
  }
});
