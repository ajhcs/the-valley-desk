// Turns the lines of a tax return's list of people into names, roles and dated events. The words as filed stay beside every reading.
import { find, known, rollup, plain, short, show, related, comparableFiler, filerRole } from "../shared/names.js";

/* ---------- dates typed into a title or a name ---------- */
const MONTH = { JAN: 1, FEB: 2, MAR: 3, APR: 4, MAY: 5, JUN: 6, JUL: 7, AUG: 8, SEP: 9, OCT: 10, NOV: 11, DEC: 12 };
const iso = (y, m, d) => (+m < 1 || +m > 12 || (d !== undefined && (+d < 1 || +d > 31)) ? null : `${+y < 100 ? 2000 + +y : +y}-${String(m).padStart(2, "0")}${d ? `-${String(d).padStart(2, "0")}` : ""}`);
/** dayFirst: this filer runs month, day and year together, so 1122 is January 1, 2022. Others write month and year: 1024 is October 2024. */
function when(raw, dayFirst) {
  let m;
  if ((m = raw.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})$/))) return iso(m[3], m[1], m[2]);
  if ((m = raw.match(/^(\d{1,2})\/(\d{4}|\d{2})$/))) return iso(m[2], m[1]);
  if ((m = raw.match(/^([A-Z]{3})[A-Z]* (\d{4}|\d{2})$/))) return MONTH[m[1]] ? iso(m[2], MONTH[m[1]]) : null;
  if ((m = raw.match(/^(\d)(\d\d)$/))) return iso(m[2], m[1]);                                                   // 823 is August 2023
  if (/^\d{4}$/.test(raw) && +raw >= 2015 && +raw <= 2026) return null;                                          // a year alone
  if ((m = raw.match(/^(0\d|1[0-2])(\d\d)$/)) && !(dayFirst && raw[0] === "1" && raw[1] !== "0")) return iso(m[2], m[1]); // 0724 is July 2024
  if ((m = raw.match(/^(\d)(\d)(\d\d)$/))) return iso(m[3], m[1], m[2]);                                         // 2324 is February 3, 2024
  if ((m = raw.match(/^(\d)(\d\d)(\d\d)$/))) return iso(m[3], m[1], m[2]);                                       // 73123 is July 31, 2023
  if ((m = raw.match(/^(\d)(\d)(20\d\d)$/))) return iso(m[3], m[1], m[2]);                                       // 232024 is February 3, 2024
  if ((m = raw.match(/^(\d\d)(\d\d)(\d\d)$/))) return iso(m[3], m[1], m[2]);                                     // 123124 is December 31, 2024
  if ((m = raw.match(/^(\d{1,2})(\d\d)(20\d\d)$/))) return iso(m[3], m[1], m[2]);                                // 8132017 is August 13, 2017
  return null;
}
const DAY = String.raw`(?:(?:JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)[A-Z]* \d{2,4}|\d[\d\/]*)`;
const WORD = new RegExp(String.raw`(?:\b|(?<=[A-Z]))(TERM START|TERM END|UNTIL|THROUGH|THRU|THR|TERMED|TERM|TRM|RETIRED|RETD|DECEASED|DEC'D|DECD|LEFT|END|AS O[FS]|EFFECTIVE|EFF|FROM|START|BEGIN|BEG|AT|TO|S(?= \d{5}$))\.?[\s-]*\(?(${DAY})(?![\d\/])`, "gi");
const SPAN = /\(?\b(\d{1,2}(?:\/\d{1,2}){1,2})-(\d{1,2}(?:\/\d{1,2}){1,2})\)?/g; // (1/1/20-6/30/20) is the part of the year someone served
const LEAVES = new Set(["TERM END", "UNTIL", "THROUGH", "THRU", "THR", "TERMED", "TERM", "TRM", "RETIRED", "RETD", "DECEASED", "DEC'D", "DECD", "LEFT", "END", "TO"]);
const undate = (t) => t.replace(WORD, "").replace(SPAN, "").replace(/\(\s*\)/g, "").replace(/\s*\($/, "").replace(/^[\s,;)&-]+|[\s,;(&-]+$/g, "").trim();
function dates(t, r) {
  const day = /^(210634532|210634562|210635001|223612265|223524939)$/.test(r.ein), out = [];
  for (const m of t.matchAll(WORD)) out.push({ kind: LEAVES.has(m[1].toUpperCase()) ? "out" : "in", date: when(m[2].trim().toUpperCase(), day) });
  /* A span: its first day is no arrival when the return year starts then, and its last no departure when the year ends then. A year written once belongs to both ends. */
  for (const m of t.matchAll(SPAN)) { const yy = m[2].split("/").at(-1), p = m[1].split("/"), q = m[2].split("/"); if (p.length < q.length || (p.length === 2 && q.length === 2 && +p[1] < 13 && +p[1] !== +yy && +q[1] < 13)) continue;
    const a = when(m[1]), b = when(m[2]); if (a && a.slice(0, 7) > r.fy0.slice(0, 7)) out.push({ kind: "in", date: a }); if (b && b.slice(0, 7) !== r.fy1.slice(0, 7)) out.push({ kind: "out", date: b }); }
  for (const m of t.matchAll(/\(7\/1-(\d{1,2}\/\d{1,2}\/\d\d)\)/g)) out.push({ kind: "out", date: when(m[1]) });
  return out.filter((x) => x.date);
}

/* ---------- names ---------- */
const AFTER = /^(MD|DO|JD|LLM|PHD|PHARMD|DRPH|DRNP|DNP|DPN|DHA|DBA|DPM|DMD|DDS|VMD|RN|RNBC|MSRN|MS|MSN|BSN|CRNA|CRNP|MBA|MHA|MPA|MPH|MPP|MPM|MSW|MFA|MLT|MLIS|CPA|CMA|CGMA|CFA|ESQ|ESQUIRE|EDD|FACHE|FACS|FACR|FACP|FAPA|FHFMA|CPFO|ANEF|NHA|NEA-BC|CCNS|CCRN|SPHR|SHRM-SCP|RTT|OTRL|OSF|CSC|RSM|PH|PE|PA|PA-C|RNMSNMBA|RNMBAFACHE|DNPMSNRN|DNPRNFACHE|SP|MDJDMBE|MDPHD|MDPHDMBA|MDMPPMSC|MD-EX|MPANHAFACHE)$/;
/* Words the filer ran together. */
const GLUED = [[/\bDOSTART(?=\s?\d)/, "DO START"], [/JBLABER/, "J BLABER"], [/LKHELIL/, "L KHELIL"], [/SHAIKHDO(?=\b|START)/, "SHAIKH DO "], [/JR ?MD$/, "JR MD"], [/(SHAPIRO|MIRMANESH)MD$/, "$1 MD"], [/ D O$/i, " DO"], [/(KAUTZMAN|CONNERS)[A-Z]+$/, "$1"], [/(MCLAUGHLIN|THIRU|WILLIAMS|CACCHIONE|YEHIA)M[A-Z-]+$/i, "$1"], [/SCUlLIN/, "SCULLIN"], [/\s*-\s*EX OFFICIO$/i, ""], [/^KWOK LUNG HONGCHOY GEORGE$/, "HONGCHOY GEORGE KWOK LUNG"]], TITLED = /^(DR|REV|REVEREND|HON|JUDGE|JUSTICE|MAYOR|PR|CC)$/i;
const KEEP = new Set(["II", "III", "IV"]), up = (w) => w.charAt(0).toUpperCase() + w.slice(1);
const cased = (w) => {
  if (KEEP.has(w.toUpperCase())) return w.toUpperCase(); if (/^[A-Z]$/i.test(w)) return `${w.toUpperCase()}.`; if (/^(JR|SR)$/i.test(w)) return `${up(w.toLowerCase())}.`;
  if (w !== w.toUpperCase()) return w;
  return w.toLowerCase().split(/(-|')/).map(up).join("").replace(/^Mc([a-z])/, (_, c) => `Mc${c.toUpperCase()}`);
};
/* cut: the returns of 2019 break a name off after some 20 letters, often inside a degree: "PETER S AMENTA MD P". */
function nameOf(raw, reversed, cut) {
  let w = undate(GLUED.reduce((t, [a, b]) => t.replace(a, b), cut ? raw.replace(/(?<=\S+ .*\S) ([A-Z]|MB|DD|ES)$/i, "") : raw)).replace(/ - VICE PRES$/i, "").replace(/ DEC'D FEB 25$/i, "").replace(/[.,]/g, "").split(/\s+/).filter(Boolean); let tail = [];
  w = w.filter((x, i) => !(i && AFTER.test(x.toUpperCase())) && !TITLED.test(x)); if (!w.length) return { full: raw, brief: raw, key: raw, last: raw, given: [] };
  if (reversed) { const last = [w.shift()]; if (last[0] === "O'HERN") last.push(w.shift()); while (w.length && /^(JR|SR|II|III)$/i.test(w[0])) tail.push(w.shift()); w = [...w, ...last]; }
  else while (w.length > 2 && /^(JR|SR|II|III|IV)$/i.test(w.at(-1))) tail.unshift(w.pop());
  const last = w.at(-1), first = w.find((x, i) => i < w.length - 1 && x.length > 1) ?? w[0], c = w.map(cased);
  const middle = raw !== raw.toUpperCase() ? w.slice(1, -1).filter((x) => x.length > 2).map((x) => `${cased(x)} `).join("") : "", lead = w[0].length === 1 ? `${cased(w[0])} ` : "";
  return { full: [...c, ...tail.map(cased)].join(" "), brief: `${lead}${cased(first)} ${lead ? "" : middle}${cased(last)}`, key: `${last}|${first.slice(0, 5)}`.toUpperCase(), last: last.toUpperCase(), given: w.slice(0, -1).map((x) => x.toUpperCase()) };
}

/* ---------- roles in plain words ---------- */
/** Offices that two people can hold one after the other: [what the title says, the office]. */
const OFFICE = [
  [/PAOLI/, "President, Paoli Hospital"], [/PRES & CEO MIDATL/, "President, Mid-Atlantic region"], [/SAINT FRANCIS HOSP/, "President, Saint Francis Hospital"], [/DESIGNEE OF MED/, "Board member for the medical staff"], [/CEO DESIGNEE|PENN REP/, "Board member for Penn"], [/MED\.? STAFF/, "Medical staff president"], [/PRES ELEC/, "Board member, president-elect"],
  [/INTERIM PRES.*CEO|INT PRS.*CEO/, "Interim president and chief executive"], [/INTERIM PRES/, "Interim president"], [/INTERIM CEO/, "Interim chief executive"], [/ACTING CEO/, "Acting chief executive"], [/INTERIM CFO/, "Interim chief financial officer"], [/INTERIM CHIEF NURS/, "Interim chief nursing officer"],
  [/INTERIM CMO/, "Interim chief medical officer"], [/CO-CHAIR/, "Co-chair of the board"], [/VICE CHAIR|V CHAIR/, "Vice chair of the board"], [/^(?!.*DEPT|.*DEPARTMENT|.*SURG|.*MEDICINE).*\bCHAIR/, "Chair of the board"],
  [/^COO & ASST/, "Chief operating officer, assistant treasurer"], [/ASS(ISTAN)?T\.? (TREAS|TRS)/, "Assistant treasurer"], [/TREAS/, "Treasurer"], [/^CONT|CONT\./, "Controller"], [/ASS(ISTAN)?T\.? SEC/, "Assistant secretary"], [/SECRETARY/, "Secretary"],
  [/COMMUNICATN/, "Vice president, communications"], [/ALUM REL/, "Vice president, development"], [/CHRO|CHIEF HR|HUMAN RESRC|HR OFF|CHIEF HUMAN RES/, "Head of human resources"],
  [/ASSOC. CNE/, "Associate chief nurse executive"], [/\bCNO\b|CHIEF NURSING/, "Chief nursing officer"], [/\bCMO\b|CHIEF MEDICAL OFF/, "Chief medical officer"], [/DEAN MS/, "Dean of medicine"], [/HOSPITAL PRESIDENT/, "Hospital president"], [/TRUSTEE & PRES/, "President"],
  [/PRES.*(CEO|CHIEF EXEC)|CEO.*PRES/, "President and chief executive"], [/\bCEO\b|CHIEF EXECUTIVE/, "Chief executive"], [/^PRESIDENT/, "President"], [/EVP\/CCO/, "Chief clinical officer"], [/PRES\/COO/, "President and chief operating officer"], [/\bCOO\b|CHIEF OPERATING/, "Chief operating officer"], [/^(?!.*ACO|.*REG).*\bCFO\b|CHIEF FINANCIAL/, "Chief financial officer"], [/CARDIO & SURG/, "Vice president, cardiology and surgery"], [/GEN COUNCIL/, "General counsel"], [/PAL\./, "Medical director, palliative care"],
  [/STRTG OPR/, "Vice president, strategy"], [/PAYER STRAT/, "Vice president, payer strategy"], [/FOUNDATION/, "Vice president, foundation"], [/PRES-BETH/, "President, Bethlehem campus"], [/EVP TJU-PRES/, "President, Jefferson Health"],
  [/^PRES(IDENT)?\.?\s*(,|&|$)|(TRUSTEE|DIRECTOR)[ ,;&-]+PRES|\)PRES$/, "President"], [/EMERITUS/, "Board member emeritus"], [/EX-OFF/, "Board member by office"],
];
const SEAT = /^(?!.*(EXEC[A-Z.]*|MEDICAL|PROGRAM|MANAGING|ADM|NURSING) DIR).*(TRUSTEE|\bTRST|DIRECTOR|^DIR\b|BOARD MEMBER|BD MEM|BRD M|^MEM\b|^MEMBER)/;
const office = (t) => OFFICE.find(([re]) => re.test(t))?.[1] ?? null;
/* The rest of the return, spelled out word by word. */
const LONG = { EVP: "executive vice president", SEVP: "senior executive vice president", SVP: "senior vice president", AVP: "assistant vice president", VP: "vice president", CEO: "chief executive", COO: "chief operating officer", CFO: "chief financial officer", CMO: "chief medical officer", CNO: "chief nursing officer", CIO: "chief information officer", CHRO: "head of human resources", HRO: "human resources officer", CAO: "chief administrative officer", CCO: "chief clinical officer", CDIO: "chief digital and information officer", CPO: "chief people officer", BRD: "board", BD: "board", MEM: "member", DIR: "director", PRES: "president", ASST: "assistant", ASSOC: "associate", SEC: "secretary", TREAS: "treasurer", MED: "medical", DEPT: "department", SR: "senior", EXEC: "executive", OFF: "officer", OPS: "operations", SVCS: "services", SRVCS: "services", SVC: "service", HR: "human resources", DEV: "development", DVLPMT: "development", FDN: "foundation", MKTG: "marketing", COMM: "communications", INNOV: "innovation", INFO: "information", ACCTG: "accounting", QUAL: "quality", PHYS: "physician", TTE: "trustee", GEN: "general", ADMIN: "administrative", STRAT: "strategy", CONTR: "controller", LEGA: "legal officer", CONTSTRUCT: "construction", FAC: "facilities", ADJ: "adjunct", MGMT: "management", MGT: "management", UNIV: "university", RESRCS: "resources", OFCR: "officer", OFFCR: "officer", SERV: "services", SERVS: "services", SVS: "services", FIN: "finance", SFTY: "safety", STRTG: "strategic", PLN: "planning", PPL: "people", INTEG: "integrity", CLO: "chief legal officer", GN: "general", CNSL: "counsel", CSL: "counsel", DEP: "deputy", TRIN: "Trinity", ADM: "administrative", FRMR: "former", KE: "key employee", CLIN: "clinical", PERF: "performance", PAT: "patient", VAL: "value", REL: "relations", RES: "resources", RESOUR: "resources", SECR: "secretary", CONT: "controller", TRS: "treasurer", AMB: "ambulatory", SUPP: "supply", HOSP: "hospital", REV: "revenue", EXC: "excellence", MBR: "member", REG: "regional", ACCT: "accountable", TTEE: "trustee", CHEIF: "chief", POP: "population", REP: "reporting" };
const PROPER = /^(UPHS|HUP|CHOP|TJH|JMG|EMCM|AEMC|MHBC|VWH|CPUP|PSOM|ISC|GME|ER|OB|GYN|FPS|EPP|HQP|ECHA|JHNJ|HRPAS|CV|II|MH|LIFE|CCC|TJU|TJUH|JH|SLHB|SRMC|PRMC|CRMC|LPIH|SCH|MLH|THMA|TH|VB|SH|LMC|ACO|IDN|AMH|CIIO|PA|HPAE)$/, PLACE = /^(TRINITY|BETHLEHEM|MIDATLANTIC|INSPIRA|LOURDES|VOORHEES|MARLTON|WOODBURY|ELMER|VINELAND|LANKENAU|BRYN|MAWR|PAOLI|COOPER|ANDERSON|MOSS|PENN)$/;
const spell = (t) => { const s = undate(t).replace(/EX- OFFICIO/i, "EX-OFFICIO").replace(/&/g, " and ").replace(/,(?=\S)/g, ", ").replace(/\s*[\/;]\s*|\s+-\s+|-\s(?=[A-Z])/gi, ", ").replace(/[A-Za-z']+/g, (w) => { const u = w.toUpperCase(); return LONG[u] ?? (PROPER.test(u) ? u : PLACE.test(u) ? up(w.toLowerCase()) : w.toLowerCase()); }).replace(/\.(?=\s|,|$)/g, "").replace(/\s+/g, " ").replace(/\s,/g, ",").replace(/^[\s,and]*,\s*|^and /, "").trim(); return up(s) || "Role not given"; };

/* ---------- who files ---------- */
/** Every return: one filer, one year. The year is the one the tax year ends in. A hospital goes by its own name; a parent or an outside organization by its legal name, since its hospitals file too. */
export function returns(rows) {
  const by = new Map();
  for (const r of rows) {
    const key = `${r.ein}|${r.fy1.slice(0, 4)}`; if (!by.has(key)) { const id = find(`filing-organization:${r.ein}`), k = id ? known(id) : null, own = comparableFiler(r.ein), runs = related(id ?? "", "files for").map((x) => x.to), kin = runs.find((x) => x !== k && /hospital/.test(x)) ?? k;
      by.set(key, { key, ein: r.ein, year: r.fy1.slice(0, 4), org: r.org, entity: k, kin, own, role: filerRole(r.ein), name: !k ? r.org : own ? plain(k) : show(id), short: !k ? r.org : own ? short(k) : show(id), system: kin ? rollup(kin, "ownership", { on: r.fy1 }) : r.ein, fy0: r.fy0, fy1: r.fy1, object: r.object, url: r.url, payyear: r.payyear, rows: [] }); }
    by.get(key).rows.push(r);
  }
  return by;
}
export const systemName = (id) => show(id);
/** Two spellings of one person on the returns of one filer: the same last name and a first name that starts alike, is the short form of the other, or is the other's middle name. An initial counts only where no first name is written out. One last name may be misspelled when the first is the same. */
const SHORT = { BOB: "ROBERT", BILL: "WILLIAM", MIKE: "MICHAEL", MICK: "MICHAEL", JIM: "JAMES", JOE: "JOSEPH", JACK: "JOHN", CHUCK: "CHARLES", TONY: "ANTHONY", SUE: "SUSAN", LIZ: "ELIZABETH", BETH: "ELIZABETH", DICK: "RICHARD", RICK: "RICHARD", TED: "THEODORE", VINCE: "VINCENT" }, long = (x) => SHORT[x] ?? x;
const oneOff = (a, b) => { if (a.length > b.length) [a, b] = [b, a]; if (b.length - a.length > 1) return false; let i = 0; while (i < a.length && a[i] === b[i]) i++; return a.slice(a.length === b.length ? i + 1 : i) === b.slice(i + 1); }, words = (x) => [...x.given, x.last].sort().join(" "), end = (x) => x.last.split("-").at(-1);
export const alike = (a, b) => { if (a.last !== b.last) return words(a) === words(b) || !!a.given.length && a.given[0].length > 2 && a.given[0] === b.given[0] && a.last.length > 4 && (a.last.slice(0, 4) === b.last.slice(0, 4) && Math.abs(a.last.length - b.last.length) < 3 || end(a).length > 5 && oneOff(end(a), end(b)) || a.last.includes("-") && b.last.includes("-") && oneOff(a.last, b.last)); if (!a.given.length || !b.given.length) return false; const A = a.given.filter((x) => x.length > 1).map(long), B = b.given.filter((x) => x.length > 1).map(long); return A.length && B.length ? A.some((x, i) => B.some((y, k) => (!i || !k) && x.slice(0, 3) === y.slice(0, 3))) : a.given[0][0] === b.given[0][0]; };

/** Every line of one year's returns becomes a person; every date in it an event: { kind: "in" | "out", date, day (whether the date has one), role, office, how, others }. The return ticks board members in a box of its own, so the role says both.
 *  before: people(ein) on the filer's return of the year before, or null. after: the same for the next. Each person gets was and stays: true, false, or null where that return is not here.
 *  how: "role" another role on the same line has no such date; "paid" the filer already paid them before the year they began; "last" already on the filer's return of the year before; "else" also on another return of the same year; "none". */
export function read(rows) {
  return rows.map((r) => { const n = nameOf(r.person, r.ein === "231352685" && r.fy1 >= "2023", r.fy1 < "2020"); const p = { ...r, name: n.full, brief: n.brief, key: n.key, last: n.last, given: n.given, board: /trustee_or_director/.test(r.roles ?? ""), events: [] }; return p; });
}
export function connect(list, before, after) {
  const names = new Map(); for (const p of list) names.set(p.key, [...(names.get(p.key) ?? []), p]);
  for (const p of list) {
    const was = before(p.ein), next = after(p.ein); p.was = was ? was.some((x) => alike(x, p)) : null; p.stays = next ? next.some((x) => alike(x, p)) : null;
    p.others = names.get(p.key).filter((x) => x.ein !== p.ein); const T = (p.title ?? "").toUpperCase(); p.role = spell(p.title ?? "");
    const parts = T.split(/;|(?<=\d\))\s*(?:[,\/]|-\s)\s*/).map((x) => x.trim()).filter(Boolean), found = [];
    for (const c of parts) for (const d of dates(c, p)) found.push({ ...d, clause: undate(c) });
    for (const d of dates(p.person.toUpperCase(), p)) found.push({ ...d, clause: undate(T) });
    /* The next return gives the same day the other way round: one of the two is a slip, so neither is drawn from here. */
    const slip = (d) => next?.some((x) => alike(x, p) && dates((x.title ?? "").toUpperCase(), x).some((y) => y.date === d.date && y.kind !== d.kind));
    p.events = []; p.slip = found.some(slip);
    found.filter((d) => !slip(d)).forEach((e, i, all) => {
      const seat = SEAT.test(e.clause), o = office(e.clause); let how = null;
      const stays = parts.length > 1 && parts.some((c) => !dates(c, p).length && /[A-Z]{3}/.test(c)) && !/EX-OFFICIO|PRES & CEO/.test(e.clause); // a seat that goes with an office ends with it
      if (stays || (e.kind === "in" && all.slice(0, i).some((x) => x.kind === "in" && x.date <= e.date))) how = "role";
      else if (e.kind === "in" && +e.date.slice(0, 4) > p.payyear && p.own > 0) how = "paid";
      else if (e.kind === "in" && p.was && e.date >= p.fy0.slice(0, e.date.length)) how = "last";
      else how = p.others.length ? "else" : "none";
      p.events.push({ id: `${p.id.replace(":part-vii:", ".")}.${e.kind}${all.slice(0, i).some((x) => x.kind === e.kind) ? i + 1 : ""}`, p, ein: p.ein, kind: e.kind, date: e.date, office: o, day: e.date.length === 10, role: o ? (p.board && how !== "role" && !/board/i.test(o) ? `${o}, board member` : o) : seat || (!e.clause && p.board) ? "Board member" : spell(e.clause), how, up: e.kind === "in" || how === "role" });
    });
  }
  return list;
}
