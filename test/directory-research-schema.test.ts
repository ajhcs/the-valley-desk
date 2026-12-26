import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { z } from "zod";
import { servePublicDirectory } from "../src/ingest/public-directory";
import { createDirectoryCatalog } from "../src/ingest/public-directory-data";
import { openApiDocument } from "../src/ingest/public-directory-openapi";

const origin = "https://thevalleydesk.org";
const schemas = JSON.parse(JSON.stringify(openApiDocument(origin))).components.schemas;

test("projects distinguish omitted metadata from explicit nulls on the wire", async () => {
  const base = { name: "Fixture", code: "https://github.com/example/fixture", purpose: "Test", label: "Listed" as const, topic: "Imaging" };
  const catalog = createDirectoryCatalog([
    { ...base, id: "1", institution: null, county: null, papers: [{ title: "Fixture", doi: null, year: 2025 }] },
    { ...base, id: "2" },
  ]);
  const db = { prepare: () => ({ all: async () => ({ results: [] }) }) };
  const project = z.fromJSONSchema(schemas.Project);
  for (const id of ["1", "2"]) {
    const resp = await servePublicDirectory(new Request(origin + "/api/directory/projects/" + id), db, origin, undefined, catalog);
    assert.equal(resp.status, 200);
    const row = (await resp.json()).project;
    assert.deepEqual(project.parse(row), row);
    for (const name of ["institution", "county"]) assert.equal(row[name], id === "1" ? null : undefined);
    for (const invalid of [{ county: 1 }, { institution: 1 }, { papers: [{ year: "unknown" }] }]) {
      assert.equal(project.safeParse({ ...row, ...invalid }).success, false);
    }
  }
});

test("directory schemas retain citation keys, relationships and registry phases", () => {
  const paper = schemas.Publication;
  const record = {
    id: "pmid:123", title: "Example", label: "Verified", doi: null, pmid: "123", pmcid: null, arxiv: null,
    open_access: { status: "open", url: null, license: null }, preprint_of: "arxiv:9901.00002", published_as: null,
    authors: [{ name: "Example", orcid: null, regional: true }], projects: ["1"], linked_projects: ["2"], datasets: ["geo:GSE990001"],
  };
  for (const key of Object.keys(record)) assert.ok(paper.properties[key], key);
  const publication = z.fromJSONSchema(paper);
  publication.parse(record);
  for (const invalid of [{ pmid: 123 }, { open_access: { url: 1 } }, { authors: [{ name: "Example", orcid: false }] }]) {
    assert.equal(publication.safeParse({ ...record, ...invalid }).success, false);
  }
  const datasets = readFileSync("test/fixtures/research-datasets/datasets.jsonl", "utf8").trim().split("\n").map(line => JSON.parse(line));
  const dataset = z.fromJSONSchema(schemas.Dataset);
  for (const row of datasets) {
    dataset.parse(row);
    for (const key of Object.keys(row)) assert.ok(schemas.Dataset.properties[key], key);
  }
  const invalid = { ...datasets[0], paper_provenance: [{ paper: record.id, relation: "unknown" }] };
  assert.equal(dataset.safeParse(invalid).success, false);
  z.fromJSONSchema(schemas.ClinicalStudy.properties.phases).parse(["PHASE1", "PHASE2"]);
});
