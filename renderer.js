const $ = id => document.getElementById(id);
const chat = $('chat'), scroll = $('scroll'), draft = $('draft'), ask = $('ask');
const api = window.pi, modelSelect = $('model'), commandMenu = $('commands');
let cwd, ready = false, busy = false, locked = false, projects = [], partial, frame, activeQuestion;
let models = [], currentModel, commands = [], suggestions = [], selectedCommand = 0;
let sending = false, stopping = false;
const tools = new Map(), liveDetails = new Set(), choices = new Map(), questions = [], drafts = new Map();
const queueChoice = $('queue-choice'), contextDialog = $('context'), contextSelect = $('context-file'), contextText = $('context-content');
let contextEntries = [], contextFile, contextDraft, contextLoading = false;
const contextTemplate = '# Projektanweisungen\n\n## Projektregeln\n<!-- Welche Konventionen und Grenzen gelten für Änderungen? -->\n\n## Tests und Prüfungen\n<!-- Welche Befehle sollen nach Änderungen ausgeführt werden? -->\n';
const nameOf = path => path.split(/[\\/]/).filter(Boolean).at(-1) || path;
const textOf = content => typeof content === 'string' ? content : (Array.isArray(content) ? content.filter(block => block.type === 'text').map(block => block.text).join('\n\n') : '');
const mk = (tag, cls, text) => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
};
const md = new marked.Marked({ gfm: true });
md.use({ renderer: { html: () => '', image: ({ text }) => `[Bild: ${String(text).replace(/[&<>"']/g, '')}]` } });
function markdown(node, text) {
  const fragment = DOMPurify.sanitize(md.parse(text), {
    RETURN_DOM_FRAGMENT: true,
    ALLOWED_TAGS: ['p', 'br', 'em', 'strong', 'del', 'ul', 'ol', 'li', 'a', 'blockquote', 'pre', 'code', 'hr', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'table', 'thead', 'tbody', 'tr', 'th', 'td'],
    ALLOWED_ATTR: ['href', 'title', 'start'], ALLOW_DATA_ATTR: false, ALLOW_ARIA_ATTR: false,
  });
  for (const link of fragment.querySelectorAll('a')) {
    try {
      const url = new URL(link.getAttribute('href'));
      if (!['https:', 'http:'].includes(url.protocol)) throw new Error();
      link.href = url.href;
    } catch { link.removeAttribute('href'); }
  }
  node.replaceChildren(fragment);
}
function bottom(force = false) {
  const stick = force || scroll.scrollHeight - scroll.clientHeight - scroll.scrollTop < 100;
  return () => { if (stick) scroll.scrollTop = scroll.scrollHeight; };
}
function add(node) { chat.append(node); $('empty').hidden = true; }
function card(type, label) {
  const article = mk('article', type);
  if (label) article.append(mk('div', 'label', label));
  const text = mk('div', 'text');
  article.append(text);
  return { article, text };
}
function notice(text, error = false) {
  const stick = bottom();
  add(mk('article', error ? 'notice error' : 'notice', String(text)));
  stick();
}
function showStatus(text) { $('status').textContent = text; }
function sync() {
  const unavailable = locked || busy || sending || stopping;
  $('open').disabled = unavailable;
  for (const button of $('projects').querySelectorAll('button')) button.disabled = unavailable;
  $('new').disabled = !ready || unavailable;
  $('context-open').disabled = !ready || unavailable;
  modelSelect.disabled = !ready || unavailable || !models.length;
  $('send').disabled = !ready || locked || sending || stopping || !draft.value.trim();
  $('stop').hidden = !busy;
  $('stop').disabled = stopping;
  if ($('send').disabled) queueChoice.hidden = true;
}
function renderModels() {
  const options = [...models];
  const index = options.findIndex(item => item.provider === currentModel?.provider && item.id === currentModel?.id);
  modelSelect.replaceChildren();
  const label = model => `${model.name} · ${model.provider}`;
  if (index < 0) {
    const placeholder = mk('option', '', currentModel ? label(currentModel) : models.length ? 'Modell auswählen' : 'Kein Modell verfügbar');
    placeholder.disabled = true;
    placeholder.value = '';
    modelSelect.append(placeholder);
  }
  for (const [i, model] of options.entries()) {
    const option = mk('option', '', label(model));
    option.value = String(i);
    option.title = `${model.provider}/${model.id}`;
    modelSelect.append(option);
  }
  modelSelect.value = index < 0 ? '' : String(index);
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
function listProjects() {
  $('projects').replaceChildren();
  for (const project of projects) {
    const button = mk('button', 'project');
    button.type = 'button';
    button.title = project;
    if (project === cwd && ready) button.setAttribute('aria-current', 'true');
    button.append(mk('span', '', nameOf(project)), mk('span', '', project));
    button.onclick = () => runChange(() => api.recent(project));
    $('projects').append(button);
  }
  sync();
}
function displayPath() {
  $('title').textContent = cwd ? nameOf(cwd) : 'Arbeitsbereich';
  $('title').title = $('title').textContent;
  $('path').textContent = cwd || 'Kein Projekt geöffnet';
  $('path').title = cwd || '';
  $('empty-copy').textContent = cwd ? 'Beschreibe deine Aufgabe oder stelle eine Frage zum Projekt.' : 'Schreib schon mal deine Nachricht. Zum Senden öffne links einen Projektordner.';
}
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
  $('pending').hidden = !list.childElementCount;
}
function collapseActivity() {
  for (const item of liveDetails) item.open = false;
  liveDetails.clear();
}
function resetChat() {
  chat.replaceChildren();
  $('empty').hidden = false;
  tools.clear();
  liveDetails.clear();
  renderQueue();
  partial = undefined;
}
function apply(state) {
  if (!state) return;
  projects = state.projects || projects;
  if (state.cwd) {
    cwd = state.cwd;
    ready = true;
    busy = state.busy;
    currentModel = state.model;
    models = state.models;
    commands = state.commands;
    renderModels();
    updateCommands();
    resetChat();
    for (const message of state.messages) showMessage(message, false);
    bottom(true)();
  }
  if (state.startupError) notice(state.startupError, true);
  displayPath();
  listProjects();
  showStatus(busy ? 'Pi arbeitet …' : ready ? 'Bereit' : 'Projekt auswählen');
}
async function runChange(action) {
  if (busy || locked || sending || stopping) return;
  locked = true;
  sync();
  try { apply(await action()); }
  catch (error) { notice(error.message, true); }
  finally { locked = false; if (!ready) showStatus('Projekt auswählen'); sync(); }
}
function showTool(id, name, args, live = busy) {
  if (tools.has(id)) return tools.get(id);
  const item = mk('details');
  const heading = mk('summary', '', `Tool · ${name || 'Pi'}`);
  item.append(heading);
  if (args !== undefined) item.append(mk('pre', '', JSON.stringify(args, null, 2)));
  const output = mk('pre');
  output.hidden = true;
  item.append(output);
  if (live) {
    item.open = true;
    liveDetails.add(item);
    heading.onclick = event => { if (liveDetails.has(item)) event.preventDefault(); };
  }
  add(item);
  const tool = { heading, output, name };
  tools.set(id, tool);
  return tool;
}
function showToolOutput(tool, content) {
  tool.output.textContent = textOf(content);
  tool.output.hidden = !tool.output.textContent;
}
function toolResult(id, name, content, failed, live = busy) {
  const tool = showTool(id, name, undefined, live);
  tool.heading.textContent = `Tool · ${tool.name || name}${failed ? ' · Fehler' : ' · fertig'}`;
  showToolOutput(tool, content);
}
function showMessage(message, live = busy) {
  if (!message) return;
  const { role, content } = message;
  if (role === 'assistant') {
    const view = takePartial();
    const text = textOf(content);
    if (text) { markdown(view.text, text); if (!view.article.isConnected) add(view.article); }
    else view.article.remove();
    if (message.errorMessage && message.stopReason !== 'aborted') notice(message.errorMessage, true);
    for (const block of content || []) if (block.type === 'toolCall') showTool(block.id, block.name, block.arguments, live);
  } else if (role === 'user' || (role === 'custom' && message.display)) {
    const view = card('user', role === 'user' ? 'DU' : 'EXTENSION');
    view.text.textContent = textOf(content) || '[Anhang]';
    add(view.article);
  } else if (role === 'toolResult') {
    toolResult(message.toolCallId, message.toolName, content, message.isError, live);
  }
}
function takePartial() {
  const view = partial || card('assistant', 'PI');
  partial = undefined;
  return view;
}
function stream(update) {
  if (!['text_delta', 'text_end'].includes(update?.type)) return;
  if (!partial) partial = { ...card('assistant', 'PI'), blocks: [] };
  const index = update.contentIndex;
  partial.blocks[index] = update.type === 'text_end' ? update.content : (partial.blocks[index] || '') + update.delta;
  if (frame) return;
  frame = requestAnimationFrame(() => {
    frame = undefined;
    if (!partial) return;
    const stick = bottom();
    markdown(partial.text, partial.blocks.filter(Boolean).join('\n\n'));
    if (!partial.article.isConnected) add(partial.article);
    stick();
  });
}
function finishQuestion(value, reply = true) {
  if (!activeQuestion) return;
  const req = activeQuestion;
  activeQuestion = undefined;
  clearTimeout(req.timer);
  ask.close();
  if (reply) api.reply(req.id, value).catch(error => notice(error.message, true));
  showQuestion();
}
function showQuestion() {
  if (activeQuestion) return;
  while (questions.length && questions[0].deadline <= Date.now()) questions.shift();
  const req = questions.shift();
  if (!req) return;
  activeQuestion = req;
  if (req.timeout) req.timer = setTimeout(() => finishQuestion(null, false), Math.max(0, req.deadline - Date.now()));
  $('ask-title').textContent = req.title || 'Pi fragt nach';
  $('ask-message').textContent = req.message || '';
  const body = $('ask-body'), actions = $('ask-actions');
  body.replaceChildren(); actions.replaceChildren();
  const button = (text, fn, primary = false) => {
    const b = mk('button', primary ? 'primary' : 'secondary', text);
    b.type = 'button'; b.onclick = fn; actions.append(b);
  };
  button(req.method === 'confirm' ? 'Nein' : 'Abbrechen', () => finishQuestion(req.method === 'confirm' ? false : null));
  let input;
  if (req.method === 'confirm') button('Ja', () => finishQuestion(true), true);
  else {
    input = mk({ select: 'select', input: 'input', editor: 'textarea' }[req.method]);
    input.setAttribute('aria-label', req.title || 'Antwort');
    if (req.method === 'select') {
      for (const option of req.options || []) { const item = mk('option', '', option); item.value = option; input.append(item); }
    } else {
      input.placeholder = req.placeholder || '';
      input.value = req.prefill || '';
      input.maxLength = 200000;
    }
    body.append(input);
    button('Bestätigen', () => finishQuestion(input.value), true);
    input.onkeydown = event => {
      if (event.key === 'Enter' && req.method !== 'editor') { event.preventDefault(); finishQuestion(input.value); }
    };
  }
  ask.showModal();
  input?.focus();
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
  showStatus('Pi wartet auf deine Auswahl …');
  let timer;
  const finish = (answer, status, reply = false) => {
    if (!choices.delete(event.id)) return;
    clearTimeout(timer);
    form.replaceChildren(mk('p', 'choice-result', event.title), mk('p', 'choice-answer', status));
    if (!choices.size && busy && ready) showStatus('Pi arbeitet …');
    if (reply) api.reply(event.id, answer).catch(error => notice(error.message, true));
  };
  choices.set(event.id, () => finish(null, 'Abgebrochen'));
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
  ownText.onfocus = ownText.oninput = () => { ownChoice.checked = true; updateConfirm(); };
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
  questions.length = 0;
  finishQuestion(null, false);
}
ask.addEventListener('cancel', event => { event.preventDefault(); finishQuestion(null); });
$('open').onclick = () => runChange(() => api.choose());
$('new').onclick = () => runChange(() => api.new());
$('stop').onclick = async () => {
  stopping = true;
  sync();
  try { await api.abort(); } catch (error) { notice(error.message, true); }
  finally { stopping = false; sync(); }
};
function contextDirty() { return contextFile && (contextFile.isNew || contextText.value !== contextFile.original); }
function projectPrefix() { return `${cwd.replace(/[\\/]+$/, '')}\\`; }
function renderContextSelect(selected) {
  const prefix = projectPrefix();
  contextSelect.replaceChildren();
  for (const entry of contextEntries) {
    const local = entry.name.toLowerCase().startsWith(prefix.toLowerCase());
    const option = mk('option', '', local ? entry.name.slice(prefix.length) : entry.name);
    option.value = entry.id;
    contextSelect.append(option);
  }
  if (contextFile?.isNew) {
    const option = mk('option', '', 'AGENTS.md (neu)');
    option.value = contextFile.id;
    contextSelect.append(option);
  }
  if (!contextSelect.options.length) contextSelect.append(mk('option', '', 'Keine AGENTS.md geladen'));
  if (selected) contextSelect.value = selected;
}
function syncEditor() {
  contextSelect.disabled = contextLoading || !contextEntries.length;
  contextText.disabled = contextLoading || !contextFile;
  $('context-close').disabled = contextLoading;
  $('context-create').hidden = !contextDraft || contextFile?.isNew === true;
  $('context-create').disabled = contextLoading;
  $('context-save').disabled = contextLoading || !contextDirty();
  $('context-save').textContent = contextFile?.isNew ? 'Datei anlegen' : 'Speichern';
}
function editorStatus(text) { $('context-status').textContent = text; }
async function openContextFile(id) {
  const entry = contextEntries.find(file => file.id === id);
  contextFile = undefined;
  contextText.value = '';
  $('context-path').textContent = entry ? (entry.name === entry.target ? entry.name : `${entry.name} → ${entry.target}`) : '';
  if (!entry) return;
  const file = await api['context-read'](id);
  contextText.value = file.content;
  contextFile = { id, revision: file.revision, original: contextText.value };
}
$('context-open').onclick = async () => {
  contextFile = undefined;
  contextDraft = null;
  contextEntries = [];
  contextSelect.replaceChildren();
  contextText.value = '';
  $('context-path').textContent = '';
  contextLoading = true;
  syncEditor();
  editorStatus('Dateien werden geladen …');
  contextDialog.showModal();
  try {
    const { files, draft: availableDraft } = await api['context-list']();
    contextEntries = files;
    contextDraft = availableDraft;
    const prefix = projectPrefix().toLowerCase();
    const projectFile = files.find(entry => ['agents.md', 'agents.override.md'].some(name => entry.name.toLowerCase() === prefix + name));
    renderContextSelect(projectFile?.id);
    if (contextEntries.length) {
      await openContextFile(contextSelect.value);
      editorStatus('');
    } else editorStatus('Pi hat für dieses Projekt keine AGENTS.md geladen.');
  } catch (error) { editorStatus(error.message); }
  finally { contextLoading = false; syncEditor(); }
};
$('context-create').onclick = () => {
  if (!contextDraft || contextLoading || (contextDirty() && !window.confirm('Ungespeicherte Änderungen verwerfen?'))) return;
  contextFile = { id: contextDraft.id, isNew: true };
  contextText.value = contextTemplate;
  $('context-path').textContent = contextDraft.name;
  renderContextSelect(contextFile.id);
  editorStatus(contextDraft.fallback ? `Beim Anlegen ersetzt AGENTS.md für Pi die ${contextDraft.fallback} im Projektordner.` : 'Die Datei wird erst mit „Datei anlegen“ gespeichert.');
  syncEditor();
  contextText.focus();
};
contextSelect.onchange = async () => {
  if (contextDirty() && !window.confirm('Ungespeicherte Änderungen verwerfen?')) {
    contextSelect.value = contextFile.id;
    return;
  }
  contextLoading = true;
  syncEditor();
  editorStatus('');
  try {
    const id = contextSelect.value;
    // Remove the provisional entry when switching away from a new-file draft.
    const opening = openContextFile(id);
    renderContextSelect(id);
    await opening;
  } catch (error) { editorStatus(error.message); }
  finally { contextLoading = false; syncEditor(); }
};
contextText.oninput = syncEditor;
function closeContext() {
  if (!contextLoading && (!contextDirty() || window.confirm('Ungespeicherte Änderungen verwerfen?'))) contextDialog.close();
}
$('context-close').onclick = closeContext;
contextDialog.oncancel = event => { event.preventDefault(); closeContext(); };
$('context-save').onclick = async () => {
  if (!contextDirty() || contextLoading) return;
  contextLoading = true;
  syncEditor();
  editorStatus('Datei wird gespeichert …');
  try {
    const result = contextFile.isNew
      ? await api['context-create'](contextFile.id, contextText.value)
      : await api['context-save'](contextFile.id, contextFile.revision, contextText.value);
    if (result.file) {
      contextEntries.push(result.file);
      contextDraft = null;
      contextFile.isNew = false;
      renderContextSelect(result.file.id);
    }
    if (result.state) {
      ({ models, commands, model: currentModel } = result.state);
      renderModels();
    }
    contextFile.original = contextText.value;
    contextFile.revision = result.revision;
    editorStatus(result.warning || (result.file ? 'AGENTS.md wurde angelegt.' : 'Gespeichert.'));
  } catch (error) { editorStatus(error.message); }
  finally { contextLoading = false; syncEditor(); sync(); }
};
modelSelect.onchange = async () => {
  const model = models[Number(modelSelect.value)];
  if (!model || locked || busy || sending || stopping || !ready) return;
  locked = true;
  sync();
  try { currentModel = await api['set-model'](model.provider, model.id); }
  catch (error) { notice(error.message, true); }
  finally { locked = false; renderModels(); sync(); }
};
draft.oninput = () => { updateCommands(); sync(); };
draft.onfocus = () => { updateCommands(); sync(); };
draft.onblur = () => { hideCommands(); sync(); };
draft.onkeydown = event => {
  if (event.isComposing || event.keyCode === 229) return;
  if (!commandMenu.hidden && !event.ctrlKey && !event.altKey && !event.metaKey && !event.shiftKey) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      selectedCommand = (selectedCommand + step + suggestions.length) % suggestions.length;
      markCommand();
      return;
    }
    if (event.key === 'Tab' || event.key === 'Escape') {
      event.preventDefault();
      if (event.key === 'Tab') acceptCommand(selectedCommand);
      else { hideCommands(); sync(); }
      return;
    }
  }
  if (event.key === 'Escape' && !queueChoice.hidden) { event.preventDefault(); queueChoice.hidden = true; return; }
  if (event.key !== 'Enter' || event.altKey) return;
  if (event.ctrlKey || event.metaKey) {
    event.preventDefault();
    if (draft.value.length - (draft.selectionEnd - draft.selectionStart) < draft.maxLength) {
      draft.setRangeText('\n', draft.selectionStart, draft.selectionEnd, 'end');
      updateCommands();
      sync();
    }
  } else if (!event.shiftKey) {
    event.preventDefault();
    if (!event.repeat) $('compose').requestSubmit();
  }
};
chat.onclick = event => {
  const link = event.target.closest('a');
  if (!link) return;
  event.preventDefault();
  if (link.hasAttribute('href')) api.link(link.href).catch(error => notice(error.message, true));
};
async function sendPrompt(queueMode) {
  if ($('send').disabled) return;
  const message = draft.value;
  const name = /^\/([\w.:-]+)(?=\s|$)/.exec(message.trim())?.[1];
  const source = commands.find(command => command.name === name)?.source;
  if ((busy || queueMode) && ['desktop', 'extension'].includes(source)) {
    queueChoice.hidden = true;
    return notice('Diesen Befehl erst ausführen, wenn Pi wieder bereit ist.');
  }
  hideCommands();
  if (busy && !queueMode) {
    queueChoice.hidden = false;
    $('queue-later').focus();
    return;
  }
  queueChoice.hidden = true;
  draft.value = '';
  if (message.trim() === '/model' && models.length) {
    sync();
    modelSelect.focus();
    try { modelSelect.showPicker(); } catch { /* Focus still allows keyboard selection. */ }
    return;
  }
  const desktop = source === 'desktop', wasBusy = busy;
  if (queueMode) draft.focus();
  sending = true;
  if (!wasBusy) {
    busy = !desktop;
    showStatus(desktop ? 'Befehl wird ausgeführt …' : 'Pi arbeitet …');
  }
  sync();
  try {
    const response = await api.prompt(message, queueMode);
    if (response?.disposition === 'handled') {
      if (response.state) apply(response.state);
      if (!ready) return;
      if (typeof response.draft === 'string' && !draft.value) draft.value = response.draft;
      if (response.models) models = response.models;
      if (Object.hasOwn(response, 'model')) currentModel = response.model;
      renderModels();
      busy = Boolean(response.busy ?? response.state?.busy);
      showStatus(busy ? 'Pi arbeitet …' : 'Bereit');
      if (response.text) notice(response.text);
    }
  } catch (error) {
    if (!wasBusy) { busy = false; collapseActivity(); }
    const recovered = draft.value ? `${message}\n\n${draft.value}` : message;
    if (recovered.length <= draft.maxLength) draft.value = recovered;
    else notice(`Nicht gesendet: ${message}`, true);
    showStatus(busy ? 'Pi arbeitet …' : ready ? 'Bereit' : 'Verbindung getrennt');
    notice(error.message, true);
  } finally { sending = false; sync(); }
}
$('compose').onsubmit = event => { event.preventDefault(); void sendPrompt(); };
$('queue-later').onclick = () => sendPrompt('followUp');
$('queue-next').onclick = () => sendPrompt('steer');
$('queue-cancel').onclick = () => { queueChoice.hidden = true; draft.focus(); };
queueChoice.onkeydown = event => {
  if (event.key === 'Escape') { event.preventDefault(); queueChoice.hidden = true; draft.focus(); }
};
api.onEvent(event => {
  const stick = bottom();
  switch (event.type) {
    case 'opening':
      if (cwd && cwd !== event.cwd) {
        drafts.set(cwd, draft.value);
        draft.value = drafts.get(event.cwd) || '';
      }
      cwd = event.cwd;
      ready = false;
      models = []; currentModel = undefined; commands = [];
      renderModels(); hideCommands();
      resetChat(); displayPath(); listProjects(); showStatus('Projekt wird geladen …');
      break;
    case 'snapshot': apply(event.state); break;
    case 'disconnected':
      ready = busy = false;
      models = []; currentModel = undefined; commands = [];
      renderModels(); hideCommands();
      clearQuestionCards();
      collapseActivity();
      renderQueue();
      showStatus('Verbindung getrennt'); listProjects(); notice(event.reason, true);
      break;
    case 'notice': notice(event.text); break;
    case 'agent_start': busy = true; showStatus('Pi arbeitet …'); sync(); break;
    case 'agent_settled': busy = false; collapseActivity(); showStatus(event.aborted ? 'Gestoppt' : 'Bereit'); sync(); break;
    case 'queue_update': renderQueue(event); break;
    case 'questions_cleared': clearQuestionCards(); break;
    case 'compaction_start': showStatus('Pi fasst den Kontext zusammen …'); break;
    case 'compaction_end': if (busy) showStatus('Pi arbeitet …'); break;
    case 'auto_retry_start': showStatus(`Pi versucht es erneut (${event.attempt}/${event.maxAttempts}) …`); break;
    case 'auto_retry_end': if (busy) showStatus('Pi arbeitet …'); break;
    case 'message_update': stream(event.assistantMessageEvent); break;
    case 'message_end': showMessage(event.message); break;
    case 'tool_execution_start': showTool(event.toolCallId, event.toolName, event.args).heading.textContent = `Tool · ${event.toolName} · läuft`; break;
    case 'tool_execution_update': showToolOutput(showTool(event.toolCallId, event.toolName, event.args), event.partialResult?.content); break;
    case 'tool_execution_end': toolResult(event.toolCallId, event.toolName, event.result?.content, event.isError); break;
    case 'extension_error': notice(event.error, true); break;
    case 'extension_ui_request':
      if (event.method === 'choice') showChoice(event);
      else if (['select', 'confirm', 'input', 'editor'].includes(event.method)) {
        questions.push({ ...event, deadline: event.timeout ? Date.now() + event.timeout : Infinity });
        showQuestion();
      } else if (event.method === 'notify') notice(event.message, event.notifyType === 'error');
      else if (event.method === 'set_editor_text') { draft.value = event.text || ''; updateCommands(); sync(); }
      break;
  }
  stick();
});
sync();
runChange(() => api.init());
