// Each question has two published answers for the same nine counties. A source keeps its color on the whole page.
// The Census survey is read twice: its five years, which are drawn, and the one year of the other source, which shows whether the order rests on the years.
// Rankings file child poverty under 2019–2023, the years of its inputs; the county figure is the one for 2023, as their own trend file has it.
const lines = (t, a) => a.map((n) => t + String(n).padStart(3, "0"));
const D = "acs-2024-disability/b18101-", I = "acs-2024-health-insurance/b27010-", P = "acs-2024-poverty/b17001-", C = "county-health-rankings-2025/", M = "cdc-fu4u-a9bh/", T = "cdc-ai6z-tcin/";
export const SOURCES = {
  survey: { name: "Census survey", short: "Census survey", tiny: "Census", be: "the Census survey is", color: "var(--survey)", when: "2020–2024", dates: ["2020-01-01", "2024-12-31"], level: 90, ds: "regional:acs-2024-", kind: "answers from households", how: "Answers from a sample of households, collected over five years." },
  cdc: { name: "CDC model", short: "CDC model", tiny: "CDC", be: "the CDC model is", color: "var(--cdc)", when: "2022", dates: ["2022-01-01", "2022-12-31"], level: 95, ds: "regional:cdc-fu4u-a9bh", kind: "estimated from a telephone survey", how: "CDC PLACES: estimated from a telephone survey and from who lives in each place." },
  insured: { name: "County Health Rankings", short: "County Rankings", mark: "County Rankings model", tiny: "Rankings", be: "County Rankings are", color: "var(--ranks)", when: "2022", dates: ["2022-01-01", "2022-12-31"], level: 95, ds: "regional:county-health-rankings-2025", kind: "a modeled estimate", how: "County Health Rankings, 2025 edition, a modeled estimate for 2022. For cross-state comparisons the publisher recommends using an upper bound on the margin of error. The chart shows the published ranges." },
  poor: { name: "County Health Rankings", short: "County Rankings", mark: "County Rankings model", tiny: "Rankings", be: "County Rankings are", color: "var(--ranks)", when: "2023", dates: ["2023-01-01", "2023-12-31"], level: 95, ds: "regional:county-health-rankings-2025", kind: "a modeled estimate", how: "County Health Rankings, 2025 edition, a modeled estimate for 2023. The release lists inputs from 2023 and 2019–2023. The publisher advises against comparing the modeled estimates across states." },
};
const acs = (table, x, n) => ({ x: lines(table, x), n: lines(table, n) });
/** a and b: { s: source, who: the people counted, when the two differ, x/n: census lines, id: a published figure, aged: the same figure adjusted for age, tract: its tract figure, code: the publisher's name for it } */
export const TOPICS = [
  { id: "disability", name: "Adults with a disability", what: "Adults who say they have serious difficulty hearing, seeing, thinking, walking, with self-care or with going out alone", axis: "% of adults 18 and over with any of six serious difficulties, not age-adjusted", people: "adults", cuts: [10, 20, 30, 40],
    a: { s: "survey", all: "Adults 18 and over, not in institutions", table: "B18101", ds: "disability", ...acs(D, [10, 13, 16, 19, 29, 32, 35, 38], [9, 12, 15, 18, 28, 31, 34, 37]) },
    b: { s: "cdc", all: "Adults 18 and over", code: "DISABILITY", id: M + "disability-crdprv", aged: M + "disability-ageadjprv", period: "2022", tract: T + "disability-crdprv" } },
  { id: "uninsured", name: "Adults without health insurance", what: "Adults under 65 with no health insurance", axis: "% of adults under 65 with no health insurance, not age-adjusted", people: "adults under 65", cuts: [3, 6, 10, 15],
    a: { s: "survey", who: "ages 19 to 64", all: "Adults 19 to 64, not in institutions", table: "B27010", ds: "health-insurance", ...acs(I, [33, 50], [18, 34]) },
    b: { s: "cdc", who: "ages 18 to 64", all: "Adults 18 to 64", code: "ACCESS2", id: M + "access2-crdprv", aged: M + "access2-ageadjprv", period: "2022", tract: T + "access2-crdprv" } },
  { id: "children", name: "Children without health insurance", what: "Children under 19 with no health insurance", axis: "% under 19 uninsured. Use caution across state lines.", people: "children under 19", cuts: [2, 4, 7, 12],
    a: { s: "survey", all: "Children under 19, not in institutions", table: "B27010", ds: "health-insurance", ...acs(I, [17], [2]) },
    b: { s: "insured", all: "Children under 19", id: C + "v122", period: "2022" } },
  { id: "poverty", name: "Children in poverty", what: "Children under 18 in a household with income below the poverty line", axis: "% under 18 in poverty. Compare the model within one state.", people: "children under 18", cuts: [5, 10, 20, 35],
    a: { s: "survey", all: "Children under 18 whose poverty status is known", table: "B17001", ds: "poverty", ...acs(P, [4, 5, 6, 7, 8, 9, 18, 19, 20, 21, 22, 23], [4, 5, 6, 7, 8, 9, 18, 19, 20, 21, 22, 23, 33, 34, 35, 36, 37, 38, 47, 48, 49, 50, 51, 52]) },
    b: { s: "poor", all: "Children under 18", id: C + "v024", period: "2019-2023" } },
];
