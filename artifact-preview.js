// Call from an explicit preview click; returns a detached iframe. This is a
// declarative prototype preview, not a way to run arbitrary HTML/CSS/JS.
function createArtifactPreview(source) {
  if (typeof source !== 'string') throw new TypeError('Expected HTML source');
  if (source.length > 256 * 1024) throw new RangeError('Preview source is too large');

  const elements = new Set(`article aside b blockquote br button caption code dd details div dl dt
    em figure figcaption footer h1 h2 h3 h4 h5 h6 header hr i input kbd label li main mark nav ol option p pre s
    section select small span strong sub summary sup table tbody td textarea th thead tfoot tr u ul`.split(/\s+/));
  const fieldTypes = new Set(['text', 'number', 'checkbox', 'radio', 'range']);
  const htmlNamespace = 'http://www.w3.org/1999/xhtml';
  const token = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;
  const actions = new Set(['show', 'hide', 'toggle']);

  // Parsing in template contents is inert (including resource loads). Never
  // insert or adopt that tree: rebuild from an HTML-only allowlist instead.
  const input = document.createElement('template');
  input.innerHTML = source;
  const body = document.createElement('div');
  let remaining = 10000;

  function copyChildren(from, to, depth) {
    if (depth > 64) throw new RangeError('Preview is nested too deeply');
    for (const node of from.childNodes) {
      if (--remaining < 0) throw new RangeError('Preview has too many nodes');
      if (node.nodeType === Node.TEXT_NODE) {
        to.appendChild(document.createTextNode(node.data));
        continue;
      }
      if (node.nodeType !== Node.ELEMENT_NODE || node.namespaceURI !== htmlNamespace) continue;
      // Preserve link labels, but never render a navigable link.
      const tag = node.localName === 'a' ? 'span' : node.localName;
      if (!elements.has(tag)) continue;

      const element = document.createElement(tag);
      const id = node.getAttribute('id');
      if (id !== null && token.test(id)) element.id = id;
      if (tag === 'input') {
        const type = node.getAttribute('type')?.toLowerCase() || 'text';
        if (!fieldTypes.has(type)) continue;
        element.type = type;
        if (node.hasAttribute('checked') && (type === 'checkbox' || type === 'radio')) element.setAttribute('checked', '');
        for (const attr of ['min', 'max', 'step', 'value', 'placeholder']) {
          const value = node.getAttribute(attr);
          if (value !== null && value.length <= 120) element.setAttribute(attr, value);
        }
        const name = node.getAttribute('name');
        if (type === 'radio' && name !== null && token.test(name)) element.name = name;
      }
      if (tag === 'label') {
        const target = node.getAttribute('for');
        if (target !== null && token.test(target)) element.htmlFor = target;
      }
      if (tag === 'option' && node.hasAttribute('selected')) element.setAttribute('selected', '');
      if (tag === 'details') {
        if (node.hasAttribute('open')) element.setAttribute('open', '');
        const name = node.getAttribute('name');
        if (name !== null && token.test(name)) element.setAttribute('name', name);
      }
      if (tag === 'div' || tag === 'section' || tag === 'aside') {
        if (node.hasAttribute('popover')) element.setAttribute('popover', 'auto');
      }
      if (tag === 'button') {
        element.type = 'button';
        const target = node.getAttribute('popovertarget');
        const action = node.getAttribute('popovertargetaction');
        if (target !== null && token.test(target)) {
          element.setAttribute('popovertarget', target);
          if (actions.has(action)) element.setAttribute('popovertargetaction', action);
        }
      }
      copyChildren(node, element, depth + 1);
      to.appendChild(element);
    }
  }

  copyChildren(input.content, body, 0);
  const iframe = document.createElement('iframe');
  iframe.title = 'HTML-Vorschau (offline)';
  iframe.setAttribute('sandbox', '');
  iframe.referrerPolicy = 'no-referrer';
  // CSP is defense in depth, not a self-navigation guard. User source cannot
  // supply executable code, navigation controls, URLs, or nested frames. No
  // scripts are needed; script-src falls back to default-src 'none'.
  iframe.srcdoc = `<!doctype html><html lang="de"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; base-uri 'none'; form-action 'none'; object-src 'none'">
<title>HTML-Vorschau</title></head><body>${body.innerHTML}</body></html>`;
  return iframe;
}
