import overlay from "./ndc-package-names.json";

type Package = [name: string, source: number, date?: string, pointer?: string, status?: string];
type Source = [kind: string, label: string, url: string];

const packages = overlay.codes as unknown as Record<string, Package>;
const sources = overlay.sources as Source[];
const fullPackage = /^[0-9]{11}$/;
const month = (period: string) => period.slice(0, 4) + "-" + period.slice(4, 6);
const yearRange = (period: string) => {
  const from = month(period.slice(0, 6));
  const through = month(period.slice(6, 12));
  return from === through ? from : from + " to " + through;
};

export const ndcDirectoryNotice = "Inclusion in FDA’s NDC Directory does not denote FDA approval.";
export const rxnormNotice = "This product uses publicly available data from the U.S. National Library of Medicine (NLM), National Institutes of Health, Department of Health and Human Services; NLM is not responsible for the product and does not endorse or recommend this or any other product.";

export function exactNdcInput(input: string) {
  if (!/^(?:[0-9]{4}-[0-9]{4}-[0-9]{2}|[0-9]{5}-[0-9]{3}-[0-9]{2}|[0-9]{5}-[0-9]{4}-[0-9]{1,2})$/.test(input)) return input;
  const [labeler, product, pack] = input.split("-");
  return labeler!.padStart(5, "0") + product!.padStart(4, "0") + pack!.padStart(2, "0");
}

/** Exact, full FDA/CMS package keys only. Current names take precedence in the
 * caller. A recovered name does not supply an approval, use or current status. */
export function ndcPackageName(code: string) {
  if (!fullPackage.test(code)) return;
  const entry = packages[code];
  if (!entry) return;
  const [name, source, date = "", pointer = "", status = ""] = entry;
  const [kind, label, url] = sources[source]!;
  if (kind === "rxnorm") {
    return { name, basis: status === "obsolete" ? "Historical RxNorm match" : "RxNorm match",
      date: yearRange(date), href: url + "?" + new URLSearchParams({ ndc: code, history: "1", altpkg: "0" }), label, notice: rxnormNotice };
  }
  if (kind === "rxnormCurrent") return { name, basis: "RxNorm package match", date, href: url + pointer, label, notice: rxnormNotice };
  if (kind === "spl") {
    const [setid, version] = pointer.split("/");
    return { name, basis: status === "spl_historical_document" ? "Historical DailyMed label" : "DailyMed package label",
      date: date.slice(0, 4) + "-" + date.slice(4, 6) + "-" + date.slice(6, 8),
      href: url + "?" + new URLSearchParams({ setid, version }), label };
  }
  if (kind === "compound") {
    const [year, period] = date.split("-");
    return { name, basis: "FDA compounded product report", date: period ? `${year}, reporting period ${period}` : date,
      href: url, label, notice: ndcDirectoryNotice };
  }
  if (kind === "device") return { name, basis: "Historical FDA device record", date, href: url, label };
  const basis = status === "unfinished_excluded" ? "FDA archive of excluded unfinished drugs"
    : status === "unfinished" ? "FDA unfinished drug listing"
      : status === "excluded" ? "FDA archive of excluded drug listings" : "FDA package listing";
  return { name, basis, date, href: url, label, notice: ndcDirectoryNotice };
}

function words(value: string) {
  return value.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
}

let names: [string, string[]][] | undefined;

export function findNdcPackageNames(query: string, limit: number) {
  const terms = words(query).filter(word => word.length >= 2 || /\d/.test(word)).slice(0, 8);
  if (!terms.length || limit < 1) return [];
  // Source order is decreasing count of hospital file matches from the audit.
  names ??= Object.entries(packages).map(([code, [name]]) => [code, words(name)]);
  const matches: string[] = [];
  for (const [code, name] of names) {
    if (terms.every(term => name.some(word => word.startsWith(term)))) {
      matches.push(code);
      if (matches.length === limit) break;
    }
  }
  return matches;
}
