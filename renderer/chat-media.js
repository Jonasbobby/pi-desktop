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

  // User text stays literal, including Markdown and HTML. Only turn web URLs into links.
  function userText(node, text) {
    let offset = 0;
    for (const match of text.matchAll(/\bhttps?:\/\/[^\s<>"'`]+/gi)) {
      if (match[0].length > 4096) continue;
      // Keep balanced brackets in paths and IPv6 hosts. A final ! may be part of a query.
      let raw = match[0];
      const pairs = new Map([[')', '('], [']', '['], ['}', '{']]);
      const balance = new Map();
      for (const [close, open] of pairs) balance.set(close, raw.split(close).length - raw.split(open).length);
      while (raw) {
        const last = raw.at(-1);
        if (balance.get(last) > 0) balance.set(last, balance.get(last) - 1);
        else if (!'.,;:'.includes(last) || raw.includes('?')) break;
        raw = raw.slice(0, -1);
      }
      let url;
      try { url = new URL(raw); } catch { continue; }
      const link = mk('a', '', raw);
      link.href = url.href;
      node.append(text.slice(offset, match.index), link);
      offset = match.index + raw.length;
    }
    node.append(text.slice(offset));
  }
  return { marker, decorate, attachments, userText, close: () => viewer.close() };
}
