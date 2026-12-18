function createChatMedia({ api, mk, imagePreview }) {
  const viewer = document.getElementById('chat-image-viewer');
  const large = viewer.querySelector('img');
  viewer.querySelector('button').onclick = () => viewer.close();
  viewer.onclose = () => { if (!viewer.open) large.removeAttribute('src'); };

  function thumbnail(image, alt) {
    if (typeof image.data !== 'string' || image.data.length > 6990508 || !/^[a-zA-Z0-9+/]+={0,2}$/.test(image.data)) return;
    const img = imagePreview(image);
    if (!img) return;
    img.alt = alt || image.name || 'Bild';
    const button = mk('button', 'chat-thumbnail');
    button.type = 'button';
    button.setAttribute('aria-label', `Bild vergrößern: ${img.alt}`);
    img.onerror = () => button.replaceWith(mk('span', 'usage-note', 'Bild nicht lesbar'));
    button.append(img);
    button.onclick = event => {
      event.preventDefault();
      event.stopPropagation();
      large.src = img.src;
      large.alt = img.alt;
      viewer.showModal();
    };
    return button;
  }

  function attachments(content) {
    if (!Array.isArray(content)) return;
    const strip = mk('div', 'attachments');
    for (const block of content) {
      if (block?.type !== 'image') continue;
      const button = thumbnail(block);
      if (button) strip.append(button);
    }
    return strip.childElementCount ? strip : undefined;
  }

  // Keep the address inert during Markdown parsing and sanitization. Never emit an img src here.
  function marker({ href, text }) {
    const span = mk('span', '', `[Bild: ${text || 'Bild'}]`);
    if (href?.length <= 4096) span.title = href;
    return span.outerHTML;
  }
  function decorate(fragment) {
    for (const marker of fragment.querySelectorAll('span[title]')) {
      let url;
      try { url = new URL(marker.title); } catch { continue; }
      if (url.protocol !== 'https:' || url.username || url.password || url.port) continue;
      const load = mk('button', 'chat-image-load', `Bild laden · ${url.hostname}`);
      load.type = 'button';
      load.title = url.href;
      const alt = marker.textContent.slice(7, -1);
      marker.removeAttribute('title');
      marker.append(' ', load);
      load.onclick = async event => {
        event.preventDefault();
        event.stopPropagation();
        load.disabled = true;
        load.textContent = `Lädt … · ${url.hostname}`;
        try {
          const image = await api['chat-image'](url.href);
          if (!marker.isConnected) return;
          const button = thumbnail(image, alt);
          if (!button) throw new Error('Ungültiges Bild');
          marker.replaceWith(button);
        } catch {
          load.disabled = false;
          load.textContent = `Laden fehlgeschlagen · ${url.hostname} · Erneut versuchen`;
        }
      };
    }
  }

  // Keep file paths out of navigable URLs, including during Markdown sanitization.
  const localPrefix = '#pi-local:';
  const termPrefix = '#pi-term:';
  const explicitPath = /^(?:\.{1,2}[\\/]|~[\\/]|\/?[a-z]:[\\/]|file:\/\/\/[a-z]:\/)/i;
  function markdownLink({ href, tokens }) {
    const termMatch = typeof href === 'string' && href.length <= 200 && href.match(/^#(?:pi-)?term:([^\s#?]+)$/i);
    if (termMatch) {
      let ref = termMatch[1];
      try { ref = decodeURIComponent(ref); } catch { /* Literal percent sign. */ }
      ref = ref.trim();
      if (ref && ref.length <= 120) {
        return `<a href="${termPrefix}${encodeURIComponent(ref.toWellFormed())}">${this.parser.parseInline(tokens)}</a>`;
      }
      return this.parser.parseInline(tokens);
    }
    if (!href || href.length > 4096 || /^[#?]/.test(href) || /^[\\/]{2}/.test(href)) return this.parser.parseInline(tokens);
    if (/^[a-z][a-z\d+.-]*:/i.test(href) && !explicitPath.test(href)) return false;
    let target = href;
    if (!/^file:/i.test(href)) {
      try { target = decodeURIComponent(href.split(/[?#]/, 1)[0]); } catch { /* Literal percent sign. */ }
    }
    return `<a href="${localPrefix}${encodeURIComponent(target.toWellFormed())}">${this.parser.parseInline(tokens)}</a>`;
  }
  function localLink(link, target) {
    link.setAttribute('href', '#');
    link.dataset.localTarget = target;
    link.title = target;
    link.draggable = false;
    return link;
  }
  function prepareLinks(fragment) {
    for (const link of fragment.querySelectorAll('a')) {
      const href = link.getAttribute('href');
      try {
        if (href?.startsWith(localPrefix)) {
          localLink(link, decodeURIComponent(href.slice(localPrefix.length)));
          continue;
        }
        if (href?.startsWith(termPrefix)) {
          const ref = decodeURIComponent(href.slice(termPrefix.length)).trim();
          link.removeAttribute('href');
          if (ref && ref.length <= 120) link.dataset.termRef = ref;
          continue;
        }
        const url = new URL(href);
        if (!['https:', 'http:'].includes(url.protocol)) throw new Error();
        link.href = url.href;
      } catch { link.removeAttribute('href'); }
    }
    const walker = document.createTreeWalker(fragment, NodeFilter.SHOW_TEXT);
    const paths = [];
    while (walker.nextNode()) {
      const node = walker.currentNode;
      if (!node.parentElement?.closest('pre, a, span[title]') && /[\\/]/.test(node.data)) paths.push(node);
    }
    for (const node of paths) {
      const part = document.createDocumentFragment();
      if (node.parentElement?.matches('code')) {
        if (!explicitPath.test(node.data) || node.length > 4096 || /[\r\n]/.test(node.data)) continue;
        part.append(localLink(mk('a', '', node.data), node.data));
      } else if (!appendLinks(part, node.data, false)) continue;
      node.replaceWith(part);
    }
  }

  // Keep user text literal. GFM already handles web addresses in assistant messages.
  function appendLinks(node, text, includeWeb) {
    let offset = 0;
    const pattern = /\b(?:https?:\/\/|www\.)[^\s<>"'`]+|(?<![\w/\\:])(?:\.{1,2}[\\/]|~[\\/]|[a-z]:[\\/]|file:\/\/\/[a-z]:\/)[^\s<>"'`]*/gi;
    for (const match of text.matchAll(pattern)) {
      if (match.index < offset || match[0].length > 4096) continue;
      let raw = match[0];
      const quote = text[match.index - 1];
      if (explicitPath.test(raw) && ['"', "'", '`'].includes(quote)) {
        const end = text.indexOf(quote, match.index + raw.length);
        if (end >= 0 && end - match.index <= 4096) {
          const quoted = text.slice(match.index, end);
          if (!/[\r\n]/.test(quoted)) {
            node.append(text.slice(offset, match.index), localLink(mk('a', '', quoted), quoted));
            offset = end;
            continue;
          }
        }
      }
      // Keep balanced brackets in paths and IPv6 hosts. A final ! may be part of a query.
      const pairs = new Map([[')', '('], [']', '['], ['}', '{']]);
      const balance = new Map();
      for (const [close, open] of pairs) balance.set(close, raw.split(close).length - raw.split(open).length);
      while (raw) {
        const last = raw.at(-1);
        if (balance.get(last) > 0) balance.set(last, balance.get(last) - 1);
        else if (!'.,;:'.includes(last) || raw.includes('?')) break;
        raw = raw.slice(0, -1);
      }
      const link = mk('a', '', raw);
      if (explicitPath.test(raw)) {
        localLink(link, raw);
      } else {
        if (!includeWeb) continue;
        try { link.href = new URL(/^www\./i.test(raw) ? `https://${raw}` : raw).href; } catch { continue; }
      }
      node.append(text.slice(offset, match.index), link);
      offset = match.index + raw.length;
    }
    if (offset || includeWeb) node.append(text.slice(offset));
    return offset > 0;
  }
  function userText(node, text) { appendLinks(node, text, true); }
  return { marker, decorate, attachments, userText, markdownLink, prepareLinks, close: () => viewer.close() };
}
