(() => {
  const ANSWER_BLOCK_VERSION = 1;
  const MAX_BLOCK_SOURCE_LENGTH = 32_768;
  const MAX_CHECKLIST_ITEMS = 100;
  const MAX_TITLE_LENGTH = 160;
  const MAX_ITEM_TEXT_LENGTH = 500;
  const MAX_ITEM_NOTE_LENGTH = 300;
  const MAX_ITEM_ID_LENGTH = 80;
  const MAX_TERMS_ITEMS = 30;
  const MAX_TERM_LABEL_LENGTH = 120;
  const MAX_TERM_SUMMARY_LENGTH = 600;
  const MAX_TERM_EXAMPLE_LENGTH = 600;
  const MAX_TERM_SOURCES = 6;
  const MAX_TERM_SOURCE_LABEL_LENGTH = 200;
  const MAX_TERM_SOURCE_URL_LENGTH = 1000;
  const MAX_TERM_ALIASES = 6;
  const MAX_EXPLANATION_SUMMARY_LENGTH = 240;
  const MAX_EXPLANATION_CONTENT_LENGTH = 16_000;
  const MAX_EXPLANATION_STEPS = 30;
  const MAX_EXPLANATION_STEP_TEXT_LENGTH = 1500;
  const UNSAFE_CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;
  const BLOCK_LANGUAGE_ALIASES = Object.freeze({
    'pi-block': null,
    'pi-checklist': 'checklist',
    'pi-terms': 'terms',
    'pi-explanation': 'explanation',
  });
  const TASK_MARKER = /^([☑☐])(?:\s+|$)/;
  const termButtonData = new WeakMap();
  const termsBlockRegistry = new WeakMap();

  function isPlainObject(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
  }

  function normalizeFingerprintText(value) {
    return String(value ?? '').replace(/\r\n?/g, '\n').replace(/\s+/g, ' ').trim();
  }

  function normalizeTermKey(value) {
    return normalizeFingerprintText(String(value ?? '').replace(/^#/, '')).toLowerCase();
  }

  function hash64(value) {
    const input = String(value ?? '');
    let h1 = 0x811c9dc5;
    let h2 = 0x9e3779b9;
    for (let i = 0; i < input.length; i++) {
      const code = input.charCodeAt(i);
      h1 = Math.imul(h1 ^ code, 0x01000193);
      h2 = Math.imul(h2 ^ (code + i), 0x85ebca6b);
    }
    h1 ^= h1 >>> 16;
    h2 ^= h2 >>> 13;
    return `${(h1 >>> 0).toString(36).padStart(7, '0')}${(h2 >>> 0).toString(36).padStart(7, '0')}`;
  }

  function anchorOccurrence(anchor) {
    const match = typeof anchor === 'string' && anchor.match(/:(\d+)$/);
    return match ? match[1] : '1';
  }

  function messageChecklistScope(source, anchor) {
    const normalized = normalizeFingerprintText(source);
    return `${hash64(normalized)}:${anchorOccurrence(anchor)}`;
  }

  function checklistItemKey(scope, kind, itemFingerprint, occurrence = 0) {
    const safeScope = typeof scope === 'string' && /^[a-z0-9:_-]{8,64}$/.test(scope) ? scope : '0:1';
    const safeKind = kind === 'block' ? 'b' : 'm';
    return `c1:${safeScope}:${safeKind}:${hash64(itemFingerprint)}:${Math.max(0, Number(occurrence) || 0)}`;
  }

  function cleanBlockString(value, maxLength, { required = false, field = 'Text' } = {}) {
    if (value === undefined || value === null) {
      if (required) return { ok: false, error: `${field} fehlt.` };
      return { ok: true, value: '' };
    }
    if (typeof value !== 'string') return { ok: false, error: `${field} muss Text sein.` };
    if (UNSAFE_CONTROL.test(value)) return { ok: false, error: `${field} enthält ungültige Steuerzeichen.` };
    const trimmed = value.replace(/\r\n?/g, '\n').trim();
    if (required && !trimmed) return { ok: false, error: `${field} darf nicht leer sein.` };
    if (trimmed.length > maxLength) return { ok: false, error: `${field} überschreitet das Limit von ${maxLength} Zeichen.` };
    return { ok: true, value: trimmed };
  }

  function validateTermSourceUrl(value, field) {
    const cleaned = cleanBlockString(value, MAX_TERM_SOURCE_URL_LENGTH, { required: false, field });
    if (!cleaned.ok) return cleaned;
    if (!cleaned.value) return { ok: true, value: '', host: '' };
    let parsed;
    try { parsed = new URL(cleaned.value); }
    catch { return { ok: false, error: `${field} ist keine gültige Webadresse.` }; }
    if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) {
      return { ok: false, error: `${field} muss eine sichere http(s)-Adresse ohne Zugangsdaten sein.` };
    }
    return { ok: true, value: parsed.href, host: parsed.hostname };
  }

  function validateChecklistBlock(raw) {
    const title = cleanBlockString(raw.title, MAX_TITLE_LENGTH, { required: false, field: 'Titel' });
    if (!title.ok) return title;
    if (!Array.isArray(raw.items) || !raw.items.length) {
      return { ok: false, error: 'Die Aufgabenliste braucht mindestens einen Eintrag.' };
    }
    if (raw.items.length > MAX_CHECKLIST_ITEMS) {
      return { ok: false, error: `Maximal ${MAX_CHECKLIST_ITEMS} Einträge pro Aufgabenliste werden unterstützt.` };
    }
    const items = [];
    for (let index = 0; index < raw.items.length; index++) {
      const entry = raw.items[index];
      if (typeof entry === 'string') {
        const text = cleanBlockString(entry, MAX_ITEM_TEXT_LENGTH, { required: true, field: `Eintrag ${index + 1}` });
        if (!text.ok) return text;
        items.push({ id: '', text: text.value, note: '', checked: false });
        continue;
      }
      if (!isPlainObject(entry)) {
        return { ok: false, error: `Eintrag ${index + 1} hat ein ungültiges Format.` };
      }
      const rawText = entry.text !== undefined ? entry.text : entry.label;
      const text = cleanBlockString(rawText, MAX_ITEM_TEXT_LENGTH, { required: true, field: `Eintrag ${index + 1}` });
      if (!text.ok) return text;
      const note = cleanBlockString(entry.note, MAX_ITEM_NOTE_LENGTH, { required: false, field: `Hinweis ${index + 1}` });
      if (!note.ok) return note;
      const id = cleanBlockString(entry.id, MAX_ITEM_ID_LENGTH, { required: false, field: `Kennung ${index + 1}` });
      if (!id.ok) return id;
      const rawChecked = entry.checked !== undefined ? entry.checked : entry.done;
      if (rawChecked !== undefined && typeof rawChecked !== 'boolean') {
        return { ok: false, error: `Status von Eintrag ${index + 1} muss wahr oder falsch sein.` };
      }
      items.push({ id: id.value, text: text.value, note: note.value, checked: Boolean(rawChecked) });
    }
    return {
      ok: true,
      version: ANSWER_BLOCK_VERSION,
      type: 'checklist',
      title: title.value,
      data: { items },
    };
  }

  function validateTermsBlock(raw) {
    const title = cleanBlockString(raw.title, MAX_TITLE_LENGTH, { required: false, field: 'Titel' });
    if (!title.ok) return title;
    const rawTerms = raw.terms !== undefined ? raw.terms : raw.items;
    if (!Array.isArray(rawTerms) || !rawTerms.length) {
      return { ok: false, error: 'Die Begriffsliste braucht mindestens einen Fachbegriff.' };
    }
    if (rawTerms.length > MAX_TERMS_ITEMS) {
      return { ok: false, error: `Maximal ${MAX_TERMS_ITEMS} Fachbegriffe pro Block werden unterstützt.` };
    }
    const terms = [];
    for (let index = 0; index < rawTerms.length; index++) {
      const entry = rawTerms[index];
      if (!isPlainObject(entry)) {
        return { ok: false, error: `Begriff ${index + 1} hat ein ungültiges Format.` };
      }
      const rawTerm = entry.term !== undefined ? entry.term : entry.name;
      const term = cleanBlockString(rawTerm, MAX_TERM_LABEL_LENGTH, { required: true, field: `Begriff ${index + 1}` });
      if (!term.ok) return term;
      const id = cleanBlockString(entry.id, MAX_ITEM_ID_LENGTH, { required: false, field: `Kennung ${index + 1}` });
      if (!id.ok) return id;
      const rawSummary = entry.summary !== undefined ? entry.summary : entry.definition;
      const summary = cleanBlockString(rawSummary, MAX_TERM_SUMMARY_LENGTH, { required: true, field: `Kurzinfo ${index + 1}` });
      if (!summary.ok) return summary;
      const example = cleanBlockString(entry.example, MAX_TERM_EXAMPLE_LENGTH, { required: false, field: `Beispiel ${index + 1}` });
      if (!example.ok) return example;
      const aliases = [];
      if (entry.aliases !== undefined) {
        if (!Array.isArray(entry.aliases)) {
          return { ok: false, error: `Aliase von Begriff ${index + 1} müssen eine Liste sein.` };
        }
        if (entry.aliases.length > MAX_TERM_ALIASES) {
          return { ok: false, error: `Maximal ${MAX_TERM_ALIASES} Aliase pro Begriff werden unterstützt.` };
        }
        for (let aliasIndex = 0; aliasIndex < entry.aliases.length; aliasIndex++) {
          const alias = cleanBlockString(entry.aliases[aliasIndex], MAX_TERM_LABEL_LENGTH, {
            required: true,
            field: `Alias ${aliasIndex + 1} von Begriff ${index + 1}`,
          });
          if (!alias.ok) return alias;
          aliases.push(alias.value);
        }
      }
      const sources = [];
      if (entry.sources !== undefined) {
        if (!Array.isArray(entry.sources)) {
          return { ok: false, error: `Quellen von Begriff ${index + 1} müssen eine Liste sein.` };
        }
        if (entry.sources.length > MAX_TERM_SOURCES) {
          return { ok: false, error: `Maximal ${MAX_TERM_SOURCES} Quellen pro Begriff werden unterstützt.` };
        }
        for (let srcIndex = 0; srcIndex < entry.sources.length; srcIndex++) {
          const rawSource = entry.sources[srcIndex];
          if (typeof rawSource === 'string') {
            const label = cleanBlockString(rawSource, MAX_TERM_SOURCE_LABEL_LENGTH, {
              required: true,
              field: `Quelle ${srcIndex + 1} von Begriff ${index + 1}`,
            });
            if (!label.ok) return label;
            sources.push({ label: label.value, url: '', host: '' });
            continue;
          }
          if (!isPlainObject(rawSource)) {
            return { ok: false, error: `Quelle ${srcIndex + 1} von Begriff ${index + 1} hat ein ungültiges Format.` };
          }
          const rawLabel = rawSource.label !== undefined ? rawSource.label : rawSource.title;
          const label = cleanBlockString(rawLabel, MAX_TERM_SOURCE_LABEL_LENGTH, {
            required: false,
            field: `Quellentitel ${srcIndex + 1} von Begriff ${index + 1}`,
          });
          if (!label.ok) return label;
          const url = validateTermSourceUrl(rawSource.url, `Quellen-URL ${srcIndex + 1} von Begriff ${index + 1}`);
          if (!url.ok) return url;
          if (!label.value && !url.value) {
            return { ok: false, error: `Quelle ${srcIndex + 1} von Begriff ${index + 1} ist leer.` };
          }
          sources.push({ label: label.value || url.host || url.value, url: url.value, host: url.host });
        }
      }
      terms.push({
        id: id.value,
        term: term.value,
        summary: summary.value,
        example: example.value,
        aliases,
        sources,
      });
    }
    return {
      ok: true,
      version: ANSWER_BLOCK_VERSION,
      type: 'terms',
      title: title.value,
      data: { terms },
    };
  }

  function validateExplanationBlock(raw) {
    const title = cleanBlockString(raw.title, MAX_TITLE_LENGTH, { required: true, field: 'Titel' });
    if (!title.ok) return title;
    const rawSummary = raw.summary !== undefined ? raw.summary : (raw.teaser !== undefined ? raw.teaser : raw.hint);
    const summary = cleanBlockString(rawSummary, MAX_EXPLANATION_SUMMARY_LENGTH, { required: false, field: 'Kurzfassung' });
    if (!summary.ok) return summary;
    const rawContent = raw.content !== undefined ? raw.content : raw.body;
    const content = cleanBlockString(rawContent, MAX_EXPLANATION_CONTENT_LENGTH, { required: false, field: 'Erklärung' });
    if (!content.ok) return content;
    const steps = [];
    if (raw.steps !== undefined) {
      if (!Array.isArray(raw.steps)) {
        return { ok: false, error: 'Schritte der Erklärung müssen eine Liste sein.' };
      }
      if (raw.steps.length > MAX_EXPLANATION_STEPS) {
        return { ok: false, error: `Maximal ${MAX_EXPLANATION_STEPS} Schritte pro Erklärung werden unterstützt.` };
      }
      for (let index = 0; index < raw.steps.length; index++) {
        const entry = raw.steps[index];
        if (typeof entry === 'string') {
          const text = cleanBlockString(entry, MAX_EXPLANATION_STEP_TEXT_LENGTH, {
            required: true,
            field: `Schritt ${index + 1}`,
          });
          if (!text.ok) return text;
          steps.push({ title: '', text: text.value });
          continue;
        }
        if (!isPlainObject(entry)) {
          return { ok: false, error: `Schritt ${index + 1} hat ein ungültiges Format.` };
        }
        const stepTitle = cleanBlockString(entry.title, MAX_TITLE_LENGTH, {
          required: false,
          field: `Überschrift von Schritt ${index + 1}`,
        });
        if (!stepTitle.ok) return stepTitle;
        const rawText = entry.text !== undefined ? entry.text : (entry.body !== undefined ? entry.body : entry.content);
        const text = cleanBlockString(rawText, MAX_EXPLANATION_STEP_TEXT_LENGTH, {
          required: true,
          field: `Schritt ${index + 1}`,
        });
        if (!text.ok) return text;
        steps.push({ title: stepTitle.value, text: text.value });
      }
    }
    if (!content.value && !steps.length) {
      return { ok: false, error: 'Die Erklärung braucht einen Inhalt oder mindestens einen Schritt.' };
    }
    if (raw.open !== undefined && typeof raw.open !== 'boolean') {
      return { ok: false, error: 'Der Öffnungszustand muss wahr oder falsch sein.' };
    }
    return {
      ok: true,
      version: ANSWER_BLOCK_VERSION,
      type: 'explanation',
      title: title.value,
      data: {
        summary: summary.value,
        content: content.value,
        steps,
        open: Boolean(raw.open),
      },
    };
  }

  const ANSWER_BLOCK_VALIDATORS = {
    checklist: validateChecklistBlock,
    terms: validateTermsBlock,
    explanation: validateExplanationBlock,
  };

  function isAnswerBlockLanguage(language) {
    const key = typeof language === 'string' ? language.trim().toLowerCase() : '';
    return Object.hasOwn(BLOCK_LANGUAGE_ALIASES, key);
  }

  function answerBlockLanguageLabel(language) {
    const key = typeof language === 'string' ? language.trim().toLowerCase() : '';
    if (key === 'pi-checklist') return 'Aufgabenliste';
    if (key === 'pi-terms') return 'Fachbegriffe';
    if (key === 'pi-explanation') return 'Erklärung';
    return 'Interaktiver Block';
  }

  function parseAnswerBlock(language, source) {
    const key = typeof language === 'string' ? language.trim().toLowerCase() : '';
    if (!Object.hasOwn(BLOCK_LANGUAGE_ALIASES, key)) {
      return { ok: false, error: 'Unbekanntes Blockformat.' };
    }
    if (typeof source !== 'string') {
      return { ok: false, error: 'Der Block ist leer.' };
    }
    if (source.length > MAX_BLOCK_SOURCE_LENGTH) {
      return { ok: false, error: 'Der Block überschreitet das Größenlimit.' };
    }
    if (!source.trim()) {
      return { ok: false, error: 'Der Block ist leer.' };
    }
    let parsed;
    try { parsed = JSON.parse(source); }
    catch { return { ok: false, error: 'Die JSON-Daten des Blocks sind ungültig.' }; }
    if (!isPlainObject(parsed)) {
      return { ok: false, error: 'Der Block muss ein JSON-Objekt enthalten.' };
    }
    const impliedType = BLOCK_LANGUAGE_ALIASES[key];
    const version = parsed.version === undefined && impliedType ? ANSWER_BLOCK_VERSION : parsed.version;
    if (version !== ANSWER_BLOCK_VERSION) {
      return { ok: false, error: 'Dieser Block nutzt eine nicht unterstützte Version.' };
    }
    const type = typeof parsed.type === 'string' ? parsed.type.trim().toLowerCase() : impliedType || '';
    if (impliedType && parsed.type !== undefined && type !== impliedType) {
      return { ok: false, error: `Blocktyp „${parsed.type}“ passt nicht zu ${key}.` };
    }
    if (!Object.hasOwn(ANSWER_BLOCK_VALIDATORS, type)) {
      return { ok: false, error: 'Dieser Blocktyp wird nicht unterstützt.' };
    }
    return ANSWER_BLOCK_VALIDATORS[type](parsed);
  }

  function checklistBlockItemFingerprint(title, item) {
    return [
      normalizeFingerprintText(title),
      normalizeFingerprintText(item.id),
      normalizeFingerprintText(item.text),
      normalizeFingerprintText(item.note),
    ].join('\u001f');
  }

  function formatChecklistProgress(done, total) {
    if (!total) return '0 erledigt';
    return done >= total ? `Alle ${total} erledigt` : `${done}/${total} erledigt`;
  }

  function formatAnswerBlockPlainText(language, source, options = {}) {
    const parsed = parseAnswerBlock(language, source);
    if (!parsed.ok) return String(source ?? '').replace(/\n$/, '');
    if (parsed.type === 'checklist') {
      const lines = [];
      if (parsed.title) lines.push(parsed.title);
      const seen = options.seen || new Map();
      for (const item of parsed.data.items) {
        const fp = checklistBlockItemFingerprint(parsed.title, item);
        const occurrence = seen.get(`b:${fp}`) || 0;
        seen.set(`b:${fp}`, occurrence + 1);
        const checked = typeof options.getChecked === 'function'
          ? options.getChecked({ kind: 'block', fingerprint: fp, occurrence, defaultChecked: item.checked })
          : item.checked;
        const mark = checked ? '[x]' : '[ ]';
        lines.push(item.note ? `- ${mark} ${item.text} — ${item.note}` : `- ${mark} ${item.text}`);
      }
      return lines.join('\n');
    }
    if (parsed.type === 'terms') {
      const lines = [parsed.title || 'Fachbegriffe'];
      for (const entry of parsed.data.terms) {
        lines.push(`- ${entry.term}: ${entry.summary}`);
        if (entry.example) lines.push(`  Beispiel: ${entry.example}`);
        if (entry.sources.length) {
          const sourceText = entry.sources.map(src => (
            src.url ? (src.label && src.label !== src.url ? `${src.label} (${src.url})` : src.url) : src.label
          )).join(', ');
          lines.push(`  Quellen: ${sourceText}`);
        }
      }
      return lines.join('\n');
    }
    if (parsed.type === 'explanation') {
      const parts = [parsed.title];
      if (parsed.data.summary) parts.push(parsed.data.summary);
      if (parsed.data.content) {
        const plain = typeof options.renderMarkdownPlainText === 'function'
          ? options.renderMarkdownPlainText(parsed.data.content)
          : parsed.data.content;
        if (plain) parts.push(plain);
      }
      if (parsed.data.steps.length) {
        const stepLines = parsed.data.steps.map((step, index) => {
          const plainStep = typeof options.renderMarkdownPlainText === 'function'
            ? options.renderMarkdownPlainText(step.text)
            : step.text;
          return `${index + 1}. ${step.title ? `${step.title}: ` : ''}${plainStep || step.text}`;
        });
        parts.push(stepLines.join('\n'));
      }
      return parts.join('\n\n');
    }
    return String(source ?? '').replace(/\n$/, '');
  }

  function syncChecklistSection(section) {
    if (!section) return;
    const boxes = Array.from(section.querySelectorAll('input.answer-checklist-box'));
    const total = boxes.length;
    let done = 0;
    for (const box of boxes) {
      if (box.checked) done++;
      const item = box.closest('.answer-checklist-item');
      if (item) item.classList.toggle('is-checked', box.checked);
    }
    const count = section.querySelector('.answer-checklist-count');
    if (count) count.textContent = formatChecklistProgress(done, total);
    const fill = section.querySelector('.answer-checklist-progress-fill');
    if (fill) fill.style.width = `${total ? Math.round((done / total) * 100) : 0}%`;
    section.dataset.complete = String(total > 0 && done >= total);
  }

  function createChecklistHeader(doc, title) {
    const head = doc.createElement('div');
    head.className = 'answer-checklist-head';
    const label = doc.createElement('span');
    label.className = 'answer-checklist-title';
    label.textContent = title || 'Aufgaben';
    const count = doc.createElement('span');
    count.className = 'answer-checklist-count';
    count.setAttribute('role', 'status');
    head.append(label, count);
    const bar = doc.createElement('div');
    bar.className = 'answer-checklist-progress';
    bar.setAttribute('aria-hidden', 'true');
    const fill = doc.createElement('span');
    fill.className = 'answer-checklist-progress-fill';
    bar.append(fill);
    return { head, bar };
  }

  function createFallbackBlock(doc, errorMessage) {
    const wrapper = doc.createElement('div');
    wrapper.className = 'answer-block-fallback';
    const note = doc.createElement('p');
    note.className = 'usage-note';
    note.textContent = errorMessage
      ? `Dieser interaktive Block konnte nicht angezeigt werden (${errorMessage}). Die Quelldaten stehen unten.`
      : 'Dieser interaktive Block konnte nicht angezeigt werden. Die Quelldaten stehen unten.';
    const details = doc.createElement('details');
    details.className = 'artifact-source';
    const summary = doc.createElement('summary');
    summary.textContent = 'Block-Quelle';
    details.append(summary);
    wrapper.append(note, details);
    return { wrapper, details };
  }

  function appendExplanationText(doc, container, text, renderMarkdown) {
    if (!text) return;
    if (typeof renderMarkdown === 'function') {
      const fragment = renderMarkdown(text);
      if (fragment) {
        container.append(fragment);
        return;
      }
    }
    for (const paragraph of text.split(/\n{2,}/)) {
      const clean = paragraph.trim();
      if (!clean) continue;
      const p = doc.createElement('p');
      p.textContent = clean;
      container.append(p);
    }
  }

  function renderAnswerBlock(language, source, sourceBlock, options = {}) {
    const doc = sourceBlock?.ownerDocument || document;
    const parsed = parseAnswerBlock(language, source);
    if (!parsed.ok) {
      const { wrapper, details } = createFallbackBlock(doc, parsed.error);
      if (sourceBlock) {
        sourceBlock.replaceWith(wrapper);
        details.append(sourceBlock);
      }
      return wrapper;
    }
    if (parsed.type === 'checklist') {
      const section = doc.createElement('section');
      section.className = 'answer-block answer-checklist';
      section.dataset.blockType = 'checklist';
      section.dataset.checklistSource = 'block';
      section.setAttribute('aria-label', parsed.title || 'Aufgabenliste');
      const { head, bar } = createChecklistHeader(doc, parsed.title);
      const list = doc.createElement('ul');
      list.className = 'answer-checklist-list';
      for (const item of parsed.data.items) {
        const li = doc.createElement('li');
        li.className = 'answer-checklist-item';
        const label = doc.createElement('label');
        label.className = 'answer-checklist-label';
        const box = doc.createElement('input');
        box.type = 'checkbox';
        box.className = 'answer-checklist-box';
        box.checked = item.checked;
        box.dataset.defaultChecked = String(item.checked);
        box.dataset.checklistKind = 'block';
        box.dataset.itemFingerprint = checklistBlockItemFingerprint(parsed.title, item);
        const body = doc.createElement('span');
        body.className = 'answer-checklist-body';
        const text = doc.createElement('span');
        text.className = 'answer-checklist-text';
        text.textContent = item.text;
        body.append(text);
        if (item.note) {
          const note = doc.createElement('span');
          note.className = 'answer-checklist-note';
          note.textContent = item.note;
          body.append(note);
        }
        label.append(box, body);
        li.append(label);
        list.append(li);
      }
      section.append(head, bar, list);
      syncChecklistSection(section);
      if (sourceBlock) sourceBlock.replaceWith(section);
      return section;
    }
    if (parsed.type === 'terms') {
      const section = doc.createElement('section');
      section.className = 'answer-block answer-terms';
      section.dataset.blockType = 'terms';
      section.setAttribute('aria-label', parsed.title || 'Fachbegriffe');
      const head = doc.createElement('div');
      head.className = 'answer-terms-head';
      const title = doc.createElement('span');
      title.className = 'answer-terms-title';
      title.textContent = parsed.title || 'Fachbegriffe';
      const hint = doc.createElement('span');
      hint.className = 'answer-terms-hint';
      hint.textContent = 'Zum Nachschlagen anklicken';
      head.append(title, hint);
      const list = doc.createElement('div');
      list.className = 'answer-terms-list';
      for (const entry of parsed.data.terms) {
        const button = doc.createElement('button');
        button.type = 'button';
        button.className = 'answer-term-chip';
        button.textContent = entry.term;
        button.setAttribute('aria-haspopup', 'dialog');
        button.setAttribute('aria-expanded', 'false');
        termButtonData.set(button, entry);
        list.append(button);
      }
      termsBlockRegistry.set(section, parsed.data.terms);
      section.append(head, list);
      if (sourceBlock) sourceBlock.replaceWith(section);
      return section;
    }
    if (parsed.type === 'explanation') {
      const details = doc.createElement('details');
      details.className = 'answer-block answer-explanation';
      details.dataset.blockType = 'explanation';
      if (parsed.data.open) details.open = true;
      const summary = doc.createElement('summary');
      summary.className = 'answer-explanation-summary';
      const title = doc.createElement('span');
      title.className = 'answer-explanation-title';
      title.textContent = parsed.title;
      summary.append(title);
      if (parsed.data.summary) {
        const teaser = doc.createElement('span');
        teaser.className = 'answer-explanation-teaser';
        teaser.textContent = parsed.data.summary;
        summary.append(teaser);
      }
      const body = doc.createElement('div');
      body.className = 'answer-explanation-body';
      if (parsed.data.content) {
        appendExplanationText(doc, body, parsed.data.content, options.renderMarkdown);
      }
      if (parsed.data.steps.length) {
        const list = doc.createElement('ol');
        list.className = 'answer-explanation-steps';
        for (const step of parsed.data.steps) {
          const li = doc.createElement('li');
          li.className = 'answer-explanation-step';
          if (step.title) {
            const heading = doc.createElement('strong');
            heading.className = 'answer-explanation-step-title';
            heading.textContent = step.title;
            li.append(heading);
          }
          const stepBody = doc.createElement('div');
          stepBody.className = 'answer-explanation-step-body';
          appendExplanationText(doc, stepBody, step.text, options.renderMarkdown);
          li.append(stepBody);
          list.append(li);
        }
        body.append(list);
      }
      details.append(summary, body);
      if (sourceBlock) sourceBlock.replaceWith(details);
      return details;
    }
    const { wrapper, details } = createFallbackBlock(doc, 'Dieser Blocktyp wird nicht unterstützt.');
    if (sourceBlock) {
      sourceBlock.replaceWith(wrapper);
      details.append(sourceBlock);
    }
    return wrapper;
  }

  function getAnswerTermData(element) {
    return element ? (termButtonData.get(element) || null) : null;
  }

  function upgradeAnswerTerms(root) {
    if (!root?.querySelectorAll) return 0;
    const doc = root.ownerDocument || document;
    const lookup = new Map();
    const addKey = (key, entry) => {
      const normalized = normalizeTermKey(key);
      if (normalized && !lookup.has(normalized)) lookup.set(normalized, entry);
    };
    for (const section of root.querySelectorAll('.answer-terms')) {
      const entries = termsBlockRegistry.get(section);
      if (!entries) continue;
      for (const entry of entries) {
        if (entry.id) addKey(entry.id, entry);
        addKey(entry.term, entry);
        for (const alias of entry.aliases || []) addKey(alias, entry);
      }
    }
    let linked = 0;
    for (const anchor of Array.from(root.querySelectorAll('a[data-term-ref]'))) {
      if (anchor.closest?.('.code-block, .artifact-chart, .artifact-preview, .answer-block-fallback')) continue;
      const entry = lookup.get(normalizeTermKey(anchor.dataset.termRef))
        || lookup.get(normalizeTermKey(anchor.textContent));
      if (!entry) {
        anchor.replaceWith(...anchor.childNodes);
        continue;
      }
      const button = doc.createElement('button');
      button.type = 'button';
      button.className = 'answer-term-inline';
      button.setAttribute('aria-haspopup', 'dialog');
      button.setAttribute('aria-expanded', 'false');
      button.append(...anchor.childNodes);
      termButtonData.set(button, entry);
      anchor.replaceWith(button);
      linked++;
    }
    return linked;
  }

  function leadingTaskTextNode(li) {
    let container = li;
    const first = li.firstChild;
    if (first && first.nodeType === 1 && first.nodeName.toUpperCase() === 'P') container = first;
    for (const child of container.childNodes) {
      if (child.nodeType === 3) {
        if (!child.nodeValue) continue;
        const match = child.nodeValue.match(TASK_MARKER);
        return match ? { textNode: child, checked: match[1] === '☑', prefixLength: match[0].length, container } : null;
      }
      if (child.nodeType === 1) return null;
    }
    return null;
  }

  function hasMarkdownTaskList(root) {
    if (!root?.querySelectorAll) return false;
    for (const ul of root.querySelectorAll('ul')) {
      for (const li of ul.children) {
        if (li.nodeName.toUpperCase() === 'LI' && leadingTaskTextNode(li)) return true;
      }
    }
    return false;
  }

  function extractTaskItemLabelText(li) {
    const parts = [];
    for (const child of li.childNodes) {
      if (child.nodeType === 1 && /^(UL|OL)$/.test(child.nodeName.toUpperCase())) continue;
      parts.push(child.textContent || '');
    }
    return normalizeFingerprintText(parts.join(' '));
  }

  function upgradeTaskListItems(doc, ul, nested = false) {
    const items = Array.from(ul.children).filter(child => child.nodeName.toUpperCase() === 'LI');
    let upgraded = 0;
    for (const li of items) {
      const marker = leadingTaskTextNode(li);
      if (!marker) continue;
      upgraded++;
      marker.textNode.nodeValue = marker.textNode.nodeValue.slice(marker.prefixLength);
      const fingerprint = extractTaskItemLabelText(li);
      li.classList.add('answer-checklist-item');
      const label = doc.createElement('label');
      label.className = 'answer-checklist-label';
      const box = doc.createElement('input');
      box.type = 'checkbox';
      box.className = 'answer-checklist-box';
      box.checked = marker.checked;
      box.dataset.defaultChecked = String(marker.checked);
      box.dataset.checklistKind = 'md';
      box.dataset.itemFingerprint = fingerprint;
      const body = doc.createElement('span');
      body.className = 'answer-checklist-body';
      const text = doc.createElement('span');
      text.className = 'answer-checklist-text';
      const trailing = [];
      const sourceNodes = marker.container === li ? Array.from(li.childNodes) : Array.from(marker.container.childNodes);
      for (const node of sourceNodes) {
        if (node.nodeType === 1 && /^(UL|OL)$/.test(node.nodeName.toUpperCase())) trailing.push(node);
        else text.append(node);
      }
      if (marker.container !== li) {
        const extra = Array.from(li.childNodes).filter(node => node !== marker.container);
        trailing.push(...extra);
        marker.container.remove();
      }
      body.append(text);
      label.append(box, body);
      li.replaceChildren(label, ...trailing);
      for (const child of trailing) {
        if (child.nodeType === 1 && child.nodeName.toUpperCase() === 'UL') {
          if (upgradeTaskListItems(doc, child, true) > 0) child.classList.add('answer-checklist-list', 'answer-checklist-nested');
        }
      }
    }
    if (upgraded && nested) ul.classList.add('answer-checklist-list', 'answer-checklist-nested');
    return upgraded;
  }

  function upgradeMarkdownChecklists(root) {
    if (!root?.querySelectorAll) return;
    const doc = root.ownerDocument || document;
    const lists = Array.from(root.querySelectorAll('ul'));
    for (const ul of lists) {
      if (!ul.parentNode) continue;
      if (ul.closest?.('.answer-checklist, .answer-explanation, .code-block, .artifact-chart, .artifact-preview, .answer-block-fallback')) continue;
      const hasTask = Array.from(ul.children).some(child => child.nodeName.toUpperCase() === 'LI' && leadingTaskTextNode(child));
      if (!hasTask) continue;
      const section = doc.createElement('section');
      section.className = 'answer-block answer-checklist';
      section.dataset.blockType = 'checklist';
      section.dataset.checklistSource = 'markdown';
      section.setAttribute('aria-label', 'Aufgabenliste');
      const { head, bar } = createChecklistHeader(doc, '');
      ul.replaceWith(section);
      ul.classList.add('answer-checklist-list');
      upgradeTaskListItems(doc, ul, false);
      section.append(head, bar, ul);
      syncChecklistSection(section);
    }
  }

  const exportsObject = {
    ANSWER_BLOCK_VERSION,
    MAX_BLOCK_SOURCE_LENGTH,
    MAX_CHECKLIST_ITEMS,
    MAX_TITLE_LENGTH,
    MAX_ITEM_TEXT_LENGTH,
    MAX_ITEM_NOTE_LENGTH,
    MAX_ITEM_ID_LENGTH,
    MAX_TERMS_ITEMS,
    MAX_TERM_LABEL_LENGTH,
    MAX_TERM_SUMMARY_LENGTH,
    MAX_TERM_EXAMPLE_LENGTH,
    MAX_TERM_SOURCES,
    MAX_TERM_SOURCE_LABEL_LENGTH,
    MAX_TERM_SOURCE_URL_LENGTH,
    MAX_TERM_ALIASES,
    MAX_EXPLANATION_SUMMARY_LENGTH,
    MAX_EXPLANATION_CONTENT_LENGTH,
    MAX_EXPLANATION_STEPS,
    MAX_EXPLANATION_STEP_TEXT_LENGTH,
    normalizeFingerprintText,
    normalizeTermKey,
    hash64,
    messageChecklistScope,
    checklistItemKey,
    checklistBlockItemFingerprint,
    isAnswerBlockLanguage,
    answerBlockLanguageLabel,
    parseAnswerBlock,
    formatChecklistProgress,
    formatAnswerBlockPlainText,
    syncChecklistSection,
    renderAnswerBlock,
    getAnswerTermData,
    upgradeAnswerTerms,
    hasMarkdownTaskList,
    upgradeMarkdownChecklists,
  };

  if (typeof module !== 'undefined') {
    module.exports = exportsObject;
  } else {
    Object.assign(globalThis, exportsObject);
  }
})();
