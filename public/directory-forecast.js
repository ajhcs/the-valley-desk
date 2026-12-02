// The first county chart is already on the page. Switch among its 126 possible observations locally.
(() => {
  const chart = document.querySelector("[data-forecast]");
  if (!chart) return;
  const frames = JSON.parse(chart.dataset.forecast);
  const county = chart.querySelector("select");
  const measures = Array.from(chart.querySelectorAll("[data-measure]"));
  const years = Array.from(chart.querySelectorAll("[data-year]"));
  const axis = chart.querySelectorAll(".forecast-axis span");
  const value = chart.querySelector("[data-value]");
  const context = chart.querySelector("[data-context]");
  let frame = frames.find(s => s.county === county.value && s.measure === chart.querySelector("[data-measure][aria-current]").dataset.measure);
  let chosen = frame.last;

  function readPoint(index) {
    const year = years[index].dataset.year;
    const unit = frame.measure === "population" ? "people" : "households";
    value.textContent = frame.values[index] ?? "—";
    context.textContent = frame.values[index] === null ? "No value reported for " + year
      : unit + (year === "2020" ? " in the 2020 baseline" : " projected for " + year);
    years.forEach((point, i) => {
      if (i === index) point.setAttribute("aria-current", "true");
      else point.removeAttribute("aria-current");
    });
  }

  function selectFrame(next) {
    frame = next;
    for (const metric of measures) {
      const series = frames.find(s => s.county === county.value && s.measure === metric.dataset.measure);
      metric.hidden = !series;
      if (series) metric.href = series.href;
      if (metric.dataset.measure === frame.measure) metric.setAttribute("aria-current", "true");
      else metric.removeAttribute("aria-current");
    }
    chart.querySelector(".forecast-open").href = frame.href;
    chart.querySelector(".forecast-area").setAttribute("d", frame.area);
    chart.querySelector(".forecast-line").setAttribute("d", frame.line);
    axis.forEach((tick, i) => { tick.textContent = frame.levels[i]; });
    years.forEach((point, i) => {
      point.href = frame.href + "&period=" + point.dataset.year;
      point.style.setProperty("--level", (frame.y[i] ?? 100) + "%");
      point.toggleAttribute("data-missing", frame.y[i] === null);
      point.setAttribute("aria-label", point.dataset.year + ", " + (frame.values[i] === null ? "no value reported" : frame.values[i] + (frame.measure === "population" ? " people" : " households")));
    });
    readPoint(chosen);
    if (!matchMedia("(prefers-reduced-motion: reduce)").matches) chart.querySelector(".forecast-graph svg").animate([{ opacity: .3 }, { opacity: 1 }], 220);
  }

  function modified(event) {
    return event.button !== 0 || event.ctrlKey || event.shiftKey || event.altKey || event.metaKey;
  }
  chart.querySelector("[data-location]").hidden = true;
  county.hidden = false;
  county.addEventListener("change", () => {
    const available = frames.filter(s => s.county === county.value);
    selectFrame(available.find(s => s.measure === frame.measure) ?? available[0]);
  });
  measures.forEach(metric => metric.addEventListener("click", event => {
    if (modified(event)) return;
    event.preventDefault();
    selectFrame(frames.find(s => s.county === county.value && s.measure === metric.dataset.measure));
  }));
  years.forEach((point, i) => {
    point.addEventListener("pointerenter", event => { if (event.pointerType === "mouse") readPoint(i); });
    point.addEventListener("pointerleave", () => readPoint(chosen));
    point.addEventListener("focus", () => readPoint(i));
    point.addEventListener("blur", () => readPoint(chosen));
    point.addEventListener("click", event => {
      if (modified(event)) return;
      event.preventDefault();
      chosen = i;
      readPoint(i);
    });
  });
})();
