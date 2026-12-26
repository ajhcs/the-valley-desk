import test from "node:test";
import assert from "node:assert/strict";
import { cohorts, rates, recruiting } from "../drawings/studies/model.js";
import { buildDrawings } from "../scripts/drawings/build.mjs";

test("recruitment uses distinct dates and statuses from the matching sites", () => {
  const r = { first_posted:"2011-12-03", checked:"2026-12-03", last_updated:"2025-12-03", sites:[
    {county:"Camden",status:"COMPLETED"}, {county:"Camden",status:null}, {county:"Philadelphia",status:"RECRUITING"}] };
  const pick = (changes,county) => recruiting([{...r,...changes}],15,county)[0];
  assert.equal(pick({},"Camden").local,"unknown");
  assert.equal(pick({sites:r.sites.slice(0,1)},"Camden").local,"no");
  assert.equal(pick({},"Philadelphia").local,"yes");
  assert.equal(pick({}).stale,false);
  assert.equal(pick({last_updated:"2025-12-02"}).stale,true);
  assert.equal(pick({last_updated:null}).stale,null);
  assert.equal(pick({first_posted:"2011-12-04"}),undefined);
});

test("one study per condition, exact posting dates and unfinished denominators", () => {
  const data = cohorts({dictionary:["HIV infection","AIDS","Hearing aids","Multiple myeloma","Breast carcinoma","TNBC"], studies:[
    ["first","2001-08-31","2026-12-03",[0,1],null],["second","2001-08-31","2026-12-03",[2],null],
    ["third","2011-08-31","2026-12-03",[3,4],"TERMINATED"],["fourth","2012-08-31","2026-12-03",[4],"RECRUITING"],
    ["fifth","2013-08-31","2026-12-03",[5],"UNKNOWN"],["sixth",null,"2026-12-03",[3],null],
  ]});
  assert.deepEqual(data.groups.find(g=>g.id==="hiv").records.map(r=>r.id),["first"]);
  assert.equal(data.undated,1);
  assert.equal(data.early[1].unknown.length,1);
  assert.deepEqual(rates(data.early,false).map(g=>g.rate),[100,50]);
  assert.deepEqual(rates(data.early,true).map(g=>g.rate),[null,null]);
});

test("study script and scoped style compile together", async () => {
  const assets = await buildDrawings(["studies"]);
  assert.ok(assets.find(a=>a.name==="drawing-studies.js").source.length);
  assert.match(assets.find(a=>a.name==="drawing-studies.css").source,/\.drawing \.strips/);
});
