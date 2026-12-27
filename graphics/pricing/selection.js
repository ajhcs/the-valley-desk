import { h } from "../shared/page.js";

// A saved insurer choice can disappear after a correction. Preserve its URL
// until the reader explicitly chooses to widen the comparison.
export function unavailableSelection(why, label, changes) {
  const url = new URL(location.href);
  for (const [key, value] of Object.entries({ list: null, ...changes })) {
    if (value === null) url.searchParams.delete(key);
    else url.searchParams.set(key, value);
  }
  const opening = document.getElementById("graphic-opening");
  opening.replaceChildren(
    h("h1", {}, "This insurer comparison is unavailable"),
    h("p", {}, why),
    h("p", {}, h("a", { href: url.href }, label)),
    h("p", {}, h("a", { href: url.pathname + "/data#correction" }, "Read the correction and find the earlier files")),
  );
  document.querySelector("#app")?.remove();
  document.documentElement.dataset.ready = "unavailable";
  addEventListener("popstate", () => location.reload(), { once: true });
}
