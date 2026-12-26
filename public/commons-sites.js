// Dots can overlap even when the original coordinates differ. Keep the map and
// address links functional without scripting. Enhance only ambiguous selections.
(() => {
  if (!window.HTMLDialogElement?.prototype.showModal) return;
  const make = (tag, text) => {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    return node;
  };

  for (const pair of document.querySelectorAll(".service-pair")) {
    const map = pair.querySelector(".viz-sites svg");
    const addresses = pair.querySelector(".service-addresses");
    if (!map || !addresses) continue;
    // A reader may already be using the plain map when this script arrives.
    // Preserve the selected pin and its reset link until they leave it.
    const activePin = map.querySelector("a:target");
    if (activePin) {
      // The event for entering this very pin can still be queued.
      window.addEventListener("hashchange", function resume() {
        if (activePin.matches(":target")) return;
        window.removeEventListener("hashchange", resume);
        enableChooser();
      });
    } else enableChooser();

    function enableChooser() {
      const note = pair.querySelector(".viz-sites + .site-map-note");
      if (note) note.textContent = "Select a dot to see nearby entries. Use On map beside an address to find it again.";
      // Some browsers follow a focused SVG link on Enter without firing click.
      map.addEventListener("keydown", (event) => {
        if (event.key === "Enter" && !event.repeat) selectSite(event);
      });
      map.addEventListener("click", selectSite);
      map.classList.add("has-site-chooser");
    }

    function selectSite(event) {
      if (event.defaultPrevented || event.button || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      const selected = event.target.closest("a[href^='#address-']");
      const matrix = map.getScreenCTM();
      if (!matrix || (!event.detail && !selected)) return;
      // Measure in screen pixels. Include strokes, subpixel rounding and a wider
      // margin for touch. A single transform avoids a layout read per address.
      const scale = Math.hypot(matrix.a, matrix.b);
      const radius = Math.max(event.pointerType === "touch" ? 12 : 6, scale * 4 + 1);
      // A neighbor can intercept a tap on the selected dot's outer ring.
      const ring = scale * 7 + 1;
      const center = (dot) => new DOMPoint(dot.cx.baseVal.value, dot.cy.baseVal.value).matrixTransform(matrix);
      const point = event.detail ? { x: event.clientX, y: event.clientY } : center(selected.querySelector("circle"));
      const choices = [];
      for (const dot of map.querySelectorAll("a > circle.viz-dot")) {
        const at = center(dot);
        const distance = Math.hypot(at.x - point.x, at.y - point.y);
        const link = dot.parentElement;
        if (distance > radius && link !== selected &&
            (distance > ring || !link.matches(":target, :focus-visible"))) continue;
        const row = document.getElementById(link.getAttribute("href").slice(1));
        if (row && addresses.contains(row)) {
          choices.push({ row, distance: !event.detail && link === selected ? -1 : distance });
        }
      }
      if (!choices.length || (choices.length === 1 && selected)) return;
      choices.sort((a, b) => a.distance - b.distance);

      const dialog = make("dialog");
      dialog.className = "site-choices";
      const heading = make("h2", choices.length === 1 ? "One entry near this point" : choices.length + " entries near this point");
      heading.id = "site-choices-heading";
      dialog.setAttribute("aria-labelledby", heading.id);
      const bar = make("div");
      const close = make("button", "Close");
      close.type = "button";
      close.addEventListener("click", () => dialog.close());
      bar.append(heading, close);
      const list = make("ul");
      for (const { row } of choices) {
        const item = make("li");
        const address = make("a");
        address.href = "#" + row.id;
        address.append(make("strong", row.querySelector("strong").textContent),
          make("span", row.querySelector(":scope > span").textContent));
        for (const detail of row.querySelectorAll(":scope > .site-address-note")) {
          address.append(make(detail.querySelector("strong") ? "b" : "small", detail.textContent));
        }
        const source = row.querySelector(".site-address-links > a")?.textContent;
        const label = [source, row.dataset.siteKey].filter(Boolean).join(" · ");
        if (label) address.append(make("small", label));
        address.addEventListener("click", (click) => {
          if (click.button || click.metaKey || click.ctrlKey || click.shiftKey || click.altKey) return;
          click.preventDefault();
          dialog.close();
          location.hash = row.id;
          row.focus({ preventScroll: true });
          row.scrollIntoView({ block: "nearest" });
        });
        item.append(address);
        list.append(item);
      }
      dialog.append(bar, list);
      dialog.addEventListener("close", () => dialog.remove(), { once: true });
      pair.append(dialog);
      selected?.focus({ preventScroll: true });
      dialog.showModal();
      event.preventDefault();
    }
  }
})();
