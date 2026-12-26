import metadata from "../edition.json" with { type: "json" };

// A link out of a dated view must keep that edition, including when the reader
// arrived through an undated shortcut or changed the selection.
export const { edition } = metadata;
export const snapshot = new Date(edition).toLocaleDateString("en-US", {
  year: "numeric", month: "long", day: "numeric", timeZone: "UTC",
});
export const resourceBase = "/graphic-resources/" + edition + "/";
export const graphicPath = slug => "/discover/data/graphics/" + slug + "/" + edition;
export function selectionUrl() {
  const url = new URL(location.href);
  const canonical = document.querySelector('link[rel="canonical"]');
  if (canonical) url.pathname = new URL(canonical.href).pathname;
  return url.href;
}
