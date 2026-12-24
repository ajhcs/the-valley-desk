// A Commons database in the shape the loader leaves after two releases of one dataset, shared by
// the provenance and public-output integrity tests.
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";

const migrations = readdirSync("migrations-data").filter((name) => /^000[1-5]_/.test(name)).sort();

/** A Commons database in the shape the loader leaves after two releases of one dataset. */
export function provenanceCommons({ withProvenance = true } = {}) {
  const db = new DatabaseSync(":memory:");
  for (const name of migrations) db.exec(readFileSync("migrations-data/" + name, "utf8"));
  db.exec(`
    INSERT INTO datasets VALUES('regional:cdc-swc5-untb','PLACES county','CDC','https://data.cdc.gov/d/swc5-untb','Public Domain','Cite PLACES','Source: CDC. No endorsement.','observations','2026-12-05','2025-12-04',3,'r2');
    INSERT INTO measures VALUES('cdc-swc5-untb/diabetes-ageadjprv','regional:cdc-swc5-untb','Diagnosed diabetes among adults (Age-adjusted prevalence)','%','Health Outcomes','DIABETES/AgeAdjPrv','["county"]','2022','2023',3);
    INSERT INTO geographies VALUES('county:42101','county','42101','Philadelphia','42101'),('county:34007','county','34007','Camden','34007'),('county:34021','county','34021','Mercer','34021');
    INSERT INTO observations(measure_id,geo_id,period,sex,race,age,other,value,low,high,suppressed,county_fips) VALUES('cdc-swc5-untb/diabetes-ageadjprv','county:42101','2022','','','','',13.4,12.2,14.6,0,'42101');
    INSERT INTO observations(measure_id,geo_id,period,sex,race,age,other,value,low,high,suppressed,county_fips) VALUES('cdc-swc5-untb/diabetes-ageadjprv','county:34007','2023','','','','',NULL,NULL,NULL,1,'34007');
    INSERT INTO observations(measure_id,geo_id,period,sex,race,age,other,value,low,high,suppressed,county_fips) VALUES('cdc-swc5-untb/diabetes-ageadjprv','county:34021','2023','','','','',9.1,8,10.2,0,'34021');
  `);
  if (withProvenance) {
    db.exec(readFileSync("migrations-data/0007_value_provenance.sql", "utf8"));
    db.exec(readFileSync("migrations-data/0019_value_marks.sql", "utf8"));
    // The backfill made r2 the first release; rewrite it as the loader records two loads.
    db.exec(`
      DELETE FROM commons_releases;
      INSERT INTO commons_releases VALUES('regional:cdc-swc5-untb@r1',1,'regional:cdc-swc5-untb','r1','cdc-places-county','PLACES 2025 release','https://data.cdc.gov/d/swc5-untb',
        '[{"url":"https://data.cdc.gov/resource/swc5-untb.json","platform":"socrata"}]','2025-12-04','2026-12-01','2022','2023',2,'abc','superseded','regional:cdc-swc5-untb@r2','2026-12-05','','loader');
      INSERT INTO commons_releases VALUES('regional:cdc-swc5-untb@r2',2,'regional:cdc-swc5-untb','r2','cdc-places-county','PLACES 2025 release','https://data.cdc.gov/d/swc5-untb',
        '[{"url":"https://data.cdc.gov/resource/swc5-untb.json","platform":"socrata"}]','2025-12-04','2026-12-05','2022','2023',3,'abc','current',NULL,NULL,'','loader');
      INSERT INTO commons_measure_provenance VALUES('cdc-swc5-untb/diabetes-ageadjprv','regional:cdc-swc5-untb@r1',1,'d1','DIABETES/AgeAdjPrv','%',
        '{"platform":"socrata","source":"https://data.cdc.gov/resource/swc5-untb.json","match":[{"field":"locationid","from":"geo_code"},{"field":"measureid","value":"DIABETES"},{"field":"datavaluetypeid","value":"AgeAdjPrv"},{"field":"year","from":"period"}],"value_field":"data_value","low_field":"low_confidence_limit","high_field":"high_confidence_limit"}',
        'Value as published, read as a number. Interval as published. Period is year.','[]');
      -- r2 corrected Philadelphia (13.1 -> 13.4) and added Mercer.
      INSERT INTO commons_value_versions(measure_id,geo_id,period,sex,race,age,other,release_seq,release_id,value,low,high,suppressed,absent) VALUES('cdc-swc5-untb/diabetes-ageadjprv','county:42101','2022','','','','',1,'regional:cdc-swc5-untb@r1',13.1,12,14.2,0,0);
      INSERT INTO commons_value_versions(measure_id,geo_id,period,sex,race,age,other,release_seq,release_id,value,low,high,suppressed,absent) VALUES('cdc-swc5-untb/diabetes-ageadjprv','county:34021','2023','','','','',1,'regional:cdc-swc5-untb@r1',NULL,NULL,NULL,0,1);
    `);
  }
  else db.exec("ALTER TABLE observations ADD COLUMN marks TEXT NOT NULL DEFAULT ''");
  const d1 = { prepare(sql: string) { const all = (...a: unknown[]) => ({ results: db.prepare(sql).all(...(a as never[])) }); return { all: async () => all(), bind: (...a: unknown[]) => ({ all: async () => all(...a) }) }; } };
  return { db, env: { DIRECTORY_PUBLIC_ENABLED: "true", VALLEY_DATA_DB: d1 } as Record<string, unknown> };
}
