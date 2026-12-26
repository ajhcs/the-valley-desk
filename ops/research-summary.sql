-- Run after every research import and after any removal that should change the counts on the
-- home, institution, topic and county pages. Those pages read these tables instead of counting
-- the whole directory on each view. Safe to rerun. While the tables are missing or empty the
-- pages count directly, so the order of this file and a Worker deploy does not matter.
-- The whole directory is the scope with an empty field and value.
-- Keep the kind table so the response revision triggers survive refreshes.
-- Co-printed articles come first, because every count below groups by work number. A society
-- guideline or editorial printed in several journals has one DOI per printing. Printings share a work number
-- when the title (over 40 characters, case ignored) is the same, the years are within one, at least one author
-- name is the same, and neither is a preprint or a letter answering an article. Letters with a shared title but
-- no shared author are not joined. Two articles in one journal are joined only when their identifiers end alike
-- (a DOI reissued by a new publisher): a yearly series or a policy and its technical report repeat a title there. The number is the smallest listing id of the group, so rerunning changes nothing.
-- A record the loader rewrites gets its own number back, and the next run groups it again.
DROP TABLE IF EXISTS research_copublished_candidates;
CREATE TABLE research_copublished_candidates(id TEXT PRIMARY KEY, title TEXT NOT NULL, type TEXT, year INTEGER, venue TEXT, record TEXT NOT NULL) WITHOUT ROWID;
INSERT INTO research_copublished_candidates
SELECT id,lower(trim(title)),json_extract(record,'$.type'),CAST(substr(activity,1,4) AS INTEGER),lower(trim(json_extract(record,'$.venue'))),record FROM research_listings
WHERE kind='publication' AND length(title)>40 AND substr(work_id,1,1)<>'?' AND coalesce(json_extract(record,'$.type'),'')<>'preprint'
 AND lower(trim(title)) IN (SELECT lower(trim(title)) FROM research_listings WHERE kind='publication' AND length(title)>40 GROUP BY 1 HAVING count(*)>1)
 AND id NOT IN (SELECT work_id FROM research_listings WHERE kind='publication' AND json_extract(record,'$.type')='preprint' AND substr(work_id,1,1)<>'?');
CREATE INDEX research_copublished_title ON research_copublished_candidates(title);
DROP TABLE IF EXISTS research_copublished_work;
CREATE TABLE research_copublished_work(id TEXT PRIMARY KEY, work_id TEXT NOT NULL) WITHOUT ROWID;
INSERT INTO research_copublished_work
WITH pairs AS (
 SELECT a.id a,b.id b,a.title FROM research_copublished_candidates a
 JOIN research_copublished_candidates b ON b.title=a.title AND b.id>a.id AND abs(b.year-a.year)<=1
  AND NOT (a.type IS NOT b.type AND (a.type='letter' OR b.type='letter'))
  AND (a.venue IS NOT b.venue OR substr(a.id,-9)=substr(b.id,-9))
  AND EXISTS (SELECT 1 FROM json_each(a.record,'$.authors') x JOIN json_each(b.record,'$.authors') y
   ON lower(json_extract(x.value,'$.name'))=lower(json_extract(y.value,'$.name')))),
members AS (SELECT a id,title FROM pairs UNION SELECT b,title FROM pairs)
SELECT id,(SELECT min(n.id) FROM members n WHERE n.title=m.title) FROM members m;
UPDATE research_listings SET work_id=(SELECT w.work_id FROM research_copublished_work w WHERE w.id=research_listings.id)
WHERE id IN (SELECT id FROM research_copublished_work) AND work_id<>(SELECT w.work_id FROM research_copublished_work w WHERE w.id=research_listings.id);
DROP TABLE research_copublished_candidates;
DROP TABLE research_copublished_work;
DROP TABLE IF EXISTS research_summary_facets;
CREATE TABLE IF NOT EXISTS research_summary_kinds(
 scope_field TEXT NOT NULL, scope_value TEXT NOT NULL, kind TEXT NOT NULL, works INTEGER NOT NULL,
 first TEXT, last TEXT, added TEXT, n INTEGER NOT NULL,
 PRIMARY KEY(scope_field,scope_value,kind)) WITHOUT ROWID;
-- The parent roster contributes to journal and pair attribution. Invalidate
-- prepared lists and rotate 0058's HTTP revision without altering the import
-- checkpoint. Replaying an identical roster must leave the snapshot intact.
CREATE TRIGGER IF NOT EXISTS invalidate_snapshot_roster_insert AFTER INSERT ON research_institutions
BEGIN
 DELETE FROM research_summary_kinds WHERE scope_field='snapshot' AND scope_value='' AND kind='directory';
 UPDATE research_summary_kinds SET n=n WHERE scope_field='data' AND scope_value='' AND kind='directory';
END;
CREATE TRIGGER IF NOT EXISTS invalidate_snapshot_roster_update AFTER UPDATE ON research_institutions
WHEN OLD.id IS NOT NEW.id OR OLD.record IS NOT NEW.record
BEGIN
 DELETE FROM research_summary_kinds WHERE scope_field='snapshot' AND scope_value='' AND kind='directory';
 UPDATE research_summary_kinds SET n=n WHERE scope_field='data' AND scope_value='' AND kind='directory';
END;
CREATE TRIGGER IF NOT EXISTS invalidate_snapshot_roster_delete AFTER DELETE ON research_institutions
BEGIN
 DELETE FROM research_summary_kinds WHERE scope_field='snapshot' AND scope_value='' AND kind='directory';
 UPDATE research_summary_kinds SET n=n WHERE scope_field='data' AND scope_value='' AND kind='directory';
END;
DELETE FROM research_summary_kinds;
CREATE TABLE research_summary_facets(
 scope_field TEXT NOT NULL, scope_value TEXT NOT NULL, field TEXT NOT NULL, value TEXT NOT NULL, n INTEGER NOT NULL,
 PRIMARY KEY(scope_field,scope_value,field,value)) WITHOUT ROWID;
INSERT INTO research_summary_kinds SELECT s.field,s.value,v.kind,count(DISTINCT v.group_id),min(nullif(v.activity,'')),max(nullif(v.activity,'')),max(nullif(v.added,'')),count(*) FROM research_facets s JOIN research_visible v ON v.id=s.id WHERE s.field IN ('institution','topic','county') GROUP BY s.field,s.value,v.kind
-- Stamp the exact snapshot counted above. Migration 0059 clears the stamp on any
-- subsequent membership change, even one during the remainder of this refresh.
UNION ALL SELECT 'snapshot','','directory',0,lower(hex(randomblob(16))),NULL,NULL,0;
-- Exact single-label listing and work counts. No extra pair or page scopes.
INSERT INTO research_summary_kinds(scope_field,scope_value,kind,works,first,last,added,n)
SELECT 'label',s.value,v.kind,count(DISTINCT v.group_id),NULL,NULL,NULL,count(*)
FROM research_facets s JOIN research_visible v ON v.id=s.id
WHERE s.field='label' AND s.value IS NOT NULL
GROUP BY s.value,v.kind;
-- Non-dataset facet counts keep the off switch cheap even before the next refresh.
DROP TABLE IF EXISTS research_summary_facets_without_datasets;
CREATE TABLE research_summary_facets_without_datasets(
 scope_field TEXT NOT NULL, scope_value TEXT NOT NULL, field TEXT NOT NULL, value TEXT NOT NULL, n INTEGER NOT NULL,
 PRIMARY KEY(scope_field,scope_value,field,value)) WITHOUT ROWID;
-- Ordinary facet counts have two visibility projections. Count both from
-- the same visible memberships, then mirror symmetric scoped facet pairs.
DROP TABLE IF EXISTS research_summary_facet_work;
CREATE TABLE research_summary_facet_work(
 sf TEXT NOT NULL, sv TEXT NOT NULL, ff TEXT NOT NULL, fv TEXT NOT NULL,
 n INTEGER NOT NULL, nd INTEGER NOT NULL,
 PRIMARY KEY(sf,sv,ff,fv)
) WITHOUT ROWID;
INSERT INTO research_summary_facet_work
 SELECT '','',f.field,f.value,count(DISTINCT v.group_id),
        count(DISTINCT CASE WHEN v.kind<>'dataset' THEN v.group_id END)
 FROM research_facets f JOIN research_visible v ON v.id=f.id
 WHERE f.field IN ('institution','topic','county') GROUP BY f.field,f.value;
INSERT INTO research_summary_facet_work
 SELECT s.field,s.value,f.field,f.value,count(DISTINCT v.group_id),
        count(DISTINCT CASE WHEN v.kind<>'dataset' THEN v.group_id END)
 FROM research_facets s JOIN research_facets f ON f.id=s.id
 JOIN research_visible v ON v.id=s.id
 WHERE s.field IN ('institution','topic','county') AND f.field IN ('institution','topic','county')
   AND (s.field,s.value)<=(f.field,f.value)
 GROUP BY s.field,s.value,f.field,f.value;
INSERT INTO research_summary_facets
 SELECT sf,sv,ff,fv,n FROM research_summary_facet_work
 UNION ALL SELECT ff,fv,sf,sv,n FROM research_summary_facet_work WHERE sf<>'' AND (sf,sv)<>(ff,fv);
INSERT INTO research_summary_facets_without_datasets
 SELECT sf,sv,ff,fv,nd FROM research_summary_facet_work WHERE nd>0
 UNION ALL SELECT ff,fv,sf,sv,nd FROM research_summary_facet_work WHERE nd>0 AND sf<>'' AND (sf,sv)<>(ff,fv);
DROP TABLE research_summary_facet_work;
-- The paper types of each scope's publications (article, review, letter ...), beside its institution, topic and county counts.
-- D1 has a small fixed memory. Read each paper's type into a narrow table first, so no sort below carries whole records.
DROP TABLE IF EXISTS research_summary_types;
CREATE TABLE research_summary_types(id TEXT PRIMARY KEY, group_id TEXT NOT NULL, type TEXT NOT NULL) WITHOUT ROWID;
INSERT INTO research_summary_types
SELECT id,group_id,json_extract(record,'$.type') FROM research_visible
WHERE kind='publication' AND json_extract(record,'$.type') IS NOT NULL;
INSERT INTO research_summary_facets
SELECT s.field,s.value,'type',t.type,count(DISTINCT t.group_id)
FROM research_facets s JOIN research_summary_types t ON t.id=s.id
WHERE s.field IN ('institution','topic','county') GROUP BY s.field,s.value,t.type;
INSERT INTO research_summary_facets
SELECT '','','type',type,count(DISTINCT group_id) FROM research_summary_types GROUP BY type;
DROP TABLE research_summary_types;
INSERT INTO research_summary_facets_without_datasets SELECT * FROM research_summary_facets WHERE field='type';
-- Software projects in each scope, tied through an institution's roster or only through the owner's GitHub account location.
INSERT INTO research_summary_facets
SELECT s.field,s.value,'basis',CASE WHEN json_extract(v.record,'$.institution') IS NULL THEN 'account' ELSE 'roster' END,count(DISTINCT v.group_id)
FROM research_facets s JOIN research_visible v ON v.id=s.id AND v.kind='project'
WHERE s.field IN ('topic','county') GROUP BY s.field,s.value,4;
INSERT INTO research_summary_facets
SELECT '','','basis',CASE WHEN json_extract(record,'$.institution') IS NULL THEN 'account' ELSE 'roster' END,count(DISTINCT group_id)
FROM research_visible WHERE kind='project' GROUP BY 4;
INSERT INTO research_summary_facets_without_datasets SELECT * FROM research_summary_facets WHERE field='basis';
-- Institutions that share listings, for "Shares the most research with" on institution pages.
-- A unit and its parent are one institution and never count as partners of each other. A partner
-- is named at its top level, so a medical school's listings count toward its university. A
-- health system (Penn Medicine, Jefferson Health, Temple Health) is its own top level, separate
-- from its university (owner's ruling of 2026-12-23), so each pair lists the other as a partner.
DROP TABLE IF EXISTS research_summary_partners;
CREATE TABLE research_summary_partners(
 institution TEXT NOT NULL, partner TEXT NOT NULL, n INTEGER NOT NULL,
 PRIMARY KEY(institution,partner)) WITHOUT ROWID;
INSERT INTO research_summary_partners
WITH roots AS (
  SELECT id, coalesce(json_extract(record,'$.parent'), id) AS root
  FROM research_institutions),
listings AS (SELECT id,group_id FROM research_visible WHERE kind IN ('publication','study'))
SELECT a.value,rb.root,count(DISTINCT v.group_id)
FROM research_facets a
JOIN listings v ON v.id=a.id
JOIN research_facets b ON b.id=a.id AND b.field='institution' AND b.value<>a.value
JOIN roots ra ON ra.id=a.value JOIN roots rb ON rb.id=b.value
WHERE a.field='institution' AND ra.root<>rb.root
GROUP BY a.value,rb.root;
-- Dataset-only choices are computed once per refresh, including their display labels.
DROP TABLE IF EXISTS research_summary_dataset_facets;
CREATE TABLE research_summary_dataset_facets(field TEXT NOT NULL, value TEXT NOT NULL, name TEXT, PRIMARY KEY(field,value)) WITHOUT ROWID;
INSERT INTO research_summary_dataset_facets
SELECT f.field,f.value,max(CASE f.field WHEN 'repository' THEN json_extract(v.record,'$.repository') WHEN 'datatype' THEN json_extract(v.record,'$.data_type') WHEN 'topic' THEN json_extract(v.record,'$.topic') END)
FROM research_facets f JOIN research_visible v ON v.id=f.id
WHERE v.kind='dataset' AND f.field IN ('access','datatype','repository','institution','county','topic') GROUP BY f.field,f.value;
-- Keep dataset partner counts separate so the visibility switch immediately suppresses them.
DROP TABLE IF EXISTS research_summary_dataset_partners;
CREATE TABLE research_summary_dataset_partners(institution TEXT NOT NULL, partner TEXT NOT NULL, n INTEGER NOT NULL, PRIMARY KEY(institution,partner)) WITHOUT ROWID;
INSERT INTO research_summary_dataset_partners
WITH roots AS (
 SELECT id, coalesce(json_extract(record,'$.parent'),id) root FROM research_institutions)
SELECT a.value,rb.root,count(DISTINCT v.group_id) FROM research_facets a
JOIN research_visible v ON v.id=a.id AND v.kind='dataset'
JOIN research_facets b ON b.id=a.id AND b.field='institution' AND b.value<>a.value
JOIN roots ra ON ra.id=a.value JOIN roots rb ON rb.id=b.value
WHERE a.field='institution' AND ra.root<>rb.root GROUP BY a.value,rb.root;
-- Publication figures for the home page, the publications landing page and the connections page:
-- totals, the open-access share, publications by month, journals, and what counties and
-- institutions share. A preprint and its journal version count once. The working table keeps the
-- visibility view and the record JSON out of every statement after the first.
DROP TABLE IF EXISTS research_summary_publication_base;
CREATE TABLE research_summary_publication_base(
 id TEXT PRIMARY KEY, group_id TEXT NOT NULL, published TEXT NOT NULL, venue TEXT, open INTEGER NOT NULL, counties INTEGER NOT NULL, access TEXT, retracted INTEGER NOT NULL) WITHOUT ROWID;
INSERT INTO research_summary_publication_base
SELECT v.id,v.group_id,coalesce(v.activity,''),nullif(trim(json_extract(v.record,'$.venue')),''),
 json_extract(v.record,'$.open_access.url') IS NOT NULL,
 (SELECT count(*) FROM research_facets f WHERE f.field='county' AND f.id=v.id),
 json_extract(v.record,'$.open_access.status'),
 coalesce(json_extract(v.record,'$.retracted'),0)
FROM research_visible v WHERE v.kind='publication';
DROP TABLE IF EXISTS research_summary_publications;
CREATE TABLE research_summary_publications(
 field TEXT NOT NULL, value TEXT NOT NULL, other TEXT NOT NULL, n INTEGER NOT NULL,
 PRIMARY KEY(field,value,other)) WITHOUT ROWID;
INSERT INTO research_summary_publications SELECT 'open','','',count(DISTINCT group_id) FROM research_summary_publication_base WHERE open;
-- The free-access figure in its three kinds. A work with versions of different kinds counts once, in the most open.
INSERT INTO research_summary_publications
SELECT 'open-status',CASE r WHEN 1 THEN 'open' WHEN 2 THEN 'accepted manuscript' WHEN 3 THEN 'free to read' ELSE 'not stated' END,'',count(*)
FROM (SELECT group_id,min(CASE access WHEN 'open' THEN 1 WHEN 'accepted manuscript' THEN 2 WHEN 'free to read' THEN 3 ELSE 4 END) r
 FROM research_summary_publication_base WHERE open GROUP BY group_id) GROUP BY r;
INSERT INTO research_summary_publications SELECT 'multi','','',count(DISTINCT group_id) FROM research_summary_publication_base WHERE counties>1;
INSERT INTO research_summary_publications SELECT 'located','','',count(DISTINCT group_id) FROM research_summary_publication_base WHERE counties>0;
INSERT INTO research_summary_publications SELECT 'journals','','',count(DISTINCT venue) FROM research_summary_publication_base WHERE venue IS NOT NULL;
INSERT INTO research_summary_publications SELECT 'month',substr(published,1,7),'',count(DISTINCT group_id) FROM research_summary_publication_base WHERE length(published)>=7 GROUP BY 2;
INSERT INTO research_summary_publications SELECT 'year',substr(published,1,4),'',count(DISTINCT group_id) FROM research_summary_publication_base WHERE length(published)>=4 GROUP BY 2;
INSERT INTO research_summary_publications SELECT 'venue',venue,'',count(DISTINCT group_id) n FROM research_summary_publication_base WHERE venue IS NOT NULL GROUP BY venue ORDER BY n DESC,venue LIMIT 40;
INSERT INTO research_summary_publications SELECT f.field,f.value,'',count(DISTINCT b.group_id) FROM research_summary_publication_base b JOIN research_facets f ON f.id=b.id WHERE f.field IN ('institution','topic','county') GROUP BY f.field,f.value;
-- Institutions at their top level, as for partners above. The working table is keyed by
-- publication so that pairing institutions is an index lookup; pairing them from an unindexed
-- list exceeded D1's CPU limit on the full directory.
DROP TABLE IF EXISTS research_summary_publication_roots;
CREATE TABLE research_summary_publication_roots(group_id TEXT NOT NULL, root TEXT NOT NULL, id TEXT NOT NULL, PRIMARY KEY(group_id,root,id)) WITHOUT ROWID;
INSERT OR IGNORE INTO research_summary_publication_roots
WITH roots AS (
  SELECT id, coalesce(json_extract(record,'$.parent'), id) AS root
  FROM research_institutions)
SELECT b.group_id,r.root,b.id FROM research_summary_publication_base b
JOIN research_facets f ON f.id=b.id AND f.field='institution' JOIN roots r ON r.id=f.value;
INSERT INTO research_summary_publications SELECT 'root',root,'',count(DISTINCT group_id) FROM research_summary_publication_roots GROUP BY root;
-- Publications shared between each pair of the twelve institutions with the most publications.
DELETE FROM research_summary_publication_roots WHERE root NOT IN (SELECT value FROM research_summary_publications WHERE field='root' ORDER BY n DESC,value LIMIT 12);
-- Retain the evidence for the two matrices. IDs let the linked pages check each version
-- against research_visible even if a removal is waiting for the next summary refresh.
DROP TABLE IF EXISTS research_summary_shared_publications;
CREATE TABLE research_summary_shared_publications(
 field TEXT NOT NULL, value TEXT NOT NULL, other TEXT NOT NULL, group_id TEXT NOT NULL,
 left_id TEXT NOT NULL, right_id TEXT NOT NULL,
 PRIMARY KEY(field,value,other,group_id,left_id,right_id)) WITHOUT ROWID;
INSERT INTO research_summary_shared_publications SELECT 'root-pair',a.root,b.root,a.group_id,a.id,b.id FROM research_summary_publication_roots a
JOIN research_summary_publication_roots b ON b.group_id=a.group_id AND b.root>a.root;
DROP TABLE research_summary_publication_roots;
-- For counties, both connections must appear on one version of the work.
INSERT INTO research_summary_shared_publications SELECT 'county-pair',a.value,c.value,b.group_id,b.id,b.id FROM research_summary_publication_base b
JOIN research_facets a ON a.id=b.id AND a.field='county' JOIN research_facets c ON c.id=b.id AND c.field='county' AND a.value<c.value
WHERE b.counties>1;
-- Read from the removal list into just the affected pairs between refreshes.
CREATE INDEX research_pair_left ON research_summary_shared_publications(left_id);
CREATE INDEX research_pair_right ON research_summary_shared_publications(right_id);
INSERT INTO research_summary_publications SELECT field,value,other,count(DISTINCT group_id)
FROM research_summary_shared_publications GROUP BY field,value,other;
-- Each topic's publications in two or more counties.
INSERT INTO research_summary_publications SELECT 'topic-multi',f.value,'',count(DISTINCT b.group_id) FROM research_summary_publication_base b
JOIN research_facets f ON f.id=b.id AND f.field='topic' WHERE b.counties>1 GROUP BY f.value;
INSERT INTO research_summary_publications SELECT 'topic-located',f.value,'',count(DISTINCT b.group_id) FROM research_summary_publication_base b
JOIN research_facets f ON f.id=b.id AND f.field='topic' WHERE b.counties>0 GROUP BY f.value;
-- The newest publications that name three or more counties.
INSERT INTO research_summary_publications SELECT 'bridge',id,published,counties FROM research_summary_publication_base
WHERE counties>=3 AND length(published)=10 AND published<=date('now') ORDER BY published DESC,id LIMIT 10;
-- Subject headings on publications dated in the year before this refresh. The window's first day
-- is stored with them so the page can link each heading to the same period.
-- Case variants can occur on the same publication. Group them before counting distinct works.
INSERT INTO research_summary_publications SELECT 'term',min(trim(t.value)) label,'',count(DISTINCT b.group_id) n FROM research_summary_publication_base b
JOIN research_listings l ON l.id=b.id, json_each(l.record,'$.terms') t
WHERE b.published>=date('now','-1 year') AND b.published<=date('now') AND typeof(t.value)='text' AND trim(t.value)<>''
GROUP BY lower(trim(t.value)) ORDER BY n DESC,label LIMIT 80;
INSERT INTO research_summary_publications VALUES('term-since',date('now','-1 year'),'',0);
-- For the drawing of shared papers (src/data/drawing-papers.ts): each version that counts as another
-- paper, and the retracted papers, which the drawing leaves out. The last row says both are here.
INSERT INTO research_summary_publications SELECT 'version',id,group_id,1 FROM research_summary_publication_base WHERE group_id<>id;
INSERT INTO research_summary_publications SELECT 'retracted',id,'',1 FROM research_summary_publication_base WHERE retracted;
INSERT INTO research_summary_publications VALUES('versions-kept','','',1);
-- Journal drawing. The edition marker lives in the rebuilt summary, so an older
-- refresh disables the extra lookup. Keep unchanged rows between refreshes.
CREATE TABLE IF NOT EXISTS research_journal_works(
 id TEXT PRIMARY KEY, published TEXT NOT NULL, venue TEXT COLLATE NOCASE, topic TEXT NOT NULL,
 title TEXT NOT NULL, type TEXT, authors INTEGER, terms TEXT NOT NULL, roots TEXT NOT NULL) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS research_journal_venue ON research_journal_works(venue,published);
DELETE FROM research_journal_works WHERE NOT EXISTS (
 SELECT 1 FROM research_summary_publication_base b WHERE b.id=research_journal_works.id AND b.group_id=b.id
 AND NOT b.retracted AND b.published BETWEEN '2023' AND date('now'));
INSERT INTO research_journal_works
WITH families AS MATERIALIZED (
 SELECT id, CASE id WHEN 'saint-mary-langhorne' THEN 'trinity-health-mid-atlantic'
 WHEN 'university-of-the-sciences' THEN 'saint-josephs-university'
 ELSE coalesce(json_extract(record,'$.parent'),id) END root FROM research_institutions
), mentions AS MATERIALIZED (
 SELECT b.group_id,json_group_array(DISTINCT r.root ORDER BY r.root) roots
 FROM research_summary_publication_base b JOIN research_facets f ON f.id=b.id AND f.field='institution'
 JOIN families r ON r.id=f.value
 WHERE NOT b.retracted AND b.published BETWEEN '2023' AND date('now') GROUP BY b.group_id
)
SELECT b.id,b.published,b.venue,l.topic,l.title,json_extract(l.record,'$.type'),json_extract(l.record,'$.author_count'),
 coalesce(json_extract(l.record,'$.terms'),'[]'),coalesce(m.roots,'[]')
FROM research_summary_publication_base b JOIN research_listings l ON l.id=b.id LEFT JOIN mentions m ON m.group_id=b.id
WHERE b.group_id=b.id AND NOT b.retracted AND b.published BETWEEN '2023' AND date('now')
ON CONFLICT(id) DO UPDATE SET published=excluded.published,venue=excluded.venue,topic=excluded.topic,
 title=excluded.title,type=excluded.type,authors=excluded.authors,terms=excluded.terms,roots=excluded.roots
WHERE (published,venue COLLATE BINARY,topic,title,type,authors,terms,roots) IS NOT
 (excluded.published,excluded.venue,excluded.topic,excluded.title,excluded.type,excluded.authors,excluded.terms,excluded.roots);
INSERT INTO research_summary_publications SELECT 'journal-index',first,date('now'),1 FROM research_summary_kinds
 WHERE scope_field='snapshot' AND scope_value='' AND kind='directory';
-- Between papers needs exact membership, including headings omitted by keyword search.
-- Match the reader's first 12 terms, trim and case rules. Each sorted page holds at
-- most 256 IDs. Four disjoint ranges keep each sort under the loader's memory limit.
-- Stage vanished pages as empty, then prune. An unchanged page costs no rewrite.
CREATE TABLE IF NOT EXISTS research_journal_terms(
 term TEXT NOT NULL, part INTEGER NOT NULL, ids TEXT NOT NULL, PRIMARY KEY(term,part)
) WITHOUT ROWID;
WITH grouped AS MATERIALIZED (
 SELECT term,part,json_group_array(id ORDER BY id) ids FROM (
  SELECT lower(trim(t.value)) term,j.id,
     (row_number() OVER (PARTITION BY lower(trim(t.value)) ORDER BY j.id)-1)/256 part
  FROM research_journal_works j CROSS JOIN json_each(j.terms) t
  WHERE lower(trim(t.value))<'e' AND t.key<12 AND lower(trim(t.value))<>''
  GROUP BY term,j.id
 )
 GROUP BY term,part
)
INSERT INTO research_journal_terms
SELECT term,part,ids FROM grouped
UNION ALL SELECT term,part,'[]' FROM (
 SELECT term,part FROM research_journal_terms WHERE term<'e'
 EXCEPT SELECT term,part FROM grouped
) WHERE 1
ON CONFLICT(term,part) DO UPDATE SET ids=excluded.ids WHERE research_journal_terms.ids<>excluded.ids;

WITH grouped AS MATERIALIZED (
 SELECT term,part,json_group_array(id ORDER BY id) ids FROM (
  SELECT lower(trim(t.value)) term,j.id,
     (row_number() OVER (PARTITION BY lower(trim(t.value)) ORDER BY j.id)-1)/256 part
  FROM research_journal_works j CROSS JOIN json_each(j.terms) t
  WHERE lower(trim(t.value))>='e' AND lower(trim(t.value))<'m' AND t.key<12 AND lower(trim(t.value))<>''
  GROUP BY term,j.id
 )
 GROUP BY term,part
)
INSERT INTO research_journal_terms
SELECT term,part,ids FROM grouped
UNION ALL SELECT term,part,'[]' FROM (
 SELECT term,part FROM research_journal_terms WHERE term>='e' AND term<'m'
 EXCEPT SELECT term,part FROM grouped
) WHERE 1
ON CONFLICT(term,part) DO UPDATE SET ids=excluded.ids WHERE research_journal_terms.ids<>excluded.ids;

WITH grouped AS MATERIALIZED (
 SELECT term,part,json_group_array(id ORDER BY id) ids FROM (
  SELECT lower(trim(t.value)) term,j.id,
     (row_number() OVER (PARTITION BY lower(trim(t.value)) ORDER BY j.id)-1)/256 part
  FROM research_journal_works j CROSS JOIN json_each(j.terms) t
  WHERE lower(trim(t.value))>='m' AND lower(trim(t.value))<'s' AND t.key<12 AND lower(trim(t.value))<>''
  GROUP BY term,j.id
 )
 GROUP BY term,part
)
INSERT INTO research_journal_terms
SELECT term,part,ids FROM grouped
UNION ALL SELECT term,part,'[]' FROM (
 SELECT term,part FROM research_journal_terms WHERE term>='m' AND term<'s'
 EXCEPT SELECT term,part FROM grouped
) WHERE 1
ON CONFLICT(term,part) DO UPDATE SET ids=excluded.ids WHERE research_journal_terms.ids<>excluded.ids;

WITH grouped AS MATERIALIZED (
 SELECT term,part,json_group_array(id ORDER BY id) ids FROM (
  SELECT lower(trim(t.value)) term,j.id,
     (row_number() OVER (PARTITION BY lower(trim(t.value)) ORDER BY j.id)-1)/256 part
  FROM research_journal_works j CROSS JOIN json_each(j.terms) t
  WHERE lower(trim(t.value))>='s' AND t.key<12 AND lower(trim(t.value))<>''
  GROUP BY term,j.id
 )
 GROUP BY term,part
)
INSERT INTO research_journal_terms
SELECT term,part,ids FROM grouped
UNION ALL SELECT term,part,'[]' FROM (
 SELECT term,part FROM research_journal_terms WHERE term>='s'
 EXCEPT SELECT term,part FROM grouped
) WHERE 1
ON CONFLICT(term,part) DO UPDATE SET ids=excluded.ids WHERE research_journal_terms.ids<>excluded.ids;
DELETE FROM research_journal_terms WHERE ids='[]';
-- Shelves group journal names case insensitively. A new selection can reuse the
-- title totals while preserving the spelling chosen from the venue index.
INSERT INTO research_summary_publications
SELECT 'journal-shelf',venue,'',count(*) FROM research_journal_works INDEXED BY research_journal_venue
WHERE venue IS NOT NULL AND type<>'preprint' GROUP BY venue;
-- Keep the total for each topic even when no root institution is named. The
-- other rows store [root, all topics at that root, distinct papers on this topic].
INSERT INTO research_summary_publications
WITH cutoff AS (SELECT substr(other,1,4) yr FROM research_summary_publications WHERE field='journal-index'),
counts AS (
 SELECT j.topic,f.value root,count(*) n,count(DISTINCT j.id) papers
 FROM research_journal_works j CROSS JOIN json_each(j.roots) f
 WHERE j.published<(SELECT yr FROM cutoff) GROUP BY j.topic,f.value
)
SELECT 'journal-topic',topic,json_array(root,sum(n) OVER (PARTITION BY root),papers),n FROM counts
UNION ALL
SELECT 'journal-topic',topic,'',count(*) FROM research_journal_works
WHERE published<(SELECT yr FROM cutoff) GROUP BY topic;
-- Version 1 supplies works only. Publish version 2 once all three projections
-- reflect the same generation. An older writer will restore version 1.
UPDATE research_summary_publications SET n=2 WHERE field='journal-index';
-- End journal drawing.
-- Written last for this table: the pages read it only once the total is there.
INSERT INTO research_summary_publications SELECT 'total','','',count(DISTINCT group_id) FROM research_summary_publication_base;
DROP TABLE research_summary_publication_base;
-- Listings published, pushed, updated or released in the seven days before this refresh: the
-- home page's "new or updated this week". Only full dates count; a year or month is too coarse.
INSERT INTO research_summary_kinds SELECT 'week','',kind,count(DISTINCT group_id),date('now','-6 days'),date('now'),max(activity),count(*) FROM research_visible WHERE length(activity)=10 AND activity>=date('now','-6 days') AND activity<=date('now') GROUP BY kind;
-- Facet pairs in the two default orders. Pages use activity and JSON clients use added.
-- Keep 100 pages of ids per row. Counts are by kind, including distinct works per kind.
-- The 0059 generation ties every row to the exact membership, even during refresh.
CREATE TABLE IF NOT EXISTS research_pair_pages(
 pair TEXT NOT NULL, kind TEXT NOT NULL, block INTEGER NOT NULL, generation TEXT NOT NULL,
 counts TEXT NOT NULL, ids TEXT NOT NULL, added_ids TEXT NOT NULL, PRIMARY KEY(pair,kind,block)) WITHOUT ROWID;
DELETE FROM research_pair_pages;
INSERT INTO research_pair_pages
WITH members AS MATERIALIZED (
 SELECT json_array(a.field,a.value,b.field,b.value) pair,v.kind,v.id,v.activity,v.added,v.group_id
 FROM research_facets a JOIN research_facets b ON b.id=a.id AND a.field<b.field
 JOIN research_visible v ON v.id=a.id
 WHERE a.field IN ('county','institution') AND b.field IN ('institution','topic')
), totals AS MATERIALIZED (
 SELECT pair,kind,count(*) n,count(DISTINCT group_id) works FROM members GROUP BY pair,kind
), counts AS (
 SELECT pair,kind,json_array(json_object('kind',kind,'n',n,'works',works)) summary FROM totals
 UNION ALL
 SELECT pair,'',json_group_array(json_object('kind',kind,'n',n,'works',works) ORDER BY n DESC,kind)
 FROM totals GROUP BY pair
), ranked AS MATERIALIZED (
 SELECT pair,kind,id,
  row_number() OVER (PARTITION BY pair,kind ORDER BY activity DESC,id)-1 position,
  row_number() OVER (PARTITION BY pair,kind ORDER BY added DESC,id)-1 added_position
 FROM (SELECT pair,kind,id,activity,added FROM members UNION ALL SELECT pair,'',id,activity,added FROM members)
), blocks AS (
 SELECT pair,kind,position/2400 block,json_group_array(id ORDER BY position) ids
 FROM ranked GROUP BY pair,kind,position/2400
), added_blocks AS (
 SELECT pair,kind,added_position/2400 block,json_group_array(id ORDER BY added_position) added_ids
 FROM ranked GROUP BY pair,kind,added_position/2400
)
SELECT blocks.pair,blocks.kind,blocks.block,s.first,summary,ids,added_ids
FROM blocks JOIN added_blocks USING(pair,kind,block) JOIN counts USING(pair,kind)
JOIN research_summary_kinds s ON s.scope_field='snapshot' AND s.scope_value='' AND s.kind='directory';
-- First-page filter choices and publication figures for lists within insightCap.
-- Such a list fits entirely in block zero. Keep the same distinct-work semantics
-- as matchInsight, including publications grouped with their preprints.
CREATE TABLE IF NOT EXISTS research_pair_insights(
 pair TEXT NOT NULL, kind TEXT NOT NULL, generation TEXT NOT NULL, insights TEXT NOT NULL,
 PRIMARY KEY(pair,kind)) WITHOUT ROWID;
DELETE FROM research_pair_insights;
INSERT INTO research_pair_insights
WITH m AS MATERIALIZED (
 SELECT p.pair,p.kind selection,v.id,v.kind,v.group_id,substr(v.activity,1,4) year,
  (v.kind='publication' AND json_extract(v.record,'$.open_access.url') IS NOT NULL) open
 FROM research_pair_pages p CROSS JOIN json_each(p.ids) j CROSS JOIN research_visible v
 WHERE p.block=0 AND json_array_length(p.ids) BETWEEN 3 AND 600 AND v.id=j.value
), figures AS (
 SELECT m.pair,m.selection,f.field,f.value,count(DISTINCT m.group_id) n
 FROM m JOIN research_facets f ON f.id=+m.id
 WHERE +f.field IN ('institution','topic','county') GROUP BY m.pair,m.selection,f.field,f.value
 UNION ALL SELECT pair,selection,'year',year,count(DISTINCT group_id)
 FROM m WHERE kind='publication' AND year<>'' GROUP BY pair,selection,year
 UNION ALL SELECT pair,selection,'open','',count(DISTINCT group_id) FROM m WHERE open GROUP BY pair,selection
 UNION ALL SELECT pair,selection,'publications','',count(DISTINCT group_id) FROM m WHERE kind='publication' GROUP BY pair,selection
)
SELECT f.pair,f.selection,p.generation,
 json_group_array(json_object('field',f.field,'value',f.value,'n',f.n) ORDER BY f.field,f.value)
FROM figures f JOIN research_pair_pages p ON p.pair=f.pair AND p.kind=f.selection AND p.block=0
GROUP BY f.pair,f.selection;
-- Deep lists and sitemap positions. Build these before the final ready marker.
-- Keep both orders for large individual scopes, with and without a kind filter.
CREATE TABLE IF NOT EXISTS research_list_pages(
 field TEXT NOT NULL, value TEXT NOT NULL, kind TEXT NOT NULL, block INTEGER NOT NULL,
 generation TEXT NOT NULL, ids TEXT NOT NULL, added_ids TEXT NOT NULL,
 PRIMARY KEY(field,value,kind,block)) WITHOUT ROWID;
DELETE FROM research_list_pages;
INSERT INTO research_list_pages
WITH scopes AS (
 SELECT scope_field field,scope_value value,kind FROM research_summary_kinds
 WHERE scope_field IN ('institution','topic','county') AND n>=5000
 UNION ALL
 SELECT scope_field,scope_value,'' FROM research_summary_kinds
 WHERE scope_field IN ('institution','topic','county') GROUP BY scope_field,scope_value HAVING sum(n)>=5000
), members AS (
 SELECT s.field,s.value,s.kind,v.id,v.activity,v.added FROM scopes s
 CROSS JOIN research_facets f ON f.field=s.field AND f.value=s.value
 CROSS JOIN research_visible v ON v.id=f.id AND (s.kind='' OR v.kind=s.kind)
 UNION ALL
 SELECT '','','',id,activity,added FROM research_visible
 UNION ALL
 SELECT '','',kind,id,activity,added FROM research_visible WHERE kind IN ('publication','study')
), ranked AS MATERIALIZED (
 SELECT field,value,kind,id,
  row_number() OVER (PARTITION BY field,value,kind ORDER BY activity DESC,id)-1 pos,
  row_number() OVER (PARTITION BY field,value,kind ORDER BY added DESC,id)-1 added_pos
 FROM members
), blocks AS (
 SELECT field,value,kind,pos/2400 block,json_group_array(id ORDER BY pos) ids
 FROM ranked GROUP BY field,value,kind,pos/2400
), added_blocks AS (
 SELECT field,value,kind,added_pos/2400 block,json_group_array(id ORDER BY added_pos) added_ids
 FROM ranked GROUP BY field,value,kind,added_pos/2400
)
SELECT field,value,b.kind,block,s.first,ids,added_ids
FROM blocks b JOIN added_blocks USING(field,value,kind,block)
JOIN research_summary_kinds s ON s.scope_field='snapshot' AND s.scope_value='' AND s.kind='directory';
CREATE TABLE IF NOT EXISTS research_sitemap_starts(
 kind TEXT NOT NULL, part INTEGER NOT NULL, generation TEXT NOT NULL, first_id TEXT NOT NULL,
 PRIMARY KEY(kind,part)) WITHOUT ROWID;
DELETE FROM research_sitemap_starts;
INSERT INTO research_sitemap_starts
SELECT v.kind,1+pos/5000,s.first,v.id
FROM (SELECT kind,id,row_number() OVER (PARTITION BY kind ORDER BY id)-1 pos
 FROM research_visible WHERE kind IN ('publication','study','dataset')) v
JOIN research_summary_kinds s ON s.scope_field='snapshot' AND s.scope_value='' AND s.kind='directory'
WHERE pos%5000=0;
-- Written last: its presence tells the pages that the refresh finished.
INSERT INTO research_summary_kinds SELECT '','',kind,count(DISTINCT group_id),min(nullif(activity,'')),max(nullif(activity,'')),max(nullif(added,'')),count(*) FROM research_visible GROUP BY kind;
-- Metadata-only updates can keep every total and date unchanged.
INSERT INTO research_summary_kinds VALUES('data','','directory',0,lower(hex(randomblob(16))),NULL,NULL,0);
-- Record the visibility state used to compute these summaries.
INSERT INTO research_summary_kinds SELECT 'visibility','','dataset',0,CAST(EXISTS(SELECT 1 FROM research_visible WHERE kind='dataset') AS TEXT),NULL,NULL,0;

INSERT INTO research_summary_kinds SELECT 'visibility','','regional-data',0,CAST(EXISTS(SELECT 1 FROM research_visible WHERE kind='regional-data') AS TEXT),NULL,NULL,0;
