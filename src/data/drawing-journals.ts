import { count, html } from "../ingest/public-directory-ui";
import { pubPath, rows, type ResearchDb } from "../ingest/public-directory-research";
import { cachedProjection } from "../ingest/public-projection-cache";

export const journalsPath = "/discover/journals";
export const journalsRoute = "/api/directory/drawings/journals";
export const journalFormat = (params: URLSearchParams) => params.get("format");
const modes = {
  journals: "Papers by journal", shelves: "Journal shelves", topics: "Topic leaders",
  words: "Words in titles", between: "Between papers", groups: "Two subjects",
  bylines: "Byline size", books: "Between institutions",
};
type Mode = keyof typeof modes;
type Pickers = Record<string, string>;
type Paper = { id: string; title: string; published: string; venue: string | null; topic: string; authors: number | null; roots: string; detail?: string; byline?: string };
type Mark = { sharedPapers?: number; name: string; a: number; b?: number; text: string; url?: string; key?: string };
type Input = { key: string; label: string; options?: Pickers };
const yearFirst = 2023;
const pageSize = 20;
const bridgeDefaults = { a: "doi:10.1080/15563650.2025.2500601", b: "doi:10.1001/jamadermatol.2024.4253" };
const works = "research_journal_works";
const inFamily = "EXISTS (SELECT 1 FROM json_each(j.roots) f WHERE f.value=?)";
const venues = "j.venue IN (?,?) AND j.type<>'preprint'";
const controls: Record<Mode, string[]> = {
  journals: ["a","b","include","pick","topic"], shelves: ["search","pick"],
  topics: ["topic","pick"], words: ["pick"], between: ["a","b"],
  groups: ["a","b","pick"], bylines: ["a","b","cut","pick"], books: ["a","b","pick"],
};

// The cache holds the selected values, never executable SQL. The count and
// every page of evidence must use the same filters.
function paperFilter(mode: Mode, choices: Pickers) {
  switch (mode) {
    case "journals": return venues + (choices.pick ? " AND " + inFamily : "") +
      (choices.topic ? " AND " + inFamily : "") + (choices.include === "all" ? "" : " AND j.topic NOT IN ('Other science','')");
    case "shelves": return "j.venue=? AND j.type<>'preprint'";
    case "topics": return "j.topic=? AND j.published<?" + (choices.pick ? " AND " + inFamily : "");
    case "bylines": return choices.pick
      ? "j.type='article' AND j.authors BETWEEN ? AND ? AND EXISTS (SELECT 1 FROM json_each(j.terms) t WHERE lower(t.value)=?)"
      : "j.type='article' AND j.authors>=? AND EXISTS (SELECT 1 FROM json_each(j.terms) t WHERE lower(t.value) IN (lower(?),lower(?)))";
    default: return "j.id IN (SELECT value FROM json_each(?))";
  }
}
const topics = ["Neuroscience", "Clinical care", "Public health", "Biomedical and life sciences", "Disease research", "Medical imaging", "Research data", "Rehabilitation and accessibility", "Other science"];
const pct = (n: number, all: number) => all ? (100 * n / all).toFixed(1) + "%" : "No denominator";
const label = (n: number) => count(n) + (n === 1 ? " paper" : " papers");
const url = (params: Pickers, path = journalsPath) => path + "?" + new URLSearchParams(params);
const fold = (s: string) => s.trim().toLowerCase();
const subjects = (s: string) => [...new Set((JSON.parse(s) as string[]).slice(0, 12).map(fold).filter(Boolean))];
const families = (s: string) => JSON.parse(s) as string[];
const bySize = (a: Mark, b: Mark) => b.a - a.a || a.name.localeCompare(b.name);
type Size = { authors: number | null; n: number };
function median(sizes: Size[], n: number) {
  if (!n) return null;
  const at = (i: number) => {
    for (const size of sizes) {
      if (i < size.n) return size.authors!;
      i -= size.n;
    }
    throw new Error("Invalid byline histogram");
  };
  return (at(Math.floor(n / 2)) + at(Math.floor((n - 1) / 2))) / 2;
}
type JournalEdition = { generation: string; day: string; version: number };
const current = async (db: ResearchDb) => (await rows<JournalEdition>(db,
  "SELECT generation,other day,n version FROM research_current_snapshot JOIN research_summary_publications ON field='journal-index' AND value=generation"))[0];
const generic = new Set("humans|female|male|adult|middle aged|animals|aged|child|adolescent|child, preschool|infant|young adult|aged, 80 and over|infant, newborn|mice|rats|pregnancy|dogs|swine|rabbits|united states|treatment outcome|retrospective studies|prospective studies|cross-sectional studies|cohort studies|follow-up studies|longitudinal studies|case-control studies|pilot projects|qualitative research|registries|risk factors|time factors|age factors|sex factors|risk assessment|incidence|prevalence|prognosis|severity of illness index|reproducibility of results|surveys and questionnaires|databases, factual|randomized controlled trials as topic|double-blind method|single-blind method|cross-over studies|research design|odds ratio|disease models, animal|mice, inbred c57bl|mice, knockout|mice, transgenic|rats, sprague-dawley|cell line, tumor".split("|"));

/** One validated release for counts, paper IDs, HTML and downloads. An older refresh drops the marker. */
export async function journalData(db: ResearchDb, params: URLSearchParams) {
  const mode = params.get("mode") || "journals";
  if (!Object.hasOwn(modes, mode)) return;
  let snap;
  try { snap = await current(db); } catch (e) {
    if (/no such (table|view).*research_(current_snapshot|summary_publications)/i.test(String(e))) return;
    throw e;
  }
  if (!snap) return;
  const page = Math.max(1, Math.min(5000, Math.floor(Number(params.get("page"))) || 1));
  // A link with one endpoint and the completed form select the same pair.
  const query: Pickers = mode === "between" ? { mode, ...bridgeDefaults } : { mode };
  for (const key of controls[mode as Mode]) {
    const v = params.get(key)?.trim();
    if (v && v.length <= 256) query[key] = v;
  }
  const edition = snap;
  // A new page needs different papers, but the same title scans, byline
  // histogram, comparisons and totals. Both caches expire with this release.
  const generation = async () => edition.generation;
  const result = await cachedProjection(db.projections, "journal-drawing", [query, page], generation, async () => {
    const summary = await cachedProjection(db.projections, "journal-summary", query, generation,
      () => summarize(db, mode as Mode, query, edition), 3600);
    return evidence(db, summary, page);
  });
  if ((await current(db))?.generation === edition.generation) return result;
}

async function summarize(db: ResearchDb, mode: Mode, params: Pickers, edition: JournalEdition) {
  const { day } = edition;
  const indexed = edition.version === 2;
  const names = Object.fromEntries((await rows<{ id: string; name: string }>(db,
    "SELECT id,json_extract(record,'$.name') name FROM research_institutions WHERE json_extract(record,'$.parent') IS NULL AND id NOT IN ('saint-mary-langhorne','university-of-the-sciences') ORDER BY name")).map(r => [r.id, r.name])) as Pickers;
  const name = (id: string) => Object.hasOwn(names, id) ? names[id] : id;
  const inputs: Input[] = [];
  const choices: Pickers = { mode };
  function input(key: string, title: string, fallback: string, options?: Pickers) {
    inputs.push({ key, label: title, options });
    const selection = params[key];
    return choices[key] = (selection && (!options || Object.hasOwn(options, selection))) ? selection : fallback;
  }
  let pick = params.pick;
  const marks: Mark[] = [];
  let lead = "", note = "", scope = `January ${yearFirst} through ${day}`;
  let values: (number | string)[] = [];
  const detail = new Map<string, string>();
  let endpoints: Paper[] = [];
  let matched: number | undefined;
  let bylineIds: string | undefined;
  const root = (key: string, title: string, fallback: string) => input(key, title, fallback, names);
  const select = (list: string[]) => { matched = list.length; values = [JSON.stringify(list)]; };
  const topicOptions = Object.fromEntries(topics.map(t => [t, t]));
  if (mode === "journals") {
    const venue = input("a", "Journal title", "Nature"), second = input("b", "Second title (optional)", params.a ? "" : "Science (New York, N.Y.)");
    const include = input("include", "Rank by", "health", { health: "Health and life sciences", all: "All subjects" }) === "all";
    values = [venue, second];
    const data = await rows<{ id: string; topic: string; roots: string }>(db, `SELECT id,topic,roots FROM ${works} j WHERE ${venues}`, ...values);
    const counts = new Map<string, [number, number]>(), shared = new Map<string, number>();
    for (const row of data) {
      const roots = families(row.roots), health = row.topic && row.topic !== "Other science";
      // Each work has distinct roots. Count pairs for the selected institution
      // in the same pass and with the same subject filter as the evidence.
      const together = pick && (include || health) && roots.includes(pick);
      for (const id of roots) {
        const n = counts.get(id) ?? [0, 0];
        if (health) n[0]++;
        n[1]++; counts.set(id, n);
        if (together) shared.set(id, (shared.get(id) ?? 0) + 1);
      }
    }
    for (const [key, [a, total]] of counts) marks.push({
      name: name(key), key, a, b: total - a, text: `${count(a)} health · ${count(total)} total`,
      ...(counts.has(pick) && key !== pick ? { sharedPapers: shared.get(key) ?? 0 } : {}),
    });
    marks.sort((a,b) => include ? (b.a + b.b!) - (a.a + a.b!) || bySize(a,b) : bySize(a,b));
    const first = marks[0];
    lead = first && (first.a || include) ? `${first.name} leads with ${label(include ? first.a + first.b! : first.a)} in ${[...new Set([venue, second].filter(Boolean))].join(" and ")}.` : marks.length ? "Only other or unassigned subjects match these journal titles." : "No matching journal titles. Try the shelves for exact spellings.";
    note = "Blue counts papers with a Desk topic other than Other science. Gray adds other or unassigned papers. Count each paper once per institution, even when several are named. Excludes preprints.";
    if (pick && counts.has(pick)) {
      const [left, right] = [pick, params.topic];
      if (right && counts.has(right) && right !== left) {
        values.push(left, right);
      } else values.push(left);
    }
  } else if (mode === "shelves") {
    const search = input("search", "Find a journal by title", "");
    // The selected journal changes the evidence list, but the same search always
    // has the same leaders. Preserve the NOCASE ordering of the venue index.
    const top = indexed
      ? `SELECT value COLLATE NOCASE venue,n FROM research_summary_publications
         WHERE field='journal-shelf' AND instr(lower(value),lower(?))>0`
      : `SELECT venue,count(*) n FROM ${works} WHERE venue IS NOT NULL
         AND type<>'preprint' AND instr(lower(venue),lower(?))>0 GROUP BY venue`;
    const data = await cachedProjection(db.projections, "journal-shelves", search, async () => edition.generation,
      () => rows<{ venue: string; n: number; root: string; papers: number }>(db, `
        WITH top AS MATERIALIZED (${top} ORDER BY n DESC,venue LIMIT 40)
        SELECT t.venue,t.n,f.value root,count(*) papers FROM top t CROSS JOIN ${works} j ON j.venue=t.venue
          CROSS JOIN json_each(j.roots) f WHERE j.type<>'preprint'
        GROUP BY t.venue,f.value ORDER BY t.n DESC,t.venue,papers DESC,root`, search), 3600);
    const leaders = new Map<string, {n: number; top: number; who: string[]}>();
    for (const r of data) {
      const entry = leaders.get(r.venue) ?? { n:r.n,top:r.papers,who:[] as string[] };
      if (entry.top === r.papers) entry.who.push(name(r.root));
      leaders.set(r.venue, entry);
    }
    for (const [key,r] of leaders) marks.push({ key, name:key, a:r.top, b:r.n-r.top, text:`${r.who.join(" and ")} · ${count(r.top)} of ${label(r.n)} (${pct(r.top,r.n)})` });
    lead = "Which institutions appear most often in each journal?";
    note = "Up to 40 matching titles, ordered by papers. Blue shows the leading institution’s share. Each institution gets full credit, so shares can sum above 100%. Ties share the lead. Preprints are excluded.";
    const selectedVenue = leaders.has(pick) ? pick : marks[0]?.name ?? "";
    values = [selectedVenue];
    matched = leaders.get(selectedVenue)?.n;
  } else if (mode === "topics") {
    const topic = input("topic", "Desk topic", "Neuroscience", topicOptions);
    const until = Number(day.slice(0,4));
    scope = `Complete calendar years ${yearFirst}–${until - 1}`;
    // The total row also includes papers without an institution. Each root's
    // denominator spans all topics. Counting those rows together would double count.
    type TopicRank = { id: string; n: number; total: number; papers?: number };
    const [all, ...ranked] = indexed ? await rows<TopicRank & { whole: number }>(db, `
      SELECT other='' AS whole, json_extract(nullif(other,''),'$[0]') id,
        json_extract(nullif(other,''),'$[1]') total, json_extract(nullif(other,''),'$[2]') papers,n
      FROM research_summary_publications WHERE field='journal-topic' AND value=?
      ORDER BY whole DESC,n DESC,id`, topic) : [];
    const stats = all?.whole ? ranked : await rows<TopicRank>(db, `
      SELECT f.value id,count(*) total,sum(topic=?) n FROM ${works} j, json_each(j.roots) f
      WHERE j.published<? GROUP BY f.value HAVING n>0 ORDER BY n DESC,id`, topic, String(until));
    if (all?.whole) matched = ranked.find(r => r.id === pick)?.papers ?? all.n;
    const best = stats.filter(r => r.total >= 100 && r.n >= 10).sort((a,b) => b.n/b.total - a.n/a.total)[0];
    for (const r of stats) marks.push({key:r.id,name:name(r.id),a:r.n,b:r.total-r.n,text:`${count(r.n)} of ${label(r.total)} · ${pct(r.n,r.total)}`});
    const share = marks.find(r => r.key === best?.id);
    lead = marks.length ? `${marks[0].name} leads in ${topic.toLowerCase()} with ${marks[0].text}. ${share ? share.name + " has the largest qualifying share at " + share.text + "." : "No qualifying shares."}` : "No matching papers.";
    note = "Each work uses the Desk topic of its representative record. The share leader needs at least 100 papers overall and 10 on this topic. The blue area shows the topic share.";
    values = [topic, String(until)];
    if (marks.some(m => m.key === pick)) values.push(pick);
  } else if (mode === "words") {
    const series = ["large language model", "machine learning", "deep learning", "artificial intelligence", "neural network", "chatgpt"];
    const [last] = await rows<{day:string|null}>(db,`SELECT max(published) day FROM ${works} WHERE length(published)=10`);
    const latest = last.day ?? day, start = latest.slice(0,4), cutoff = latest.slice(5);
    const data = await rows<{id:string; published:string; title:string}>(db, `SELECT id,published,title FROM ${works}
      WHERE length(published)=10 AND substr(published,6)<=? AND substr(published,1,4) IN ('2023',?)
        AND (title LIKE '%learning%' OR title LIKE '%language%model%' OR title LIKE '%artificial%intelligence%'
          OR title LIKE '%neural%network%' OR title LIKE '%chatgpt%' OR title LIKE '%llm%')`, cutoff,start);
    const normalized = data.map(r=>({ ...r, words:r.title.toLowerCase().replace(/[^a-z0-9]+/g, " ").replace(/\bllms?\b/g, "large language model") }))
      .filter(r=>series.some(word=>r.words.includes(word)));
    const years = [...new Set(["2023",start])];
    for (const word of series) {
      const hits = years.map(y => {
        const all = normalized.filter(r=>r.published.startsWith(y)), n = all.filter(r=>r.words.includes(word)).length;
        return { value: all.length ? n / all.length : 0, text:`${y} · ${count(n)} of ${count(all.length)} (${pct(n,all.length)})` };
      });
      marks.push({key:word,name:word,a:hits[0].value,b:hits.at(-1)!.value,text:hits.map(h=>h.text).join(" → ")});
    }
    lead = "Which phrases appear in titles about artificial intelligence?";
    scope = `January 1 through ${new Date(latest+"T00:00Z").toLocaleDateString("en-US",{month:"long",day:"numeric",timeZone:"UTC"})} in ${years.join(" and ")}`;
    note = "Denominator includes fully dated titles containing at least one phrase shown. Punctuation becomes spaces. LLM and LLMs count as large language model. Phrases can overlap. This is a title search, not a classification of the field.";
    select(normalized.filter(r=>!series.includes(pick) || r.words.includes(pick)).map(r=>r.id));
  } else if (mode === "between") {
    const a = input("a","First work ID",bridgeDefaults.a), b = input("b","Second work ID",bridgeDefaults.b);
    const ends = await rows<Paper & { terms:string }>(db,`SELECT * FROM ${works} WHERE id IN (?,?) ORDER BY id=? DESC`,a,b,a);
    endpoints = ends;
    const [left,right] = ends.map(p=>subjects(p.terms).filter(w=>!generic.has(w)));
    const sides = [left?.filter(w=>!right?.includes(w)) ?? [],right?.filter(w=>!left?.includes(w)) ?? []];
    if (sides.every(s=>s.length)) {
      // The index narrows the IDs. Read the original terms again for the same
      // spelling, order, title exclusions and evidence as older snapshots.
      const candidates = indexed ? `j.id IN (
        SELECT x.value FROM research_journal_terms i CROSS JOIN json_each(i.ids) x WHERE i.term IN side
        INTERSECT
        SELECT x.value FROM research_journal_terms i CROSS JOIN json_each(i.ids) x
        WHERE i.term IN (SELECT term FROM both_sides EXCEPT SELECT term FROM side)
      ) AND ` : "";
      const records = await rows<{id:string; l:string; r:string}>(db,`WITH
        side AS MATERIALIZED (SELECT value term FROM json_each(?)),
        both_sides AS MATERIALIZED (SELECT value term FROM json_each(?))
        SELECT j.id,group_concat(DISTINCT CASE WHEN lower(trim(t.value)) IN side THEN t.value END) l,group_concat(DISTINCT CASE WHEN lower(trim(t.value)) NOT IN side THEN t.value END) r
        FROM ${works} j CROSS JOIN json_each(j.terms) t
        WHERE ${candidates}t.key<12 AND lower(trim(t.value)) IN both_sides AND j.id NOT IN (?,?) AND lower(rtrim(j.title,'. ')) NOT IN (lower(rtrim(?,'. ')),lower(rtrim(?,'. ')))
        GROUP BY j.id HAVING l IS NOT NULL AND r IS NOT NULL ORDER BY j.published DESC,j.id`,
        JSON.stringify(sides[0]),JSON.stringify(sides.flat()),a,b,ends[0].title,ends[1].title);
      for (const row of records) detail.set(row.id, `${row.l} ↔ ${row.r}`);
    }
    lead = ends.length===2 ? `${label(detail.size)} ${detail.size===1?"bridges":"bridge"} the two records using up to 12 headings per work.` : "Choose two different, available work IDs.";
    note = "Each bridge contains a distinct heading unique to each endpoint. Shared headings, common demographic and study labels, and titles matching either endpoint are excluded. Only the first 12 stored headings are checked. More complete indexing could change the result.";
    select([...detail.keys()]);
  } else if (mode === "groups") {
    const a = input("a","First title fragment","readmission"), b = input("b","Second title fragment","staffing");
    const data = await rows<{ id:string; roots:string; x:number; y:number }>(db,`SELECT id,roots,instr(lower(title),lower(?))>0 x,
      instr(lower(title),lower(?))>0 y FROM ${works} WHERE x OR y LIMIT 5001`,a,b);
    const broad = data.length > 5000;
    if (broad) data.length = 0;
    const pairs = new Map<string,{n:number;x:number;y:number;ids:string[]}>();
    for (const r of data) {
      const f = families(r.roots);
      for (let i=0;i<f.length;i++) for (const other of f.slice(i+1)) {
        const key = f[i]+"~"+other, p = pairs.get(key) ?? {n:0,x:0,y:0,ids:[] as string[]};
        p.n++; p.x+=r.x; p.y+=r.y; p.ids.push(r.id); pairs.set(key,p);
      }
    }
    const inside = new Set<string>();
    for (const [key,p] of pairs) if (fold(a)!==fold(b) && p.n>=3 && p.x && p.y) {
      for (const id of p.ids) inside.add(id);
      marks.push({name:key.split("~").map(name).join(" and "),key,a:p.n,text:`${label(p.n)} · ${a} ${p.x} · ${b} ${p.y}`});
    }
    marks.sort(bySize);
    lead = broad ? "More than 5,000 papers match. Enter narrower title fragments to compare pairs." : fold(a)===fold(b) ? "Choose two different title fragments." : `${count(marks.length)} institutional pairs appear on both subjects. ${label(data.length-inside.size)} fall outside these pairs.`;
    note = "A pair must appear together on at least three different papers with either title fragment, including at least one for each. One title may match both. These co-mentions can reflect one affiliation. They do not establish a team or resolve author identities.";
    const outside = data.filter(r=>!inside.has(r.id)).map(r=>r.id);
    if (!broad) marks.push({name:"Outside qualifying pairs",key:"outside",a:outside.length,text:label(outside.length)});
    select(pick==="outside" ? outside : pairs.has(pick) && marks.some(m=>m.key===pick) ? pairs.get(pick)!.ids : data.map(r=>r.id));
  } else if (mode === "bylines") {
    const a = input("a","First subject heading","Alzheimer Disease"), b = input("b","Second subject heading","Depression");
    const cut = Number(input("cut","Minimum authors","10",{"2":"2","5":"5","10":"10","20":"20","30":"30"}));
    // Follow SQLite lower() for heading comparisons. It folds ASCII only.
    // Keep the old Unicode-lowercase selection links when unambiguous.
    const words = [...new Set([a,b].map(word => word.replace(/[A-Z]/g, letter => letter.toLowerCase())))];
    const bands = [[1,1],[2,4],[5,9],[10,19],[20,29],[30,Infinity]] as const;
    const options = words.flatMap(word => bands.map(([low,high]) => ({
      key: `${word}|${low}`, args: [low, Number.isFinite(high) ? high : Number.MAX_SAFE_INTEGER, word],
    })));
    const selected = options.find(r => r.key===pick) ?? options.find(r => fold(r.key)===pick);
    if (selected) pick = selected.key;
    values = selected?.args ?? [cut,a,b];
    // The heading index covers the first twelve terms. Include longer records
    // separately and recheck every heading. Broad headings favor the full scan.
    const narrow = indexed && !words.some(word => generic.has(word));
    const scope = narrow ? `j.id IN (
      SELECT x.value FROM research_journal_terms h CROSS JOIN json_each(h.ids) x WHERE h.term IN (lower(?),lower(?))
      UNION ALL SELECT id FROM research_journal_works WHERE type='article' AND json_array_length(terms)>12
    ) AND ` : "";
    // Retain a small, complete set of IDs for this selection when the histogram
    // has already found them. Bound the JSON before aggregation. Large results
    // and any omitted IDs keep the original live page query.
    const target = selected ? "authors BETWEEN ? AND ? AND term=?" : "authors>=?";
    const data = await rows<Size & { term: string | null; ids: string | null }>(db,`WITH hits AS MATERIALIZED (
        SELECT DISTINCT j.id,lower(t.value) term,j.authors FROM ${works} j, json_each(j.terms) t
        WHERE ${scope}j.type='article' AND lower(t.value) IN (lower(?),lower(?)))
      SELECT term,authors,count(*) n,NULL ids FROM hits GROUP BY term,authors
      UNION ALL SELECT NULL,NULL,count(DISTINCT id),(
        SELECT CASE WHEN count(*)<=1024 THEN json_group_array(id) END FROM (
          SELECT DISTINCT id FROM hits WHERE ${target}
            AND length(CAST(json_quote(id) AS BLOB))<=96 LIMIT 1025
        )
      ) FROM hits WHERE authors>=?
      ORDER BY term,authors`,...(narrow ? [a,b] : []),a,b,...(selected?.args ?? [cut]),cut);
    const { n: qualifying, ids } = data.find(r=>r.term===null)!;
    const headlines = [];
    const sum = (items:Size[]) => items.reduce((total,r)=>total+r.n,0);
    for (const word of words) {
      const set = data.filter(r=>r.term===word), sizes = set.filter(r=>(r.authors??0)>0);
      const m = median(sizes,sum(sizes));
      headlines.push(`${word.replace(/^[a-z]/, letter => letter.toUpperCase())} · ${m===null ? "median unavailable" : "median " + m + " authors"} (${count(sum(sizes))} of ${label(sum(set))} with a count)`);
      for (const [low,high] of bands) {
        const n=sum(sizes.filter(r=>r.authors!>=low && r.authors!<=high));
        const key=word+"|"+low;
        marks.push({name:`${word} · ${low===high ? low : high===Infinity?"30+":low+"–"+high} authors`,a:n,text:label(n),key});
      }
    }
    lead = headlines.join(". ") + ".";
    note = `Articles with exact subject headings. The histogram uses every known size. ${label(qualifying)} across either heading have at least ${cut} authors. Open a paper’s stored byline for regional flags. A partial byline can undercount local affiliations.`;
    matched = marks.find(m=>m.key===pick)?.a ?? qualifying;
    if (ids && JSON.parse(ids).length === matched) bylineIds = ids;
  } else {
    const a = root("a","First institution","main-line-health"), b = root("b","Second institution","wistar");
    const set = await rows<{id:string;roots:string}>(db,`SELECT id,roots FROM ${works} j WHERE json_array_length(roots)>1 AND (${inFamily} OR ${inFamily})`,a,b);
    const direct:string[]=[], links=new Map<string,{l:number;r:number;ids:string[]}>();
    for (const row of set) {
      const f=families(row.roots), left=f.includes(a), right=f.includes(b);
      if (left && right) direct.push(row.id);
      for (const key of f) if (key!==a && key!==b) {
        const link=links.get(key) ?? {l:0,r:0,ids:[] as string[]};
        if (left) link.l++; if (right) link.r++; if (left && right) link.ids.push(row.id);
        links.set(key,link);
      }
    }
    for (const [key,link] of links) if (a!==b && link.l && link.r) marks.push({key,name:name(key),a:link.ids.length,b:Math.min(link.l,link.r),text:`${label(link.ids.length)} naming all three · pair counts ${count(link.l)} and ${count(link.r)}`});
    marks.sort((x,y)=>y.a-x.a || y.b!-x.b! || bySize(x,y));
    lead = a===b ? "Choose two different institutions." : `${label(direct.length)} ${direct.length===1?"names":"name"} both ${name(a)} and ${name(b)}. ${marks.length ? marks[0].name+" appears on "+label(marks[0].a)+" with both." : ""}`;
    note = "Ranked by papers naming all three, then by the smaller pair count. Pair counts follow the selected order and can involve entirely different papers. A third institution is not evidence of mediation.";
    select(a===b?[]:links.get(pick)?.ids ?? direct);
  }
  const selected = marks.find(m=>m.key && m.key===pick) ?? (mode==="shelves"?marks[0]:undefined);
  if (selected?.key) choices.pick = selected.key;
  const together = mode==="journals" && selected && marks.find(m=>m.key===params.topic && m!==selected);
  if (together && together.key) choices.topic = together.key;
  const total = matched ?? (await rows<{n:number}>(db,`SELECT count(*) n FROM ${works} j WHERE ${paperFilter(mode, choices)}`,...values))[0].n;
  const selection = (selected?.name ?? (mode==="bylines" ? `At least ${choices.cut} authors` : "")) + (together ? " and "+together.name : "");
  return { view: {mode,choices,inputs,day,scope,lead,note,marks,selection,endpoints,names,total},
    values, bylineIds, details: Object.fromEntries(detail) };
}

async function evidence(db: ResearchDb, summary: Awaited<ReturnType<typeof summarize>>, page: number) {
  const { view, values, details } = summary;
  const { mode, choices } = view;
  const ids = mode==="bylines" ? summary.bylineIds : undefined;
  const filter = (ids ? "j.id IN (SELECT value FROM json_each(?)) AND " : "") + paperFilter(mode, choices);
  const marks = [...view.marks];
  const papers = await rows<Paper>(db,`SELECT j.id,j.title,j.published,j.venue,j.topic,j.authors,j.roots
      ${mode==="bylines" ? ",json_extract(l.record,'$.authors') byline" : ""}
    FROM ${works} j CROSS JOIN research_visible l ON l.id=j.id AND l.kind='publication'
    WHERE ${filter} ORDER BY j.published DESC,j.id LIMIT ? OFFSET ?`, ...(ids ? [ids] : []),...values,pageSize,(page-1)*pageSize);
  for (const p of papers) {
    if (Object.hasOwn(details, p.id)) p.detail = details[p.id];
    if (mode==="between") marks.push({name:p.title,url:pubPath(p.id),a:1,text:p.detail!});
  }
  return { ...view, marks, papers, page };
}

type Report = NonNullable<Awaited<ReturnType<typeof journalData>>>;
const cell = (value: string|number|null) => {
  const text = String(value??"");
  return '"' + (/^[\s]*[=+@-]/.test(text) ? "'" : "") + text.replaceAll('"','""') + '"';
};
export function journalCsv(r: Report, records: boolean) {
  const source = url({...r.choices,page:String(r.page)});
  const fields: Record<Mode,string[]> = {
    journals:["Health and life sciences","Other or unassigned"], shelves:["Leading institution","Remaining papers"],
    topics:["On topic","Other topics"], words:["First year fraction","Last year fraction"],
    between:["Work count",""], groups:["Distinct works",""], bylines:["Articles",""], books:["All three","Smaller pair"]
  };
  const data = records
    ? [["Work ID","Published","Title","Venue","Topic","Author count","Institution IDs","Matched headings","Record"],
       ...r.papers.map(p=>[p.id,p.published,p.title,p.venue,p.topic,p.authors,families(p.roots).join("; "),p.detail??"",pubPath(p.id)])]
    : [["Label","Measure",...fields[r.mode],"Selection ID","Link"], ...r.marks.map(m=>[m.name,m.text,m.a,m.b??"",m.key??"",m.url??url({...r.choices,pick:m.key??"",...(r.mode==="journals"?{topic:""}:{})})])];
  return data.map((row,i)=>[...row,...(i ? [r.day,r.scope,r.note,source] : ["Snapshot","Period","Definition","View"])].map(cell).join(",")).join("\r\n")+"\r\n";
}

// Scanning forward and back should produce the same first-page link as a
// selection. Keep the CSV's explicit source address and page number intact.
function viewUrl(params: Pickers) {
  return url(Object.fromEntries(Object.entries(params).filter(([key, value]) =>
    !(key === "page" && value === "1") && !(!value && (key === "pick" || key === "topic" || key === "search")))));
}

function pairPicker({ mode, choices, marks, names }: Report) {
  if (mode !== "journals" || !choices.pick || marks.length < 2) return "";
  const fields = ["mode","a","b","include","pick"].map(key =>
    `<input type="hidden" name="${key}" value="${html(choices[key])}">`).join("");
  const options = marks.filter(m => m.key !== choices.pick).map(m =>
    `<option value="${html(m.key!)}"${m.key===choices.topic?" selected":""}>${html(m.name)} · ${label(m.sharedPapers!)}</option>`).join("");
  return `<details class="adjust"><summary>Compare ${html(names[choices.pick] ?? choices.pick)} with another institution</summary>
    <form action="${journalsPath}#journal-evidence" method="get">${fields}
      <label>Second institution<select name="topic" required><option value="">Choose an institution</option>${options}</select></label>
      <button type="submit" class="button primary">Show shared papers</button>
    </form></details>`;
}

function journalGraphics(r: Report) {
  const { mode, choices, marks } = r;
  const scale = Math.max(1,...marks.map(m=>m.a+(m.b??0)));
  const displays = marks.map((m,i)=>{
    const href = m.url ?? viewUrl({...choices,pick:m.key!,...(mode==="journals"?{topic:""}:{})})+"#journal-evidence";
    const x = mode==="words" ? m.a : m.a/(mode==="topics"||mode==="shelves"?m.a+(m.b??0)||1:scale);
    const y = mode==="words" ? m.b! : (m.b??0)/scale;
    const visual = mode==="between" ? `<i class="fold">${i+1}</i>` : mode==="books" ? `<i class="book">${count(m.a)}</i>`
      : mode==="groups" ? `<i class="round">${count(m.a)}</i>`
      : `<i class="bar" style="--a:${(100*x).toFixed(3)}%;--b:${(100*y).toFixed(3)}%"><i></i><i></i></i>`;
    let joint = "";
    if (m.sharedPapers !== undefined) {
      const text = `${label(m.sharedPapers)} with ${html(r.names[choices.pick] ?? choices.pick)}`;
      joint = m.sharedPapers
        ? `<a class="joint" href="${html(viewUrl({...choices,topic:m.key!}))}#journal-evidence">${text}</a>`
        : `<span class="joint">${text}</span>`;
    }
    return `<li><a class="entry" href="${html(href)}"${m.key && choices.pick===m.key?' aria-current="true"':""}>
      <span class="label">${html(m.name)}</span><span aria-hidden="true" class="art">${visual}</span>
      <span class="read">${html(m.text)}</span></a>${joint}</li>`;
  }).join("");
  return displays ? `<ol class="display ${mode} ${choices.include==="all"?"all":""}">${displays}</ol>` : "<p>No matches for this selection.</p>";
}

export function renderJournals(r?:Report) {
  const title = "Journals and papers";
  const head = `<header class="entity-head"><nav class="breadcrumb" aria-label="Breadcrumb"><a href="/discover/works">Directory</a></nav><h1>${title}</h1></header>`;
  const summary = "Follow a journal, compare topics and inspect the papers behind institutional counts in the Delaware Valley.";
  const base = { title,summary,path:journalsPath };
  if (!r) return {...base,content:`<div class="frame page">${head}<p>The journal index is being refreshed. <a href="/discover/works?kind=publication">Browse publications</a> or <a href="/discover/connections">see institutional connections</a>.</p></div>`};
  const {mode,choices,page,total} = r;
  const selectedFields = r.inputs.filter(f=>choices[f.key] && f.key!=="include").map(f=>f.options?.[choices[f.key]] ?? choices[f.key]);
  const caption = mode==="journals" ? "Change journal titles" : mode==="shelves" ? "Search all titles" : "Change comparison";
  const nav = Object.entries(modes).map(([id,label])=>`<a href="${html(url({mode:id}))}" ${id===mode?'aria-current="page"':""}>${label}</a>`).join("");
  const controls = r.inputs.map(({key,label,options})=>`<label>${html(label)}${options ? `<select name="${key}">${Object.entries(options).map(([v,n])=>`<option value="${html(v)}"${choices[key]===v?" selected":""}>${html(n)}</option>`).join("")}</select>` : `<input name="${key}" maxlength="256" value="${html(choices[key])}">`}</label>`).join("");
  const form = controls ? `<details class="adjust"><summary>${caption}${selectedFields.length && mode!=="journals" && mode!=="between" ? " · "+html(selectedFields.join(" / ")) : ""}</summary><form method="get" action="${journalsPath}"><input type="hidden" name="mode" value="${mode}">${controls}<button class="button primary" type="submit">Compare</button></form></details>`:"";
  const get = (kind:string) => html(url({...choices,page:String(page),format:kind},journalsRoute));
  const link = (p:Paper) => `<a href="${html(pubPath(p.id))}">${html(p.title)}</a>`;
  const article = (p:Paper) => {
    const byline = p.byline ? JSON.parse(p.byline) as {name:string;regional?:boolean}[] : [];
    const regional = byline.filter(a=>a.regional===true).length;
    return `<li><strong>${link(p)}</strong><p>${html([p.published,p.venue,p.topic].filter(Boolean).join(" · "))}</p>
      ${p.detail?`<p>${html(p.detail)}</p>`:""}<p>${html(families(p.roots).map(id=>r.names[id]??id).join(" · "))}</p>
      ${mode==="bylines"?`<details><summary>${p.authors===null?"Unknown author count":count(p.authors)+" authors"} · ${regional} regional flags among ${byline.length} stored names</summary>${html(byline.map(a=>a.name+(a.regional?" (regional)":"")).join(", "))}</details>`:""}
      <small>Work ID ${html(p.id)} · <a href="${html(url({mode:"between",a:p.id}))}">Compare headings</a></small></li>`;
  };
  const move = (n:number,text:string)=>`<a href="${html(viewUrl({...choices,page:String(n)}))}#journal-evidence">${text}</a>`;
  const content = `<div class="frame page">${head}
    <section class="drawing" data-drawing="journals" data-from="${journalsRoute}"><div class="app journal">
    <nav aria-label="Publication comparisons">${nav}</nav>
    <p class="stamp">${html(r.scope)} · Directory snapshot ${html(r.day)}</p>
    <h2>${html(r.lead)}</h2>
    ${mode==="journals" ? `<a class="switch" href="${html(url({...choices,include:choices.include==="all"?"health":"all"}))}">${choices.include==="all"?"Rank by health and life sciences":"Include other science in the ranking"}</a>`:""}
    ${form}${pairPicker(r)}
    ${r.endpoints.map((p,i)=>`<p>${i+1}. ${link(p)}</p>`).join("")}
    <p>${html(r.note)}</p>
    ${journalGraphics(r)}
    <details><summary>How these papers count</summary><p>Public directory publications from 2023 through the snapshot date. Linked preprints and grouped printings count once. We use the representative record’s date, journal, byline, topic and headings. We exclude retracted records and use affiliations from eligible versions. Schools and hospitals count with their parent institution. Dates refer to publication, not directory listing. Recent years can be incomplete.</p><p><a href="/discover/works?kind=publication">Publication directory</a> · <a href="/discover/connections">Institutional connections</a></p></details>
    ${r.marks.length?`<p><a href="${get("chart")}">Download ${mode==="between"?"these bridges":"comparison"} (CSV)</a></p>`:""}
    <section id="journal-evidence" tabindex="-1"><h2>${label(total)}${r.selection?" · "+html(r.selection):""}</h2>
    ${choices.pick?`<a href="${html(viewUrl({...choices,pick:"",...(mode==="journals"?{topic:""}:{})}))}#journal-evidence">Reset selection</a>`:""}
    ${r.papers.length?`<p>Showing ${count((page-1)*pageSize+1)}–${count((page-1)*pageSize+r.papers.length)} of ${count(total)}, newest first. <a href="${get("records")}">Download this page of papers (CSV)</a></p>
    <ol class="records" start="${(page-1)*pageSize+1}">${r.papers.map(article).join("")}</ol>`:"<p>No papers on this page.</p>"}
    <nav aria-label="Pages of papers">${page>1?move(page-1,"Previous papers"):""}${page*pageSize<total?move(page+1,"Next papers"):""}</nav>
    </section></div></section></div>`;
  return {...base,robots:"noindex, follow",canonical:url({...choices,...(page>1?{page:String(page)}:{})}),content};
}
