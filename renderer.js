const $ = id => document.getElementById(id);
const chat = $('chat'), scroll = $('scroll'), draft = $('draft'), ask = $('ask');
const api = window.pi, commandMenu = $('commands');
const chatPosition = createChatPosition(scroll, chat, () => localStorage), anchorOccurrences = new Map();
const chatScroller = createChatScroller(scroll, chat, $('chat-jump-end'));
const chatColumn = $('chat-column'), composerFooter = chatColumn?.querySelector('footer');
if (chatColumn && composerFooter && typeof ResizeObserver === 'function') {
  const syncComposerDockHeight = () => {
    const height = Math.ceil(composerFooter.getBoundingClientRect().height);
    if (height > 0) chatColumn.style.setProperty('--composer-dock-height', `${height}px`);
  };
  syncComposerDockHeight();
  new ResizeObserver(syncComposerDockHeight).observe(composerFooter);
}
window.addEventListener('beforeunload', chatPosition.save);
let displayedGeneration, latestGeneration = 0, pendingTranscript = [], historyLoad;
let cwd, general = false, temporary = false, ready = false, busy = false, locked = false, projects = [], partial, frame, activeQuestion;
let models = [], currentModel, activeThinking, activeTemplate, commands = [], suggestions = [], selectedCommand = 0, commandNavigated = false;
let templateChoices = [], templateRead = 0;
const visibleModelsKey = 'pi-desktop-visible-models';
const modelKey = model => JSON.stringify([model.provider, model.id]);
let visibleModels;
function initializeVisibleModels(catalog) {
  if (visibleModels) return;
  visibleModels = new Set();
  try {
    const saved = localStorage.getItem(visibleModelsKey);
    if (saved !== null) {
      const keys = JSON.parse(saved);
      if (Array.isArray(keys)) visibleModels = new Set(keys.filter(key => typeof key === 'string'));
      return;
    }
    // Freeze the old exclusion list against the first catalog, never against later additions.
    const hidden = new Set(JSON.parse(localStorage.getItem('pi-desktop-hidden-models') || '[]'));
    visibleModels = new Set(catalog.map(modelKey).filter(key => !hidden.has(key)));
    localStorage.setItem(visibleModelsKey, JSON.stringify([...visibleModels]));
  } catch { notice('Modellauswahl konnte nicht übernommen werden. Bitte unter Einstellungen prüfen und speichern.', true); }
}
const thinkingLabels = { off: 'Aus', minimal: 'Minimal', low: 'Niedrig', medium: 'Mittel', high: 'Hoch', xhigh: 'Sehr hoch', max: 'Maximum' };
let sending = false, stopping = false, attachments = [], attachmentLoad;
const imageTypes = ['image/png', 'image/jpeg', 'image/webp'];
const chatSearch = $('chat-search'), renameDialog = $('chat-rename');
const searchList = $('chat-search-list'), searchStatus = $('chat-search-status');
let searchRequest = 0, searchTimer;
let chatEntries = [], activeChat, activeChatName, chatRead = 0, chatLoaded = false, chatListError, renameTarget;
let chatOrg = { chats: {}, groups: [] }, chatOrgProjectId, chatOrgTarget, chatOrgRequest = 0;
const tools = new Map(), pendingTools = new Set(), choices = new Map(), questions = [];
const composerDrafts = createComposerDrafts(() => localStorage), detachedDraft = chatStorageScope();
let chatProject;
let draftScope = { ...detachedDraft }, draftSaveTimer;
draft.value = composerDrafts.read(draftScope).text;
window.addEventListener('beforeunload', saveDraft);
const navigation = $('navigation'), navigationToggle = $('navigation-toggle'), narrowWindow = matchMedia('(width <= 820px)');
const contextMenu = $('context-menu');
let contextMenuTrigger, contextMenuToggleTrigger;
const expandedProjectsKey = 'pi-desktop-expanded-projects';
let expandedProjects = new Set();
try {
  const saved = JSON.parse(localStorage.getItem(expandedProjectsKey) || '[]');
  if (Array.isArray(saved)) expandedProjects = new Set(saved.filter(key => typeof key === 'string'));
} catch { /* Start with the active workspace expanded. */ }
let lastActiveWorkspace;
const activityToggle = $('activity-toggle'), activityPanel = $('activity-panel');
const queueChoice = $('queue-choice'), sendButton = $('send'), stopChoice = $('stop-choice'), stopButton = $('stop');
const footerPanels = [[activityPanel, activityToggle], [queueChoice, sendButton], [stopChoice, stopButton]];
const settingsDialog = $('settings-dialog'), settingsSectionSelect = $('settings-section-select');
const settingsPanels = {
  appearance: $('appearance-panel'), favorites: $('favorites-panel'), providers: $('provider-panel'),
  models: $('models-panel'), local: $('local-panel'), templates: $('templates-panel'), subagents: $('subagents-panel'),
  performance: $('performance-panel'), extensions: $('extensions-panel'), runtime: $('runtime-panel'),
};
const chatDomCache = createChatDomCache({ maxEntries: 6, maxTotalMessages: 2500 });
const chatCacheKey = (projectId, sessionId) => projectId && sessionId ? `${projectId}\0${sessionId}` : '';
let chatListProjectId, activeChatDigest = null, activeChatMessageCount = 0, activeChatViews = new Map();
let activeSettingsPanel = 'appearance', panelBeforeProvider = 'appearance', providerOpenedWithinSettings = false;
function settingsPanelActive(name) { return settingsDialog.open && activeSettingsPanel === name; }
const contextDialog = $('context'), contextSelect = $('context-file'), contextText = $('context-content');
let contextEntries = [], contextFile, contextDraft, contextLoading = false;
let contextArea = 'project', contextReadOnly = false, contextTemplates = [], contextTemplateFile, contextTemplateOriginal = '', contextTemplateSaveTask;
const contextTemplate = '# Projektanweisungen\n\n## Projektregeln\n<!-- Welche Konventionen und Grenzen gelten für Änderungen? -->\n\n## Tests und Prüfungen\n<!-- Welche Befehle sollen nach Änderungen ausgeführt werden? -->\n';
const nameOf = path => path.split(/[\\/]/).filter(Boolean).at(-1) || path;
const textOf = content => typeof content === 'string' ? content : (Array.isArray(content) ? content.filter(block => block.type === 'text').map(block => block.text).join('\n\n') : '');
const mk = (tag, cls, text) => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
};
const localModels = createLocalModels({
  api, current: () => currentModel?.provider === 'ollama' ? currentModel.id : null,
  select: model => changeChatModel({ provider: 'ollama', id: model.id }, !model.enabled),
  blocked: () => !ready || locked || Boolean(historyLoad) || busy || sending || stopping,
  project: () => !general,
});
const modelPicker = createPicker($('model'), {
  label: 'KI-Modell', placeholder: 'Alle Modelle durchsuchen …',
  emptyBrowse: 'Keine Modelle eingeblendet. Über die Suche findest du alle verfügbaren Modelle.',
  onSelect: id => typeof id === 'number' ? switchModel(id) : chooseChatTemplate(id),
});
const thinkingPicker = createPicker($('thinking'), { label: 'Denkaufwand', placeholder: 'Denkstufe suchen …', onSelect: switchThinking });
const askPickerRoot = mk('div', 'picker ask-picker');
askPickerRoot.id = 'ask-picker';
const askPicker = createPicker(askPickerRoot, {
  label: 'Antwort', placeholder: 'Optionen durchsuchen …',
  onSelect: id => { if (activeQuestion?.method === 'select') selectQuestionOption(activeQuestion, id); },
});
const chatMedia = createChatMedia({ api, mk, imagePreview });
const md = new marked.Marked({ gfm: true });
md.use({ renderer: {
  html: () => '', image: chatMedia.marker, link: chatMedia.markdownLink,
  // Read-only markers without widening the sanitizer to input elements.
  checkbox: ({ checked }) => checked ? '☑ ' : '☐ ',
} });
function markdownFragment(html, { codeBlocks = false, streaming = false, deferSyntax = false, preserveCodeLang = false } = {}) {
  if (!html) return document.createDocumentFragment();
  const fragment = DOMPurify.sanitize(html, {
    RETURN_DOM_FRAGMENT: true,
    ALLOWED_TAGS: ['p', 'span', 'br', 'em', 'strong', 'del', 'ul', 'ol', 'li', 'a', 'blockquote', 'pre', 'code', 'hr', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'table', 'thead', 'tbody', 'tr', 'th', 'td'],
    ALLOWED_ATTR: ['href', 'title', 'start'], ALLOW_DATA_ATTR: false, ALLOW_ARIA_ATTR: false,
    ADD_ATTR: (attr, tag) => (codeBlocks || preserveCodeLang) && tag === 'code' && attr === 'class',
  });
  chatMedia.prepareLinks(fragment);
  if (codeBlocks) {
    chatMedia.decorate(fragment);
    decorateCodeBlocks(fragment, streaming, deferSyntax);
    if (!streaming) upgradeMarkdownChecklists(fragment);
  }
  return fragment;
}
function markdown(node, text, options) {
  node.replaceChildren(markdownFragment(md.parse(text), options));
  if (options?.codeBlocks && !options?.streaming) upgradeAnswerTerms(node);
}
function renderMarkdownToken(token, complete) {
  const fragment = markdownFragment(md.parser([token]), { codeBlocks: true, streaming: !complete });
  const needsFinal = !complete && Boolean(fragment.querySelector('.code-block') || (token.type === 'list' && hasMarkdownTaskList(fragment)));
  let appendCode;
  if (!complete && token.type === 'code' && !token.escaped) {
    const code = fragment.querySelector('.code-block pre > code');
    const sourceOf = block => block.text.replace(/\n$/, '');
    let source = code?.textContent;
    if (source !== undefined && source === sourceOf(token)) {
      appendCode = {
        canGrow(next) { return next.type === 'code' && next.lang === token.lang && !next.escaped && sourceOf(next).startsWith(source); },
        grow(next) {
          const text = sourceOf(next), suffix = text.slice(source.length);
          if (suffix) {
            if (code.firstChild) code.firstChild.appendData(suffix);
            else code.textContent = suffix;
            appendLineNumbers(code.previousElementSibling, suffix);
          }
          source = text;
        },
      };
    }
  }
  return { fragment, needsFinal, appendCode };
}
function highlightCode(code, source, syntax) {
  try {
    const highlighted = hljs.highlight(source, { language: syntax, ignoreIllegals: true }).value;
    code.replaceChildren(DOMPurify.sanitize(highlighted, {
      RETURN_DOM_FRAGMENT: true, ALLOWED_TAGS: ['span'], ALLOWED_ATTR: ['class'], ALLOW_DATA_ATTR: false, ALLOW_ARIA_ATTR: false,
    }));
  } catch { /* Leave the plain source intact if the grammar fails. */ }
}
const deferredSyntax = new WeakMap(), nearSyntax = new Set();
let syntaxTimer;
function scheduleHistorySyntax() {
  clearTimeout(syntaxTimer);
  if (!nearSyntax.size || busy || partial || (!chatFindBar.hidden && chatFindInput.value.trim())) return;
  syntaxTimer = setTimeout(() => {
    if (busy || partial || (!chatFindBar.hidden && chatFindInput.value.trim())) return;
    const selection = getSelection(), deadline = performance.now() + 8;
    for (const code of nearSyntax) {
      if (selection && !selection.isCollapsed && selection.containsNode(code, true)) continue;
      historySyntaxObserver.unobserve(code);
      nearSyntax.delete(code);
      const syntax = deferredSyntax.get(code);
      deferredSyntax.delete(code);
      if (syntax && code.isConnected) highlightCode(code, code.textContent, syntax);
      if (performance.now() > deadline) { scheduleHistorySyntax(); break; }
    }
  }, 80); // Wait for a pause in scrolling before changing visible code.
}
const historySyntaxObserver = new IntersectionObserver(entries => {
  for (const { target, isIntersecting } of entries) {
    if (isIntersecting && deferredSyntax.has(target)) nearSyntax.add(target);
    else nearSyntax.delete(target);
  }
  scheduleHistorySyntax();
}, { root: scroll, rootMargin: '180px 0px' });
scroll.addEventListener('scroll', () => { if (nearSyntax.size) scheduleHistorySyntax(); }, { passive: true });
document.addEventListener('selectionchange', () => { if (nearSyntax.size) scheduleHistorySyntax(); });
// Generated content keeps line numbers out of selection, clipboard and chat search.
function appendLineNumbers(gutter, text) {
  let count = Number(gutter.dataset.count || 0);
  let added = count ? '' : String(++count);
  for (let i = text.indexOf('\n'); i !== -1; i = text.indexOf('\n', i + 1)) added += `\n${++count}`;
  if (!added) return;
  gutter.dataset.lines = (gutter.dataset.lines || '') + added;
  gutter.dataset.count = String(count);
}
function decorateCodeBlocks(fragment, streaming, deferSyntax) {
  for (const code of fragment.querySelectorAll('pre > code')) {
    const pre = code.parentElement;
    const hint = (code.getAttribute('class') || '').match(/^language-(\S+)$/)?.[1];
    const language = hint?.toLowerCase();
    const chart = language === 'pi-chart';
    const answerBlock = isAnswerBlockLanguage(language);
    const prototype = language === 'pi-preview';
    const syntax = chart || answerBlock ? 'json' : prototype ? 'html' : language;
    const plain = !syntax || ['text', 'plaintext', 'txt'].includes(syntax);
    const grammar = !plain && globalThis.hljs?.getLanguage(syntax);
    // Marked appends a presentation newline to the code token.
    const source = code.textContent.replace(/\n$/, '');
    code.removeAttribute('class');
    code.textContent = source;
    const gutter = mk('span', 'code-line-numbers');
    gutter.setAttribute('aria-hidden', 'true');
    appendLineNumbers(gutter, source);
    pre.prepend(gutter);
    if (!streaming && grammar && source.length <= 50_000) {
      if (deferSyntax) {
        deferredSyntax.set(code, syntax);
        historySyntaxObserver.observe(code);
      } else highlightCode(code, source, syntax);
    }
    const block = mk('div', 'code-block'), header = mk('div', 'code-block-header');
    const label = mk('span', 'code-block-language', chart ? 'Diagrammdaten' : answerBlock ? answerBlockLanguageLabel(language) : prototype ? 'HTML-Prototyp' : plain ? 'Klartext' : grammar?.name || hint);
    const feedback = mk('span', 'code-copy-feedback');
    feedback.setAttribute('role', 'status');
    const button = mk('button', 'code-copy-button secondary');
    button.type = 'button';
    button.title = 'Code kopieren';
    button.setAttribute('aria-label', 'Code kopieren');
    const icon = mk('span', 'code-copy-icon');
    icon.setAttribute('aria-hidden', 'true');
    button.append(icon);
    let feedbackTimer;
    button.onclick = async () => {
      try { await api['copy-code'](streaming ? code.textContent : source); feedback.textContent = 'Kopiert'; button.dataset.feedback = 'copied'; }
      catch { feedback.textContent = 'Kopieren fehlgeschlagen'; delete button.dataset.feedback; }
      if (!button.isConnected) return;
      clearTimeout(feedbackTimer);
      feedbackTimer = setTimeout(() => { feedback.textContent = ''; delete button.dataset.feedback; }, 1800);
    };
    header.append(label, feedback, button);
    pre.replaceWith(block);
    block.append(header, pre);
    if (!streaming && answerBlock) {
      renderAnswerBlock(language, source, block, {
        renderMarkdown: body => markdownFragment(md.parse(body), { codeBlocks: false }),
      });
      continue;
    }
    if (!streaming && chart) {
      try {
        const rendered = createArtifactChart(source), data = mk('details', 'artifact-source');
        data.append(mk('summary', '', 'JSON-Quelle'));
        block.replaceWith(rendered, data);
        data.append(block);
      } catch {
        block.before(mk('p', 'usage-note', 'Dieses Diagramm konnte nicht angezeigt werden. Die Quelldaten stehen unten.'));
      }
    }
    if (!streaming && (prototype || ['html', 'htm'].includes(language))) addPrototypeButton(block, header, button, source);
  }
}
function addPrototypeButton(block, header, copy, source) {
  const toggle = mk('button', 'secondary artifact-preview-toggle', 'Vorschau öffnen');
  toggle.type = 'button';
  toggle.setAttribute('aria-expanded', 'false');
  header.insertBefore(toggle, copy);
  let preview;
  toggle.onclick = () => {
    if (preview) {
      preview.remove();
      preview = undefined;
      toggle.textContent = 'Vorschau öffnen';
      toggle.setAttribute('aria-expanded', 'false');
      return;
    }
    try {
      const frame = createArtifactPreview(source);
      preview = mk('section', 'artifact-preview');
      preview.append(mk('p', 'usage-note', 'Offline-Prototyp. Skripte, Stile und externe Ressourcen sind deaktiviert.'), frame);
      block.after(preview);
      toggle.textContent = 'Vorschau schließen';
      toggle.setAttribute('aria-expanded', 'true');
    } catch {
      toggle.textContent = 'Vorschau nicht verfügbar';
      toggle.disabled = true;
    }
  };
}
function openMarkdownLink(event, onError) {
  const link = event.target.closest('a');
  if (!link) return;
  event.preventDefault();
  if (link.hasAttribute('href')) api.link(link.dataset.localTarget ?? link.href).catch(error => onError(error.message));
}
function add(node) { chat.append(node); $('empty').hidden = true; }
function card(type, label) {
  const article = mk('article', type);
  const heading = label && mk('div', 'label');
  if (heading) {
    if (type === 'assistant') {
      heading.classList.add('answer-head');
      const logo = mk('span', 'logo');
      logo.setAttribute('aria-hidden', 'true');
      heading.append(logo, mk('span', 'answer-name', label));
    } else heading.textContent = label;
    article.append(heading);
  }
  const text = mk('div', 'text');
  article.append(text);
  return { article, text, heading };
}
const answerData = new WeakMap(), answerDetails = $('answer-details'), answerToolbar = $('answer-toolbar');
const answerCopy = $('answer-copy'), answerMore = $('answer-more'), answerFavorite = $('answer-favorite');
let answerDetailsTrigger, activeAnswer, hoveredAnswer, answerOrdinal = 0, lastModelKey = null;
let favoriteOrdinals = new Set(), favoritesRead = 0, favoriteIndexesRead = 0;
function showAnswerModel(view, { model, provider }, final = false) {
  const key = model && provider ? modelKey({ provider, id: model }) : null;
  if (view.modelKey !== key) {
    view.modelKey = key;
    view.modelNotice?.remove();
    view.modelNotice = null;
    if (key && key !== lastModelKey) {
      const label = lastModelKey ? 'Modellwechsel' : 'Modell';
      view.modelNotice = mk('span', 'answer-meta model-change-notice');
      const description = mk('span', 'model-description');
      description.append(mk('span', lastModelKey ? 'model-switch' : 'initial-model', `${label}: `), `${model} · ${provider}`);
      view.modelNotice.append(description);
      view.modelNotice.title = `${provider}/${model}`;
      view.heading.append(view.modelNotice);
    }
  }
  // A partial response may be discarded or turn out to be only a tool call.
  if (final && key) lastModelKey = key;
}
function finishAnswerHeader(view, message, source, { model, shortTime }) {
  const meta = [model, shortTime].filter(Boolean).join(' · ');
  if (shortTime) {
    const time = mk('span', 'answer-time', shortTime);
    if (view.modelNotice) {
      time.prepend(mk('span', 'time-divider', ' · '));
      view.modelNotice.append(time);
    } else {
      time.classList.add('answer-meta');
      view.heading.append(time);
    }
  }
  view.heading.tabIndex = 0;
  view.heading.setAttribute('role', 'group');
  view.heading.setAttribute('aria-label', meta ? `Aktionen zur Pi-Antwort: ${meta}` : 'Aktionen zur Pi-Antwort');
  // The main process counts only answers with visible text; keep the same rule here.
  const ordinal = source.trim() ? answerOrdinal++ : -1;
  answerData.set(view.article, { source, heading: view.heading, ordinal,
    message: { role: 'assistant', provider: message.provider, model: message.model, timestamp: message.timestamp } });
  if (hoveredAnswer === view.article) refreshAnswerToolbar();
}
function paintFavoriteState(record) {
  const active = Boolean(record && favoriteOrdinals.has(record.ordinal));
  answerFavorite.textContent = active ? '★' : '☆';
  answerFavorite.setAttribute('aria-pressed', String(active));
  answerFavorite.disabled = !record || record.ordinal < 0 || busy || locked || Boolean(historyLoad) || sending || stopping || temporary;
  const label = active ? 'Favorit entfernen' : 'Als Favorit markieren';
  answerFavorite.title = label;
  answerFavorite.setAttribute('aria-label', label);
}
function paintCopyFeedback(record) {
  if (record?.feedback) answerCopy.dataset.feedback = record.feedback;
  else delete answerCopy.dataset.feedback;
  answerCopy.title = record?.feedback === 'copied' ? 'Antwort kopiert' : record?.feedback === 'failed' ? 'Kopieren fehlgeschlagen' : 'Antwort kopieren';
}
function refreshAnswerToolbar() {
  if (answerDetails.matches(':popover-open')) return;
  const focus = document.activeElement;
  const focusedAnswer = focus?.closest('.answer-head')?.parentElement;
  const latest = temporary ? null : chat.lastElementChild;
  const candidate = focusedAnswer && (focus.matches(':focus-visible') || !hoveredAnswer) ? focusedAnswer : hoveredAnswer || latest;
  const record = candidate?.isConnected && answerData.get(candidate);
  const next = record ? candidate : undefined;
  if (next === activeAnswer) return;
  activeAnswer = next;
  // Reuse the shared answer controls instead of laying out buttons per history entry.
  answerToolbar.hidden = !record;
  if (record) {
    record.heading.append(answerToolbar);
    paintCopyFeedback(record);
    paintFavoriteState(record);
  } else answerToolbar.remove();
}
function hoverAnswer(node) {
  const article = node instanceof Element && node.closest('article.assistant');
  hoveredAnswer = article || undefined;
  refreshAnswerToolbar();
}
chat.addEventListener('pointerover', event => hoverAnswer(event.target));
chat.addEventListener('pointerout', event => hoverAnswer(event.relatedTarget));
document.addEventListener('focusin', refreshAnswerToolbar);
let answerDetailsScrollTop = 0, answerDetailsClosingTrigger, termPopoverClosingTrigger;
document.addEventListener('pointerdown', event => {
  answerDetailsClosingTrigger = answerDetailsTrigger && answerDetails.matches(':popover-open') && answerDetailsTrigger.contains(event.target)
    ? answerDetailsTrigger : undefined;
  termPopoverClosingTrigger = termPopoverTrigger && termPopover.matches(':popover-open') && termPopoverTrigger.contains(event.target)
    ? termPopoverTrigger : undefined;
}, true);
function clearPopoverClosingTriggers() {
  setTimeout(() => { answerDetailsClosingTrigger = undefined; termPopoverClosingTrigger = undefined; }, 0);
}
document.addEventListener('pointerup', clearPopoverClosingTriggers, true);
document.addEventListener('pointercancel', clearPopoverClosingTriggers, true);
function closeAnswerDetails() {
  if (answerDetails.matches(':popover-open')) answerDetails.hidePopover();
}
answerDetails.addEventListener('beforetoggle', event => {
  if (event.newState !== 'closed') return;
  answerDetailsTrigger?.setAttribute('aria-expanded', 'false');
  answerDetailsTrigger = undefined;
});
answerDetails.addEventListener('toggle', event => { if (event.newState === 'closed') refreshAnswerToolbar(); });
$('answer-details-close').onclick = closeAnswerDetails;
scroll.addEventListener('scroll', () => {
  if (Math.abs(scroll.scrollTop - answerDetailsScrollTop) > 1) closeAnswerDetails();
  if (Math.abs(scroll.scrollTop - termPopoverScrollTop) > 1) closeTermPopover();
}, { passive: true });
window.addEventListener('resize', () => {
  closeAnswerDetails();
  closeTermPopover();
});
function openAnswerDetails(button, message) {
  const wasClosing = answerDetailsClosingTrigger === button;
  answerDetailsClosingTrigger = undefined;
  const wasOpen = wasClosing || answerDetailsTrigger === button;
  closeAnswerDetails();
  if (wasOpen) return;
  const { model, provider, longTime, isoTime } = answerMetadata(message);
  $('answer-details-model').textContent = model || 'Nicht verfügbar';
  $('answer-details-provider').textContent = provider || 'Nicht verfügbar';
  const time = $('answer-details-time');
  time.textContent = longTime || 'Nicht verfügbar';
  if (isoTime) time.dateTime = isoTime;
  else time.removeAttribute('datetime');
  answerDetailsScrollTop = scroll.scrollTop;
  answerDetails.showPopover({ source: button });
  answerDetailsTrigger = button;
  button.setAttribute('aria-expanded', 'true');
  const anchor = button.getBoundingClientRect(), box = answerDetails.getBoundingClientRect();
  answerDetails.style.left = `${Math.max(8, Math.min(anchor.right - box.width, innerWidth - box.width - 8))}px`;
  const below = anchor.bottom + 5;
  answerDetails.style.top = `${below + box.height <= innerHeight - 8 ? below : Math.max(8, anchor.top - box.height - 5)}px`;
}
const termPopover = $('term-popover');
let termPopoverTrigger, termPopoverScrollTop = 0, termPopoverRestoreFocus = false;
function closeTermPopover(restoreFocus = false) {
  if (!termPopover.matches(':popover-open')) return;
  termPopoverRestoreFocus = restoreFocus;
  termPopover.hidePopover();
}
termPopover.addEventListener('beforetoggle', event => {
  if (event.newState !== 'closed') return;
  const trigger = termPopoverTrigger;
  const shouldRestore = termPopoverRestoreFocus;
  termPopoverRestoreFocus = false;
  termPopoverTrigger?.setAttribute('aria-expanded', 'false');
  termPopoverTrigger = undefined;
  if (shouldRestore && trigger?.isConnected) {
    queueMicrotask(() => { if (trigger.isConnected) trigger.focus({ preventScroll: true }); });
  }
});
$('term-popover-close').onclick = () => closeTermPopover(true);
termPopover.onclick = event => openMarkdownLink(event, message => notice(message, true));
function openTermPopover(button, entry) {
  if (!button || !entry) return;
  const wasClosing = termPopoverClosingTrigger === button;
  termPopoverClosingTrigger = undefined;
  const wasOpen = wasClosing || (termPopoverTrigger === button && termPopover.matches(':popover-open'));
  closeTermPopover(wasOpen && !wasClosing);
  if (wasOpen) return;
  $('term-popover-heading').textContent = entry.term;
  $('term-popover-summary').textContent = entry.summary;
  const exampleWrap = $('term-popover-example-wrap');
  const exampleNode = $('term-popover-example');
  exampleWrap.hidden = !entry.example;
  exampleNode.textContent = entry.example || '';
  const sourcesWrap = $('term-popover-sources-wrap');
  const sourcesList = $('term-popover-sources');
  sourcesList.replaceChildren();
  const sources = Array.isArray(entry.sources) ? entry.sources : [];
  sourcesWrap.hidden = !sources.length;
  for (const src of sources) {
    const li = mk('li');
    if (src.url) {
      const link = mk('a', '', src.label || src.host || src.url);
      link.href = src.url;
      link.title = src.url;
      li.append(link);
      if (src.host && src.label && !src.label.toLowerCase().includes(src.host.toLowerCase())) {
        li.append(mk('span', 'term-popover-source-host', src.host));
      }
    } else {
      li.append(mk('span', '', src.label));
    }
    sourcesList.append(li);
  }
  termPopoverScrollTop = scroll.scrollTop;
  termPopover.showPopover({ source: button });
  termPopoverTrigger = button;
  button.setAttribute('aria-expanded', 'true');
  const anchor = button.getBoundingClientRect(), box = termPopover.getBoundingClientRect();
  termPopover.style.left = `${Math.max(8, Math.min(anchor.left, innerWidth - box.width - 8))}px`;
  const below = anchor.bottom + 6;
  const maxTop = Math.max(8, innerHeight - box.height - 8);
  const preferredTop = below + box.height <= innerHeight - 8 ? below : anchor.top - box.height - 6;
  termPopover.style.top = `${Math.max(8, Math.min(preferredTop, maxTop))}px`;
  $('term-popover-close').focus({ preventScroll: true });
}
async function copyAnswer(article, record) {
  if (record.copying) return;
  record.copying = true;
  let copied = false;
  try {
    if (record.source.length > 2_000_000) throw new Error('Die Antwort ist zum Kopieren zu groß.');
    const scope = messageChecklistScope(record.source, article.dataset.chatAnchor);
    const text = plainAnswerText(markdownFragment(md.parse(record.source), { preserveCodeLang: true }), {
      getChecked({ kind, fingerprint, occurrence, defaultChecked }) {
        const itemKey = checklistItemKey(scope, kind, fingerprint, occurrence);
        return chatChecklistState.has(itemKey) ? chatChecklistState.get(itemKey) : defaultChecked;
      },
      renderMarkdownPlainText(body) {
        return plainAnswerText(markdownFragment(md.parse(body)));
      },
    });
    await api['copy-answer'](text);
    copied = true;
  } catch { /* The button and the status region report failures. */ }
  finally { record.copying = false; }
  if (!article.isConnected) return;
  $('answer-feedback').textContent = copied ? 'Antwort kopiert' : 'Kopieren fehlgeschlagen';
  record.feedback = copied ? 'copied' : 'failed';
  if (activeAnswer === article) paintCopyFeedback(record);
  clearTimeout(record.feedbackTimer);
  record.feedbackTimer = setTimeout(() => {
    record.feedback = undefined;
    if (activeAnswer === article) paintCopyFeedback(record);
  }, 1800);
}
answerCopy.onclick = () => {
  const record = answerData.get(activeAnswer);
  if (record) void copyAnswer(activeAnswer, record);
};
answerMore.onclick = () => {
  const record = answerData.get(activeAnswer);
  if (record) openAnswerDetails(answerMore, record.message);
};
answerFavorite.onclick = async () => {
  const record = answerData.get(activeAnswer);
  const projectId = chatProject?.projectId, chatId = activeChat;
  if (!record || record.ordinal < 0 || temporary || !projectId || !chatId) return;
  answerFavorite.disabled = true;
  try {
    const result = await api['favorite-toggle']({ projectId, chatId, ordinal: record.ordinal, source: record.source });
    if (result.favorite) favoriteOrdinals.add(record.ordinal);
    else favoriteOrdinals.delete(record.ordinal);
    $('answer-feedback').textContent = result.favorite ? 'Als Favorit gespeichert.' : 'Favorit entfernt.';
    if (answerData.get(activeAnswer) === record) paintFavoriteState(record);
    if (settingsPanelActive('favorites')) void refreshFavorites();
  } catch (error) { notice(error.message, true); }
  finally { answerFavorite.disabled = Boolean(busy || locked || sending || stopping || temporary || !ready); }
};
let chatChecklistState = new Map(), localChecklistEdits = new Set(), checklistRead = 0;
const checklistBoxKeys = new WeakMap();
function bindAnswerChecklists(article, source) {
  if (!article || !source) return;
  const boxes = article.querySelectorAll('input.answer-checklist-box');
  if (!boxes.length) return;
  const scope = messageChecklistScope(source, article.dataset.chatAnchor);
  const seen = new Map();
  for (const box of boxes) {
    const kind = box.dataset.checklistKind === 'block' ? 'block' : 'md';
    const fp = box.dataset.itemFingerprint || '';
    const countKey = `${kind === 'block' ? 'b' : 'm'}:${fp}`;
    const occurrence = seen.get(countKey) || 0;
    seen.set(countKey, occurrence + 1);
    const itemKey = checklistItemKey(scope, kind, fp, occurrence);
    checklistBoxKeys.set(box, itemKey);
    const defaultChecked = box.dataset.defaultChecked === 'true';
    box.checked = chatChecklistState.has(itemKey) ? chatChecklistState.get(itemKey) : defaultChecked;
  }
  for (const section of article.querySelectorAll('.answer-checklist')) syncChecklistSection(section);
}
function applyChatChecklistState() {
  for (const box of chat.querySelectorAll('input.answer-checklist-box')) {
    const key = checklistBoxKeys.get(box);
    if (!key) continue;
    box.checked = chatChecklistState.has(key) ? chatChecklistState.get(key) : box.dataset.defaultChecked === 'true';
  }
  for (const section of chat.querySelectorAll('.answer-checklist')) syncChecklistSection(section);
}
async function refreshChatChecklists() {
  const projectId = chatProject?.projectId, chatId = activeChat;
  const read = ++checklistRead;
  if (temporary || !projectId || !chatId || !api['chat-checklists-get']) return;
  try {
    const stored = await api['chat-checklists-get'](projectId, chatId);
    if (read !== checklistRead || temporary || chatProject?.projectId !== projectId || activeChat !== chatId) return;
    for (const [key, checked] of Object.entries(stored || {})) {
      if (typeof checked === 'boolean' && !localChecklistEdits.has(key)) chatChecklistState.set(key, checked);
    }
    applyChatChecklistState();
  } catch { /* Keep default checklist states if reading fails. */ }
}
chat.addEventListener('change', event => {
  const box = event.target instanceof HTMLInputElement && event.target.classList.contains('answer-checklist-box') ? event.target : null;
  if (!box) return;
  const section = box.closest('.answer-checklist');
  box.classList.add('user-edited');
  section?.classList.add('user-edited');
  syncChecklistSection(section);
  const itemKey = checklistBoxKeys.get(box);
  if (!itemKey) return;
  const checked = Boolean(box.checked);
  chatChecklistState.set(itemKey, checked);
  localChecklistEdits.add(itemKey);
  if (temporary) return;
  const projectId = chatProject?.projectId, chatId = activeChat;
  if (!projectId || !chatId || !api['chat-checklist-set']) return;
  api['chat-checklist-set'](projectId, chatId, itemKey, checked).catch(error => {
    if (chatProject?.projectId === projectId && activeChat === chatId) notice(error.message, true);
  });
});
async function refreshFavoriteIndexes() {
  const projectId = chatProject?.projectId, chatId = activeChat;
  if (temporary || !projectId || !chatId || !api['favorites-for-chat']) { favoriteOrdinals.clear(); return; }
  const read = ++favoriteIndexesRead;
  try {
    const records = await api['favorites-for-chat'](projectId, chatId);
    if (read !== favoriteIndexesRead || chatProject?.projectId !== projectId || activeChat !== chatId) return;
    favoriteOrdinals = new Set(records.filter(record => record.ordinal !== null && record.ordinal !== undefined).map(record => record.ordinal));
    paintFavoriteState(answerData.get(activeAnswer));
  } catch { if (read === favoriteIndexesRead) favoriteOrdinals.clear(); }
}
async function refreshFavorites() {
  const read = ++favoritesRead;
  const list = $('favorites-list'), status = $('favorites-status');
  status.textContent = 'Favoriten werden geladen …';
  list.replaceChildren();
  try {
    const records = await api['favorites-list']();
    if (read !== favoritesRead || !settingsPanelActive('favorites')) return;
    if (!records.length) {
      status.textContent = 'Noch keine Favoriten. Markiere eine Pi-Antwort mit dem Stern.';
      return;
    }
    status.textContent = '';
    for (const record of records) {
      const item = mk('div', 'favorite-item');
      const meta = [record.projectLabel, record.chatName, record.model,
        Number.isFinite(record.timestamp) ? new Date(record.timestamp).toLocaleString('de-DE') : ''].filter(Boolean).join(' · ');
      const open = mk('button', 'secondary favorite-open', 'Öffnen');
      open.type = 'button';
      const remove = mk('button', 'secondary favorite-remove', 'Entfernen');
      remove.type = 'button';
      const unavailable = Boolean(record.status && record.status !== 'ready');
      if (unavailable) {
        open.disabled = true;
        const note = record.status === 'project-unavailable' ? 'Projekt nicht verfügbar'
          : record.status === 'chat-unavailable' ? 'Chat nicht mehr vorhanden'
          : record.status === 'changed' ? 'Nachricht wurde geändert' : 'Nachricht nicht mehr sichtbar';
        item.append(mk('p', 'usage-note favorite-note', note));
      }
      open.onclick = () => {
        if (busy || locked || sending || stopping) {
          status.textContent = 'Bitte zuerst die laufende Aktion beenden.';
          return;
        }
        settingsDialog.close();
        runChange(() => api['favorite-open'](record.projectId, record.chatId, record.entryId), true);
      };
      remove.onclick = async () => {
        remove.disabled = true;
        try {
          await api['favorite-remove'](record.projectId, record.chatId, record.entryId);
          if (read === favoritesRead) void refreshFavorites();
          void refreshFavoriteIndexes();
        } catch (error) {
          status.textContent = error.message;
          remove.disabled = false;
        }
      };
      item.append(mk('p', 'favorite-preview', record.preview || ''),
        mk('p', 'usage-note favorite-meta', meta), mk('div', 'favorite-actions', [open, remove].length ? '' : ''));
      item.querySelector('.favorite-actions').append(open, remove);
      list.append(item);
    }
  } catch (error) { if (read === favoritesRead) status.textContent = error.message; }
}
function notice(text, error = false) {
  add(mk('article', error ? 'notice error' : 'notice', String(text)));
}
let currentStatus = 'Projekt auswählen';
let turnAnswerLogo, turnOutcome, statusLogoStarted = false;
let liveActivityLabel = '', liveActivityKey = '', liveActivitySince = 0, liveStatusTimer;
const streamThinking = new Map();
function refreshPendingToolTimers() {
  for (const tool of pendingTools) {
    if (tool.phase === 'running') renderToolStatus(tool);
  }
}
function renderStatus() {
  const text = historyLoad ? 'Chatverlauf wird geladen …' : busy && liveActivityLabel
    ? formatLiveStatus(liveActivityLabel, Date.now() - liveActivitySince)
    : ready && !currentModel && !busy
      ? (models.length ? 'Kein Modell ausgewählt' : 'Kein Modell verfügbar')
      : currentStatus;
  const state = historyLoad ? 'loading'
    : busy ? 'running'
      : (ready && !currentModel) || currentStatus === 'Verbindung getrennt' ? 'error'
        : currentStatus === 'Gestoppt' ? 'aborted'
          : text === 'Bereit' ? 'ready' : 'idle';
  const status = $('status');
  if (status.textContent !== text) status.textContent = text;
  if (status.dataset.state !== state) status.dataset.state = state;
  status.title = text;
  if (state !== 'running') logoMotion.activity(state);
  else if (choices.size || activeQuestion || liveActivityKey.startsWith('retry:')) logoMotion.activity('waiting');
  else if (liveActivityKey === 'thinking' && !pendingTools.size && !activeSubagents.size) logoMotion.activity('thinking');
  else logoMotion.activity('working');
}
function stopLiveActivity() {
  if (liveStatusTimer) clearInterval(liveStatusTimer);
  liveStatusTimer = undefined;
  liveActivityLabel = '';
  liveActivityKey = '';
  liveActivitySince = 0;
  streamThinking.clear();
}
function setLiveActivity(label, key = '') {
  if (!busy || !label) return;
  if (key && key === liveActivityKey) {
    liveActivityLabel = label;
  } else if (label !== liveActivityLabel || key !== liveActivityKey) {
    liveActivityLabel = label;
    liveActivityKey = key;
    liveActivitySince = Date.now();
  }
  if (!liveStatusTimer) liveStatusTimer = setInterval(() => { renderStatus(); refreshPendingToolTimers(); }, 1000);
  renderStatus();
}
function showStatus(text) { currentStatus = text; renderStatus(); }
function promptCommand(text) {
  const name = /^\/([\w.:-]+)(?=\s|$)/.exec(text.trim())?.[1];
  return commands.find(command => command.name === name);
}
const projectTools = $('project-tools');
function placeNavigationToggle() {
  const inBrand = !narrowWindow.matches && !navigation.hidden;
  const target = document.querySelector(inBrand ? '.brand' : '.top');
  if (navigationToggle.parentElement === target) return;
  if (inBrand) target.append(navigationToggle);
  else target.prepend(navigationToggle);
}
let brandLogoStarted = false;
function setNavigation(open, focus = false, animate = true) {
  const hadFocus = navigation.contains(document.activeElement);
  document.body.classList.toggle('navigation-motion', animate);
  navigation.inert = !open;
  navigation.hidden = !open;
  if (open && !brandLogoStarted) {
    logoMotion.play(navigation.querySelector('.brand .logo'), 'unfold');
    brandLogoStarted = true;
  }
  placeNavigationToggle();
  navigationToggle.setAttribute('aria-expanded', String(open));
  navigationToggle.title = open ? 'Navigation ausblenden' : 'Navigation einblenden';
  navigationToggle.setAttribute('aria-label', navigationToggle.title);
  if (!open && (focus || hadFocus)) navigationToggle.focus({ preventScroll: true });
  if (open && focus) navigation.focus({ preventScroll: true });
}
let wideNavigationOpen = true;
function syncNavigationLayout() {
  setNavigation(!narrowWindow.matches && wideNavigationOpen, false, false);
}
syncNavigationLayout();
narrowWindow.addEventListener('change', syncNavigationLayout);
navigationToggle.onclick = () => {
  const open = navigation.hidden;
  if (!narrowWindow.matches) wideNavigationOpen = open;
  setNavigation(open, narrowWindow.matches);
  if (!narrowWindow.matches) navigationToggle.focus({ preventScroll: true });
};
const navigationResize = $('navigation-resize');
const navigationWidthKey = 'pi-desktop-navigation-width';
let navigationWidth = 248;
try {
  const stored = Number.parseInt(localStorage.getItem(navigationWidthKey), 10);
  if (Number.isFinite(stored)) navigationWidth = stored;
} catch { /* Use the default width. */ }
function applyNavigationWidth(width, save = false) {
  document.body.classList.remove('navigation-motion');
  navigationWidth = Math.min(360, Math.max(178, Math.round(width)));
  document.documentElement.style.setProperty('--navigation-width', `${navigationWidth}px`);
  navigationResize.setAttribute('aria-valuenow', String(navigationWidth));
  if (save) {
    try { localStorage.setItem(navigationWidthKey, String(navigationWidth)); } catch { /* The width still applies for this window. */ }
  }
}
applyNavigationWidth(navigationWidth);
let navigationDrag;
navigationResize.addEventListener('pointerdown', event => {
  if (narrowWindow.matches || navigation.hidden || event.button !== 0) return;
  event.preventDefault();
  navigationDrag = { x: event.clientX, width: navigationWidth };
  navigationResize.setPointerCapture(event.pointerId);
  navigationResize.focus({ preventScroll: true });
});
navigationResize.addEventListener('pointermove', event => {
  if (navigationDrag) applyNavigationWidth(navigationDrag.width + event.clientX - navigationDrag.x);
});
function endNavigationDrag() {
  if (!navigationDrag) return;
  navigationDrag = undefined;
  applyNavigationWidth(navigationWidth, true);
}
navigationResize.addEventListener('pointerup', endNavigationDrag);
navigationResize.addEventListener('pointercancel', endNavigationDrag);
navigationResize.addEventListener('keydown', event => {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight' && event.key !== 'Home' && event.key !== 'End') return;
  event.preventDefault();
  const target = event.key === 'Home' ? 178 : event.key === 'End' ? 360 : navigationWidth + (event.key === 'ArrowRight' ? 10 : -10);
  applyNavigationWidth(target, true);
});
const workspace = $('workspace'), workspaceContent = $('workspace-content'), workspaceResize = $('workspace-resize');
const workspaceWidthKey = 'pi-desktop-workspace-width';
let workspaceWidth = 420;
try {
  const stored = Number.parseInt(localStorage.getItem(workspaceWidthKey), 10);
  if (Number.isFinite(stored)) workspaceWidth = stored;
} catch { /* Use the default width. */ }
function applyWorkspaceWidth(width, save = false) {
  workspaceWidth = Math.min(640, Math.max(320, Math.round(width)));
  document.documentElement.style.setProperty('--workspace-width', `${workspaceWidth}px`);
  workspaceResize.setAttribute('aria-valuenow', String(workspaceWidth));
  if (save) {
    try { localStorage.setItem(workspaceWidthKey, String(workspaceWidth)); } catch { /* The width still applies for this window. */ }
  }
}
applyWorkspaceWidth(workspaceWidth);
let workspaceDrag;
workspaceResize.addEventListener('pointerdown', event => {
  if (workspace.hidden || workspace.classList.contains('expanded') || innerWidth <= 1100 || event.button !== 0) return;
  event.preventDefault();
  workspaceDrag = { x: event.clientX, width: workspaceWidth };
  workspaceResize.setPointerCapture(event.pointerId);
  workspaceResize.focus({ preventScroll: true });
});
workspaceResize.addEventListener('pointermove', event => {
  if (workspaceDrag) applyWorkspaceWidth(workspaceDrag.width - (event.clientX - workspaceDrag.x));
});
function endWorkspaceDrag() {
  if (!workspaceDrag) return;
  workspaceDrag = undefined;
  applyWorkspaceWidth(workspaceWidth, true);
}
workspaceResize.addEventListener('pointerup', endWorkspaceDrag);
workspaceResize.addEventListener('pointercancel', endWorkspaceDrag);
workspaceResize.addEventListener('keydown', event => {
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
  event.preventDefault();
  const target = event.key === 'Home' ? 320 : event.key === 'End' ? 640
    : workspaceWidth + (event.key === 'ArrowLeft' ? 10 : -10);
  applyWorkspaceWidth(target, true);
});
let workspaceReturnFocus;
function setWorkspaceExpanded(expanded) {
  workspace.classList.toggle('expanded', expanded);
  const button = $('workspace-expand');
  button.setAttribute('aria-expanded', String(expanded));
  button.setAttribute('aria-label', expanded ? 'Arbeitsbereich verkleinern' : 'Arbeitsbereich vergrößern');
  button.title = button.getAttribute('aria-label');
  if (expanded) workspaceContent.focus({ preventScroll: true });
}
function openWorkspace(title, node, returnFocus = document.activeElement) {
  workspaceReturnFocus = returnFocus;
  $('workspace-title').textContent = title || 'Arbeitsbereich';
  workspaceContent.replaceChildren();
  if (node) workspaceContent.append(node);
  workspace.hidden = false;
  workspaceContent.focus({ preventScroll: true });
}
function closeWorkspace() {
  if (workspace.hidden) return;
  workspace.hidden = true;
  setWorkspaceExpanded(false);
  workspaceContent.replaceChildren();
  if (workspaceReturnFocus?.isConnected) workspaceReturnFocus.focus({ preventScroll: true });
  workspaceReturnFocus = undefined;
}
$('workspace-close').onclick = closeWorkspace;
$('workspace-expand').onclick = () => setWorkspaceExpanded(!workspace.classList.contains('expanded'));
function setFooterPanel(panel, focusTarget) {
  for (const [view, trigger] of footerPanels) {
    view.hidden = view !== panel;
    trigger.setAttribute('aria-expanded', String(view === panel));
  }
  focusTarget?.focus({ preventScroll: true });
}
activityToggle.onclick = () => {
  hideCommands();
  setFooterPanel(activityPanel.hidden ? activityPanel : undefined);
};
document.addEventListener('pointerdown', event => {
  if (!contextMenu.hidden && !contextMenu.contains(event.target) && !(event.button === 0 && contextMenuToggleTrigger?.contains(event.target))) closeContextMenu();
  if (narrowWindow.matches && !navigation.hidden && !navigation.contains(event.target) && !navigationToggle.contains(event.target)) setNavigation(false);
  if (footerPanels.some(([panel, button]) => !panel.hidden && !panel.contains(event.target) && !button.contains(event.target))) setFooterPanel();
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    if (subagentSettings.closePicker()) {
      event.preventDefault();
      return;
    }
    if (termPopover.matches(':popover-open')) {
      event.preventDefault();
      closeTermPopover(true);
      return;
    }
    if (answerDetails.matches(':popover-open')) return;
  }
  if (event.key === 'Escape' && !workspace.hidden && !document.querySelector('dialog[open]')) {
    event.preventDefault();
    if (workspace.classList.contains('expanded')) setWorkspaceExpanded(false);
    else closeWorkspace();
    return;
  }
  if (event.key === 'Escape' && !contextMenu.hidden) {
    event.preventDefault();
    closeContextMenu(true);
    return;
  }
  if (event.key !== 'Escape' || event.defaultPrevented || document.querySelector('dialog[open]')) return;
  const open = footerPanels.find(([panel]) => !panel.hidden);
  if (open) {
    event.preventDefault();
    setFooterPanel(undefined, open[0] === queueChoice ? draft : open[1]);
  } else if (narrowWindow.matches && !navigation.hidden) {
    event.preventDefault();
    setNavigation(false, true);
  }
});
function syncSendLabel() {
  const label = busy ? 'Warteschlange öffnen' : 'Senden';
  if (sendButton.title === label) return;
  sendButton.title = label;
  sendButton.setAttribute('aria-label', label);
}
function sync() {
  const unavailable = locked || Boolean(historyLoad) || busy || sending || stopping;
  $('open').disabled = unavailable;
  runtimeUpdateView.syncControls(unavailable || Boolean(attachmentLoad));
  appUpdateView.syncControls();
  for (const button of $('projects').querySelectorAll('button')) {
    button.disabled = unavailable || (!ready && Boolean(button.closest('.project-chats')));
  }
  for (const button of contextMenu.querySelectorAll('button')) button.disabled = unavailable;
  chatSearch.hidden = chatSearch.disabled = temporary;
  syncSearchView();
  for (const button of searchList.querySelectorAll('button')) button.disabled = unavailable;
  $('chat-more').hidden = temporary;
  answerFavorite.disabled = unavailable || temporary;
  answerCopy.disabled = answerMore.disabled = temporary;
  $('new').disabled = !ready || unavailable;
  $('temporary-open').disabled = unavailable;
  $('temporary-open').setAttribute('aria-current', String(temporary && ready));
  $('context-open').hidden = false;
  $('context-open').disabled = !ready || (!general && !activeChat) || unavailable;
  $('provider-open').disabled = unavailable;
  $('usage-open').disabled = !ready || !activeChat || locked;
  const connectModel = ready && !models.length;
  $('model').hidden = connectModel;
  $('model-connect').hidden = !connectModel;
  $('model-connect').disabled = unavailable;
  $('thinking').hidden = ready && !currentModel;
  modelPicker.disable(!ready || unavailable || !models.length);
  if (settingsPanelActive('local')) localModels.sync();
  thinkingPicker.disable(!ready || unavailable || !currentModel || (activeThinking?.levels.length ?? 0) <= 1);
  draft.readOnly = sending;
  $('prompt-cards').hidden = !ready || !activeChat || unavailable || Boolean(draft.value || attachments.length);
  $('attach').disabled = !canReadAttachments() || attachments.length >= 4;
  $('attachment-status').hidden = !attachmentLoad?.pdf;
  for (const button of $('attachments').querySelectorAll('button')) button.disabled = sending;
  const canSend = currentModel || (!busy && !attachments.length && isLocalCommand(promptCommand(draft.value)));
  sendButton.disabled = !ready || !activeChat || !canSend || locked || sending || stopping || Boolean(attachmentLoad) || (!draft.value.trim() && !attachments.length);
  syncSendLabel();
  renderStatus();
  const stopFocused = document.activeElement === stopButton;
  stopButton.hidden = !busy;
  stopButton.disabled = stopping;
  if ((!queueChoice.hidden && (!busy || sendButton.disabled)) || (!stopChoice.hidden && (!busy || stopping))) {
    const hadFocus = queueChoice.contains(document.activeElement) || stopChoice.contains(document.activeElement);
    setFooterPanel(undefined, hadFocus ? (draft.disabled ? scroll : draft) : undefined);
  } else if (stopFocused && !busy) (draft.disabled ? scroll : draft).focus({ preventScroll: true });
}
// Local commands such as /login and /export do not need an active model. /compact does.
function isLocalCommand(command) {
  return command?.source === 'desktop' && !command.unavailable && command.name !== 'compact';
}
function setTemplateChoices(templates) {
  templateRead++;
  templateChoices = templates.map(({ id, name, provider, modelId, thinkingLevel }) => ({ id, name, provider, modelId, thinkingLevel }));
  renderModels();
}
async function refreshTemplateChoices() {
  const read = ++templateRead;
  try {
    const templates = await api['agent-templates-summary']();
    if (read === templateRead) setTemplateChoices(templates);
  } catch { /* A missing or unreadable list must not block opening a chat. */ }
}
function renderModels() {
  const index = models.findIndex(item => item.provider === currentModel?.provider && item.id === currentModel?.id);
  if (index < 0) currentModel = undefined;
  const providerNames = new Map();
  for (const { name, provider } of models) {
    const key = JSON.stringify([provider, name]);
    providerNames.set(key, (providerNames.get(key) || 0) + 1);
  }
  const templateRows = templateChoices.map(template => {
    const model = models.find(item => item.provider === template.provider && item.id === template.modelId);
    const active = activeTemplate?.id === template.id;
    return { id: `template:${template.id}`, group: 'Agentenvorlagen', label: template.name,
      selectedLabel: `Vorlage: ${active ? activeTemplate.name : template.name}`,
      detail: `${template.provider}/${template.modelId} · Denken: ${thinkingLabels[template.thinkingLevel] || template.thinkingLevel}`,
      badge: model ? undefined : 'Nicht verfügbar' };
  });
  if (activeTemplate) templateRows.push({ id: 'template-clear', group: 'Agentenvorlagen', label: 'Vorlage lösen', detail: 'Modell und Denkstufe beibehalten' });
  const modelRows = models.map((model, id) => {
    const keywords = `${model.provider}/${model.id}`;
    const sharedProvider = providerNames.get(JSON.stringify([model.provider, model.name])) > 1;
    const detail = sharedProvider ? keywords : model.provider;
    return { id, label: model.name, keywords, detail, searchOnly: !visibleModels?.has(modelKey(model)), group: templateRows.length ? 'Einzelmodelle' : '' };
  });
  const fallback = activeTemplate ? { label: `Vorlage: ${activeTemplate.name}`, detail: `${activeTemplate.provider}/${activeTemplate.modelId}` }
    : { label: models.length ? 'Modell auswählen' : 'Kein Modell verfügbar' };
  const label = $('model').querySelector('.picker-value');
  const previous = label.textContent;
  modelPicker.set([...templateRows, ...modelRows], activeTemplate ? `template:${activeTemplate.id}` : index, fallback);
  if (currentModel && previous && label.textContent !== previous) uiMotion.reveal(label);
  if (settingsPanelActive('models') && pendingVisibleModels) renderModelVisibility();
  subagentSettings.refresh();
  renderThinking();
  renderQuota();
}
function renderThinking() {
  const row = level => ({ id: level, label: thinkingLabels[level] || level });
  const levels = activeThinking?.levels || [], current = activeThinking?.level;
  $('thinking').toggleAttribute('data-level', Boolean(currentModel && current));
  thinkingPicker.set([...levels].reverse().map(row), current, currentModel && current ? row(current) : { label: 'Denkaufwand' });
}
function hideCommands() {
  commandMenu.hidden = true;
  draft.removeAttribute('aria-activedescendant');
}
function markCommand() {
  for (const [index, item] of [...commandMenu.children].entries()) {
    item.setAttribute('aria-selected', String(index === selectedCommand));
  }
  const active = commandMenu.children[selectedCommand];
  draft.setAttribute('aria-activedescendant', active.id);
  active.scrollIntoView({ block: 'nearest' });
}
function acceptCommand(index) {
  const command = suggestions[index];
  if (!command) return;
  draft.value = `/${command.name} `;
  queueDraftSave();
  draft.focus();
  draft.setSelectionRange(draft.value.length, draft.value.length);
  hideCommands();
  sync();
}
function updateCommands() {
  const match = /^\/([^\s/]*)$/.exec(draft.value.trimStart());
  if (!ready || !match || document.activeElement !== draft) return hideCommands();
  const query = match[1].toLowerCase();
  const matches = commands.filter(command => command.name.toLowerCase().includes(query) || command.description?.toLowerCase().includes(query));
  const rank = command => {
    const name = command.name.toLowerCase();
    return (command.unavailable ? 10 : 0) + (name === query ? 0 : name.startsWith(query) ? 1 : name.includes(query) ? 2 : 3);
  };
  suggestions = matches.sort((a, b) => rank(a) - rank(b));
  if (!suggestions.length) return hideCommands();
  selectedCommand = 0;
  commandNavigated = false;
  commandMenu.replaceChildren(...suggestions.map((command, index) => {
    const item = mk('li');
    item.id = `command-${index}`;
    item.setAttribute('role', 'option');
    item.append(mk('strong', '', `/${command.name}`), mk('span', '', [command.description, command.unavailable && 'Noch nicht verfügbar'].filter(Boolean).join(' · ')));
    item.onmousedown = event => event.preventDefault();
    item.onclick = () => acceptCommand(index);
    return item;
  }));
  commandMenu.hidden = false;
  markCommand();
}
function activeWorkspaceKey() { return temporary ? undefined : general ? 'general' : cwd; }
function saveExpandedProjects() {
  try { localStorage.setItem(expandedProjectsKey, JSON.stringify([...expandedProjects])); } catch { /* Expansion still applies for this window. */ }
}
function projectPositions() {
  return uiMotion.captureRows($('projects'), '.project-group', group => group.querySelector('.project-toggle')?.dataset.projectToggle);
}
function toggleWorkspace(key) {
  const collapsing = expandedProjects.has(key);
  const slide = collapsing && projectPositions();
  if (collapsing) expandedProjects.delete(key);
  else expandedProjects.add(key);
  saveExpandedProjects();
  listProjects();
  renderChats();
  if (collapsing) slide();
  else if (activeWorkspaceKey() === key) uiMotion.folder($('chat-list'));
  document.querySelector(`[data-project-toggle="${CSS.escape(key)}"]`)?.focus({ preventScroll: true });
}
let draggedProject;
function clearProjectDrop() {
  const row = $('projects').querySelector('[data-drop-side]');
  if (row) delete row.dataset.dropSide;
}
async function moveProject(project, anchor, after) {
  if (locked || historyLoad || busy || sending || stopping || !projects.includes(anchor) || project === anchor) return;
  locked = true;
  sync();
  try {
    projects = await api['project-move'](project, anchor, after);
    const slide = projectPositions();
    listProjects();
    renderChats();
    slide();
  } catch (error) { notice(error.message, true); }
  finally { locked = false; sync(); }
  const trigger = document.querySelector(`.project-open-button[title="${CSS.escape(project)}"]`);
  trigger?.focus({ preventScroll: true });
  trigger?.scrollIntoView({ block: 'nearest' });
}
function enableProjectDrag(open, header, key) {
  open.draggable = true;
  open.ondragstart = event => {
    if (open.disabled) { event.preventDefault(); return; }
    closeContextMenu();
    draggedProject = key;
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('application/x-pi-project', 'move');
  };
  open.ondragend = () => { draggedProject = undefined; clearProjectDrop(); };
  const after = event => event.clientY >= header.getBoundingClientRect().top + header.offsetHeight / 2;
  header.ondragover = event => {
    if (!draggedProject || draggedProject === key || open.disabled) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    header.dataset.dropSide = after(event) ? 'after' : 'before';
  };
  header.ondragleave = event => {
    if (!header.contains(event.relatedTarget)) delete header.dataset.dropSide;
  };
  header.ondrop = event => {
    if (!draggedProject || event.dataTransfer.getData('application/x-pi-project') !== 'move') return;
    event.preventDefault();
    const source = draggedProject;
    draggedProject = undefined;
    clearProjectDrop();
    void moveProject(source, key, after(event));
  };
}
function workspaceSection(key, title, isActive) {
  const expanded = expandedProjects.has(key);
  const section = mk('section', 'project-group');
  const header = mk('div', 'project-row');
  const toggle = mk('button', 'project-toggle', expanded ? '▾' : '▸');
  toggle.type = 'button';
  toggle.dataset.projectToggle = key;
  toggle.setAttribute('aria-expanded', String(expanded));
  toggle.setAttribute('aria-label', `${expanded ? 'Ordner einklappen' : 'Ordner ausklappen'}: ${title}`);
  toggle.title = toggle.getAttribute('aria-label');
  toggle.onclick = () => toggleWorkspace(key);
  const open = mk('button', 'project project-open-button');
  open.type = 'button';
  open.title = key === 'general' ? 'Allgemein · Chats ohne Projektordner' : key;
  if (key !== 'general') enableProjectDrag(open, header, key);
  if (isActive) open.setAttribute('aria-current', 'true');
  const icon = $('project-icons').content.querySelector(key === 'general' ? '.general' : '.folder');
  open.append(icon.cloneNode(true), mk('span', 'project-name', title));
  open.onclick = () => {
    if (key === 'general') runChange(() => api.general(), true);
    else if (!isActive) runChange(() => api.recent(key), true);
    else if (narrowWindow.matches) setNavigation(false, true);
  };
  const chats = mk('div', 'project-chats');
  chats.dataset.workspace = key;
  chats.hidden = !isActive || !expanded;
  if (isActive) chats.id = 'chat-list';
  header.append(toggle, open);
  section.append(header, chats);
  section.oncontextmenu = event => {
    event.preventDefault();
    openWorkspaceMenu(event, key, open);
  };
  return section;
}
function listProjects() {
  const activeKey = activeWorkspaceKey();
  if (activeKey && activeKey !== lastActiveWorkspace) {
    expandedProjects.add(activeKey);
    lastActiveWorkspace = activeKey;
    saveExpandedProjects();
  }
  const nav = $('projects');
  nav.replaceChildren(
    workspaceSection('general', 'Allgemein', activeKey === 'general' && ready),
    projectTools,
    ...projects.map(project => workspaceSection(project, nameOf(project), activeKey === project && ready)),
  );
  sync();
}
function closeContextMenu(focusTrigger = false) {
  if (contextMenu.hidden) return;
  contextMenu.hidden = true;
  contextMenu.replaceChildren();
  if (focusTrigger) contextMenuTrigger?.focus({ preventScroll: true });
  contextMenuTrigger = undefined;
  contextMenuToggleTrigger = undefined;
}
function showContextMenu(event, items, trigger) {
  if (!contextMenu.hidden && contextMenuToggleTrigger === trigger && event.type !== 'contextmenu') {
    closeContextMenu(true);
    return;
  }
  contextMenuTrigger = trigger;
  contextMenuToggleTrigger = event.type !== 'contextmenu' ? trigger : undefined;
  contextMenu.replaceChildren(...items.map(item => {
    const button = mk('button', item.danger ? 'danger' : '', item.label);
    button.type = 'button';
    button.setAttribute('role', 'menuitem');
    button.disabled = Boolean(item.disabled);
    button.onclick = () => { closeContextMenu(); item.action?.(); };
    return button;
  }));
  contextMenu.hidden = false;
  const triggerRect = trigger?.getBoundingClientRect();
  const menuWidth = contextMenu.offsetWidth, menuHeight = contextMenu.offsetHeight;
  let x, y;
  if (event.type !== 'contextmenu' && triggerRect?.width) {
    x = triggerRect.left + menuWidth <= innerWidth - 8 ? triggerRect.left : triggerRect.right - menuWidth;
    const below = triggerRect.bottom + 4;
    y = below + menuHeight <= innerHeight - 8 ? below : triggerRect.top - menuHeight - 4;
  } else {
    x = event.clientX || triggerRect?.left || 0;
    y = event.clientY || triggerRect?.bottom || 0;
  }
  contextMenu.style.left = `${Math.max(8, Math.min(x, innerWidth - menuWidth - 8))}px`;
  contextMenu.style.top = `${Math.max(8, Math.min(y, innerHeight - menuHeight - 8))}px`;
  contextMenu.querySelector('button:not(:disabled)')?.focus({ preventScroll: true });
}
contextMenu.addEventListener('keydown', event => {
  if (!['ArrowDown', 'ArrowUp'].includes(event.key)) return;
  event.preventDefault();
  const buttons = [...contextMenu.querySelectorAll('button:not(:disabled)')];
  if (!buttons.length) return;
  const index = buttons.indexOf(document.activeElement);
  const next = event.key === 'ArrowDown'
    ? buttons[(index + 1) % buttons.length]
    : buttons[(index - 1 + buttons.length) % buttons.length];
  next.focus({ preventScroll: true });
});
function openWorkspaceMenu(event, key, trigger) {
  const isActive = key === activeWorkspaceKey();
  const unavailable = locked || Boolean(historyLoad) || busy || sending || stopping;
  const items = [{
    label: 'Öffnen',
    disabled: unavailable || (isActive && ready),
    action: () => {
      if (key === 'general') runChange(() => api.general(), true);
      else runChange(() => api.recent(key), true);
    },
  }];
  if (isActive) items.push({
    label: 'Anweisungen', disabled: $('context-open').disabled,
    action: () => $('context-open').click(),
  });
  if (key !== 'general') {
    if (isActive) items.push({ label: 'Git-Änderungen', disabled: !ready || locked,
      action: () => openProjectGitChanges(trigger) });
    const index = projects.indexOf(key);
    const previous = projects[index - 1], next = projects[index + 1];
    items.push(
      { label: 'Nach oben', disabled: unavailable || !previous, action: () => moveProject(key, previous, false) },
      { label: 'Nach unten', disabled: unavailable || !next, action: () => moveProject(key, next, true) },
    );
    items.push({
      label: 'Projekt erneut verknüpfen…', disabled: unavailable || isActive,
      action: () => runChange(() => api['project-relink'](key), true),
    });
    items.push({
      label: 'Aus Liste entfernen', danger: true, disabled: unavailable || isActive,
      action: () => removeProjectFromList(key),
    });
  }
  showContextMenu(event, items, trigger);
}
async function removeProjectFromList(project) {
  try {
    const updated = await api['project-remove'](project);
    if (Array.isArray(updated)) projects = updated;
    expandedProjects.delete(project);
    saveExpandedProjects();
    listProjects();
    renderChats();
    if (chatSearch.value.trim()) scheduleChatSearch(true);
  } catch (error) { notice(error.message, true); }
}
function chatOrgFor(id) { return Object.hasOwn(chatOrg.chats, id) ? chatOrg.chats[id] : {}; }
function chatDisplayTitle(item) { return chatOrgFor(item.id).title || item.name || item.preview || 'Neuer Chat'; }
async function refreshChatOrganization() {
  const projectId = chatProject?.projectId;
  if (temporary || !projectId || projectId === chatOrgProjectId) return;
  chatOrgProjectId = projectId;
  const request = ++chatOrgRequest;
  try {
    const organization = await api['chat-org-get'](projectId);
    if (request === chatOrgRequest) { chatOrg = organization; renderChats(); displayPath(); }
  } catch (error) {
    if (request === chatOrgRequest && api['chat-org-get']) notice(error.message, true);
  }
}
function orgTarget(id) { return { id, projectId: chatProject?.projectId }; }
async function setChatOrganization(target, patch) {
  if (temporary || !target?.projectId || target.projectId !== chatProject?.projectId || !ready || locked || busy || sending || stopping) return;
  const request = ++chatOrgRequest;
  try {
    const organization = await api['chat-org-set'](target.projectId, target.id, patch);
    if (request !== chatOrgRequest) return;
    chatOrg = organization;
    renderChats();
    displayPath();
    if (chatSearch.value.trim()) scheduleChatSearch(true);
  } catch (error) {
    if (request === chatOrgRequest) {
      chatOrgProjectId = undefined;
      void refreshChatOrganization();
      notice(error.message, true);
    }
  }
}
function openChatGroup(item) {
  chatOrgTarget = orgTarget(item.id);
  const select = $('chat-group-select');
  select.replaceChildren(new Option('Keine Gruppe', ''), ...chatOrg.groups.map(group => new Option(group, group)));
  select.value = chatOrgFor(item.id).group ?? '';
  $('chat-group-new').value = '';
  $('chat-group-error').hidden = true;
  $('chat-group').showModal();
  select.focus();
}
$('chat-group-cancel').onclick = () => $('chat-group').close();
$('chat-group-form').onsubmit = event => {
  event.preventDefault();
  const created = $('chat-group-new').value.trim();
  const group = created || $('chat-group-select').value;
  $('chat-group').close();
  void setChatOrganization(chatOrgTarget, { group: group || null });
};
function renderChats() {
  const status = $('chats-status');
  if (temporary) { status.hidden = true; return; }
  const activeKey = activeWorkspaceKey();
  const list = activeKey && document.querySelector(`.project-chats[data-workspace="${CSS.escape(activeKey)}"]`);
  if (!list) return;
  list.replaceChildren();
  const items = [...chatEntries];
  if (activeChat && !items.some(item => item.id === activeChat)) items.unshift({ id: activeChat, name: activeChatName });

  const buildRow = item => {
    const org = chatOrgFor(item.id);
    const title = chatDisplayTitle(item);
    const row = mk('div', 'chat-row');
    row.dataset.chatId = item.id;
    const select = mk('button', 'chat-select');
    select.type = 'button';
    if (item.id === activeChat) select.setAttribute('aria-current', 'true');
    select.onclick = async () => {
      if (item.id === activeChat) return;
      const current = list.querySelector('.chat-row:has([aria-current])');
      const previousTop = current?.getBoundingClientRect().top;
      await runChange(() => api['chat-open'](item.id), true);
      if (item.id === activeChat) uiMotion.selectChat(previousTop);
    };
    select.append(mk('span', 'chat-title', org.pinned ? `★ ${title}` : title));
    const date = Number.isFinite(item.updated) ? new Date(item.updated).toLocaleDateString('de-DE') : 'Noch nicht gespeichert';
    const preview = (item.name || org.title) && item.preview ? `${date} · ${item.preview}` : date;
    select.append(mk('span', 'chat-preview', preview));
    select.title = `${title}\n${preview}`;
    const more = mk('button', 'chat-row-more', '⋯');
    more.type = 'button';
    more.title = 'Chataktionen';
    more.setAttribute('aria-label', `Chataktionen: ${title}`);
    more.setAttribute('aria-haspopup', 'menu');
    more.setAttribute('aria-controls', 'context-menu');
    row.append(select, more);
    const target = orgTarget(item.id);
    const openMenu = event => {
      event.preventDefault();
      event.stopPropagation();
      const unavailable = locked || Boolean(historyLoad) || busy || sending || stopping || !ready;
      showContextMenu(event, [
        { label: 'Öffnen', disabled: unavailable || item.id === activeChat, action: () => select.click() },
        { label: org.pinned ? 'Loslösen' : 'Anheften', disabled: unavailable, action: () => void setChatOrganization(target, { pinned: !org.pinned }) },
        { label: 'Umbenennen…', disabled: unavailable, action: () => openChatRename(item) },
        { label: 'Gruppe…', disabled: unavailable, action: () => openChatGroup(item) },
        { label: 'In anderes Projekt kopieren…', disabled: unavailable || temporary || !Number.isFinite(item.updated),
          action: () => runChange(() => api['chat-copy'](target.projectId, item.id), true) },
        { label: 'Chat löschen…', danger: true, disabled: unavailable, action: () => runChange(() => deleteChat(target)) },
      ], more.contains(event.target) ? more : select);
    };
    more.onclick = row.oncontextmenu = openMenu;
    return row;
  };
  const byPin = (a, b) => Number(chatOrgFor(b.id).pinned === true) - Number(chatOrgFor(a.id).pinned === true);
  const groups = new Map(chatOrg.groups.map(group => [group, []]));
  const ungrouped = [];
  for (const item of items) {
    const group = chatOrgFor(item.id).group;
    if (!group) ungrouped.push(item);
    else {
      if (!groups.has(group)) groups.set(group, []);
      groups.get(group).push(item);
    }
  }
  for (const [group, grouped] of groups) {
    if (!grouped.length) continue;
    list.append(mk('div', 'chat-group-heading', group));
    for (const item of grouped.sort(byPin)) list.append(buildRow(item));
  }
  if (ungrouped.length && ungrouped.length < items.length) list.append(mk('div', 'chat-group-heading', 'Ohne Gruppe'));
  for (const item of ungrouped.sort(byPin)) list.append(buildRow(item));
  status.textContent = !ready ? 'Öffne zuerst ein Projekt.' : chatListError || (!chatLoaded ? 'Chats werden geladen …' : list.childElementCount ? '' : 'Noch keine Chats.');
  sync();
}
async function refreshChats() {
  if (!ready || temporary) return;
  const read = ++chatRead, projectId = chatProject?.projectId;
  try {
    const state = await api.chats();
    if (!state || read !== chatRead) return;
    chatEntries = state.chats;
    chatListProjectId = projectId;
    if (state.activeId === activeChat) { activeChatName = state.activeName; displayPath(); }
    chatListError = undefined;
  } catch {
    if (read !== chatRead) return;
    chatListError = 'Chatliste konnte nicht geladen werden.';
  }
  chatLoaded = true;
  renderChats();
  if (chatSearch.value.trim()) scheduleChatSearch(true);
}
function syncSearchView() {
  const searching = !temporary && Boolean(chatSearch.value.trim());
  $('projects').hidden = $('projects-heading').hidden = searching;
  $('chat-search-results').hidden = !searching;
  if (projectTools.isConnected) {
    const open = $('open');
    if (searching && open.parentElement === projectTools) $('chat-search-heading').before(open);
    else if (!searching && open.parentElement !== projectTools) projectTools.append(open);
  }
  $('chats-status').hidden = searching || temporary || !$('chats-status').textContent;
}
function scheduleChatSearch(keepHits = false) {
  const query = chatSearch.value.trim(), request = ++searchRequest;
  clearTimeout(searchTimer);
  void api['chat-search-cancel']?.().catch(() => {});
  syncSearchView();
  if (!keepHits || !query) searchList.replaceChildren();
  if (temporary || !query) { searchStatus.textContent = ''; return; }
  if (query.length < 2) { searchStatus.textContent = 'Gib mindestens zwei Zeichen ein.'; return; }
  searchStatus.textContent = 'Gespeicherte Chats werden durchsucht …';
  searchTimer = setTimeout(async () => {
    try {
      const result = await api['chat-search'](query);
      if (request !== searchRequest || !result) return;
      const { hits, partial, capped } = result;
      searchList.replaceChildren(...hits.map(hit => {
        const button = mk('button', 'secondary chat-search-hit');
        button.type = 'button';
        const excerpt = mk('span', '');
        const start = hit.matchStart, end = start + hit.matchLength;
        if (Number.isInteger(start) && start >= 0 && end > start && end <= hit.preview.length) {
          excerpt.append(hit.preview.slice(0, start), mk('mark', '', hit.preview.slice(start, end)), hit.preview.slice(end));
        } else excerpt.textContent = hit.preview;
        button.append(mk('span', 'chat-title', hit.name || 'Unbenannter Chat'),
          mk('span', 'chat-preview', hit.projectLabel), excerpt);
        button.onclick = () => runChange(() => api['chat-search-open'](hit.projectId, hit.id, hit.entryId, query), true);
        return button;
      }));
      const count = hits.length === 1 ? '1 Chat gefunden.' : `${hits.length} Chats gefunden.`;
      searchStatus.textContent = (capped ? 'Die 50 neuesten Treffer.' : hits.length ? count : 'Keine passenden Chats.') +
        (partial ? ' Einige Sitzungen konnten nicht durchsucht werden.' : '');
      sync();
    } catch (error) {
      if (request !== searchRequest) return;
      searchList.replaceChildren();
      searchStatus.textContent = error.message || 'Die Chat-Suche ist nicht verfügbar.';
    }
  }, 220);
}
function openChatRename(item) {
  if (temporary) return;
  renameTarget = item.id;
  const title = chatOrgFor(item.id).title;
  const name = item.name || chatEntries.find(chat => chat.id === item.id)?.name || '';
  $('chat-name').value = title || name;
  $('chat-name-note').hidden = !title;
  $('chat-name-note').textContent = title
    ? `Dieser Titel gilt bisher nur in Pi Desktop. Speichern ersetzt auch den bisherigen Pi-Namen: ${name || 'automatischer Titel'}.` : '';
  $('chat-name-error').hidden = true;
  renameDialog.showModal();
  $('chat-name').select();
}
function refreshRenamedChat() {
  // Earlier versions stored a separate display title. Reload it after a successful rename.
  chatOrgProjectId = undefined;
  void refreshChatOrganization();
  void refreshChats();
}
chatSearch.oninput = () => { clearSearchJump(); scheduleChatSearch(); };
$('chat-rename-cancel').onclick = () => renameDialog.close();
renameDialog.addEventListener('cancel', event => { if ($('chat-rename-save').disabled) event.preventDefault(); });
$('chat-rename-form').onsubmit = async event => {
  event.preventDefault();
  if (temporary || !renameTarget || locked || busy || sending || stopping || !ready) return;
  const controls = ['chat-name', 'chat-rename-cancel', 'chat-rename-save'];
  locked = true;
  for (const id of controls) $(id).disabled = true;
  $('chat-name-error').hidden = true;
  sync();
  try {
    await api['chat-rename'](renameTarget, $('chat-name').value);
    renameDialog.close();
    refreshRenamedChat();
  } catch (error) {
    $('chat-name-error').textContent = error.message;
    $('chat-name-error').hidden = false;
  } finally {
    for (const id of controls) $(id).disabled = false;
    locked = false;
    sync();
  }
};
async function deleteChat({ id, projectId }) {
  if (temporary || !ready || !id || projectId !== chatProject?.projectId) return;
  const deletedScope = id === activeChat ? draftScope : chatStorageScope({ ...chatProject, sessionId: id });
  const result = await api['chat-delete'](id);
  if (!result.deleted && !result.state) {
    if (result.warning) throw new Error(result.warning);
    return;
  }
  const slide = result.deleted && uiMotion.captureRows($('chat-list'), '.chat-row', row => row.dataset.chatId);
  if (result.deleted) {
    uiMotion.dismiss(document.querySelector(`.chat-row[data-chat-id="${CSS.escape(id)}"]`));
    chatDomCache.delete(chatCacheKey(chatProject?.projectId, id));
    if (activeChat === id) activeChatDigest = null;
    chatEntries = chatEntries.filter(item => item.id !== id);
    delete chatOrg.chats[id];
    chatPosition.remove({ ...chatProject, sessionId: id });
    if (deletedScope.key === draftScope.key) {
      draft.value = '';
      attachments = [];
      renderAttachments();
      setAttachmentError();
      saveDraft();
    } else writeDraft(deletedScope, '', []);
  }
  if (result.state) await apply(result.state);
  else { renderChats(); void refreshChats(); }
  if (slide) requestAnimationFrame(() => slide($('chat-list')));
  if (result.warning) notice(result.warning, true);
}
function setChatProject(state) {
  const { projectId, legacyProjectPath } = state;
  const modeChanged = temporary !== (state.temporary === true);
  cwd = state.cwd;
  general = state.general === true;
  temporary = state.temporary === true;
  if (modeChanged) {
    chatRead++;
    chatEntries = [];
    chatLoaded = false;
    chatListProjectId = undefined;
    chatListError = renameTarget = undefined;
    chatSearch.value = '';
    scheduleChatSearch();
    if (renameDialog.open) renameDialog.close();
  }
  if (modeChanged || general !== chatProject?.general || projectId !== chatProject?.projectId || cwd !== chatProject?.cwd) {
    closeGitWorkspace();
    chatOrgRequest++;
    chatOrgProjectId = chatOrgTarget = undefined;
    chatOrg = { chats: {}, groups: [] };
    if (projectId !== chatListProjectId) chatListProjectId = undefined;
    closeContextMenu();
    if ($('chat-group').open) $('chat-group').close();
  }
  chatProject = { cwd, general, temporary, projectId, legacyProjectPath };
}
function writeDraft(scope, text, images) {
  const saved = composerDrafts.write(scope, text, images);
  $('draft-warning').textContent = saved ? '' : 'Entwurf konnte nicht auf dem Gerät gespeichert werden. Er bleibt nur in diesem Fenster erhalten.';
  return saved;
}
function saveDraft() {
  clearTimeout(draftSaveTimer);
  // While temporary, the composer itself is the only draft store.
  return draftScope.temporary || writeDraft(draftScope, draft.value, attachments);
}
function queueDraftSave() {
  clearTimeout(draftSaveTimer);
  if (!draftScope.temporary) draftSaveTimer = setTimeout(saveDraft, 250);
}
function selectChatDraft(state, resetTemporary = false) {
  const next = chatStorageScope({ ...chatProject, sessionId: state.sessionSaved || temporary ? state.sessionId : null });
  if (next.key === draftScope.key && !(next.temporary && resetTemporary)) return;
  saveDraft();
  const previous = draftScope, saved = composerDrafts.read(next);
  draftScope = next;
  cancelPdfAttachment();
  attachmentLoad = undefined;
  setAttachmentError();
  if (previous.temporary || next.temporary) {
    chatFindInput.value = '';
    clearChatFind();
    $('draft-warning').textContent = '';
  }
  if (previous.key === detachedDraft.key && !temporary && !saved.text && !saved.attachments.length && (draft.value || attachments.length)) {
    if (saveDraft()) writeDraft(previous, '', []);
  } else {
    draft.value = saved.text;
    attachments = saved.attachments;
  }
  renderAttachments();
}
function promoteChatDraft() {
  if (temporary || !ready || !activeChat || draftScope.key !== chatStorageScope(chatProject).key) return;
  const next = chatStorageScope({ ...chatProject, sessionId: activeChat });
  const previous = { ...draftScope };
  // In-flight submissions keep their original scope object even when the first message creates the chat file.
  Object.assign(draftScope, next);
  if (saveDraft()) writeDraft(previous, '', []);
}
function clearSubmittedDraft(scope, text, images) {
  if (scope === draftScope) {
    if (draft.value === text) draft.value = '';
    if (attachments === images) attachments = [];
    renderAttachments();
    saveDraft();
  } else if (!scope.temporary) {
    const saved = composerDrafts.read(scope);
    writeDraft(scope, saved.text === text ? '' : saved.text, saved.attachments === images ? [] : saved.attachments);
  }
}
function displayPath() {
  const projectLabel = temporary ? 'Temporär' : general ? 'Allgemein' : cwd ? nameOf(cwd) : 'Arbeitsbereich';
  const activeTitle = !temporary && activeChat && (chatOrgFor(activeChat).title || activeChatName ||
    chatEntries.find(item => item.id === activeChat)?.name);
  $('temporary-notice').hidden = !temporary;
  const newLabel = temporary ? 'Neuer Chat (temporär)' : 'Neuer Chat';
  $('new').title = newLabel;
  $('new').setAttribute('aria-label', newLabel);
  const title = $('title');
  if (activeTitle) {
    title.replaceChildren(mk('span', 'project-label', projectLabel), mk('span', 'title-divider', ' / '), mk('span', 'chat-label', activeTitle));
  } else title.textContent = projectLabel;
  title.title = cwd && !general ? `${title.textContent}\n${cwd}` : title.textContent;
  $('path').classList.toggle('folder-path', Boolean(cwd && !general));
  $('path').textContent = general ? 'Ohne Projektordner · keine Datei- oder Shell-Werkzeuge' : cwd || 'Kein Projekt geöffnet';
  $('path').title = general ? '' : cwd || '';
  $('empty-title').textContent = ready && !activeChat ? 'Kein Chat geöffnet' : 'Woran arbeiten wir?';
  $('empty-copy').textContent = ready && !activeChat ? 'Du kannst bereits einen Entwurf schreiben. Öffne zum Senden einen Chat oder starte einen neuen mit +.'
    : general ? 'Stelle eine Frage oder lass dir etwas erklären – ohne Projektordner.'
    : cwd ? 'Beschreibe deine Aufgabe oder stelle eine Frage zum Projekt.' : 'Schreib schon mal deine Nachricht. Zum Senden wähle links Allgemein oder einen Projektordner.';
}
function openProjectGitChanges(trigger) {
  if (!ready || !cwd || general || locked) return;
  if (narrowWindow.matches) setNavigation(false);
  const view = createGitChangesView({ api, mk });
  openWorkspace('Git-Änderungen', view.node, trigger);
  void view.load();
}
function closeGitWorkspace() {
  if (workspaceContent.firstElementChild?.classList.contains('git-changes')) closeWorkspace();
}
$('git-branch').onclick = () => openProjectGitChanges($('git-branch'));
let branchRequest = 0;
async function refreshGitBranch() {
  const request = ++branchRequest, project = cwd, isGeneral = general, chip = $('git-branch');
  const name = $('git-branch-name');
  if (!project || isGeneral) { chip.hidden = true; name.textContent = ''; return; }
  chip.hidden = true;
  try {
    const branch = await api['git-branch']();
    if (request !== branchRequest || project !== cwd || general !== isGeneral) return;
    if (branch) { name.textContent = branch; chip.title = `Git-Änderungen anzeigen · Branch: ${branch}`; chip.setAttribute('aria-label', chip.title); chip.hidden = false; }
    else name.textContent = '';
  } catch { /* No branch chip outside a repository or without Git. */ }
}
const chatFindBar = $('chat-find-bar'), chatFindInput = $('chat-find-input'), chatFindCount = $('chat-find-count');
const chatFindHighlight = new Highlight(), chatFindCurrentHighlight = new Highlight(), searchJumpHighlight = new Highlight();
let searchJumpView;
try {
  CSS.highlights.set('chat-find', chatFindHighlight);
  CSS.highlights.set('chat-find-current', chatFindCurrentHighlight);
  CSS.highlights.set('chat-search-jump', searchJumpHighlight);
} catch { /* Search still counts matches without visual highlights. */ }
let findRanges = [], findIndex = -1, findFrame;
function clearChatFind() {
  findRanges = [];
  findIndex = -1;
  chatFindHighlight.clear();
  chatFindCurrentHighlight.clear();
  chatFindCount.textContent = '';
}
function collectChatFindRanges() {
  const query = chatFindInput.value.trim().toLowerCase(), ranges = [];
  if (!query) return ranges;
  const walker = document.createTreeWalker(chat, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      return node.nodeValue.toLowerCase().includes(query) && !node.parentElement?.closest('.answer-head') ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
    },
  });
  let node;
  while ((node = walker.nextNode()) && ranges.length < 500) {
    const text = node.nodeValue.toLowerCase();
    let from = 0, at;
    while ((at = text.indexOf(query, from)) !== -1 && ranges.length < 500) {
      const range = document.createRange();
      range.setStart(node, at);
      range.setEnd(node, at + query.length);
      ranges.push(range);
      from = at + Math.max(1, query.length);
    }
  }
  return ranges;
}
function revealRangeAncestors(range) {
  let el = range.startContainer.nodeType === Node.ELEMENT_NODE
    ? range.startContainer
    : range.startContainer.parentElement;
  while (el && el !== chat) {
    if (el.tagName === 'DETAILS' && !el.open) el.open = true;
    el = el.parentElement;
  }
}
function scrollToFindRange(range) {
  revealRangeAncestors(range);
  const rect = range.getBoundingClientRect(), view = scroll.getBoundingClientRect();
  if (rect.bottom < view.top || rect.top > view.bottom) {
    scroll.scrollTop += rect.top - view.top - view.height / 2 + rect.height / 2;
  }
}
function clearSearchJump() {
  searchJumpView?.observer.disconnect();
  searchJumpView?.article.classList.remove('search-jump-target');
  searchJumpView = undefined;
  searchJumpHighlight.clear();
  $('search-jump-status').hidden = true;
  $('search-jump-status').textContent = '';
}
function searchJumpHint(message) {
  $('search-jump-status').textContent = message;
  $('search-jump-status').hidden = false;
}
function jumpToSearchHit(jump, view) {
  if (!jump) return;
  if (!view?.article.isConnected) { searchJumpHint('Die Fundstelle ist in diesem Chatverlauf nicht mehr sichtbar.'); return; }
  const { article, text } = view;
  article.classList.add('search-jump-target');
  const paint = () => {
    searchJumpHighlight.clear();
    if (!jump.query) return null;
    const range = findSearchJumpRange(text, jump.query);
    if (range) searchJumpHighlight.add(range);
    return range;
  };
  const range = paint();
  if (range) scrollToFindRange(range);
  else if (jump.query) {
    searchJumpHint('Nachricht gefunden; der Suchtext lässt sich darin nicht markieren.');
    scroll.scrollTop += article.getBoundingClientRect().top - scroll.getBoundingClientRect().top;
  } else scroll.scrollTop += article.getBoundingClientRect().top - scroll.getBoundingClientRect().top;
  // Lazy syntax highlighting may replace text nodes. Repaint without restoring the jump.
  const observer = new MutationObserver(paint);
  if (jump.query) observer.observe(text, { childList: true, subtree: true, characterData: true });
  searchJumpView = { article, observer };
}
function applyChatFind(mode = 'keep') {
  if (historyLoad) return;
  findRanges = collectChatFindRanges();
  chatFindHighlight.clear();
  chatFindCurrentHighlight.clear();
  if (!findRanges.length) {
    findIndex = -1;
    chatFindCount.textContent = chatFindInput.value.trim() ? 'Keine Treffer' : '';
    return;
  }
  if (mode === 'first') findIndex = 0;
  else if (mode === 'next') findIndex = (findIndex + 1) % findRanges.length;
  else if (mode === 'prev') findIndex = (findIndex - 1 + findRanges.length) % findRanges.length;
  else findIndex = Math.min(Math.max(findIndex, 0), findRanges.length - 1);
  for (const range of findRanges) chatFindHighlight.add(range);
  chatFindCurrentHighlight.add(findRanges[findIndex].cloneRange());
  chatFindCount.textContent = `${findIndex + 1} / ${findRanges.length}${findRanges.length === 500 ? '+' : ''}`;
  if (mode !== 'keep') scrollToFindRange(findRanges[findIndex]);
}
function setChatFindOpen(open) {
  chatFindBar.hidden = !open;
  $('chat-find-toggle').setAttribute('aria-expanded', String(open));
  if (open) {
    applyChatFind('keep');
    chatFindInput.focus();
    chatFindInput.select();
  } else {
    clearChatFind();
    chatFindInput.value = '';
    scheduleHistorySyntax();
    $('chat-find-toggle').focus({ preventScroll: true });
  }
}
$('chat-find-toggle').onclick = () => setChatFindOpen(chatFindBar.hidden);
$('chat-find-close').onclick = () => setChatFindOpen(false);
$('chat-find-prev').onclick = () => applyChatFind('prev');
$('chat-find-next').onclick = () => applyChatFind('next');
chatFindInput.oninput = () => { applyChatFind('first'); scheduleHistorySyntax(); };
chatFindInput.onkeydown = event => {
  if (event.key === 'Enter') { event.preventDefault(); applyChatFind(event.shiftKey ? 'prev' : 'next'); }
  else if (event.key === 'Escape') { event.preventDefault(); setChatFindOpen(false); }
};
new MutationObserver(() => {
  if (historyLoad || chatFindBar.hidden || !chatFindInput.value || findFrame !== undefined) return;
  findFrame = requestAnimationFrame(() => { findFrame = undefined; applyChatFind('keep'); });
}).observe(chat, { childList: true, subtree: true, characterData: true });
async function runHeaderCommand(command) {
  const savedText = draft.value, savedAttachments = attachments;
  draft.value = command;
  sync();
  await sendPrompt();
  if (!temporary && !draft.value && savedText) {
    draft.value = savedText;
    attachments = savedAttachments;
    renderAttachments();
    queueDraftSave();
    sync();
  }
}
$('chat-more').onclick = event => {
  if (temporary) return;
  const unavailable = locked || busy || sending || stopping || !ready || !activeChat;
  const withAttachments = unavailable || attachments.length > 0;
  showContextMenu(event, [
    { label: 'Exportieren…', disabled: withAttachments, action: () => runHeaderCommand('/export') },
    { label: 'Umbenennen…', disabled: unavailable, action: () => openChatRename({ id: activeChat, name: activeChatName }) },
    { label: 'Duplizieren', disabled: withAttachments, action: () => runHeaderCommand('/clone') },
  ], $('chat-more'));
};
function renderQueue({ steering = [], followUp = [] } = {}) {
  const list = $('pending-list');
  list.replaceChildren();
  for (const [label, entries] of [['Als Nächstes', steering], ['Danach', followUp]]) {
    for (const text of entries) {
      const item = mk('li');
      item.append(mk('strong', '', `${label}: `), document.createTextNode(text));
      list.append(item);
    }
  }
  syncActivity();
}
function finishPendingTools(status = 'Ohne Ergebnis', phase = 'interrupted') {
  for (const tool of pendingTools) {
    tool.phase = phase;
    tool.durationMs = tool.startedAt ? Date.now() - tool.startedAt : 0;
    renderToolStatus(tool, status);
  }
  pendingTools.clear();
}
function captureActiveChatCache() {
  if (temporary || busy || partial || historyLoad || !activeChat || !chatProject?.projectId || !activeChatDigest || !chat.childNodes.length) return;
  const key = chatCacheKey(chatProject.projectId, activeChat);
  if (!key) return;
  // Detach active toolbar and search highlight before snapshotting DOM nodes.
  clearSearchJump();
  answerToolbar.hidden = true;
  answerToolbar.remove();
  chatDomCache.save({
    key,
    projectId: chatProject.projectId,
    sessionId: activeChat,
    digest: activeChatDigest,
    messageCount: activeChatMessageCount,
    nodes: [...chat.childNodes],
    answerOrdinal,
    lastModelKey,
    anchorOccurrences: new Map(anchorOccurrences),
    tools: new Map(tools),
    messageViews: new Map(activeChatViews),
  });
}
function restoreCachedChat(cached, load) {
  answerOrdinal = cached.answerOrdinal;
  lastModelKey = cached.lastModelKey;
  anchorOccurrences.clear();
  for (const [anchor, count] of cached.anchorOccurrences) anchorOccurrences.set(anchor, count);
  tools.clear();
  for (const [id, tool] of cached.tools) tools.set(id, tool);
  activeChatViews = new Map(cached.messageViews);
  chat.append(...cached.nodes);
  $('empty').hidden = chat.childNodes.length > 0;
  for (const code of chat.querySelectorAll('pre > code')) {
    if (deferredSyntax.has(code)) historySyntaxObserver.observe(code);
  }
  if (Number.isInteger(load.searchIndex)) load.searchView = activeChatViews.get(load.searchIndex);
}
function resetChat() {
  turnAnswerLogo = turnOutcome = undefined;
  logoMotion.activity('idle');
  closeTextPaste();
  cancelPdfAttachment();
  if (usageDialog.open) usageDialog.close();
  answerOrdinal = 0;
  lastModelKey = null;
  activeChatDigest = null;
  activeChatMessageCount = 0;
  activeChatViews = new Map();
  favoriteOrdinals = new Set();
  checklistRead++;
  chatChecklistState = new Map();
  localChecklistEdits = new Set();
  closeAnswerDetails();
  closeTermPopover();
  activeAnswer = hoveredAnswer = undefined;
  answerToolbar.hidden = true;
  answerToolbar.remove();
  $('answer-feedback').textContent = '';
  clearSearchJump();
  chatScroller.suspend();
  historySyntaxObserver.disconnect();
  clearTimeout(syntaxTimer);
  nearSyntax.clear();
  chatMedia.close();
  chat.replaceChildren();
  anchorOccurrences.clear();
  $('empty').hidden = false;
  tools.clear();
  activeSubagents.clear();
  subagentList.replaceChildren();
  pendingTools.clear();
  renderQueue();
  cancelStreamFrame();
  partial?.markdown.dispose();
  partial = undefined;
}
function endHistoryLoad() {
  if (!historyLoad) return;
  const cancelled = historyLoad;
  historyLoad = undefined;
  chat.hidden = false;
  chat.removeAttribute('aria-busy');
  $('chat-loading').hidden = true;
  return cancelled;
}
const yieldForHistory = () => globalThis.scheduler?.yield?.() ?? new Promise(resolve => setTimeout(resolve, 0));
function renderSnapshotMessage(messages, index, load) {
  const view = showMessage(messages[index], false);
  if (view) activeChatViews.set(index, view);
  if (index === load.searchIndex) load.searchView = view;
}
async function renderLargeHistory(messages, load) {
  // Don't lay out or search a growing partial transcript. The saved position is
  // restored only after the last batch, when the complete geometry is available.
  historyLoad = load;
  ready = false;
  chat.hidden = true;
  chat.setAttribute('aria-busy', 'true');
  $('empty').hidden = true;
  $('chat-loading').hidden = false;
  clearChatFind();
  displayPath();
  sync();
  try {
    let next = 0;
    while (next < messages.length) {
      const deadline = performance.now() + 10;
      do { renderSnapshotMessage(messages, next++, load); }
      while (next < messages.length && performance.now() < deadline);
      if (next < messages.length) {
        await yieldForHistory();
        if (historyLoad !== load) return false;
      }
    }
  } catch (error) {
    if (historyLoad === load) { endHistoryLoad(); resetChat(); sync(); }
    throw error;
  }
  return true;
}
async function apply(state) {
  if (!state) return false;
  const generation = state.chatGeneration;
  if (Number.isSafeInteger(generation) && generation <= latestGeneration && generation !== displayedGeneration) return false;
  projects = state.projects || projects;
  let buffered, load, sameProject = false, usedCache = false;
  if (state.cwd) {
    const previousProjectId = chatProject?.projectId;
    const previousTemporary = temporary;
    sameProject = Boolean(previousProjectId && state.projectId && previousProjectId === state.projectId && !previousTemporary && !state.temporary);
    captureActiveChatCache();
    const previousLoad = endHistoryLoad();
    buffered = previousLoad && previousLoad.generation === generation ? previousLoad.events : [];
    chatPosition.leave();
    displayedGeneration = generation;
    if (Number.isSafeInteger(generation)) latestGeneration = Math.max(latestGeneration, generation);
    setChatProject(state);
    void refreshChatOrganization();
    selectChatDraft(state);
    activeChat = state.sessionId;
    activeChatName = state.sessionName;
    ready = true;
    busy = state.busy;
    if (!busy) stopLiveActivity();
    else if (!liveActivityLabel) setLiveActivity('Pi arbeitet …');
    currentModel = state.model;
    activeThinking = state.thinking;
    activeTemplate = state.activeTemplate ?? null;
    models = state.models;
    initializeVisibleModels(models);
    commands = state.commands;
    renderModels();
    updateCommands();
    resetChat();
    load = { generation, events: buffered, searchIndex: state.searchJump?.index };
    const nextDigest = messagesDigest(state.messages);
    const cached = !state.temporary && state.projectId && state.sessionId
      ? chatDomCache.take(chatCacheKey(state.projectId, state.sessionId), nextDigest)
      : null;
    if (cached) {
      restoreCachedChat(cached, load);
      usedCache = true;
    } else if (state.messages.length >= 160) {
      if (!await renderLargeHistory(state.messages, load) || historyLoad !== load) return false;
      endHistoryLoad();
      ready = true;
    } else state.messages.forEach((_message, index) => renderSnapshotMessage(state.messages, index, load));
    activeChatDigest = state.busy ? null : nextDigest;
    activeChatMessageCount = state.messages.length;
  }
  if (state.startupError) notice(state.startupError, true);
  displayPath();
  listProjects();
  renderChats();
  if (state.cwd) {
    const hasCurrentChat = !state.sessionSaved || chatEntries.some(entry => entry.id === state.sessionId);
    const listCurrentForProject = chatLoaded && chatListProjectId === state.projectId;
    if (!state.temporary && (!listCurrentForProject || !hasCurrentChat || (!sameProject && chatListProjectId !== state.projectId))) {
      void refreshChats();
    }
    void refreshFavoriteIndexes();
    void refreshChatChecklists();
  }
  showStatus(busy ? 'Pi arbeitet …' : !ready ? 'Projekt auswählen' : activeChat ? 'Bereit' : 'Kein Chat geöffnet');
  if (!statusLogoStarted) {
    statusLogoStarted = true;
    if (!busy) logoMotion.play(logoMotion.status, 'unfold');
  }
  if (state.cwd) {
    if (activeChat && !$('empty').hidden) logoMotion.play($('empty').querySelector('.logo'), 'unfold');
    if (!sameProject || $('git-branch').hidden) refreshGitBranch();
    chatPosition.open(state);
    jumpToSearchHit(state.searchJump, load.searchView);
    chatScroller.activate();
    refreshAnswerToolbar();
    const matching = pendingTranscript.filter(event => event.chatGeneration === displayedGeneration);
    pendingTranscript = pendingTranscript.filter(event => event.chatGeneration > latestGeneration);
    for (const event of matching) receiveEvent(event);
    for (const event of buffered) receiveEvent(event);
    if ((usedCache || state.messages.length >= 160) && !chatFindBar.hidden && chatFindInput.value) applyChatFind('keep');
  }
  return true;
}
async function runChange(action, fromNavigation = false) {
  if (busy || locked || historyLoad || sending || stopping) return;
  locked = true;
  sync();
  try {
    const state = await action();
    const applied = await apply(state);
    if (fromNavigation && applied && state?.cwd && narrowWindow.matches && !navigation.hidden) setNavigation(false, true);
  }
  catch (error) { notice(error.message, true); }
  finally { locked = false; if (!ready) showStatus('Projekt auswählen'); sync(); }
}
const runtimeUpdateView = createRuntimeUpdateView({
  api, apply, onChange: sync,
  setLocked(value) { locked = value; },
});
const appUpdateView = createAppUpdateView({
  api,
  isBusy: () => locked || Boolean(historyLoad) || busy || sending || stopping,
});
const subagentList = $('active-subagent-list');
const activeSubagents = new Set();
const subagentPhase = new Map([
  ['waiting', 'Wählt Modell …'], ['starting', 'Startet …'], ['running', 'Läuft'], ['done', 'Fertig'],
  ['failed', 'Fehler'], ['aborted', 'Abgebrochen'], ['interrupted', 'Ohne Ergebnis'], ['recorded', 'Auftrag'],
]);
const subagentRoleLabels = new Map([
  ['scout', 'Projekt erkunden'], ['planner', 'Vorgehen planen'], ['reviewer', 'Änderungen prüfen'], ['worker', 'Änderungen umsetzen'],
]);
function compactSubagentSummary(value) {
  const label = typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '';
  // Paths, file extensions and command syntax never appear in the compact label.
  return label.length <= 56 && /^[\p{L}\p{M}\p{N}]+(?:[ -][\p{L}\p{M}\p{N}]+)*$/u.test(label) ? label : '';
}
function syncActivity() {
  const agents = activeSubagents.size, queued = $('pending-list').childElementCount;
  $('active-subagents').hidden = !agents;
  $('pending').hidden = !queued;
  const labels = [];
  if (agents) labels.push(`${agents} ${agents === 1 ? 'Subagent' : 'Subagenten'} aktiv`);
  if (queued) labels.push(`${queued} ${queued === 1 ? 'Nachricht wartet' : 'Nachrichten warten'}`);
  $('activity-label').textContent = labels.join(' · ');
  if (!labels.length) {
    const hadFocus = activityPanel.contains(document.activeElement) || document.activeElement === activityToggle;
    if (!activityPanel.hidden) setFooterPanel();
    if (hadFocus) (draft.disabled ? scroll : draft).focus({ preventScroll: true });
  }
  activityToggle.hidden = !labels.length;
}
const taskUseLabels = new Map([
  ['automatic', 'Automatisch'], ['trivial', 'Sehr leichte Aufgaben'], ['simple', 'Leichte Aufgaben'],
  ['medium', 'Mittlere Aufgaben'], ['complex', 'Schwere Aufgaben'], ['advanced', 'Sehr schwere Aufgaben'],
]);
const subagentSelectionLabels = new Map([
  ['priority', 'Entspricht deiner festgelegten Reihenfolge für diese Stufe.'],
  ['single-fit', 'Einziges verfügbares, freigegebenes Modell, das zur Aufgabe passt.'],
  ['reasoning', 'Für die komplexe Aufgabe wurde ein Modell mit Denkfunktion bevorzugt.'],
  ['current-model', 'Für die komplexe Aufgabe wurde das passende, freigegebene Hauptmodell bevorzugt.'],
  ['estimated-price', 'Niedrigste Schätzung unter den passenden Modellen mit bekannten Katalogpreisen. Das ist keine Abrechnung.'],
  ['known-price', 'Für dieses passende Modell liegt ein Katalogpreis vor. Unbekannte Preise gelten nicht als kostenlos.'],
  ['low-effort', 'Für die einfache Aufgabe wurde ein Modell ohne separate Denkfunktion bevorzugt. Der Preis ist nicht bekannt.'],
  ['catalog-hint', 'Für die einfache Aufgabe deutet der Katalogname auf eine kleinere Variante hin. Der Preis ist nicht bekannt.'],
  ['compatible', 'Das Modell passt zum Textauftrag und ist freigegeben.'],
]);
const tokenCount = new Intl.NumberFormat('de-DE');
function formatSubagentDuration(ms) {
  if (!Number.isFinite(ms) || ms < 0) return '';
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.floor(seconds / 60), rest = seconds % 60;
  return rest ? `${minutes} Min. ${rest} s` : `${minutes} Min.`;
}
function subagentDuration(agent) {
  if (Number.isFinite(agent.durationMs)) return formatSubagentDuration(agent.durationMs);
  if (activeSubagents.has(agent) && agent.startedAt) return formatSubagentDuration(Date.now() - agent.startedAt);
  return '';
}
function renderSubagentCard(agent) {
  const active = activeSubagents.has(agent);
  const catalogName = models.find(model => model.provider === agent.provider && model.id === agent.modelId)?.name;
  const model = catalogName || agent.modelName || agent.modelId?.split('/').filter(Boolean).at(-1)
    || (active ? 'Modell noch offen' : 'Kein Modell ausgewählt');
  const state = subagentPhase.get(agent.phase);
  const duration = subagentDuration(agent);
  const meta = [model, state, duration].filter(Boolean).join(' · ');
  const usage = [duration && `Laufzeit: ${duration}`, Number.isFinite(agent.tokens) && agent.tokens > 0 && `Gemeldete Tokens: ${tokenCount.format(agent.tokens)}`].filter(Boolean);
  agent.usage.hidden = !usage.length;
  agent.usage.textContent = usage.join(' · ');
  const caption = agent.caption || subagentRoleLabels.get(agent.role) || 'Teilaufgabe bearbeiten';
  agent.card.dataset.phase = agent.phase;
  agent.heading.textContent = `Subagent · ${agent.role}`;
  agent.status.textContent = state;
  agent.meta.textContent = model;
  agent.task.textContent = caption;
  agent.activity.hidden = !agent.currentTool;
  agent.activity.textContent = agent.currentTool ? `Aktuelles Werkzeug: ${agent.currentTool}` : '';
  if (agent.listItem && active) {
    agent.listRole.textContent = agent.role;
    agent.listMeta.textContent = meta;
    agent.listTask.textContent = caption;
  }
}
function startSubagentCard(args, live) {
  const card = mk('details', 'subagent-card tool-card');
  const heading = mk('h3', 'subagent-title'), meta = mk('span', 'subagent-meta'), task = mk('span', 'tool-caption');
  const disclosure = mk('summary'), status = mk('span', 'tool-status');
  disclosure.append('Subagent · ', task, status);
  const assignment = mk('pre', '', typeof args?.task === 'string' ? args.task : 'Kein Auftragstext verfügbar.');
  const reason = mk('p', 'usage-note subagent-model-reason');
  const usage = mk('p', 'usage-note subagent-usage');
  const activity = mk('p', 'usage-note'), result = mk('div');
  reason.hidden = true;
  result.append(mk('p', 'subagent-detail-label', 'Ergebnis'));
  const output = createToolOutput(result);
  result.hidden = true;
  card.append(disclosure, heading, meta, reason, usage, mk('p', 'subagent-detail-label', 'Auftrag'), assignment, activity, result);
  const agent = { subagent: true, card, heading, meta, task, status, reason, usage, activity, result, output, role: args?.role || 'Unbekannt',
    startedAt: live ? Date.now() : undefined, caption: compactSubagentSummary(args?.summary), phase: live ? 'waiting' : 'recorded' };
  if (live) {
    const listItem = mk('li'), button = mk('button', 'secondary');
    button.type = 'button';
    const listRole = mk('strong'), listMeta = mk('span', 'subagent-meta'), listTask = mk('span', 'subagent-task');
    button.append(listRole, listMeta, listTask);
    button.onclick = () => {
      setFooterPanel();
      card.open = true;
      chatScroller.reveal(card);
      disclosure.focus({ preventScroll: true });
    };
    listItem.append(button);
    subagentList.append(listItem);
    Object.assign(agent, { listItem, listRole, listMeta, listTask });
    activeSubagents.add(agent);
    syncActivity();
  }
  renderSubagentCard(agent);
  add(card);
  return agent;
}
function updateSubagentCard(agent, details, content, phase) {
  if (typeof details?.role === 'string') agent.role = details.role;
  if (typeof details?.provider === 'string' && typeof details?.model === 'string') {
    agent.provider = details.provider;
    agent.modelId = details.model;
    agent.modelName = typeof details.modelName === 'string' ? details.modelName : '';
    if (Number.isFinite(details.tokens)) agent.tokens = details.tokens;
    if (Number.isFinite(details.durationMs)) agent.durationMs = details.durationMs;
    const reason = subagentSelectionLabels.get(details.selectionReason);
    if (reason) {
      const level = taskUseLabels.get(details.taskComplexity);
      const tier = level && details.tierMatch === 'assigned' ? `Passend für „${level}“ eingestuft. `
        : level && details.tierMatch === 'automatic' ? `Kein passendes Modell für „${level}“ eingestuft; Auswahl aus „Automatisch“. `
          : level && details.tierMatch === 'fallback' ? `Kein verfügbares Modell für „${level}“; Ersatz aus anderer freigegebener Stufe. `
            : level ? `Aufgabenstufe: ${level}. ` : '';
      const fallback = Array.isArray(details.fallbackFrom) && details.fallbackFrom.length
        ? ` Ersatz nach Ausfall von ${details.fallbackFrom.join(', ')}.` : '';
      agent.reason.textContent = `Modellwahl: ${tier}${reason}${fallback}`;
      agent.reason.hidden = false;
    }
  }
  // Earlier Desktop versions recorded the chosen model in the tool's first output line.
  if (!agent.modelId) {
    const legacy = /^(scout|planner|reviewer|worker) → ([^\s/]+)\/(\S+)$/.exec(toolOutputFirstLine(content));
    if (legacy) [, agent.role, agent.provider, agent.modelId] = legacy;
  }
  if (subagentPhase.has(phase)) agent.phase = phase;
  agent.currentTool = activeSubagents.has(agent) && typeof details?.tool === 'string' ? details.tool : '';
  renderSubagentCard(agent);
}
function finishSubagentCard(agent, phase) {
  activeSubagents.delete(agent);
  if (agent.listItem?.contains(document.activeElement)) activityToggle.focus({ preventScroll: true });
  agent.listItem?.remove();
  agent.phase = phase;
  agent.currentTool = '';
  renderSubagentCard(agent);
  syncActivity();
}
function finishActiveSubagents(phase) {
  for (const agent of activeSubagents) finishSubagentCard(agent, phase);
}
setInterval(() => { for (const agent of activeSubagents) renderSubagentCard(agent); }, 1000);
function renderToolStatus(tool, fallbackText) {
  tool.item.dataset.phase = tool.phase;
  const elapsed = tool.phase === 'running'
    ? (tool.startedAt ? Date.now() - tool.startedAt : 0)
    : (tool.durationMs || 0);
  const label = tool.phase === 'interrupted' && fallbackText && !tool.progress?.label && !formatToolElapsed(elapsed)
    ? fallbackText
    : formatToolStatus(tool.phase, tool.progress, elapsed);
  if (tool.status.textContent !== label) tool.status.textContent = label;
  const pct = tool.phase === 'running' && typeof tool.progress?.percent === 'number' ? tool.progress.percent : undefined;
  if (pct !== undefined) {
    tool.item.dataset.determinate = 'true';
    tool.meter.hidden = false;
    tool.meter.style.setProperty('--tool-progress', `${pct}%`);
    tool.meter.setAttribute('aria-valuenow', String(pct));
  } else {
    delete tool.item.dataset.determinate;
    tool.meter.hidden = true;
  }
}
function compactToolStatusCaption(caption, progress) {
  if (progress?.kind === 'tests') return 'Führt Tests aus';
  const parts = typeof caption === 'string' ? caption.split(' · ').filter(Boolean) : [];
  return parts[0] || 'Führt ein Werkzeug aus';
}
function updateToolProgress(tool, content) {
  const parsed = extractToolProgress(tool.name, content);
  if (parsed) tool.progress = parsed;
  renderToolStatus(tool);
  if (busy && tool.phase === 'running' && tool.progress?.label) {
    setLiveActivity(`${compactToolStatusCaption(tool.caption, tool.progress)} · ${tool.progress.label}`, `tool:${tool.id}`);
  }
}
function showTool(id, name, args, live = busy) {
  if (tools.has(id)) return tools.get(id);
  if (name === 'desktop_subagent') {
    const agent = startSubagentCard(args, live);
    if (typeof id === 'string') agent.card.dataset.chatAnchor = `tool:${id}`;
    tools.set(id, agent);
    return agent;
  }
  const item = mk('details', 'tool-card');
  if (typeof id === 'string') item.dataset.chatAnchor = `tool:${id}`;
  const caption = toolCaption(name, args);
  const phase = live ? 'waiting' : 'recorded';
  item.dataset.phase = phase;
  const heading = mk('summary'), status = mk('span', 'tool-status', live ? 'Wartet' : 'Auftrag');
  const meter = mk('span', 'tool-meter');
  meter.hidden = true;
  meter.setAttribute('role', 'progressbar');
  meter.setAttribute('aria-valuemin', '0');
  meter.setAttribute('aria-valuemax', '100');
  meter.setAttribute('aria-label', 'Fortschritt');
  heading.append(mk('span', 'tool-caption', caption), status, meter);
  item.append(heading, mk('div', 'subagent-detail-label', `Werkzeug · ${name || 'Pi'}`));
  if (args !== undefined) item.append(mk('pre', '', JSON.stringify(args, null, 2)));
  const output = createToolOutput(item);
  add(item);
  const tool = { id, name, caption, item, status, meter, output, phase, startedAt: 0, durationMs: 0, progress: null };
  if (live) pendingTools.add(tool);
  tools.set(id, tool);
  return tool;
}
function showToolOutput(tool, content, format = textOf) {
  return tool.output.set(content, format);
}
function toolResult(id, name, content, failed, live = busy, details) {
  const tool = showTool(id, name, undefined, live);
  if (tool.subagent) {
    updateSubagentCard(tool, details, content);
    finishSubagentCard(tool, details?.phase === 'aborted' ? 'aborted' : failed || details?.failed ? 'failed' : 'done');
    const heading = `${tool.role} → ${tool.provider}/${tool.modelId}`;
    tool.result.hidden = !showToolOutput(tool, content, payload => {
      const raw = textOf(payload);
      return tool.modelId && raw.split(/\r?\n/, 1)[0] === heading ? raw.slice(heading.length).trimStart() : raw;
    });
    return;
  }
  pendingTools.delete(tool);
  tool.phase = failed ? 'failed' : 'done';
  tool.durationMs = tool.startedAt ? Date.now() - tool.startedAt : 0;
  const finalProgress = extractToolProgress(tool.name, content);
  const passed = live && !failed && finalProgress?.kind === 'tests' && finalProgress.passed > 0
    && !finalProgress.failed && (!finalProgress.total || finalProgress.current === finalProgress.total);
  if (passed && motionAllowed()) tool.item.classList.add('tests-passed');
  if (finalProgress) tool.progress = finalProgress;
  renderToolStatus(tool);
  showToolOutput(tool, content);
}
function addAnswer(view, live) {
  if (view.article.isConnected) return;
  add(view.article);
  if (live) logoMotion.play(view.heading.querySelector('.logo'), 'unfold');
}
function showMessage(message, live = busy) {
  if (!message) return;
  if (live) activeChatDigest = null;
  const { role, content } = message;
  if (role === 'assistant') {
    const view = takePartial();
    const text = textOf(content);
    const images = chatMedia.attachments(content);
    if (text || images) {
      const metadata = answerMetadata(message, { detailed: false });
      showAnswerModel(view, text.trim() || images ? metadata : {}, true);
      view.article.dataset.chatAnchor = messageAnchor(message, anchorOccurrences);
      if (view.markdown) {
        view.markdown.update(text, true);
        upgradeAnswerTerms(view.text);
      } else markdown(view.text, text, { codeBlocks: true, deferSyntax: !live });
      if (images) view.text.append(images);
      if (text) {
        finishAnswerHeader(view, message, text, metadata);
        bindAnswerChecklists(view.article, text);
      }
      addAnswer(view, live);
      if (live) animateAnswerCharts(view.text);
    } else {
      view.markdown?.dispose();
      view.article.remove();
    }
    if (message.errorMessage && message.stopReason !== 'aborted') notice(message.errorMessage, true);
    for (const block of content || []) if (block.type === 'toolCall') showTool(block.id, block.name, block.arguments, live);
    return text || images ? view : undefined;
  } else if (role === 'user' || (role === 'custom' && message.display)) {
    const view = card('user', role === 'user' ? 'DU' : 'EXTENSION');
    if (role === 'user') view.article.classList.add('own-message');
    view.article.dataset.chatAnchor = messageAnchor(message, anchorOccurrences);
    const images = chatMedia.attachments(content);
    chatMedia.userText(view.text, textOf(content) || (images ? '' : '[Anhang]'));
    if (images) view.text.append(images);
    add(view.article);
    if (live && role === 'user') uiMotion.reveal(view.article, '0 20px');
    return view;
  } else if (role === 'toolResult') {
    toolResult(message.toolCallId, message.toolName, content, message.isError, live, message.details);
  }
}
function cancelStreamFrame() {
  if (frame !== undefined) cancelAnimationFrame(frame);
  frame = undefined;
}
function takePartial() {
  cancelStreamFrame();
  const view = partial || card('assistant', 'PI');
  partial = undefined;
  return view;
}
function stream(update, message) {
  if (update?.type === 'thinking_start') {
    streamThinking.set(update.contentIndex ?? 0, '');
    setLiveActivity('Pi denkt nach …', 'thinking');
    return;
  }
  if (update?.type === 'thinking_delta' || update?.type === 'thinking_end') {
    const index = update.contentIndex ?? 0;
    const raw = update.type === 'thinking_end' && typeof update.content === 'string'
      ? update.content
      : (streamThinking.get(index) || '') + (update.delta || '');
    const bounded = raw.length > 16384 ? raw.slice(-16384) : raw;
    streamThinking.set(index, bounded);
    const activity = thinkingActivity(bounded);
    if (activity.label) setLiveActivity(activity.label, activity.thinking ? 'thinking' : '');
    return;
  }
  if (update?.type === 'toolcall_start') {
    setLiveActivity('Werkzeugaufruf wird vorbereitet …');
    return;
  }
  if (!['text_delta', 'text_end'].includes(update?.type)) return;
  if (busy) setLiveActivity('Pi antwortet …');
  if (!partial) {
    const view = card('assistant', 'PI');
    partial = { ...view, blocks: [], markdown: createMarkdownStream(view.text, {
      lex: text => md.lexer(text),
      renderToken: renderMarkdownToken,
      onFlush(complete) {
        if (!complete) return;
        const record = answerData.get(view.article);
        // Selection can defer the final DOM update beyond message_end.
        if (record?.source) {
          bindAnswerChecklists(view.article, record.source);
          animateAnswerCharts(view.text);
        }
      },
    }) };
  }
  const view = partial, index = update.contentIndex;
  const source = message || update.partial;
  if (source && !view.modelKey) showAnswerModel(view, answerMetadata(source, { detailed: false }));
  view.blocks[index] = update.type === 'text_end' ? update.content : (view.blocks[index] || '') + update.delta;
  if (frame !== undefined) return;
  frame = requestAnimationFrame(() => {
    frame = undefined;
    if (partial !== view) return;
    view.markdown.update(view.blocks.filter(Boolean).join('\n\n'));
    addAnswer(view, true);
  });
}
function selectQuestionOption(req, id) {
  req.selected = id;
  askPicker.set(req.options.map((label, index) => ({
    id: index,
    label: req.permissionFormatted ? formatPermissionOption(label) : label,
  })), id, { label: 'Keine Optionen verfügbar' });
  askPicker.disable(!req.options.length);
}
function confirmAction(title, message, confirmLabel, danger = false) {
  return new Promise(resolve => {
    questions.push({ method: 'confirm', title, message, confirmLabel, danger, cancelLabel: 'Abbrechen', deadline: Infinity, resolve });
    showQuestion();
  });
}
function finishQuestion(value, reply = true) {
  if (!activeQuestion) return;
  const req = activeQuestion;
  activeQuestion = undefined;
  clearTimeout(req.timer);
  askPicker.close();
  ask.close();
  if (req.resolve) req.resolve(value === true);
  else if (reply) api.reply(req.id, value).catch(error => notice(error.message, true));
  showQuestion();
}
function showQuestion() {
  if (activeQuestion) return;
  while (questions.length && questions[0].deadline <= Date.now()) questions.shift();
  const req = questions.shift();
  if (!req) return;
  activeQuestion = req;
  if (req.timeout) req.timer = setTimeout(() => finishQuestion(null, false), Math.max(0, req.deadline - Date.now()));
  const formatted = req.method === 'select' && !req.message ? formatPermissionRequest(req.title) : null;
  req.permissionFormatted = Boolean(formatted);
  $('ask-title').textContent = formatted?.title || req.title || 'Pi fragt nach';
  const message = formatted?.message || req.message || '';
  $('ask-message').textContent = message;
  $('ask-message').hidden = !message;
  ask.toggleAttribute('data-danger', req.danger === true);
  const body = $('ask-body'), actions = $('ask-actions');
  body.replaceChildren(); actions.replaceChildren();
  const button = (text, fn, style = 'secondary') => {
    const b = mk('button', style, text);
    b.type = 'button'; b.onclick = fn; actions.append(b);
    return b;
  };
  const cancel = button(req.cancelLabel || (req.method === 'confirm' ? 'Nein' : 'Abbrechen'), () => finishQuestion(req.method === 'confirm' ? false : null));
  let input;
  if (req.method === 'confirm') button(req.confirmLabel || 'Ja', () => finishQuestion(true), req.danger ? 'dialog-danger' : 'primary');
  else if (req.method === 'select') {
    req.options ??= [];
    body.append(askPickerRoot);
    selectQuestionOption(req, 0);
    button(req.confirmLabel || 'Bestätigen', () => finishQuestion(req.options[req.selected]), 'primary').disabled = !req.options.length;
  } else {
    input = mk(req.method === 'editor' ? 'textarea' : 'input');
    input.setAttribute('aria-label', req.title || 'Antwort');
    input.placeholder = req.placeholder || '';
    input.value = req.prefill || '';
    input.maxLength = 200000;
    body.append(input);
    button('Bestätigen', () => finishQuestion(input.value), 'primary');
    input.onkeydown = event => {
      if (event.key === 'Enter' && req.method !== 'editor') { event.preventDefault(); finishQuestion(input.value); }
    };
  }
  ask.showModal();
  if (req.method === 'select' && req.options.length) askPicker.open();
  else (input || cancel).focus();
}
function showChoice(event) {
  const view = card('choice', 'AUSWAHLFRAGE');
  const form = mk('form'), field = mk('fieldset'), items = mk('div', 'choice-options'), actions = mk('div', 'actions');
  field.append(mk('legend', '', event.title), items);
  const inputs = event.options.map((option, index) => {
    const label = mk('label'), input = mk('input');
    input.type = event.multiple ? 'checkbox' : 'radio';
    input.name = `choice-${event.id}`;
    input.value = String(index);
    label.append(input, mk('span', '', option));
    items.append(label);
    return input;
  });
  const ownLabel = mk('label'), ownChoice = mk('input'), ownText = mk('textarea', 'choice-custom');
  ownChoice.type = event.multiple ? 'checkbox' : 'radio';
  ownChoice.name = `choice-${event.id}`;
  ownLabel.append(ownChoice, mk('span', '', 'Eigene Antwort'));
  ownText.setAttribute('aria-label', 'Eigene Antwort formulieren');
  ownText.placeholder = 'Schreib deine eigene Antwort …';
  ownText.maxLength = 4000;
  ownText.rows = 2;
  items.append(ownLabel, ownText);
  const confirm = mk('button', 'primary', 'Antwort senden'), cancel = mk('button', 'secondary', 'Überspringen');
  confirm.disabled = true;
  cancel.type = 'button';
  actions.append(cancel, confirm);
  field.append(actions);
  form.append(field);
  view.text.append(form);
  add(view.article);
  let timer;
  const finish = (answer, status, reply = false) => {
    if (!choices.delete(event.id)) return;
    clearTimeout(timer);
    form.replaceChildren(mk('p', 'choice-result', event.title), mk('p', 'choice-answer', status));
    if (!choices.size && busy && ready) showStatus('Pi arbeitet …');
    if (reply) api.reply(event.id, answer).catch(error => notice(error.message, true));
  };
  choices.set(event.id, () => finish(null, 'Abgebrochen'));
  showStatus('Pi wartet auf deine Auswahl …');
  if (event.timeout) timer = setTimeout(() => finish(null, 'Zeit abgelaufen'), event.timeout);
  const selected = () => ({
    indexes: inputs.filter(input => input.checked).map(input => Number(input.value)),
    custom: ownChoice.checked ? ownText.value.trim() : '',
  });
  const updateConfirm = () => {
    const { indexes, custom } = selected();
    confirm.disabled = !indexes.length && !custom;
  };
  form.onchange = updateConfirm;
  ownText.oninput = () => {
    if (ownText.value.trim()) ownChoice.checked = true;
    updateConfirm();
  };
  form.onsubmit = submit => {
    submit.preventDefault();
    const answer = selected();
    if (!answer.indexes.length && !answer.custom) return;
    const lines = answer.indexes.map(index => `✓ ${event.options[index]}`);
    if (answer.custom) lines.push(`Eigene Antwort: ${answer.custom}`);
    finish(answer, lines.join('\n'), true);
  };
  cancel.onclick = () => finish(null, 'Übersprungen', true);
}
function clearQuestionCards() {
  for (const dismiss of choices.values()) dismiss();
  for (const item of questions) item.resolve?.(false);
  questions.length = 0;
  finishQuestion(null, false);
}
ask.addEventListener('cancel', event => { event.preventDefault(); finishQuestion(null); });
$('open').onclick = () => runChange(() => api.choose(), true);
$('new').onclick = () => runChange(() => api.new(), true);
$('temporary-open').onclick = () => runChange(() => api.temporary(), true);
async function stopRequest(mode) {
  if (!busy || stopping) return;
  setFooterPanel(undefined, draft.disabled ? scroll : draft);
  stopping = true;
  sync();
  try { await api.abort(mode); } catch (error) { notice(error.message, true); }
  finally { stopping = false; sync(); }
}
stopButton.onclick = () => {
  if ($('pending-list').childElementCount) {
    hideCommands();
    setFooterPanel(stopChoice.hidden ? stopChoice : undefined, stopChoice.hidden ? $('stop-current') : stopButton);
  } else void stopRequest('current');
};
$('stop-current').onclick = () => stopRequest('current');
$('stop-all').onclick = () => stopRequest('all');
$('stop-cancel').onclick = () => setFooterPanel(undefined, stopButton);
function contextDirty() { return !contextReadOnly && contextFile && (contextFile.isNew || contextFile.isNewGlobal || contextText.value !== contextFile.original); }
function contextTemplateDirty() { return contextTemplateFile && $('context-template-text').value !== contextTemplateOriginal; }
const contextScopes = {
  project: ['Projekt', 'Anweisungen im Projektordner'],
  parent: ['Übergeordnet', 'Anweisungen aus einem übergeordneten Ordner'],
  global: ['Global', 'Globale Anweisungen · Änderungen können alle Projekte betreffen'],
  external: ['Außerhalb', 'Anweisungsdatei mit Ziel außerhalb des Projekts'],
};
function showContextLocation(file) {
  const scope = $('context-scope');
  scope.hidden = !file;
  scope.dataset.scope = file?.scope || '';
  scope.textContent = file ? contextScopes[file.scope][1] : '';
  $('context-path').textContent = file ? (file.target && file.name !== file.target ? `${file.name} → ${file.target}` : file.name ?? '') : '';
}
function renderContextSelect(selected = '') {
  const placeholder = mk('option', '', contextEntries.length ? 'Datei auswählen …' : 'Keine AGENTS.md geladen');
  placeholder.value = '';
  contextSelect.replaceChildren(placeholder);
  for (const entry of contextEntries) {
    const label = `${contextScopes[entry.scope][0]} · ${entry.scope === 'project' ? nameOf(entry.name) : entry.name}`;
    const option = mk('option', '', label);
    option.value = entry.id;
    contextSelect.append(option);
  }
  if (contextFile?.isNew) {
    const option = mk('option', '', 'Projekt · AGENTS.md (neu)');
    option.value = contextFile.id;
    contextSelect.append(option);
  }
  contextSelect.value = selected;
}
const contextHighlight = $('context-highlight'), contextPreview = $('context-preview');
const contextEditMode = $('context-edit-mode'), contextPreviewMode = $('context-preview-mode');
let highlightedContext, previewedContext, showContextPreview = false;
function syncContextMode() {
  contextEditMode.setAttribute('aria-pressed', String(!showContextPreview));
  contextPreviewMode.setAttribute('aria-pressed', String(showContextPreview));
  contextPreviewMode.disabled = contextLoading || !contextFile;
  contextText.hidden = contextHighlight.hidden = $('context-hint').hidden = showContextPreview;
  contextPreview.hidden = !showContextPreview;
  if (!showContextPreview) {
    scrollContextHighlight();
    return;
  }
  const value = contextText.value;
  if (previewedContext === value) return;
  previewedContext = value;
  if (value.trim()) markdown(contextPreview, value);
  else contextPreview.replaceChildren(mk('p', 'usage-note', 'Noch kein Markdown-Text vorhanden.'));
  contextPreview.scrollTop = 0;
}
contextEditMode.onclick = () => { showContextPreview = false; syncContextMode(); };
contextPreviewMode.onclick = () => { showContextPreview = true; syncContextMode(); };
contextPreview.onclick = event => openMarkdownLink(event, editorStatus);
function scrollContextHighlight() {
  contextHighlight.scrollTop = contextText.scrollTop;
}
function refreshContextHighlight() {
  const value = contextText.value;
  if (value === highlightedContext) return;
  highlightedContext = value;
  // Keep the plain editor responsive for unusually large files.
  const enabled = value.length <= 100_000;
  contextText.parentElement.classList.toggle('highlight-active', enabled);
  contextHighlight.replaceChildren();
  if (!enabled) return;
  const fragment = document.createDocumentFragment();
  for (const [text, kind] of markdownTokens(value)) {
    if (!text) continue;
    fragment.append(kind ? mk('span', `context-markdown-${kind}`, text) : text);
  }
  if (value.endsWith('\n')) fragment.append('\u200b');
  contextHighlight.append(fragment);
  scrollContextHighlight();
}
function syncEditor() {
  refreshContextHighlight();
  syncContextMode();
  contextSelect.disabled = contextLoading || !contextEntries.length;
  contextText.disabled = contextLoading || !contextFile || contextReadOnly;
  $('context-close').disabled = contextLoading;
  $('context-create').hidden = contextArea !== 'project' || contextReadOnly || !contextDraft || contextFile?.isNew === true;
  $('context-create').disabled = contextLoading;
  $('context-global-create').hidden = contextArea !== 'global' || contextEntries.some(entry => entry.scope === 'global') || contextFile?.isNewGlobal === true;
  $('context-global-create').disabled = contextLoading;
  $('context-save').disabled = contextArea === 'templates'
    ? contextLoading || Boolean(contextTemplateSaveTask) || !contextTemplateDirty() || !contextTemplateFile
    : contextLoading || !['global', 'project'].includes(contextArea) || !contextDirty();
  $('context-save').textContent = contextFile?.isNewGlobal ? 'Globale Datei anlegen' : contextFile?.isNew ? 'Datei anlegen' : 'Speichern';
  $('context-template-text').disabled = contextLoading || !contextTemplateFile;
  $('context-template-select').disabled = contextLoading || !contextTemplates.length;
}
function editorStatus(text) { $('context-status').textContent = text; }
async function openContextFile(id, readOnly = false) {
  const entry = contextEntries.find(file => file.id === id);
  contextFile = undefined;
  contextReadOnly = readOnly;
  contextText.value = '';
  showContextLocation(entry);
  if (!entry) return;
  const file = await api['context-read'](id);
  contextText.value = file.content;
  contextFile = { id, revision: file.revision, original: contextText.value };
}
function showContextAreas() {
  document.querySelectorAll('[data-context-area]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.contextArea === contextArea)));
  $('context-file-area').hidden = !(contextArea === 'global' || contextArea === 'project' || contextArea === 'loaded' && contextReadOnly);
  $('context-template-area').hidden = contextArea !== 'templates';
  $('context-loaded-area').hidden = contextArea !== 'loaded' || contextReadOnly;
}
function renderLoadedFiles() {
  const list = $('context-loaded-list');
  list.replaceChildren(...contextEntries.map(entry => {
    const item = mk('li');
    const label = mk('span', '', contextScopes[entry.scope][0]);
    const pathNode = mk('span', 'context-loaded-path', entry.target && entry.name !== entry.target ? `${entry.name} → ${entry.target}` : entry.name);
    const view = mk('button', 'secondary', 'Anzeigen');
    view.type = 'button';
    view.onclick = async () => {
      if (!await confirmDiscardContext()) return;
      contextLoading = true; syncEditor();
      try { await openContextFile(entry.id, true); editorStatus('Nur Anzeige. Ändern kannst du diese Datei über ihren Bereich oben.'); }
      catch (error) { editorStatus(error.message); }
      finally { contextLoading = false; showContextAreas(); syncEditor(); }
    };
    item.append(label, pathNode, view);
    return item;
  }));
  if (!contextEntries.length) list.append(mk('li', 'usage-note', 'Pi hat für diesen Chat keine Anweisungsdateien geladen.'));
}
function renderContextTemplates(selectedId) {
  const select = $('context-template-select');
  select.replaceChildren(...contextTemplates.map(template => new Option(`${template.name} · ${template.provider}/${template.modelId}`, template.id)));
  const template = contextTemplates.find(item => item.id === selectedId) || contextTemplates[0];
  contextTemplateFile = template;
  $('context-template-text').value = template?.instructions ?? '';
  contextTemplateOriginal = $('context-template-text').value;
  if (template) select.value = template.id;
  $('context-template-meta').textContent = template ? `${template.provider}/${template.modelId} · Denken: ${thinkingLabels[template.thinkingLevel] || template.thinkingLevel}` : 'Noch keine Agentenvorlagen. Lege zuerst unter Einstellungen → Agentenvorlagen eine Vorlage an.';
}
async function confirmDiscardAll() {
  if (contextDirty() && !await confirmAction('Änderungen verwerfen?', 'Die ungespeicherten Änderungen an AGENTS.md gehen verloren.', 'Verwerfen', true)) return false;
  if (contextTemplateDirty() && !await confirmAction('Änderungen verwerfen?', 'Die ungespeicherten Änderungen an der Vorlagenanweisung gehen verloren.', 'Verwerfen', true)) return false;
  return true;
}
async function switchContextArea(area) {
  if (area === contextArea || contextLoading) return;
  if (!await confirmDiscardAll()) return;
  contextFile = undefined;
  contextText.value = '';
  showContextLocation();
  renderContextTemplates(contextTemplateFile?.id);
  contextArea = area;
  contextReadOnly = false;
  showContextAreas();
  editorStatus('');
  if (area === 'loaded') renderLoadedFiles();
  if (area === 'global' || area === 'project') {
    const entry = contextEntries.find(file => file.scope === area);
    contextLoading = true; syncEditor();
    try {
      if (entry) { renderContextSelect(entry.id); await openContextFile(entry.id); }
      else {
        contextFile = undefined; contextText.value = ''; showContextLocation();
        editorStatus(area === 'global' ? 'Noch keine globale AGENTS.md. Du kannst eine anlegen.' : general ? 'Dieser Bereich hat keinen Projektordner.' : contextDraft ? 'Noch keine AGENTS.md in diesem Projekt. Du kannst eine anlegen.' : 'Pi hat für dieses Projekt keine AGENTS.md geladen.');
      }
    } catch (error) { editorStatus(error.message); }
    finally { contextLoading = false; syncEditor(); }
  }
  syncEditor();
}
document.querySelectorAll('[data-context-area]').forEach(button => button.onclick = () => void switchContextArea(button.dataset.contextArea));
$('context-template-select').onchange = async event => {
  if (contextTemplateDirty() && !await confirmAction('Änderungen verwerfen?', 'Die ungespeicherten Änderungen an der Vorlagenanweisung gehen verloren.', 'Verwerfen', true)) {
    event.target.value = contextTemplateFile?.id ?? '';
    return;
  }
  renderContextTemplates(event.target.value);
  editorStatus('');
  syncEditor();
};
$('context-template-text').oninput = syncEditor;
async function openInstructions(area = general ? 'global' : 'project') {
  showContextPreview = false;
  previewedContext = undefined;
  contextFile = undefined;
  contextReadOnly = false;
  contextDraft = null;
  contextEntries = [];
  contextTemplates = [];
  contextTemplateFile = undefined;
  contextTemplateOriginal = '';
  contextArea = area;
  contextSelect.replaceChildren();
  contextText.value = '';
  $('context-template-text').value = '';
  showContextLocation();
  showContextAreas();
  contextLoading = true;
  syncEditor();
  editorStatus('Anweisungen werden geladen …');
  if (!contextDialog.open) contextDialog.showModal();
  const [listed, templates] = await Promise.allSettled([api['context-list'](), api['agent-templates-list']()]);
  if (listed.status === 'fulfilled') {
    contextEntries = listed.value.files;
    contextDraft = listed.value.draft;
  }
  if (templates.status === 'fulfilled') contextTemplates = templates.value;
  renderContextTemplates();
  try {
    if (listed.status === 'rejected') throw listed.reason;
    if (area === 'loaded') renderLoadedFiles();
    else if (area === 'templates') editorStatus(contextTemplates.length ? '' : 'Noch keine Agentenvorlagen vorhanden.');
    else {
      const entry = contextEntries.find(file => file.scope === area);
      renderContextSelect(entry?.id);
      if (entry) await openContextFile(entry.id);
      editorStatus(area === 'global' ? (entry ? '' : 'Noch keine globale AGENTS.md. Du kannst eine anlegen.')
        : entry ? '' : general ? 'Dieser Bereich hat keinen Projektordner.'
          : contextDraft ? 'Noch keine AGENTS.md in diesem Projekt. Du kannst eine anlegen.' : 'Pi hat für dieses Projekt keine AGENTS.md geladen.');
    }
  } catch (error) { editorStatus(error.message); }
  finally { contextLoading = false; showContextAreas(); syncEditor(); }
}
$('context-open').onclick = () => void openInstructions();
$('context-global-create').onclick = async () => {
  if (contextLoading || !await confirmDiscardContext()) return;
  contextFile = { id: 'new-global', isNewGlobal: true };
  contextReadOnly = false;
  contextText.value = contextTemplate;
  showContextLocation({ scope: 'global' });
  editorStatus('Die Datei wird erst mit „Globale Datei anlegen“ gespeichert.');
  showContextPreview = false;
  syncEditor();
  contextText.focus();
};
function confirmDiscardContext() {
  return !contextDirty() || confirmAction('Änderungen verwerfen?', 'Die ungespeicherten Änderungen an AGENTS.md gehen verloren.', 'Verwerfen', true);
}
$('context-create').onclick = async () => {
  if (!contextDraft || contextLoading || !await confirmDiscardContext()) return;
  contextFile = { id: contextDraft.id, isNew: true };
  contextText.value = contextTemplate;
  showContextLocation({ name: contextDraft.name, scope: 'project' });
  renderContextSelect(contextFile.id);
  editorStatus(contextDraft.fallback ? `Beim Anlegen ersetzt AGENTS.md für Pi die ${contextDraft.fallback} im Projektordner.` : 'Die Datei wird erst mit „Datei anlegen“ gespeichert.');
  showContextPreview = false;
  syncEditor();
  contextText.focus();
};
contextSelect.onchange = async () => {
  if (!await confirmDiscardAll()) {
    if (contextFile) contextSelect.value = contextFile.id;
    return;
  }
  const entry = contextEntries.find(file => file.id === contextSelect.value);
  contextArea = entry?.scope === 'global' ? 'global' : entry?.scope === 'project' ? 'project' : 'loaded';
  contextLoading = true;
  syncEditor();
  editorStatus('');
  try {
    const id = contextSelect.value;
    const opening = openContextFile(id, entry?.scope === 'parent' || entry?.scope === 'external');
    renderContextSelect(id);
    await opening;
  } catch (error) { editorStatus(error.message); }
  finally { contextLoading = false; showContextAreas(); syncEditor(); }
};
contextText.oninput = syncEditor;
contextText.onscroll = scrollContextHighlight;
contextText.onkeydown = event => {
  if (event.key !== 'Enter' || event.isComposing || event.shiftKey || event.ctrlKey || event.altKey || event.metaKey) return;
  const edit = markdownEnter(contextText.value, contextText.selectionStart, contextText.selectionEnd);
  if (edit.text === '\n') return;
  event.preventDefault();
  contextText.setSelectionRange(edit.start, edit.end);
  // Chromium's insertText keeps the change in the textarea's native undo history.
  if (edit.text ? !document.execCommand('insertText', false, edit.text) : !document.execCommand('delete')) {
    contextText.setRangeText(edit.text, edit.start, edit.end, 'end');
    syncEditor();
  }
};
async function closeContext() {
  if (!contextLoading && await confirmDiscardAll()) contextDialog.close();
}
$('context-close').onclick = closeContext;
contextDialog.oncancel = event => { event.preventDefault(); closeContext(); };
let contextSaveTask, contextExitPending = false, contextExitAllowed = false;
async function writeEditorContext() {
  contextLoading = true;
  syncEditor();
  editorStatus('Datei wird gespeichert …');
  try {
    const result = contextFile.isNewGlobal
      ? await api['context-global-create'](contextText.value)
      : contextFile.isNew
        ? await api['context-create'](contextFile.id, contextText.value)
        : await api['context-save'](contextFile.id, contextFile.revision, contextText.value);
    if (result.cancelled) { editorStatus('Speichern abgebrochen.'); return false; }
    if (result.file) {
      contextEntries.push(result.file);
      contextDraft = null;
      contextFile.id = result.file.id;
      contextFile.isNew = false;
      contextFile.isNewGlobal = false;
      renderContextSelect(result.file.id);
      showContextLocation(result.file);
    }
    if (result.state) {
      ({ models, commands, model: currentModel, thinking: activeThinking } = result.state);
      renderModels();
    }
    contextFile.original = contextText.value;
    contextFile.revision = result.revision;
    editorStatus(result.warning || (result.file ? 'AGENTS.md wurde angelegt.' : 'Gespeichert.'));
    if (result.file?.scope === 'global') renderLoadedFiles();
    return true;
  } catch (error) { editorStatus(error.message); return false; }
  finally { contextLoading = false; syncEditor(); sync(); }
}
function saveEditorContext() {
  if (contextSaveTask) return contextSaveTask;
  if (!['global', 'project'].includes(contextArea) || !contextDirty() || contextLoading) return false;
  contextSaveTask = writeEditorContext().finally(() => { contextSaveTask = undefined; });
  return contextSaveTask;
}
async function writeTemplateContext() {
  contextLoading = true;
  syncEditor();
  editorStatus('Vorlagenanweisung wird gespeichert …');
  try {
    const { id, instructionsRevision } = contextTemplateFile;
    const result = await api['agent-template-instructions'](id, instructionsRevision, $('context-template-text').value);
    contextTemplates = result.templates;
    contextTemplateFile = contextTemplates.find(template => template.id === result.id);
    contextTemplateOriginal = $('context-template-text').value;
    void refreshTemplateChoices();
    editorStatus('Vorlagenanweisung gespeichert.');
    return true;
  } catch (error) { editorStatus(error.message); return false; }
  finally { contextLoading = false; syncEditor(); sync(); }
}
function saveContextTemplate() {
  if (contextTemplateSaveTask) return contextTemplateSaveTask;
  if (contextArea !== 'templates' || !contextTemplateDirty() || contextLoading || !contextTemplateFile) return false;
  contextTemplateSaveTask = writeTemplateContext().finally(() => { contextTemplateSaveTask = undefined; });
  return contextTemplateSaveTask;
}
$('context-save').onclick = () => contextArea === 'templates' ? void saveContextTemplate() : void saveEditorContext();
function askContextExit(title = 'Ungespeicherte Anweisungen') {
  const dialog = $('context-exit');
  if (title) $('context-exit-title').textContent = title;
  return new Promise(resolve => {
    const finish = choice => {
      dialog.onsubmit = dialog.oncancel = null;
      dialog.close();
      resolve(choice);
    };
    dialog.onsubmit = event => { event.preventDefault(); finish(event.submitter?.value); };
    dialog.oncancel = event => { event.preventDefault(); finish('cancel'); };
    dialog.showModal();
  });
}
async function finishContextExit() {
  try {
    // If a write is already running, do not discard or resubmit it.
    if (contextSaveTask && !await contextSaveTask) return;
    if (contextTemplateSaveTask && !await contextTemplateSaveTask) return;
    if (contextDialog.open && (contextDirty() || contextTemplateDirty())) {
      const choice = await askContextExit(contextTemplateDirty() && !contextDirty() ? 'Ungespeicherte Vorlagenanweisung' : undefined);
      if (choice === 'save') {
        if (!await (contextArea === 'templates' ? saveContextTemplate() : saveEditorContext())) return;
      } else if (choice !== 'discard') return;
    }
    const writing = templateView.pending();
    if (writing && !await writing) return;
    if (templateView.isDirty()) {
      const choice = await askContextExit('Ungespeicherte Agentenvorlage');
      if (choice === 'save') {
        if (!await templateView.saveDraft()) return;
      } else if (choice !== 'discard') return;
    }
    contextExitAllowed = true;
    await api['close-window']();
  } catch (error) {
    contextExitAllowed = false;
    editorStatus(error.message);
  } finally { contextExitPending = false; }
}
window.addEventListener('beforeunload', event => {
  const needsDecision = contextSaveTask || contextTemplateSaveTask || contextDialog.open && (contextDirty() || contextTemplateDirty()) || templateView.pending() || templateView.isDirty();
  if (contextExitAllowed || !needsDecision) return;
  event.preventDefault();
  event.returnValue = false;
  if (!contextExitPending) {
    contextExitPending = true;
    setTimeout(finishContextExit, 0);
  }
});
const usageDialog = $('usage-dialog');
const usageNumber = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 2 });
const usageCost = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'USD', maximumFractionDigits: 6 });
const formatCount = value => Number.isFinite(value) ? usageNumber.format(value) : '–';
let usageRead = 0;
const quotaReports = new Map(), usageClocks = [];
function recordQuota(provider, report) {
  if (!provider || !report || quotaReports.get(provider)?.timestamp > report.timestamp) return;
  quotaReports.set(provider, report);
  renderQuota();
}
function renderQuota(now = Date.now()) {
  const chip = $('quota-used');
  const report = quotaReports.get(currentModel?.provider);
  const windows = report?.windows || [];
  const labels = usageTiming.quotaWindowLabels(windows);
  const items = windows.map((period, index) => {
    const deadline = usageTiming.quotaDeadline(period, period.observedAt ?? report.timestamp);
    const expired = Number.isFinite(deadline) && deadline <= now;
    const used = !expired && Number.isFinite(period.used) ? period.used : null;
    return { ...labels[index], value: `${formatCount(used)} %`, used, expired, deadline };
  });
  const text = items.map(item => `${item.short}: ${item.value}`).join(' · ') || '– %';
  const detail = items.map(item => {
    const reset = Number.isFinite(item.deadline) ? ` · Reset: ${new Date(item.deadline).toLocaleString('de-DE')}` : '';
    return `${item.full}: ${item.expired ? usageTiming.stale : `${item.value} genutzt${reset}`}`;
  }).join(' · ') || 'Kein Kontingent gemeldet';
  if (chip.dataset.summary !== text) {
    chip.dataset.summary = text;
    chip.replaceChildren(...(items.length ? items.map(item => {
      const period = mk('span', '', `${item.short}: ${item.value}`);
      period.toggleAttribute('data-unavailable', item.used === null);
      if (item.used !== null) period.style.setProperty('--quota-used', `${Math.min(100, Math.max(0, item.used))}%`);
      return period;
    }) : [text]));
  }
  if (chip.title !== detail) {
    chip.title = detail;
    chip.setAttribute('aria-label', detail);
  }
  chip.toggleAttribute('data-unavailable', !items.some(item => item.used !== null));
}
function usageRow(list, label, value) {
  const detail = mk('dd');
  detail.append(value);
  list.append(mk('dt', '', label), detail);
}
function timedUsage(list, label, value, deadline) {
  if (!Number.isFinite(deadline)) return usageRow(list, label, value);
  const text = mk('span'), clock = mk('span', 'usage-countdown');
  const exact = mk('time', 'usage-reset', `Gemeldeter Reset: ${new Date(deadline).toLocaleString('de-DE')}`);
  exact.dateTime = new Date(deadline).toISOString();
  const content = mk('span');
  content.append(text, clock, exact);
  usageRow(list, label, content);
  usageClocks.push(now => {
    const prefix = `${now >= deadline ? 'Zuletzt: ' : ''}${value}`;
    const suffix = ` · ${usageTiming.countdown(deadline, now)}`;
    if (text.textContent !== prefix) text.textContent = prefix;
    if (clock.textContent !== suffix) clock.textContent = suffix;
  });
}
function updateUsageClocks() {
  const now = Date.now();
  if (quotaReports.size) renderQuota(now);
  if (usageDialog.open) for (const update of usageClocks) update(now);
}
setInterval(updateUsageClocks, 1000);
document.addEventListener('visibilitychange', updateUsageClocks);
function clearUsageDetails() {
  for (const id of ['usage-model', 'usage-chat', 'usage-limits']) $(id).replaceChildren();
  usageClocks.length = 0;
}
function showModelUsage(model) {
  const list = $('usage-model'), unknown = 'Nicht verfügbar';
  if (!model) { usageRow(list, 'Modell', 'Kein aktives Modell'); return; }
  const tokenLimit = value => Number.isSafeInteger(value) && value > 0 ? `${formatCount(value)} Tokens` : unknown;
  usageRow(list, 'Anbieter', model.provider);
  usageRow(list, 'Modell-ID', model.id);
  usageRow(list, 'Kontextfenster', tokenLimit(model.contextWindow));
  usageRow(list, 'Ausgabelimit pro Antwort', tokenLimit(model.maxOutput));
  usageRow(list, 'Bilder als Eingabe', model.supportsImages === true ? 'Ja' : model.supportsImages === false ? 'Nein' : unknown);
  const level = id => thinkingLabels[id] ?? id;
  usageRow(list, 'Aktive Denkstufe', level(model.thinking?.level) || unknown);
  usageRow(list, 'Verfügbare Denkstufen', model.thinking?.levels?.map(level).join(', ') || unknown);
  usageRow(list, 'Abrechnung (Abo/API)', 'Nicht von Pi gemeldet');
  const prices = Object.entries({ input: 'Eingabe', output: 'Ausgabe', cacheRead: 'Cache lesen', cacheWrite: 'Cache schreiben' })
    .filter(([id]) => Number.isFinite(model.prices?.[id]) && model.prices[id] > 0)
    .map(([id, label]) => `${label}: ${usageCost.format(model.prices[id])}`);
  usageRow(list, 'Katalogpreise in USD je 1 Mio. Tokens', prices.length
    ? `${prices.join(' · ')}${model.tieredPrices ? ' (Basisraten vor Preisstaffeln)' : ''}` : unknown);
}
function showUsage(info) {
  clearUsageDetails();
  const chatStats = $('usage-chat'), limitStats = $('usage-limits'), status = $('usage-status');
  if (!info) { status.textContent = 'Noch keine Nutzungsdaten verfügbar.'; return; }
  status.textContent = info.model?.name || 'Kein aktives Modell';
  status.title = status.textContent;
  showModelUsage(info.model);
  const stats = info.statistics;
  if (stats?.context) {
    const { tokens, contextWindow, percent } = stats.context;
    usageRow(chatStats, 'Kontextverbrauch (geschätzt)', Number.isFinite(tokens)
      ? `${formatCount(tokens)} / ${formatCount(contextWindow)} Tokens (${formatCount(percent)} %)`
      : `Noch kein Wert / ${formatCount(contextWindow)} Tokens`);
  }
  usageRow(chatStats, 'Tokens in diesem Chat', formatCount(stats?.tokens?.total));
  if (Number.isFinite(stats?.tokens?.input)) usageRow(chatStats, 'Davon Eingabe', formatCount(stats.tokens.input));
  if (Number.isFinite(stats?.tokens?.output)) usageRow(chatStats, 'Davon Ausgabe', formatCount(stats.tokens.output));
  usageRow(chatStats, 'Geschätzter Verbrauchswert', Number.isFinite(stats?.cost) && stats.cost > 0
    ? `${usageCost.format(stats.cost)} (kein Rechnungsbetrag)` : 'Nicht verfügbar');
  const report = info.limits;
  if (report) {
    limitStats.append(mk('p', 'usage-note', `Zuletzt vom Anbieter gemeldet: ${new Date(report.timestamp).toLocaleTimeString('de-DE')}.`));
    const summary = mk('dl');
    const windows = report.windows || [], labels = usageTiming.quotaWindowLabels(windows);
    for (const [index, window] of windows.entries()) {
      const deadline = usageTiming.quotaDeadline(window, window.observedAt ?? report.timestamp);
      const remaining = Math.max(0, 100 - window.used);
      const value = `${formatCount(window.used)} % genutzt · ${formatCount(remaining)} % übrig`;
      timedUsage(summary, labels[index].full, Number.isFinite(deadline) ? value : `${value} · Resetzeit nicht gemeldet`, deadline);
    }
    for (const item of report.counters || []) {
      const value = Number.isFinite(item.remaining) ? `${formatCount(item.remaining)}${Number.isFinite(item.limit) ? ` / ${formatCount(item.limit)}` : ''} übrig` : `Limit: ${formatCount(item.limit)}`;
      timedUsage(summary, item.label, value, usageTiming.counterDeadline(item.reset, item.observedAt ?? report.timestamp));
    }
    if (summary.childElementCount) limitStats.append(summary);
    if (report.limited) limitStats.append(mk('p', 'usage-note', `Der Anbieter meldete HTTP 429.${Number.isFinite(report.retryAfter) ? ` Wartezeit: ${formatCount(report.retryAfter)} s.` : ''}`));
  }
  if (!report?.windows?.length) limitStats.append(mk('p', 'usage-note', 'Noch kein zeitbezogenes Kontingent für diesen Anbieter gemeldet. Chat-Tokens und Anbieterlimits sind getrennte Angaben.'));
  updateUsageClocks();
}
async function refreshUsage() {
  if (!usageDialog.open) return;
  const read = ++usageRead;
  try {
    const info = await api.usage();
    if (usageDialog.open && read === usageRead) {
      recordQuota(info?.model?.provider, info?.limits);
      showUsage(info);
    }
  } catch {
    if (usageDialog.open && read === usageRead) $('usage-status').textContent = 'Die Nutzungsdaten konnten nicht geladen werden.';
  }
}
$('usage-open').onclick = () => {
  clearUsageDetails();
  $('usage-status').removeAttribute('title');
  $('usage-status').textContent = 'Modell und Nutzung werden geladen …';
  usageDialog.showModal();
  void refreshUsage();
};
$('usage-close').onclick = () => usageDialog.close();
const providerPanel = settingsPanels.providers, visibilitySearch = $('models-search');
const visibleModelsOnly = $('models-active-only');
const templateView = createAgentTemplatesPanel({ api, confirmAction, thinkingLabels, onChange: setTemplateChoices });
const subagentSettings = createSubagentSettings({
  api, mk, modelKey, getModels: () => models, openSettings, settingsPanelActive, settingsSwitchBlocked,
});
const performanceSettings = createPerformanceSettings({ api, mk });
const extensionSettings = createExtensionSettings({ api, mk, apply, reserve() {
  if (locked || historyLoad || busy || sending || stopping) return null;
  locked = true;
  sync();
  return () => { locked = false; sync(); };
} });
function settingsWorkPending() {
  return subagentSettings.isSaving() || performanceSettings.isSaving() || extensionSettings.isSaving()
    || templateView.pending() || runtimeUpdateView.isInstalling();
}
function settingsSwitchBlocked(panel) {
  return settingsWorkPending()
    || (activeSettingsPanel === 'providers' && providerBusy && panel !== 'providers');
}
function selectSettingsPanel(panel, { focus = false } = {}) {
  if (!settingsPanels[panel]) return false;
  if (panel === activeSettingsPanel) {
    if (settingsSectionSelect) settingsSectionSelect.value = panel;
    return true;
  }
  if (settingsSwitchBlocked(panel)) return false;
  if (panel === 'providers') panelBeforeProvider = activeSettingsPanel;
  if (activeSettingsPanel === 'providers' && !providerBusy) { providerPicker.close(); clearAuthPanel(); }
  if (activeSettingsPanel === 'templates') templateView.closePicker();
  if (activeSettingsPanel === 'subagents') subagentSettings.closePicker(false);
  const panels = Object.keys(settingsPanels);
  const forward = panels.indexOf(panel) > panels.indexOf(activeSettingsPanel);
  activeSettingsPanel = panel;
  for (const [name, node] of Object.entries(settingsPanels)) node.hidden = name !== panel;
  if (settingsDialog.open) uiMotion.reveal(settingsPanels[panel], forward ? '14px 0' : '-14px 0');
  for (const button of settingsDialog.querySelectorAll('.settings-nav-button')) {
    if (button.dataset.settingsPanel === panel) {
      button.setAttribute('aria-current', 'true');
      if (button.offsetParent) button.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    } else button.removeAttribute('aria-current');
  }
  if (settingsSectionSelect) settingsSectionSelect.value = panel;
  if (panel === 'templates') templateView.open();
  if (panel === 'favorites') void refreshFavorites();
  if (panel === 'local') void localModels.refresh();
  if (panel === 'performance') void performanceSettings.refresh();
  if (panel === 'extensions') void extensionSettings.refresh();
  if (focus) settingsPanels[panel].focus({ preventScroll: true });
  return true;
}
if (settingsSectionSelect) {
  settingsSectionSelect.onchange = () => {
    const target = settingsSectionSelect.value;
    if (settingsSwitchBlocked(target)) {
      settingsSectionSelect.value = activeSettingsPanel;
      return;
    }
    const button = settingsDialog.querySelector(`.settings-nav-button[data-settings-panel="${target}"]`);
    if (button) button.click();
    else selectSettingsPanel(target, { focus: true });
    settingsSectionSelect.value = activeSettingsPanel;
  };
}
function openSettings(panel = activeSettingsPanel) {
  if (!settingsDialog.open) settingsDialog.showModal();
  if (panel === 'templates' && panel === activeSettingsPanel) templateView.open();
  if (panel === 'local' && panel === activeSettingsPanel) void localModels.refresh();
  if (panel === 'performance' && panel === activeSettingsPanel) void performanceSettings.refresh();
  if (panel === 'extensions' && panel === activeSettingsPanel && !extensionSettings.isSaving()) void extensionSettings.refresh();
  selectSettingsPanel(panel, { focus: true });
}
let pendingVisibleModels;
function updateModelVisibilityStatus() {
  const count = models.filter(model => pendingVisibleModels.has(modelKey(model))).length;
  $('models-save').disabled = count === 0;
  $('models-all').disabled = $('models-none').disabled = visibilitySearch.disabled = visibleModelsOnly.disabled = !models.length;
  $('models-status').textContent = !models.length ? 'Öffne zuerst ein Projekt, um seine verfügbaren Modelle zu sehen.'
    : !count ? 'Wähle mindestens ein Modell aus.' : `${count} von ${models.length} Modellen im Chat sichtbar.`;
}
function renderModelVisibility() {
  const list = $('models-list');
  list.replaceChildren();
  const query = visibilitySearch.value.trim().toLowerCase();
  const nameCount = new Map();
  for (const model of models) nameCount.set(model.name, (nameCount.get(model.name) || 0) + 1);
  for (const model of models) {
    if (!`${model.name} ${model.provider} ${model.id}`.toLowerCase().includes(query)) continue;
    const key = modelKey(model), label = mk('label', 'model-filter-item'), check = mk('input');
    if (visibleModelsOnly.checked && !pendingVisibleModels.has(key)) continue;
    check.type = 'checkbox';
    check.checked = pendingVisibleModels.has(key);
    check.onchange = () => {
      if (check.checked) pendingVisibleModels.add(key);
      else pendingVisibleModels.delete(key);
      if (visibleModelsOnly.checked) renderModelVisibility();
      else updateModelVisibilityStatus();
    };
    const name = mk('span', 'model-setting-name');
    name.append(mk('span', '', model.name), mk('small', '', nameCount.get(model.name) > 1 ? `${model.provider}/${model.id}` : model.provider));
    label.append(check, name);
    const row = mk('div', 'model-setting-row');
    row.append(label);
    list.append(row);
  }
  if (models.length && !list.childElementCount) list.append(mk('p', 'usage-note', 'Keine Treffer.'));
  updateModelVisibilityStatus();
}
$('local-open').onclick = () => openSettings('local');
$('models-open').onclick = () => {
  if (settingsSwitchBlocked('models')) return;
  pendingVisibleModels = new Set(visibleModels);
  visibilitySearch.value = '';
  visibleModelsOnly.checked = false;
  renderModelVisibility();
  openSettings('models');
};
visibilitySearch.oninput = renderModelVisibility;
visibleModelsOnly.onchange = renderModelVisibility;
function selectAllModels(selected) {
  for (const model of models) {
    if (selected) pendingVisibleModels.add(modelKey(model));
    else pendingVisibleModels.delete(modelKey(model));
  }
  renderModelVisibility();
}
$('models-all').onclick = () => selectAllModels(true);
$('models-none').onclick = () => selectAllModels(false);
$('models-cancel').onclick = () => {
  pendingVisibleModels = new Set(visibleModels);
  visibilitySearch.value = '';
  selectSettingsPanel('appearance');
};
$('models-save').onclick = () => {
  if ($('models-save').disabled) return;
  try {
    localStorage.setItem(visibleModelsKey, JSON.stringify([...pendingVisibleModels]));
    visibleModels = new Set(pendingVisibleModels);
  } catch (error) {
    $('models-status').textContent = error.message || 'Die Modelleinstellungen konnten nicht gespeichert werden.';
    return;
  }
  renderModels();
  sync();
  $('models-status').textContent += ' Gespeichert.';
};
let providers = [], selectedProvider, providerBusy = false, providerMode = 'login', providerLoad = 0;
const providerPicker = createPicker($('provider-select'), {
  label: 'Anbieter', placeholder: 'Anbieternamen oder ID suchen …',
  onSelect: id => renderProviderList(id),
});
function providerStatus(text) { $('provider-status').textContent = text; }
function providerCloseLabel() {
  return providerBusy ? 'Abbrechen' : providerOpenedWithinSettings ? 'Zurück' : 'Schließen';
}
function providerButton(label, action, cls = 'secondary') {
  const button = mk('button', cls, label);
  button.type = 'button';
  button.onclick = action;
  return button;
}
function showProviderMethods() {
  const area = $('provider-methods');
  area.replaceChildren();
  const provider = providers.find(item => item.id === selectedProvider);
  if (!provider || providerBusy) return;
  if (providerMode !== 'logout') {
    for (const method of provider.methods) {
      area.append(providerButton(method.id === 'api_key' ? 'API-Schlüssel' : method.label, () => providerAction('auth-start', provider, method.id), 'primary'));
    }
  }
  if (provider.stored) area.append(providerButton('Lokal abmelden', async () => {
    if (await confirmAction('Lokal abmelden', `Gespeicherte Anmeldung für ${provider.name} entfernen?`, 'Abmelden', true)) providerAction('auth-logout', provider);
  }));
  if (!area.childElementCount) area.append(mk('p', 'path', 'Dieser Anbieter wird außerhalb der Anmeldung konfiguriert (z. B. über die Pi-Konfiguration oder Umgebungsvariablen).'));
}
function renderProviderList(selected = selectedProvider) {
  const options = providers.filter(item => providerMode !== 'logout' || item.stored);
  selectedProvider = options.some(item => item.id === selected) ? selected : options[0]?.id;
  providerPicker.set(options.map(item => ({
    id: item.id, label: item.name, detail: item.id, badge: item.stored ? 'Angemeldet' : '',
  })), selectedProvider, { label: 'Kein Anbieter verfügbar' });
  providerPicker.disable(providerBusy || !options.length);
  showProviderMethods();
}
function clearAuthPanel() {
  $('provider-prompt').replaceChildren();
  $('provider-links').replaceChildren();
  $('provider-code').hidden = true;
  $('provider-code').textContent = '';
}
async function openProviderPanel({ provider = '', view = 'login' } = {}) {
  if (settingsPanelActive('providers')) return;
  $('provider-close').textContent = providerCloseLabel();
  const load = ++providerLoad;
  providerMode = view;
  providers = [];
  selectedProvider = undefined;
  clearAuthPanel();
  renderProviderList();
  $('provider-title').textContent = view === 'logout' ? 'Modellanbieter abmelden' : 'Modellanbieter';
  providerStatus('Anbieter werden geladen …');
  openSettings('providers');
  try {
    const available = await api.providers();
    if (!settingsPanelActive('providers') || load !== providerLoad) return;
    providers = available;
    const exact = available.find(item => (view !== 'logout' || item.stored) && [item.id, item.name].some(value => value.toLowerCase() === provider.toLowerCase()));
    renderProviderList(exact?.id);
    providerStatus(view === 'logout' && !providers.some(item => item.stored) ? 'Keine lokal gespeicherte Anmeldung.' : '');
    if (provider && !exact) providerPicker.open(provider);
  } catch { if (settingsPanelActive('providers') && load === providerLoad) providerStatus('Pi konnte die Anbieter nicht laden.'); }
}
async function providerAction(action, provider, method) {
  if (providerBusy) return;
  providerBusy = true;
  $('provider-close').textContent = 'Abbrechen';
  $('provider-close').disabled = action === 'auth-logout';
  renderProviderList(provider.id);
  clearAuthPanel();
  providerStatus(action === 'auth-start' ? `Anmeldung für ${provider.name} …` : `Melde ${provider.name} ab …`);
  try {
    const result = await api[action](provider.id, method);
    if (result.state) await apply(result.state);
    if (!result.error && !result.cancelled) {
      // A settings refresh failure does not invalidate a completed sign-in.
      try { providers = await api.providers(); } catch { /* Leave the last list in view. */ }
    }
    providerStatus(result.error || result.warning || (result.cancelled ? 'Anmeldung abgebrochen.' : action === 'auth-start' ? 'Anmeldung gespeichert.' : 'Lokale Anmeldung entfernt.'));
  } catch { providerStatus('Aktion fehlgeschlagen. Prüfe, ob Pi bereit ist.'); }
  finally {
    clearAuthPanel();
    providerBusy = false;
    $('provider-close').textContent = providerCloseLabel();
    $('provider-close').disabled = false;
    renderProviderList(provider.id);
  }
}
function showAuthPrompt(event) {
  const area = $('provider-prompt');
  const form = mk('form');
  form.dataset.promptId = event.id;
  const label = mk('label', '', event.message);
  const input = mk(event.method === 'select' ? 'select' : 'input');
  if (event.method === 'select') {
    for (const option of event.options || []) {
      const item = mk('option', '', option.label);
      item.value = option.id;
      item.title = option.description || '';
      input.append(item);
    }
  } else {
    input.type = ['secret', 'manual_code'].includes(event.method) ? 'password' : 'text';
    input.maxLength = 20000;
    input.autocomplete = 'off';
    input.spellcheck = false;
    input.placeholder = event.placeholder || '';
  }
  label.append(input);
  form.append(label, mk('button', 'primary', 'Weiter'));
  area.replaceChildren(form);
  form.onsubmit = submit => {
    submit.preventDefault();
    const value = input.value;
    input.value = '';
    area.replaceChildren();
    api['auth-reply'](event.id, value).catch(() => providerStatus('Antwort konnte nicht übermittelt werden.'));
  };
  input.focus();
}
function closeProviderPanel() {
  if (providerBusy) {
    if (!$('provider-close').disabled) api['auth-cancel']().catch(() => providerStatus('Abbruch fehlgeschlagen.'));
  } else {
    providerPicker.close();
    clearAuthPanel();
    if (providerOpenedWithinSettings) selectSettingsPanel(panelBeforeProvider);
    else settingsDialog.close();
  }
}
$('settings-open').onclick = () => openSettings();
$('settings-close').onclick = () => {
  if (providerBusy) closeProviderPanel();
  else if (!settingsWorkPending()) settingsDialog.close();
};
settingsDialog.oncancel = event => {
  if (providerBusy) { event.preventDefault(); closeProviderPanel(); }
  else if (settingsWorkPending()) event.preventDefault();
};
settingsDialog.addEventListener('close', () => {
  templateView.closePicker();
  subagentSettings.closePicker(false);
  providerPicker.close();
  if (!providerBusy) clearAuthPanel();
});
$('theme-open').onclick = () => selectSettingsPanel('appearance');
$('provider-open').onclick = () => { providerOpenedWithinSettings = true; openProviderPanel(); };
$('templates-open').onclick = () => openSettings('templates');
$('favorites-open').onclick = () => openSettings('favorites');
$('performance-open').onclick = () => openSettings('performance');
$('extensions-open').onclick = () => openSettings('extensions');
$('model-connect').onclick = () => { providerOpenedWithinSettings = false; openProviderPanel(); };
$('runtime-open').onclick = () => { appUpdateView.renderSettings(); runtimeUpdateView.renderSettings(); selectSettingsPanel('runtime'); };
$('provider-close').onclick = closeProviderPanel;
async function chooseChatTemplate(choice) {
  if (!ready || !activeChat || locked || historyLoad || busy || sending || stopping) return;
  const id = typeof choice === 'string' && choice.startsWith('template:') ? choice.slice('template:'.length) : '';
  const clear = choice === 'template-clear';
  if (!clear && !id) return;
  locked = true;
  sync();
  let repair;
  try {
    if (clear) { await api['agent-template-clear'](); activeTemplate = null; }
    else {
      const result = await api['agent-template-apply'](id);
      if (result?.error) {
        notice(result.error, true);
        if (result.repair) repair = result.error;
      } else if (result) {
        ({ model: currentModel, thinking: activeThinking, activeTemplate } = result);
      }
    }
  } catch (error) { notice(error.message, true); }
  finally { locked = false; renderModels(); sync(); }
  if (repair && await confirmAction('Agentenvorlage prüfen?', repair, 'Vorlage bearbeiten')) {
    openSettings('templates');
    templateView.open(id);
  }
}
async function switchModel(index) {
  try { await changeChatModel(models[index]); }
  catch (error) { notice(error.message, true); }
}
async function changeChatModel(model, activate = false) {
  if (!model || locked || historyLoad || busy || sending || stopping || !ready) return;
  locked = true;
  sync();
  try {
    const result = activate ? await api['ollama-activate'](model.id) : await api['set-model'](model.provider, model.id);
    if (!result) return false;
    if (result.models) models = result.models;
    ({ model: currentModel, thinking: activeThinking } = result);
    activeTemplate = null;
    return true;
  } finally { locked = false; renderModels(); sync(); }
}
async function switchThinking(level) {
  if (!ready || locked || busy || sending || stopping || !activeThinking?.levels.includes(level) || activeThinking.level === level) return;
  locked = true;
  sync();
  try { activeThinking = await api['set-thinking'](level); activeTemplate = null; }
  catch (error) { notice(error.message, true); }
  finally { locked = false; renderModels(); sync(); }
}
$('prompt-cards').onclick = event => {
  const suggestion = event.target.closest('button[data-prompt]');
  if (!suggestion || draft.value || sending || draft.readOnly) return;
  draft.value = suggestion.dataset.prompt;
  draft.dispatchEvent(new Event('input', { bubbles: true }));
  draft.focus();
};
draft.oninput = () => { queueDraftSave(); updateCommands(); sync(); };
draft.onfocus = () => { updateCommands(); sync(); };
draft.onblur = () => { hideCommands(); sync(); };
draft.onkeydown = event => {
  if (event.isComposing || event.keyCode === 229) return;
  if (!commandMenu.hidden && !event.ctrlKey && !event.altKey && !event.metaKey && !event.shiftKey) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      selectedCommand = (selectedCommand + step + suggestions.length) % suggestions.length;
      commandNavigated = true;
      markCommand();
      return;
    }
    if (event.key === 'Tab' || (event.key === 'Enter' && commandNavigated)) {
      event.preventDefault();
      if (!event.repeat) acceptCommand(selectedCommand);
      return;
    }
    if (event.key === 'Escape') { event.preventDefault(); hideCommands(); sync(); return; }
  }
  if (event.key === 'Escape' && !queueChoice.hidden) { event.preventDefault(); setFooterPanel(); return; }
  if (event.key !== 'Enter' || event.altKey) return;
  if (event.ctrlKey || event.metaKey) {
    event.preventDefault();
    if (draft.value.length - (draft.selectionEnd - draft.selectionStart) < draft.maxLength) {
      if (draft.readOnly) return;
      draft.setRangeText('\n', draft.selectionStart, draft.selectionEnd, 'end');
      queueDraftSave();
      updateCommands();
      sync();
    }
  } else if (!event.shiftKey) {
    event.preventDefault();
    if (!event.repeat) $('compose').requestSubmit();
  }
};
chat.onclick = event => {
  const termButton = event.target instanceof Element ? event.target.closest('.answer-term-chip, .answer-term-inline') : null;
  if (termButton) {
    const selection = getSelection();
    if (termButton.classList.contains('answer-term-inline') && selection && !selection.isCollapsed && selection.containsNode(termButton, true)) return;
    const entry = getAnswerTermData(termButton);
    if (entry) {
      openTermPopover(termButton, entry);
      return;
    }
  }
  openMarkdownLink(event, message => notice(message, true));
};
function imagePreview(image) {
  if (!imageTypes.includes(image.mimeType) || typeof image.data !== 'string') return null;
  const img = mk('img');
  img.alt = image.name || 'Screenshot';
  img.src = `data:${image.mimeType};base64,${image.data}`;
  return img;
}
function setAttachmentError(message = '') { $('attachment-error').textContent = message; }
function canReadAttachments() { return !draft.disabled && !locked && !sending && !attachmentLoad; }
function attachmentChip(kindLabel, name) {
  const chip = mk('span', 'attachment-chip');
  chip.append(mk('span', 'attachment-kind', kindLabel), mk('span', 'attachment-name', name));
  return chip;
}
function renderAttachments(adding = false) {
  const strip = $('attachments');
  const previousCount = strip.childElementCount;
  strip.replaceChildren();
  for (const [index, attachment] of attachments.entries()) {
    const item = mk('div', 'attachment');
    const remove = mk('button', 'attachment-remove', '×');
    remove.type = 'button';
    remove.setAttribute('aria-label', `${attachment.name} entfernen`);
    remove.onclick = () => {
      const slide = uiMotion.captureRows(strip, '.attachment', node => node.attachment);
      uiMotion.dismiss(item);
      attachments.splice(index, 1);
      setAttachmentError(); renderAttachments(); sync();
      slide();
      const next = strip.children[Math.min(index, strip.childElementCount - 1)];
      (next?.querySelector('button') || $('attach')).focus({ preventScroll: true });
    };
    const preview = attachment.kind === 'file' ? attachmentChip(attachment.format === 'pdf' ? 'PDF-Text' : 'Datei', attachment.name)
      : attachment.kind === 'link' ? attachmentChip('Weblink', attachment.name)
      : imagePreview(attachment);
    if (preview) item.append(preview);
    item.append(remove);
    item.title = attachment.kind === 'link' ? attachment.url : attachment.name;
    item.attachment = attachment;
    strip.append(item);
    if (adding && index >= previousCount) uiMotion.play(item, { opacity: [.15, 1], scale: [.87, 1.035, 1] });
  }
  strip.hidden = !attachments.length;
}
const textFileExtensions = new Set(['txt', 'md', 'markdown', 'json', 'csv', 'log', 'js', 'mjs', 'cjs', 'ts', 'tsx', 'jsx', 'py', 'rb', 'java', 'c', 'h', 'cpp', 'hpp', 'cs', 'go', 'rs', 'php', 'html', 'htm', 'css', 'xml', 'yml', 'yaml', 'toml', 'ini', 'sql', 'sh', 'ps1']);
const maxTextAttachmentBytes = 128 * 1024;
const maxTotalTextAttachmentBytes = 384 * 1024;
const maxPdfBytes = 10 * 1024 * 1024;
function cancelPdfAttachment() {
  if (!attachmentLoad?.pdf) return;
  attachmentLoad = undefined;
  $('attachment-status').hidden = true;
  void api['pdf-text-cancel']().catch(() => {});
}
function supportedTextFile(file) {
  const extension = file.name.toLowerCase().split('.').at(-1);
  return textFileExtensions.has(extension) || file.type.startsWith('text/');
}
async function addAttachments(files) {
  if (!files.length || !canReadAttachments()) return;
  const project = cwd, load = {};
  const sameDraft = () => attachmentLoad === load && project === cwd;
  let error;
  setAttachmentError();
  attachmentLoad = load;
  sync();
  try {
    for (const file of files) {
      if (!sameDraft()) break;
      if (attachments.length >= 4) { error ??= 'Pro Nachricht passen bis zu vier Anhänge.'; break; }
      if (imageTypes.includes(file.type)) {
        if (!file.size || file.size > 5 * 1024 * 1024) { error ??= 'Nur PNG, JPEG oder WebP bis 5 MB sind erlaubt.'; continue; }
        const data = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result.split(',')[1]);
          reader.onerror = reject;
          reader.readAsDataURL(file);
        });
        if (sameDraft()) attachments.push({ kind: 'image', name: file.name || 'Screenshot', mimeType: file.type, data });
      } else if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) {
        if (!file.size || file.size > maxPdfBytes) { error ??= 'Wähle ein PDF bis 10 MiB.'; continue; }
        load.pdf = true;
        sync();
        try {
          const bytes = await file.arrayBuffer();
          if (!sameDraft()) break;
          const result = await api['pdf-text'](bytes);
          if (!sameDraft()) break;
          if (result.error) { error ??= result.error; continue; }
          if (textAttachmentBytes(result.text) + attachedTextBytes() > maxTotalTextAttachmentBytes) {
            error ??= 'Textanhänge dürfen zusammen maximal 384 KiB groß sein.';
            continue;
          }
          attachments.push({ kind: 'file', format: 'pdf', name: file.name || 'Dokument.pdf', text: result.text });
        } catch { error ??= 'Das PDF konnte nicht gelesen werden.'; }
        finally { load.pdf = false; if (sameDraft()) sync(); }
      } else if (supportedTextFile(file)) {
        if (!file.size) { error ??= `${file.name} ist leer.`; continue; }
        if (file.size > maxTextAttachmentBytes) { error ??= `${file.name} ist größer als 128 KiB.`; continue; }
        const text = await file.text();
        if (sameDraft()) attachments.push({ kind: 'file', name: file.name || 'Datei', text });
      } else {
        error ??= `Datei wird nicht unterstützt: ${file.name}. Erlaubt sind Bilder, PDFs und Textdateien (.txt, .md, .json, .csv, .log und Code).`;
      }
    }
  } catch { error ??= 'Die Datei konnte nicht gelesen werden.'; }
  finally {
    if (attachmentLoad === load) {
      if (sameDraft()) setAttachmentError(error);
      attachmentLoad = undefined;
      renderAttachments(true);
      sync();
    }
  }
}
function openLinkAttach() {
  $('link-url').value = '';
  $('link-error').hidden = true;
  $('link-attach').showModal();
  $('link-url').focus();
}
$('link-cancel').onclick = () => $('link-attach').close();
$('link-form').onsubmit = event => {
  event.preventDefault();
  const raw = $('link-url').value.trim();
  const fail = message => { $('link-error').textContent = message; $('link-error').hidden = false; };
  let url;
  try { url = new URL(raw); }
  catch { return fail('Gib eine gültige URL mit http:// oder https:// ein.'); }
  if (!['http:', 'https:'].includes(url.protocol) || !url.hostname || url.username || url.password) {
    return fail('Gib eine URL mit http:// oder https:// ohne Zugangsdaten ein.');
  }
  if (attachments.length >= 4) return fail('Pro Nachricht passen bis zu vier Anhänge.');
  if (attachments.some(attachment => attachment.kind === 'link' && attachment.url === url.href)) {
    return fail('Dieser Weblink ist bereits angehängt.');
  }
  attachments.push({ kind: 'link', name: url.hostname, url: url.href });
  $('link-attach').close();
  setAttachmentError();
  renderAttachments(true);
  sync();
}
$('attach').onclick = event => {
  if ($('attach').disabled) return;
  const full = attachments.length >= 4;
  showContextMenu(event, [
    { label: 'Bild', disabled: full, action: () => $('image-files').click() },
    { label: 'Datei', disabled: full, action: () => $('text-files').click() },
    { label: 'Weblink…', disabled: full, action: openLinkAttach },
  ], $('attach'));
};
for (const input of [$('image-files'), $('text-files')]) {
  input.onchange = event => {
    const files = Array.from(event.currentTarget.files);
    event.currentTarget.value = '';
    void addAttachments(files);
  };
}
const textPasteDialog = $('paste-text');
const longPasteLength = 4000;
const textAttachmentEncoder = new TextEncoder();
const textAttachmentBytes = text => textAttachmentEncoder.encode(text).length;
const attachedTextBytes = () => attachments.reduce((sum, item) => item.kind === 'file' ? sum + textAttachmentBytes(item.text) : sum, 0);
let pendingTextPaste;
function closeTextPaste() {
  pendingTextPaste = undefined;
  if (textPasteDialog.open) textPasteDialog.close();
}
function pastedAttachmentError(text) {
  if (!canReadAttachments()) return 'Anhänge sind gerade nicht verfügbar.';
  if (attachments.length >= 4) return 'Pro Nachricht passen bis zu vier Anhänge.';
  const bytes = text.length <= maxTextAttachmentBytes ? textAttachmentBytes(text) : text.length;
  if (bytes > maxTextAttachmentBytes) return 'Ein Textanhang darf maximal 128 KiB groß sein.';
  if (!text.trim()) return 'Ein Textanhang darf nicht leer sein.';
  return bytes + attachedTextBytes() > maxTotalTextAttachmentBytes ? 'Textdateien dürfen zusammen maximal 384 KiB groß sein.' : '';
}
function finishTextPaste(asAttachment) {
  const paste = pendingTextPaste;
  closeTextPaste();
  if (!paste || paste.scope !== draftScope || paste.scopeKey !== draftScope.key) return;
  if (draft.value !== paste.original) return setAttachmentError('Der Entwurf hat sich geändert. Bitte füge den Text erneut ein.');
  if (asAttachment) {
    const error = pastedAttachmentError(paste.text);
    if (error) return setAttachmentError(error);
    let name = 'Eingefügter Text.txt';
    for (let number = 2; attachments.some(item => item.name === name); number++) name = `Eingefügter Text ${number}.txt`;
    attachments.push({ kind: 'file', name, text: paste.text });
    renderAttachments(true);
    saveDraft();
    sync();
    return;
  }
  if (draft.disabled || draft.readOnly || draft.value.length - (paste.end - paste.start) + paste.inline.length > draft.maxLength) {
    return setAttachmentError('Der Text lässt sich gerade nicht vollständig in die Nachricht einfügen.');
  }
  draft.focus({ preventScroll: true });
  draft.setSelectionRange(paste.start, paste.end);
  // Use native editing when possible so Ctrl+Z can undo the insertion.
  if (!document.execCommand('insertText', false, paste.inline)) {
    draft.setRangeText(paste.inline, paste.start, paste.end, 'end');
    draft.dispatchEvent(new Event('input', { bubbles: true }));
  }
}
$('paste-text-cancel').onclick = closeTextPaste;
$('paste-text-inline').onclick = () => finishTextPaste(false);
$('paste-text-attach').onclick = () => finishTextPaste(true);
textPasteDialog.oncancel = event => { event.preventDefault(); closeTextPaste(); };
draft.onpaste = event => {
  const clipboard = event.clipboardData;
  if (!clipboard) return;
  const files = [...clipboard.files];
  if (files.length) { event.preventDefault(); void addAttachments(files); return; }
  const text = clipboard.getData('text/plain');
  if (!text || draft.disabled || draft.readOnly) return;
  const inline = text.replace(/\r\n?/g, '\n');
  const start = draft.selectionStart, end = draft.selectionEnd;
  const fits = draft.value.length - (end - start) + inline.length <= draft.maxLength;
  if (fits && (inline.length < longPasteLength || !inline.trim())) return;
  event.preventDefault();
  if (textPasteDialog.open) return;
  const attachmentError = pastedAttachmentError(text);
  const inlineError = fits ? '' : 'Der Text passt nicht vollständig in die Nachricht.';
  if (attachmentError && inlineError) return setAttachmentError(`${inlineError} ${attachmentError} Die Zwischenablage bleibt unverändert.`);
  setAttachmentError();
  pendingTextPaste = { text, inline, start, end, original: draft.value, scope: draftScope, scopeKey: draftScope.key };
  $('paste-text-size').textContent = `Der Text umfasst ${inline.length.toLocaleString('de-DE')} Zeichen. Wie möchtest du ihn übernehmen?`;
  const limit = $('paste-text-limit');
  limit.textContent = attachmentError || inlineError;
  limit.hidden = !limit.textContent;
  $('paste-text-inline').disabled = Boolean(inlineError);
  $('paste-text-attach').disabled = Boolean(attachmentError);
  textPasteDialog.showModal();
  (fits ? $('paste-text-inline') : $('paste-text-attach')).focus();
};
const dropArea = document.querySelector('main'), dropHint = $('drop-hint');
let dragDepth = 0;
const fileDrag = event => event.dataTransfer?.types.includes('Files');
function endImageDrag() { dragDepth = 0; dropHint.hidden = true; }
dropArea.addEventListener('dragenter', event => {
  if (!fileDrag(event)) return;
  event.preventDefault();
  dragDepth++;
  dropHint.hidden = !canReadAttachments();
});
dropArea.addEventListener('dragover', event => {
  if (!fileDrag(event)) return;
  event.preventDefault();
  const allowed = canReadAttachments();
  event.dataTransfer.dropEffect = allowed ? 'copy' : 'none';
  dropHint.hidden = !allowed;
});
dropArea.addEventListener('dragleave', () => {
  if (dragDepth > 0) dragDepth--;
  if (!dragDepth) endImageDrag();
});
dropArea.addEventListener('drop', event => {
  if (!fileDrag(event)) return;
  event.preventDefault();
  endImageDrag();
  if (canReadAttachments()) { void addAttachments([...event.dataTransfer.files]); draft.focus({ preventScroll: true }); }
});
// File drops elsewhere in the window must not navigate away from the app.
window.addEventListener('dragover', event => { if (fileDrag(event)) event.preventDefault(); });
window.addEventListener('drop', event => { if (fileDrag(event)) { event.preventDefault(); endImageDrag(); } });
window.addEventListener('dragend', endImageDrag);
const appearanceOptions = $('appearance-options');
const systemDark = matchMedia('(prefers-color-scheme: dark)');
let appearance = 'dark';
function applyAppearance(value) {
  appearance = ['dark', 'light', 'system'].includes(value) ? value : 'dark';
  const resolved = appearance === 'system' ? (systemDark.matches ? 'dark' : 'light') : appearance;
  document.documentElement.dataset.appearance = resolved;
  appearanceOptions.querySelector(`[value="${appearance}"]`).checked = true;
  api['window-appearance']?.(resolved).catch(() => { /* Keep default window chrome if unsupported. */ });
}
try { applyAppearance(localStorage.getItem('pi-desktop-appearance')); } catch { applyAppearance('dark'); }
systemDark.addEventListener('change', () => { if (appearance === 'system') applyAppearance('system'); });
appearanceOptions.onchange = event => {
  applyAppearance(event.target.value);
  chatDomCache.clear();
  try { localStorage.setItem('pi-desktop-appearance', appearance); } catch { /* Appearance still applies in this window. */ }
};
const fontFamilySelect = $('font-family'), fontSizeInput = $('font-size');
let selectedFontFamily = 'design', selectedFontSize = 15;
function applyFontSettings(family, size) {
  const settings = normalizeFontSettings(family, size);
  selectedFontFamily = settings.family;
  selectedFontSize = settings.size;
  document.documentElement.dataset.fontFamily = selectedFontFamily;
  document.documentElement.dataset.fontSize = String(selectedFontSize);
  fontFamilySelect.value = selectedFontFamily;
  fontSizeInput.value = String(selectedFontSize);
  $('font-size-value').textContent = `${selectedFontSize} px`;
}
function saveFontSettings() {
  try {
    localStorage.setItem('pi-desktop-font-family', selectedFontFamily);
    localStorage.setItem('pi-desktop-font-size', String(selectedFontSize));
  } catch { /* Font settings still apply for this window. */ }
}
fontFamilySelect.onchange = () => { applyFontSettings(fontFamilySelect.value, selectedFontSize); saveFontSettings(); };
fontSizeInput.oninput = () => { applyFontSettings(selectedFontFamily, fontSizeInput.value); saveFontSettings(); };
try {
  applyFontSettings(localStorage.getItem('pi-desktop-font-family'), localStorage.getItem('pi-desktop-font-size'));
} catch { applyFontSettings('design', 15); }
saveFontSettings();
const accentNames = { purple: 'Lila', blue: 'Blau', teal: 'Türkis', green: 'Grün', gold: 'Gold',
  orange: 'Orange', red: 'Rot', pink: 'Rosa', white: 'Weiß' };
const pairNames = {
  purple: ['Lavendel', 'Pistazie'], blue: ['Himmelblau', 'Aprikose'], teal: ['Petrol', 'Immergrün'],
  green: ['Blattgrün', 'Rosé'], gold: ['Gold', 'Amethyst'], orange: ['Pfirsich', 'Vergissmeinnicht'],
  red: ['Scharlach', 'Vanille'], pink: ['Kirschblüte', 'Blauregen'], white: ['Porzellan', 'Polarblau'],
};
let dogBreed = 'none', dogColorMode = 'breed';
try {
  const savedBreed = localStorage.getItem('pi-desktop-dog-breed');
  if (Object.hasOwn(themeCompanions, savedBreed)) dogBreed = savedBreed;
  if (localStorage.getItem('pi-desktop-dog-colors') === 'standard') dogColorMode = 'standard';
} catch { /* Keep the original Pi logo when storage is unavailable. */ }

function applyCompanion() {
  const root = document.documentElement;
  const companion = themeCompanions[dogBreed];
  const hasDog = dogBreed !== 'none';
  const usePalette = hasDog && dogColorMode === 'breed';
  if (usePalette) root.dataset.dogTheme = dogBreed;
  else delete root.dataset.dogTheme;
  if (hasDog) root.style.setProperty('--dog-image', dogLogo.image(dogBreed));
  else root.style.removeProperty('--dog-image');
  logoMotion.setBreed(dogBreed);
  $('color-title').textContent = hasDog ? 'Farbschema' : 'Farbpaar';
  $('dog-colors').hidden = !hasDog;
  $('breed-palette').hidden = !usePalette;
  $('breed-colors').textContent = usePalette ? companion.colors : '';
  $('accent-options').hidden = $('current-pair').hidden = usePalette;
  const accent = accentNames[root.dataset.accent];
  $('theme-current').textContent = !hasDog ? accent : usePalette ? companion.short : `${accent} · ${companion.short}`;
}

for (const [id, companion] of Object.entries(themeCompanions)) {
  const card = mk('label', 'breed-card');
  const radio = mk('input', 'theme-option');
  radio.type = 'radio';
  radio.name = 'dog-breed';
  radio.value = id;
  radio.checked = dogBreed === id;
  const avatar = mk('span', 'breed-avatar');
  if (id !== 'none') avatar.style.backgroundImage = dogLogo.image(id);
  card.append(radio, avatar, mk('span', 'breed-name', companion.name));
  if (id === 'none') card.append(mk('span', 'breed-default', 'Ohne Hund'));
  else {
    const dots = mk('span', 'breed-dots');
    dots.dataset.dogTheme = id;
    dots.setAttribute('aria-hidden', 'true');
    dots.append(mk('span'), mk('span'), mk('span'));
    card.append(dots);
  }
  $('breed-options').append(card);
}
$('dog-colors').querySelector(`[value="${dogColorMode}"]`).checked = true;
$('breed-options').onchange = event => {
  dogBreed = event.target.value;
  applyCompanion();
  try { localStorage.setItem('pi-desktop-dog-breed', dogBreed); } catch { /* Session only. */ }
};
$('dog-colors').onchange = event => {
  dogColorMode = event.target.value;
  applyCompanion();
  try { localStorage.setItem('pi-desktop-dog-colors', dogColorMode); } catch { /* Session only. */ }
};

function applyAccent(value) {
  const root = document.documentElement;
  root.dataset.accent = value;
  root.style.setProperty('--folded-logo', foldedLogo.image(value));
  foldedLogo.palettes[value].forEach((color, i) => root.style.setProperty(`--pi-layer-${i}`, color));
  applyCompanion();
  $('pair-main').textContent = pairNames[value][0];
  $('pair-secondary').textContent = pairNames[value][1];
  api['window-icon'](value).catch(() => { /* The static app icon is still available. */ });
  try {
    localStorage.setItem('pi-desktop-accent', value);
    localStorage.removeItem('pi-desktop-design');
    localStorage.removeItem('pi-desktop-theme');
  } catch { /* The selection still applies for this window. */ }
}
let initialAccent = 'purple';
try {
  initialAccent = normalizeAccent(localStorage.getItem('pi-desktop-accent'), localStorage.getItem('pi-desktop-theme'));
} catch { /* Use purple if storage is unavailable. */ }
for (const value of themeAccentValues) {
  const label = mk('label', 'theme-card'), radio = mk('input', 'theme-option');
  label.dataset.accent = value;
  label.style.setProperty('--folded-logo', foldedLogo.image(value));
  radio.type = 'radio';
  radio.name = 'desktop-accent';
  radio.value = value;
  radio.checked = value === initialAccent;
  radio.onchange = () => { if (radio.checked) applyAccent(value); };
  const preview = mk('span', 'theme-preview');
  preview.setAttribute('aria-hidden', 'true');
  const sidebar = mk('span', 'theme-preview-sidebar');
  sidebar.append(mk('span', 'theme-preview-lines'), mk('span', 'theme-preview-status'));
  const previewChat = mk('span', 'theme-preview-chat');
  const code = mk('span', 'theme-preview-code');
  code.append(mk('span'), mk('span'), mk('span'));
  previewChat.append(mk('span', 'theme-preview-answer'), code);
  preview.append(sidebar, previewChat);
  const [main, secondary] = pairNames[value];
  label.title = `${accentNames[value]}: ${main} + ${secondary}`;
  radio.setAttribute('aria-label', label.title);
  const name = mk('span', 'theme-name', main);
  name.append(mk('span', 'theme-secondary', secondary));
  label.append(radio, preview, name);
  $('accent-options').append(label);
}
applyAccent(initialAccent);
async function sendPrompt(queueMode) {
  if (sendButton.disabled || (queueMode && !busy)) return;
  const text = draft.value, allAttachments = attachments;
  const images = allAttachments.filter(attachment => attachment.kind === 'image');
  const textSections = allAttachments.filter(attachment => attachment.kind === 'file' || attachment.kind === 'link')
    .map(attachment => attachment.kind === 'file'
      ? { kind: 'file', name: attachment.name, text: attachment.text }
      : { kind: 'link', url: attachment.url });
  const message = text.trim() ? text : images.length ? 'Schau dir den angehängten Screenshot an.' : '';
  const source = promptCommand(message)?.source;
  if (allAttachments.length && ['desktop', 'extension'].includes(source)) return setAttachmentError('Befehle können nicht zusammen mit Anhängen ausgeführt werden.');
  if (images.length && currentModel?.supportsImages === false) return setAttachmentError('Das aktive Modell unterstützt keine Bilder. Wähle ein bildfähiges Modell.');
  if ((busy || queueMode) && ['desktop', 'extension'].includes(source)) {
    if (!queueChoice.hidden) setFooterPanel(undefined, draft);
    return notice('Diesen Befehl erst ausführen, wenn Pi wieder bereit ist.');
  }
  hideCommands();
  if (busy && !queueMode) {
    setFooterPanel(queueChoice.hidden ? queueChoice : undefined, queueChoice.hidden ? $('queue-later') : sendButton);
    return;
  }
  setFooterPanel();
  setAttachmentError();
  const submittedScope = draftScope;
  const leftTemporaryScope = () => submittedScope !== draftScope && (submittedScope.temporary || temporary);
  saveDraft();
  if (message.trim() === '/model' && models.length) {
    clearSubmittedDraft(submittedScope, text, allAttachments);
    sync();
    modelPicker.open();
    return;
  }
  uiMotion.fly(sendButton.querySelector('svg'));
  const desktop = source === 'desktop', wasBusy = busy;
  if (queueMode) draft.focus();
  sending = true;
  if (!wasBusy) {
    busy = !desktop;
    if (busy) setLiveActivity('Pi arbeitet …');
    showStatus(desktop ? 'Befehl wird ausgeführt …' : 'Pi arbeitet …');
  }
  sync();
  try {
    const response = await api.prompt(message, queueMode, images.map(({ mimeType, data }) => ({ mimeType, data })), textSections);
    clearSubmittedDraft(submittedScope, text, allAttachments);
    if (response?.disposition === 'handled') {
      if (leftTemporaryScope()) return;
      if (response.state && !await apply(response.state)) return;
      if (!ready) return;
      if (!temporary && !submittedScope.temporary && typeof response.draft === 'string' && !draft.value) {
        draft.value = response.draft;
        queueDraftSave();
      }
      if (response.models) models = response.models;
      if (Object.hasOwn(response, 'model')) currentModel = response.model;
      if (response.thinking) activeThinking = response.thinking;
      if (Object.hasOwn(response, 'activeTemplate')) activeTemplate = response.activeTemplate;
      renderModels();
      if (!response.state?.cwd) {
        busy = Boolean(response.busy ?? response.state?.busy);
        if (!busy) stopLiveActivity();
      }
      showStatus(busy ? 'Pi arbeitet …' : 'Bereit');
      if (response.text) notice(response.text);
      if (response.authDialog) void openProviderPanel(response.authDialog);
      if (response.chatList && !temporary) {
        setNavigation(true);
        if (!narrowWindow.matches) wideNavigationOpen = true;
        chatSearch.focus();
        chatSearch.select();
      }
      if (response.chatsChanged) refreshRenamedChat();
    }
  } catch (error) {
    if (leftTemporaryScope()) return;
    if (!wasBusy) { busy = false; stopLiveActivity(); finishPendingTools(); }
    if (submittedScope === draftScope && draft.value !== text && text) {
      const recovered = draft.value ? `${text}\n\n${draft.value}` : text;
      if (recovered.length <= draft.maxLength) draft.value = recovered;
      else notice(`Nicht gesendet: ${text}`, true);
      saveDraft();
    }
    showStatus(busy ? 'Pi arbeitet …' : ready ? 'Bereit' : 'Verbindung getrennt');
    if (!wasBusy) logoMotion.finish(logoMotion.status, 'error');
    if (allAttachments.length) setAttachmentError(error.message);
    else notice(error.message, true);
  } finally { sending = false; sync(); }
}
$('compose').onsubmit = event => { event.preventDefault(); void sendPrompt(); };
$('queue-later').onclick = () => sendPrompt('followUp');
$('queue-next').onclick = () => sendPrompt('steer');
$('queue-cancel').onclick = () => setFooterPanel(undefined, draft);
function receiveEvent(event) {
  const generation = event.chatGeneration;
  if (Number.isSafeInteger(generation) && generation !== displayedGeneration) {
    // RPC/IPC events may arrive before the snapshot returned by a chat-open request.
    if (generation > latestGeneration && pendingTranscript.length < 512) pendingTranscript.push(event);
    return;
  }
  if (historyLoad && (event.type === 'queue_update' || /^(message_|tool_execution_|agent_|compaction_|auto_retry_)/.test(event.type) ||
      event.type === 'extension_ui_request' && event.method === 'set_editor_text')) {
    historyLoad.events.push(event);
    return;
  }
  switch (event.type) {
    case 'opening': {
      captureActiveChatCache();
      endHistoryLoad();
      chatPosition.leave();
      displayedGeneration = undefined;
      saveDraft();
      setChatProject(event);
      void refreshChatOrganization();
      if (temporary || draftScope.temporary || (draftScope.project !== null && draftScope.project !== chatStorageScope(chatProject).project)) {
        selectChatDraft(event, true);
      }
      ready = false;
      $('git-branch').hidden = true;
      chatRead++;
      chatEntries = [];
      chatListProjectId = undefined;
      activeChat = activeChatName = chatListError = undefined;
      activeTemplate = null;
      chatLoaded = false;
      if (renameDialog.open) renameDialog.close();
      renderChats();
      models = []; currentModel = activeThinking = undefined; commands = [];
      quotaReports.clear();
      renderModels(); hideCommands();
      resetChat(); displayPath(); listProjects(); showStatus('Projekt wird geladen …');
      break;
    }
    case 'project_chats_preview':
      if (!temporary && event.projectId && event.projectId === chatProject?.projectId && Array.isArray(event.chats)) {
        chatEntries = event.chats;
        chatLoaded = true;
        chatListProjectId = event.projectId;
        chatListError = undefined;
        renderChats();
      }
      break;
    case 'snapshot': void apply(event.state).catch(error => notice(error.message, true)); return;
    case 'disconnected':
      if (usageDialog.open) usageDialog.close();
      closeGitWorkspace();
      closeTextPaste();
      clearSearchJump();
      if (endHistoryLoad() || temporary) resetChat();
      if (temporary) selectChatDraft({}, true);
      chatPosition.leave();
      displayedGeneration = undefined;
      saveDraft();
      ready = busy = false;
      activeTemplate = null;
      $('git-branch').hidden = true;
      models = []; currentModel = activeThinking = undefined; commands = [];
      quotaReports.clear();
      renderModels(); hideCommands();
      clearQuestionCards();
      chatRead++;
      chatEntries = [];
      chatLoaded = false;
      chatListProjectId = undefined;
      activeChat = activeChatName = undefined;
      renderChats();
      finishPendingTools();
      finishActiveSubagents('interrupted');
      stopLiveActivity();
      renderQueue();
      showStatus('Verbindung getrennt'); listProjects(); notice(event.reason, true);
      logoMotion.finish(logoMotion.status, 'error');
      logoMotion.finish(partial?.heading.querySelector('.logo') || turnAnswerLogo, 'error');
      break;
    case 'notice': notice(event.text); break;
    case 'auth_prompt': if (settingsPanelActive('providers')) showAuthPrompt(event); break;
    case 'auth_prompt_closed':
      if ($('provider-prompt').firstChild?.dataset.promptId === event.id) $('provider-prompt').replaceChildren();
      break;
    case 'auth_notice':
      if (!settingsPanelActive('providers')) break;
      if (event.message) providerStatus(event.message);
      if (!event.keepLinks) {
        $('provider-links').replaceChildren(...event.links.map(link => providerButton(link.label, () => {
          api['auth-link'](link.id).catch(() => providerStatus('Browser konnte nicht geöffnet werden.'));
        })));
        $('provider-code').textContent = event.code || '';
        $('provider-code').hidden = !event.code;
      }
      break;
    case 'agent_start':
      turnAnswerLogo = turnOutcome = undefined;
      activeChatDigest = null;
      busy = true;
      streamThinking.clear();
      setLiveActivity('Pi arbeitet …');
      showStatus('Pi arbeitet …');
      sync();
      break;
    case 'agent_settled': {
      const finished = busy && !event.aborted && turnOutcome !== 'aborted';
      busy = false;
      stopLiveActivity();
      finishPendingTools(event.aborted ? 'Abgebrochen' : 'Ohne Ergebnis', event.aborted ? 'aborted' : 'interrupted');
      finishActiveSubagents(event.aborted ? 'aborted' : 'interrupted');
      showStatus(event.aborted ? 'Gestoppt' : 'Bereit'); sync(); void refreshUsage(); void refreshChats(); refreshGitBranch();
      if (finished) {
        const outcome = turnOutcome || 'success';
        logoMotion.finish(logoMotion.status, outcome);
        logoMotion.finish(turnAnswerLogo, outcome);
      }
      turnAnswerLogo = turnOutcome = undefined;
      scheduleHistorySyntax();
      break;
    }
    case 'app_update': appUpdateView.receive(event); break;
    case 'limits_updated': recordQuota(event.provider, event.report); void refreshUsage(); break;
    case 'session_info_changed': void refreshChats(); break;
    case 'template_changed':
      activeTemplate = event.activeTemplate ?? null;
      renderModels(); sync();
      break;
    case 'thinking_level_changed':
      if (activeThinking && typeof event.level === 'string') {
        activeThinking = { ...activeThinking, level: event.level };
        renderThinking();
      }
      break;
    case 'queue_update': renderQueue(event); break;
    case 'questions_cleared': clearQuestionCards(); break;
    case 'compaction_start':
      if (busy) setLiveActivity('Pi fasst den Kontext zusammen …');
      showStatus('Pi fasst den Kontext zusammen …');
      break;
    case 'compaction_end':
      if (busy) { setLiveActivity('Pi arbeitet …'); showStatus('Pi arbeitet …'); }
      break;
    case 'auto_retry_start': {
      const wait = Number.isFinite(event.delayMs) && event.delayMs >= 1000 ? `, warte ${Math.round(event.delayMs / 1000)} s` : '';
      const retryText = `Pi versucht es erneut (${event.attempt}/${event.maxAttempts}${wait}) …`;
      if (busy) setLiveActivity(retryText, `retry:${event.attempt}`);
      showStatus(retryText);
      break;
    }
    case 'auto_retry_end':
      if (busy) { setLiveActivity('Pi arbeitet …'); showStatus('Pi arbeitet …'); }
      break;
    case 'message_update': stream(event.assistantMessageEvent, event.message); break;
    case 'message_end': {
      streamThinking.clear();
      const message = event.message;
      if (message?.role === 'user' || message?.role === 'assistant') promoteChatDraft();
      const view = showMessage(message);
      refreshAnswerToolbar();
      if (message?.role === 'assistant') {
        // Only the last live response counts: retries can recover from earlier failures.
        if (busy) {
          turnAnswerLogo = view?.heading.querySelector('.logo');
          turnOutcome = message.stopReason === 'aborted' ? 'aborted'
            : message.stopReason === 'error' || message.errorMessage ? 'error' : 'success';
        }
        scheduleHistorySyntax();
      }
      break;
    }
    case 'tool_execution_start': {
      const tool = showTool(event.toolCallId, event.toolName, event.args);
      if (!tool.subagent) {
        tool.phase = 'running';
        tool.startedAt = Date.now();
        renderToolStatus(tool);
      }
      if (busy) {
        setLiveActivity(
          tool.subagent ? (tool.subagent.caption || 'Subagent arbeitet …') : compactToolStatusCaption(tool.caption),
          `${tool.subagent ? 'subagent' : 'tool'}:${event.toolCallId}`,
        );
      }
      break;
    }
    case 'tool_execution_update': {
      const tool = showTool(event.toolCallId, event.toolName, event.args);
      const { content, details } = event.partialResult || {};
      if (tool.subagent) {
        updateSubagentCard(tool, details, content, details?.phase || 'running');
        if (busy) {
          const subLabel = tool.currentTool
            ? `${tool.caption || 'Subagent'} · ${toolCaption(tool.currentTool)}`
            : (tool.caption || 'Subagent arbeitet …');
          setLiveActivity(subLabel, `subagent:${event.toolCallId}`);
        }
      } else {
        showToolOutput(tool, content);
        updateToolProgress(tool, content);
      }
      break;
    }
    case 'tool_execution_end':
      if (busy && event.isError) turnOutcome = 'error';
      toolResult(event.toolCallId, event.toolName, event.result?.content, event.isError, busy, event.result?.details);
      if (busy && pendingTools.size === 0) setLiveActivity('Pi verarbeitet Ergebnis …');
      break;
    case 'extension_error':
      if (busy) turnOutcome = 'error';
      else logoMotion.finish(logoMotion.status, 'error');
      notice(event.error, true);
      break;
    case 'extension_ui_request':
      if (event.method === 'choice') showChoice(event);
      else if (['select', 'confirm', 'input', 'editor'].includes(event.method)) {
        questions.push({ ...event, deadline: event.timeout ? Date.now() + event.timeout : Infinity });
        showQuestion();
      } else if (event.method === 'notify') notice(event.message, event.notifyType === 'error');
      else if (event.method === 'set_editor_text') {
        draft.value = event.text || '';
        queueDraftSave();
        updateCommands();
        sync();
      }
      break;
  }
}
api.onEvent(receiveEvent);
renderModels();
sync();
runChange(() => api.init());
void refreshTemplateChoices();
void runtimeUpdateView.check();
void appUpdateView.check();
