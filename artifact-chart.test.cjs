const assert = require("node:assert/strict");
const { createArtifactChart } = require("./artifact-chart.js");

function makeElement(tagName) {
  const listeners = {};
  const node = {
    tagName,
    attributes: {},
    children: [],
    childNodes: [],
    className: "",
    textContent: "",
    classList: { contains(name) { return node.className.split(/\s+/).includes(name); } },
    setAttribute(name, value) { this.attributes[name] = value; if (name === 'class') this.className = value; },
    getAttribute(name) { return this.attributes[name] ?? null; },
    appendChild(child) { this.children.push(child); this.childNodes.push(child); return child; },
    insertBefore(child, before) {
      const index = this.children.indexOf(before);
      if (index < 0) return this.appendChild(child);
      this.children.splice(index, 0, child);
      this.childNodes.splice(index, 0, child);
      return child;
    },
    addEventListener(name, callback) { listeners[name] = callback; },
    querySelectorAll(selector) {
      return this.children.flatMap((child) => [
        ...(child.className === selector.slice(1) ? [child] : []),
        ...(child.querySelectorAll ? child.querySelectorAll(selector) : []),
      ]);
    },
    listeners,
  };
  return node;
}
global.document = {
  createElement: makeElement,
  createElementNS(_ns, tag) { return makeElement(tag); },
};

const chart = createArtifactChart(JSON.stringify({ type: "bar", title: "Revenue", data: [{ label: "Q1", value: 12 }, { label: "Q2", value: -3 }] }));
assert.equal(chart.className, "artifact-chart artifact-chart--bar");
assert.equal(chart.children[0].textContent, "Revenue");
const svg = chart.children.find((child) => child.tagName === "svg");
assert.equal(svg.getAttribute("role"), "group");
assert.equal(svg.querySelectorAll(".artifact-chart__point").length, 2);
const point = svg.querySelectorAll(".artifact-chart__point")[0];
svg.listeners.click({ target: point });
assert.equal(chart.children.find((child) => child.className === "artifact-chart__details").textContent, "Q1: 12");
assert.throws(() => createArtifactChart("<img src=x>"), TypeError);
assert.throws(() => createArtifactChart(JSON.stringify({ type: "pie", data: [] })), TypeError);
assert.throws(() => createArtifactChart(JSON.stringify({ type: "line", data: [{ label: "X", value: Infinity }] })), TypeError);
assert.throws(() => createArtifactChart(JSON.stringify({ type: "bar", data: Array(101).fill({ label: "X", value: 1 }) })), TypeError);
console.log("artifact-chart tests passed");
