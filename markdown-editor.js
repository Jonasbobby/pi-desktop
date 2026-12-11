function markdownEnter(text, start, end) {
  const lineStart = start === 0 ? 0 : text.lastIndexOf('\n', start - 1) + 1;
  const before = text.slice(lineStart, start);
  const indent = /^[ \t]*/.exec(before)[0];
  let fence;
  for (const line of text.slice(0, lineStart).split('\n')) fence = nextMarkdownFence(line, fence);
  if (fence) return { start, end, text: `\n${indent}` };
  const item = /^([ \t]*)([-+*]|(\d{1,9})([.)]))([ \t]+)(?:\[([ xX])\]([ \t]+))?(.*)$/.exec(before);
  if (!item) return { start, end, text: `\n${indent}` };
  const [, padding, marker, number, separator, gap, check, checkGap, content] = item;
  if (!content.trim() && (end === text.length || text[end] === '\n')) {
    return { start: lineStart, end, text: padding };
  }
  const next = number === undefined ? marker : `${String(Number(number) + 1).padStart(number.length, '0')}${separator}`;
  return { start, end, text: `\n${padding}${next}${gap}${check === undefined ? '' : `[ ]${checkGap}`}` };
}

function nextMarkdownFence(line, fence) {
  const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
  if (!marker) return fence;
  if (!fence) return marker[1];
  return fence[0] === marker[1][0] && marker[1].length >= fence.length && !marker[2].trim() ? undefined : fence;
}

// Decorate common Markdown syntax without rendering the user's text as HTML.
function markdownTokens(text) {
  const tokens = [];
  let fence;
  for (const line of text.split('\n')) {
    const nextFence = nextMarkdownFence(line, fence);
    if (nextFence !== fence) {
      tokens.push([line, 'code']);
      fence = nextFence;
    } else if (fence) {
      tokens.push([line]);
    } else {
      const prefix = /^([ \t]*)(#{1,6}(?=\s|$)|>(?=\s|$)|(?:[-+*]|\d{1,9}[.)])(?=\s))/.exec(line);
      let cursor = 0;
      if (prefix) {
        tokens.push([prefix[1]], [prefix[2], 'marker']);
        cursor = prefix[0].length;
      }
      const bodyStart = cursor;
      for (const match of line.slice(bodyStart).matchAll(/`[^`]+`|\[[ xX]\]/g)) {
        const offset = bodyStart + match.index;
        tokens.push([line.slice(cursor, offset)], [match[0], match[0][0] === '`' ? 'code' : 'marker']);
        cursor = offset + match[0].length;
      }
      tokens.push([line.slice(cursor)]);
    }
    tokens.push(['\n']);
  }
  tokens.pop();
  return tokens;
}

if (typeof module !== 'undefined') module.exports = { markdownEnter, markdownTokens };
