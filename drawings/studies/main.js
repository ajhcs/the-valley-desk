import { mount, get, h, ready, fail, createState } from "../shared/page.js";
import { cohorts, rates, recruiting } from "./model.js";

const { host, app, near } = mount("studies");
const state = createState("studies", { view:"recruiting", years:15, county:"", filter:"all", selected:"", finished:false, all:false });
const views = { recruiting:"Recruitment", early:"Early endings", conditions:"Conditions" };
const button = (label, change, pressed, id) => h("button", { type:"button", "aria-pressed":String(pressed), id, onclick:() => state.set(change) }, label);
const option = (value, text, selected) => h("option", { value, selected:value === selected }, text);
const select = (name, value, choices, change) => h("label", {}, name, " ", h("select", { id:"studies-" + name.replaceAll(" ","-"), onchange:e => state.set(change(e.target.value)) },
  choices.map(([key,label]) => option(key, label, value))));
const count = n => n.toLocaleString("en-US");
const link = (id, label) => h("a", { href:"/discover/study/" + encodeURIComponent(id) }, label);
const text = code => code ? code.toLowerCase().replaceAll("_"," ") : "unknown";
const p = (...items) => h("p", {}, ...items);
const detail = (label, items) => {
  if (!items.length) return h("span", {}, label);
  const box = h("details", {}, h("summary", {}, label));
  box.ontoggle = () => {
    if (box.open && box.children.length === 1)
      box.append(h("ol", {}, items.map(r => h("li", {}, link(r.id,r.id), " · Posted ", r.posted,
        r.status ? " · " + text(r.status) : "", " · Checked ", r.checked || "unknown", " · ", r.terms.join(", ")))));
  };
  return box;
};
function recruitment(studies, v) {
  const counties = [...new Set(studies.flatMap(r => r.sites.map(s => s.county)))].sort();
  const years = [5,10,15,20,25].includes(v.years) ? v.years : 15;
  const county = counties.includes(v.county) ? v.county : "";
  const group = recruiting(studies, years, county);
  const filters = [
    ["all","All", () => true], ["stale","Over one year since update", r => r.stale],
    ["no","None recruiting locally",r => r.local === "no"], ["unknown","Local status unclear",r => r.local === "unknown"],
    ["yes","Recruiting locally",r => r.local === "yes"], ["undated","Update interval unknown",r => r.stale === null],
  ];
  const filter = filters.find(f => f[0] === v.filter) ?? filters[0];
  const show = group.filter(filter[2]);
  const first = show.find(r => r.id === v.selected) ?? show.find(r => r.stale) ?? show[0];
  const width = show[0]?.age;
  return [
    h("h2", {}, "Listed as recruiting ", h("em", {}, "overall")),
    h("div", { class:"controls" },
      select("First posted",years,[5,10,15,20,25].map(n => [n,n+"+ years ago"]), y => ({ years:+y, selected:"" })),
      select("County",county,[["","All nine counties"], ...counties.map(c => [c,c])], c => ({ county:c, selected:"" })),
      select("Show",filter[0],filters.map(([key,name,test]) => [key,name+" ("+group.filter(test).length+")"]), f => ({filter:f, selected:""}))),
    p(h("strong", {},count(group.length)," studies"), " at their source checks. ",
      h("em", {},group.filter(r => r.stale).length," without an update for over a year"), ". ",
      group.filter(r => r.local === "no").length," with no recruiting site among known local statuses and ",
      group.filter(r => r.local === "unknown").length," with unresolved local status. These counts can overlap with older updates."),
    first ? h("div", { class:"selection", "aria-live":"polite" },
      link(first.id, first.title), p("Posted ", first.first_posted, " · Registry updated ", first.last_updated || "unknown", " · Checked ", first.checked),
      first.sites.map(s => p(h("b",{},s.display_name), ", ",s.city,", ",s.state," · Site status ",text(s.status))),
      p("Confirm availability with the study team. A registry update dates the whole record.")) : p("No studies match these filters."),
    first && p("Each strip spans first posting to source check. Rust marks time since the last update when it exceeds a year. Select a strip to see the sites."),
    first && h("div", {class:"strips"}, show.map(r => button([
      h("span", {},r.id),
      h("span", {class:"strip",style:{width:100*r.age/width+"%"}}, r.stale && h("i", {style:{width:100*r.gap/r.age+"%"}})),
      h("span", {},r.local === "yes" ? "Recruiting" : r.local === "no" ? "None" : "Unclear")
    ], {selected:r.id}, r === first, "strip-"+r.id))),
  ];
}

function observed(data) {
  return p("Source checks ",data.oldest || "unavailable",data.latest !== data.oldest ? " to "+data.latest : "",
    ". ",count(data.unchecked)," missing check dates. ",count(data.undated)," excluded without full posting dates.");
}
function early(data, v) {
  const groups = rates(data.early,v.finished);
  const states = {ended:"ended early", ongoing:"under way or paused", complete:"completed", withdrawn:"withdrawn", pending:"not yet recruiting", unknown:"status unknown"};
  const withheld = v.finished && groups.some(g => g.ongoing.length);
  return [h("h2", {}, "Studies that ", h("em", {}, "ended early")),
    p("First posted 2010–2019 · ",count(data.earlyTotal)," interventional and observational studies with a regional site."),
    observed(data),
    h("div",{class:"controls"},button("Studies that began",{finished:false},!v.finished,"began"),button("Finished studies",{finished:true},v.finished,"finished")),
    withheld && p("Both percentages are withheld while either group has unfinished studies."),
    h("div",{class:"comparison"},groups.map(g => h("section",{},
      h("h3",{},g.name), h("strong",{class:"rate"}, g.rate === null ? "Withheld" : g.rate.toFixed(1)+"%"),
      p(g.ended.length," of ",g.n, v.finished ? " finished" : " recorded as begun"),
      h("div",{class:"teeth", "aria-hidden":"true"},Object.keys(states).map(k => g[k].map(() => h("i",{class:k})))),
      Object.entries(states).map(([key,name]) => h("div",{class:"legend"},h("i",{class:key}),detail(g[key].length+" "+name,g[key])))))),
    groups.every(g => g.rate !== null) && p(h("strong",{},Math.abs(groups[0].rate-groups[1].rate).toFixed(1)," percentage points apart at this snapshot.")),
    p("One mark per registration. Terminated means ended early. Studies recorded as begun include completed, terminated, ongoing and paused studies. The last three legend entries are excluded from both denominators."),
    p("Groups use registry condition text, including myeloma subtypes and breast cancer variants such as DCIS and TNBC. A study can appear in both groups. Open each count to inspect its condition terms.")];
}

let setConditionRange;
function conditions(data,v) {
  if (!data.latest) return [p("No source check date available to anchor complete years.")];
  const end = Number(data.latest.slice(0,4))-1;
  const ranges = [[end-9,end-5],[end-4,end]];
  const split = rows => ranges.map(([a,b]) => rows.filter(r => r.year >= a && r.year <= b));
  const groups = data.groups.map(g => ({...g, periods:split(g.records)})).sort((a,b) => b.periods[1].length-a.periods[1].length || a.name.localeCompare(b.name));
  const max = Math.max(1,...groups.flatMap(g => g.periods.map(rows => rows.length)));
  const spike = groups.find(g => g.id === "hiv").records.filter(r => r.posted === "2001-08-31");
  const row = g => h("div",{class:"condition"},
    h("h3",{},g.name),
    h("div",{class:"opposed","aria-hidden":"true"},g.periods.map(rows => h("div",{},h("i",{style:{width:100*rows.length/max+"%"}})))),
    h("div",{class:"counts"},g.periods.map((rows,i) => detail(count(rows.length)+" in "+ranges[i].join("–"),rows))));
  const more = h("div",{id:"more-conditions"});
  const toggle = h("button",{type:"button",id:"all-conditions","aria-controls":more.id,onclick:() => state.set({all:!state.value.all})});
  // Keep the disclosure above this button and the first eight groups in place.
  // Closing an open list can move the focused button completely off screen.
  setConditionRange = all => {
    if (toggle.getAttribute("aria-expanded") === String(all)) return;
    if (!all && more.contains(document.activeElement)) toggle.focus();
    toggle.setAttribute("aria-expanded",String(all));
    toggle.textContent = all ? "Show leading eight" : "Show all "+groups.length+" groups";
    replaceContent(more,...(all ? groups.slice(8).map(row) : []));
  };
  setConditionRange(v.all);
  return [h("h2", {}, "Conditions by number of studies"),observed(data),
    p("Two equal five-year periods before the latest check year. The bars count registry postings across all study types. Enrollment dates can differ."),
    detail(count(spike.length)+" HIV and AIDS records first posted August 31, 2001",spike),
    toggle,
    h("div",{class:"periods"},split(data.dated).map((rows,i) => h("b",{},ranges[i].join("–")," · ",count(rows.length)," studies"))),
    ...groups.slice(0,8).map(row), more,
    p("Ordered by recent postings. A study counts once per matched condition family and may appear in several. The groups cover selected terms, not every condition. Breast cancer here requires a breast or mammary term and a tumor term. The early-ending comparison also includes named subtypes.")];
}

const tabs = Object.entries(views).map(([key,label]) => button(label,{view:key},false,"view-"+key));
const content = h("div");
app.append(h("nav",{"aria-label":"Study comparisons"},tabs), content);
// A keyboard reader can tab to the listings while this view loads.
function replaceContent(parent,...nodes) {
  const target = document.activeElement;
  const external = target?.matches(":focus-visible") && !app.contains(target);
  const before = external && target.getBoundingClientRect();
  parent.replaceChildren(...nodes);
  if (before && before.bottom > 0 && before.top < innerHeight && document.activeElement === target) {
    const after = target.getBoundingClientRect();
    if (after.top >= innerHeight || after.bottom <= 0) target.scrollIntoView({block:"nearest",behavior:"instant"});
  }
}
let turn = 0, previous = "";
async function render(v) {
  const own = ++turn;
  const view = Object.hasOwn(views,v.view) ? v.view : "recruiting";
  const scroll = app.querySelector(".strips")?.scrollTop;
  try {
    for (const tab of tabs) tab.setAttribute("aria-pressed", String(tab.id === "view-"+view));
    const url = host.dataset.from + (view === "recruiting" ? "" : "/cohorts");
    if (view !== previous || content.hasAttribute("aria-busy")) {
      // Keep navigation focused, but retire the old view before awaiting its replacement.
      content.setAttribute("aria-busy","true");
      setConditionRange = null;
      replaceContent(content,p("Loading study comparison…"));
      const fetched = await get(url);
      if (turn !== own) return;
      current = view === "recruiting" ? fetched.studies : cohorts(fetched);
    } else if (view === "conditions" && setConditionRange) {
      setConditionRange(v.all);
      return;
    }
    const body = view === "recruiting" ? recruitment(current,v) : view === "early" ? early(current,v) : conditions(current,v);
    const focus = content.contains(document.activeElement) && document.activeElement.id;
    replaceContent(content,
      ...body.filter(Boolean), h("p",{class:"source"},"Source · ClinicalTrials.gov · Delaware Valley sites · ",h("a",{href:url},"Data for this view")));
    content.removeAttribute("aria-busy");
    if (!app.isConnected) { host.append(app); ready(app,state); }
    previous = view;
    if (focus) document.getElementById(focus)?.focus({preventScroll:true});
    if (scroll && focus?.startsWith?.("strip-")) app.querySelector(".strips").scrollTop = scroll;
  } catch (error) {
    if (turn !== own) return;
    if (!app.isConnected) return fail(app,error);
    previous = "";
    setConditionRange = null;
    replaceContent(content,p("Study comparison unavailable. Choose a view to retry or browse the listings below."));
    content.removeAttribute("aria-busy");
  }
}
let current;
near(state).then(() => { state.subscribe(render); render(state.value); });
