// The hover and focus readout for the data commons charts. Every value it shows is also in the
// chart's labels or the table beside it; this only saves the reader from looking across.
(() => {
  const marks = "[data-tip], .data-chart svg g";
  let tip;
  const text = (mark) => mark.dataset.tip || mark.querySelector("title")?.textContent || "";
  const hide = () => {
    if (tip) tip.hidden = true;
    for (const line of document.querySelectorAll(".viz-cross")) line.setAttribute("hidden", "");
  };
  const show = (mark, x, y) => {
    const lines = text(mark).split("\n").filter(Boolean);
    if (!lines.length) return hide();
    if (!tip) {
      tip = document.createElement("div");
      tip.className = "viz-tooltip";
      tip.setAttribute("role", "status");
      document.body.append(tip);
    }
    tip.replaceChildren(...lines.map((line, index) => {
      const row = document.createElement(index ? "span" : "strong");
      row.textContent = line;
      return row;
    }));
    tip.hidden = false;
    const box = tip.getBoundingClientRect();
    tip.style.left = Math.max(8, Math.min(x + 14, innerWidth - box.width - 8)) + "px";
    tip.style.top = Math.max(8, y - box.height - 12 < 8 ? y + 18 : y - box.height - 12) + "px";
    const cross = mark.dataset.cross && mark.closest("svg")?.querySelector(".viz-cross");
    if (cross) {
      cross.setAttribute("x1", mark.dataset.cross);
      cross.setAttribute("x2", mark.dataset.cross);
      cross.removeAttribute("hidden");
    }
  };
  document.addEventListener("pointermove", (event) => {
    const mark = event.target instanceof Element && event.target.closest(marks);
    if (mark && mark.closest(".viz, .data-chart")) show(mark, event.clientX, event.clientY);
    else hide();
  });
  document.addEventListener("focusin", (event) => {
    const mark = event.target instanceof Element && event.target.closest("[data-tip]");
    if (!mark) return hide();
    const box = mark.getBoundingClientRect();
    show(mark, box.left + box.width / 2, box.top + 24);
  });
  document.addEventListener("focusout", hide);
  document.addEventListener("scroll", hide, { passive: true });
  document.addEventListener("keydown", (event) => { if (event.key === "Escape") hide(); });
})();
