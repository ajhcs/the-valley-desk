// The comparisons, controls, links and downloads are usable without JavaScript.
// Filter the displayed shelves locally. The server form searches every title.
import { h, mount } from "../shared/page.js";
const { host } = mount("journals");
const list = host.querySelector(".display");
if (list && list.children.length > 8 && !list.classList.contains("bylines")) {
  const items = [...list.children], text = items.map(row=>row.querySelector(".label").textContent.toLocaleLowerCase());
  const find = h("input", { type:"search", placeholder:"Filter the displayed rows" });
  const status = h("span", { role:"status" });
  find.addEventListener("input", () => {
    const query = find.value.trim().toLocaleLowerCase();
    items.forEach((row,i) => { row.hidden = !text[i].includes(query); });
    status.textContent = `${items.filter(row=>!row.hidden).length} of ${items.length} rows`;
  });
  list.before(h("div", {class:"find"}, h("label", {}, "Find in this comparison", find), status));
}
host.dataset.ready = "1";
