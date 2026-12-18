// Find a literal phrase in the visible message body, including across inline Markdown nodes.
function findSearchJumpRange(root, query) {
  const terms = query.trim().split(/\s+/u).filter(Boolean);
  if (!terms.length) return null;
  const pattern = new RegExp(terms.map(term => term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s+'), 'iu');
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      if (node.nodeType === Node.TEXT_NODE) return NodeFilter.FILTER_ACCEPT;
      if (node.matches('[hidden], details:not([open]):not(.answer-explanation), button:not(.answer-term-inline), .code-block-header, .artifact-preview, .artifact-chart, .attachments')) return NodeFilter.FILTER_REJECT;
      return node.tagName === 'BR' ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
    },
  });
  const pieces = [], segments = [];
  let length = 0, previousBlock, node;
  while ((node = walker.nextNode())) {
    if (node.nodeType === Node.ELEMENT_NODE) { pieces.push(' '); length++; continue; }
    if (!node.length) continue;
    const block = node.parentElement.closest('p, pre, li, td, th, h1, h2, h3, h4, h5, h6, blockquote, div');
    if (previousBlock && block !== previousBlock) { pieces.push(' '); length++; }
    previousBlock = block;
    segments.push({ node, start: length });
    pieces.push(node.nodeValue);
    length += node.length;
    if (length > 1_000_000 || segments.length > 50_000) return null;
  }
  const match = pattern.exec(pieces.join(''));
  if (!match) return null;
  const start = segments.find(({ node, start }) => start <= match.index && match.index < start + node.length);
  const last = match.index + match[0].length - 1;
  const end = segments.find(({ node, start }) => start <= last && last < start + node.length);
  if (!start || !end) return null;
  const range = document.createRange();
  range.setStart(start.node, match.index - start.start);
  range.setEnd(end.node, last - end.start + 1);
  return range;
}
