function plainAnswerText(fragment) {
  const tag = node => node.nodeName.toUpperCase();
  const trimSpaces = text => text.replace(/^ +| +$/g, '');
  function blocks(parent, separator = '\n\n') {
    const parts = [];
    let inline = '';
    const flush = () => {
      const text = trimSpaces(inline);
      if (text) parts.push(text);
      inline = '';
    };
    for (const node of parent.childNodes) visit(node);
    flush();
    return parts.join(separator);

    function visit(node) {
      if (node.nodeType === 3) {
        const text = node.nodeValue.replace(/[\t\n\f\r ]+/g, ' ');
        inline += /[ \n]$/.test(inline) ? text.replace(/^ /, '') : text;
        return;
      }
      if (node.nodeType !== 1) return;
      const name = tag(node);
      let text;
      if (name === 'BR') {
        inline = inline.replace(/ +$/, '') + '\n';
        return;
      }
      if (name === 'PRE') {
        // Marked appends a presentation newline after the code payload.
        text = node.textContent.replace(/\n$/, '');
      } else if (name === 'UL' || name === 'OL') {
        const start = node.getAttribute('start')?.trim() ?? '';
        const number = /^[+-]?\d+$/.test(start) && Number.isSafeInteger(Number(start)) ? Number(start) : 1;
        text = Array.from(node.children).filter(item => tag(item) === 'LI').map((item, index) => {
          const marker = name === 'OL' ? `${number + index}.` : '-';
          const [first, ...rest] = blocks(item, '\n').split('\n');
          const indent = ' '.repeat(marker.length + 1);
          return [first ? `${marker} ${first}` : marker, ...rest.map(line => line ? indent + line : '')].join('\n');
        }).join('\n');
      } else if (name === 'BLOCKQUOTE') {
        text = blocks(node).split('\n').map(line => line ? `> ${line}` : '>').join('\n');
      } else if (name === 'TABLE') {
        text = Array.from(node.querySelectorAll('tr'), row =>
          Array.from(row.cells, cell => blocks(cell).replace(/\n/g, ' ')).join('\t')
        ).join('\n');
      } else if (name === 'HR') {
        text = '---';
      } else if (/^(P|H[1-6])$/.test(name)) {
        text = blocks(node);
      } else {
        // Walk inline elements as part of the same text run (including links).
        for (const child of node.childNodes) visit(child);
        return;
      }
      flush();
      if (text) parts.push(text);
    }
  }
  return blocks(fragment);
}

const answerShortDateFormat = new Intl.DateTimeFormat('de-DE', {
  day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit',
});
const answerLongDateFormat = (() => {
  const options = { day: '2-digit', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' };
  try { return new Intl.DateTimeFormat('de-DE', { ...options, timeZoneName: 'short' }); }
  catch { return new Intl.DateTimeFormat('de-DE', options); }
})();

function answerMetadata(message, { detailed = true } = {}) {
  const result = { model: '', provider: '', shortTime: '', longTime: '', isoTime: '' };
  if (message?.role !== 'assistant') return result;
  for (const key of ['model', 'provider']) {
    const value = typeof message[key] === 'string' ? message[key].trim() : '';
    if (value.toLowerCase() !== 'unknown') result[key] = value;
  }
  if (Number.isFinite(message.timestamp)) {
    const date = new Date(message.timestamp);
    if (Number.isFinite(date.getTime())) {
      result.shortTime = answerShortDateFormat.format(date);
      if (detailed) {
        result.longTime = answerLongDateFormat.format(date);
        result.isoTime = date.toISOString();
      }
    }
  }
  return result;
}

if (typeof module !== 'undefined') module.exports = { plainAnswerText, answerMetadata };
