(function (root) {
  "use strict";

  const MAX_SOURCE_LENGTH = 100_000;
  const MAX_POINTS = 100;
  const MAX_LABEL_LENGTH = 120;
  const MAX_TITLE_LENGTH = 160;
  const SVG_NS = "http://www.w3.org/2000/svg";

  /**
   * Render JSON chart data into a safe, accessible DOM element.
   * Contract: { type: "bar"|"line", title?: string,
   *   data: [{ label: string, value: finite number }] }.
   * Returns an HTMLDivElement with classes artifact-chart and
   * artifact-chart--{type}; malformed or out-of-range input throws TypeError.
   */
  function createArtifactChart(source) {
    if (typeof source !== "string" || source.length > MAX_SOURCE_LENGTH) {
      throw new TypeError("Chart source must be JSON text no longer than 100000 characters.");
    }

    let chart;
    try {
      chart = JSON.parse(source);
    } catch (_error) {
      throw new TypeError("Chart source must be valid JSON.");
    }

    if (!chart || typeof chart !== "object" || Array.isArray(chart)) {
      throw new TypeError("Chart must be a JSON object.");
    }
    if (chart.type !== "bar" && chart.type !== "line") {
      throw new TypeError('Chart type must be "bar" or "line".');
    }
    if (!Array.isArray(chart.data) || chart.data.length < 1 || chart.data.length > MAX_POINTS) {
      throw new TypeError("Chart data must contain between 1 and 100 points.");
    }
    if (chart.title !== undefined && (typeof chart.title !== "string" || chart.title.length > MAX_TITLE_LENGTH)) {
      throw new TypeError("Chart title must be a string of at most 160 characters.");
    }

    const points = chart.data.map(function (item) {
      if (!item || typeof item !== "object" || Array.isArray(item) ||
          typeof item.label !== "string" || item.label.length < 1 || item.label.length > MAX_LABEL_LENGTH ||
          typeof item.value !== "number" || !Number.isFinite(item.value) || Math.abs(item.value) > 1e100) {
        throw new TypeError("Each data point needs a 1–120 character label and a finite numeric value (absolute value at most 1e100).");
      }
      return { label: item.label, value: item.value };
    });

    const doc = root.document;
    if (!doc || typeof doc.createElement !== "function" || typeof doc.createElementNS !== "function") {
      throw new Error("createArtifactChart requires a browser document.");
    }

    const container = doc.createElement("div");
    container.className = "artifact-chart artifact-chart--" + chart.type;
    container.setAttribute("role", "group");
    const chartName = chart.type === "bar" ? "Balkendiagramm" : "Liniendiagramm";
    container.setAttribute("aria-label", chart.title || chartName);

    if (chart.title) {
      const heading = doc.createElement("h3");
      heading.className = "artifact-chart__title";
      heading.textContent = chart.title;
      container.appendChild(heading);
    }

    const description = doc.createElement("p");
    description.className = "artifact-chart__instructions";
    description.textContent = "Wähle einen Datenpunkt, um seinen Wert zu sehen.";
    container.appendChild(description);

    const width = 640;
    const height = 320;
    const margin = { top: 20, right: 24, bottom: 64, left: 56 };
    const plotWidth = width - margin.left - margin.right;
    const plotHeight = height - margin.top - margin.bottom;
    const maxMagnitude = Math.max(0, ...points.map(function (point) { return Math.abs(point.value); }));
    const scale = maxMagnitude || 1;
    const scaledValues = points.map(function (point) { return point.value / scale; });
    const minValue = Math.min(0, ...scaledValues);
    const maxValue = Math.max(0, ...scaledValues);
    const range = maxValue - minValue || 1;
    const y = function (value) { return margin.top + (maxValue - value / scale) / range * plotHeight; };
    const zeroY = y(0);

    const svg = doc.createElementNS(SVG_NS, "svg");
    svg.setAttribute("class", "artifact-chart__svg");
    svg.setAttribute("viewBox", "0 0 " + width + " " + height);
    svg.setAttribute("role", "group");
    svg.setAttribute("aria-label", chartName);

    const axis = doc.createElementNS(SVG_NS, "line");
    axis.setAttribute("class", "artifact-chart__axis");
    axis.setAttribute("x1", String(margin.left));
    axis.setAttribute("x2", String(width - margin.right));
    axis.setAttribute("y1", String(zeroY));
    axis.setAttribute("y2", String(zeroY));
    svg.appendChild(axis);

    const slot = plotWidth / points.length;
    const barWidth = Math.min(48, slot * 0.66);
    const linePoints = [];
    points.forEach(function (point, index) {
      const centerX = margin.left + slot * (index + 0.5);
      const pointY = y(point.value);
      const shape = doc.createElementNS(SVG_NS, chart.type === "bar" ? "rect" : "circle");
      shape.setAttribute("class", "artifact-chart__point");
      shape.setAttribute("data-label", point.label);
      shape.setAttribute("data-value", String(point.value));
      shape.setAttribute("tabindex", "0");
      shape.setAttribute("role", "button");
      shape.setAttribute("aria-label", point.label + ": " + point.value);
      shape.setAttribute("aria-pressed", "false");

      if (chart.type === "bar") {
        if (point.value < 0) shape.setAttribute("data-negative", "true");
        shape.setAttribute("x", String(centerX - barWidth / 2));
        shape.setAttribute("y", String(Math.min(pointY, zeroY)));
        shape.setAttribute("width", String(barWidth));
        shape.setAttribute("height", String(Math.max(1, Math.abs(zeroY - pointY))));
      } else {
        shape.setAttribute("cx", String(centerX));
        shape.setAttribute("cy", String(pointY));
        shape.setAttribute("r", "6");
        linePoints.push(centerX + "," + pointY);
      }

      shape.setAttribute("data-index", String(index));

      svg.appendChild(shape);
      if (index % Math.ceil(points.length / 8) === 0) {
        const label = doc.createElementNS(SVG_NS, "text");
        label.setAttribute("class", "artifact-chart__label");
        label.setAttribute("x", String(centerX));
        label.setAttribute("y", String(height - margin.bottom + 20));
        label.setAttribute("text-anchor", "middle");
        label.textContent = point.label.length > 10 ? point.label.slice(0, 9) + "…" : point.label;
        svg.appendChild(label);
      }
    });

    if (chart.type === "line") {
      const line = doc.createElementNS(SVG_NS, "polyline");
      line.setAttribute("class", "artifact-chart__line");
      line.setAttribute("points", linePoints.join(" "));
      line.setAttribute("pathLength", "1");
      line.setAttribute("fill", "none");
      svg.insertBefore(line, svg.childNodes[1] || null);
    }
    container.appendChild(svg);

    const details = doc.createElement("p");
    details.className = "artifact-chart__details";
    details.setAttribute("aria-live", "polite");
    details.setAttribute("aria-atomic", "true");
    details.textContent = "Noch kein Datenpunkt ausgewählt.";
    container.appendChild(details);

    const tooltip = doc.createElement("div");
    tooltip.className = "artifact-chart__tooltip";
    tooltip.setAttribute("aria-hidden", "true");
    container.appendChild(tooltip);
    function showTooltip(target) {
      if (!target?.classList?.contains("artifact-chart__point")) return;
      const index = Number(target.getAttribute("data-index"));
      const point = points[index];
      if (!point || typeof svg.getScreenCTM !== "function") return;
      // Project the unanimated value, even while the bar is growing or the SVG is letterboxed.
      const matrix = svg.getScreenCTM();
      if (!matrix) return;
      const pos = new DOMPoint(margin.left + slot * (index + .5), y(point.value)).matrixTransform(matrix);
      const bounds = container.getBoundingClientRect();
      tooltip.textContent = point.label + ": " + point.value;
      const padding = tooltip.offsetWidth / 2 + 6;
      const left = Math.max(padding, Math.min(pos.x - bounds.left, bounds.width - padding));
      const top = Math.max(4, pos.y - bounds.top - tooltip.offsetHeight - 10);
      tooltip.style.setProperty("--chart-tip-x", left + "px");
      tooltip.style.setProperty("--chart-tip-y", top + "px");
      tooltip.setAttribute("data-visible", "true");
    }
    function hideTooltip() { tooltip.removeAttribute("data-visible"); }
    svg.addEventListener("pointerover", event => showTooltip(event.target));
    svg.addEventListener("pointerleave", hideTooltip);
    svg.addEventListener("focusout", event => { if (!svg.contains(event.relatedTarget)) hideTooltip(); });
    svg.addEventListener("focusin", event => showTooltip(event.target));
    function inspect(event) {
      const target = event.target;
      if (!target || !target.classList || !target.classList.contains("artifact-chart__point")) return;
      svg.querySelectorAll(".artifact-chart__point").forEach(function (pointElement) {
        pointElement.setAttribute("aria-pressed", pointElement === target ? "true" : "false");
      });
      details.textContent = target.getAttribute("data-label") + ": " + target.getAttribute("data-value");
    }
    svg.addEventListener("click", inspect);
    svg.addEventListener("focusin", inspect);
    svg.addEventListener("keydown", function (event) {
      if (event.key === "Escape") hideTooltip();
      if (["ArrowRight", "ArrowLeft"].includes(event.key) && event.target?.classList?.contains("artifact-chart__point")) {
        event.preventDefault();
        const index = Number(event.target.getAttribute("data-index"));
        const step = event.key === "ArrowRight" ? 1 : -1;
        svg.querySelectorAll(".artifact-chart__point")[(index + step + points.length) % points.length]?.focus({ preventScroll: true });
      }
      if ((event.key === "Enter" || event.key === " ") && event.target.classList &&
          event.target.classList.contains("artifact-chart__point")) {
        event.preventDefault();
        inspect(event);
      }
    });

    const dataList = doc.createElement("ul");
    dataList.className = "artifact-chart__data";
    points.forEach(function (point) {
      const item = doc.createElement("li");
      item.textContent = point.label + ": " + point.value;
      dataList.appendChild(item);
    });
    const disclosure = doc.createElement("details"), caption = doc.createElement("summary");
    caption.textContent = "Datenwerte";
    disclosure.appendChild(caption);
    disclosure.appendChild(dataList);
    container.appendChild(disclosure);
    return container;
  }

  if (typeof module !== "undefined" && module.exports) {
    module.exports = { createArtifactChart: createArtifactChart };
  } else {
    root.createArtifactChart = createArtifactChart;
    root.animateAnswerCharts = function (answer) {
      if (!motionAllowed()) return;
      for (const chart of answer.querySelectorAll('.artifact-chart:not([data-chart-enter])')) {
        const marks = chart.querySelectorAll('.artifact-chart__point');
        const stagger = chart.classList.contains('artifact-chart--bar') ? 210 : 410;
        marks.forEach((mark, i) => mark.style.setProperty('--chart-delay', (i * stagger / marks.length) + 'ms'));
        chart.dataset.chartEnter = 'running';
        const animations = chart.getAnimations({ subtree: true });
        Promise.allSettled(animations.map(a => a.finished)).then(() => { chart.dataset.chartEnter = 'done'; });
      }
    };
  }
})(typeof globalThis !== "undefined" ? globalThis : this);
