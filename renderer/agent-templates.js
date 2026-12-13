function createAgentTemplatesPanel({ api, confirmAction, thinkingLabels, onChange }) {
  const $ = id => document.getElementById(id);
  const list = $('template-select'), form = $('template-form'), name = $('template-name');
  const thinking = $('template-thinking'), instructions = $('template-instructions');
  const add = $('template-new'), remove = $('template-delete'), discard = $('template-discard'), save = $('template-save');
  const status = text => { $('templates-status').textContent = text; };
  const key = model => JSON.stringify([model.provider, model.id]);
  const blank = () => ({ id: null, name: '', provider: '', modelId: '', thinkingLevel: '', instructions: '' });
  const sameModel = (a, b) => a.provider === b.provider && a.modelId === b.modelId && a.thinkingLevel === b.thinkingLevel;
  let templates = [], catalog = [], baseline, selectedModel, listLoaded = false, catalogError = '';
  let loading, writing, confirming = false, repairId;

  const modelPicker = createPicker($('template-model'), {
    label: 'Modell für die Vorlage', placeholder: 'Modelle durchsuchen …', emptyBrowse: 'Keine verfügbaren Modelle',
    onSelect(id) {
      selectedModel = catalog.find(model => key(model) === id);
      renderOptions(thinking.value, false);
      changed();
    },
  });
  function readDraft() {
    return { id: baseline.id, revision: baseline.revision, name: name.value.trim(), provider: selectedModel?.provider ?? '', modelId: selectedModel?.id ?? '',
      thinkingLevel: thinking.value, instructions: instructions.value };
  }
  function isDirty() {
    if (!baseline) return false;
    const draft = readDraft();
    return draft.name !== baseline.name || draft.instructions !== baseline.instructions || !sameModel(draft, baseline);
  }
  function renderList() {
    list.replaceChildren(new Option(templates.length ? 'Gespeicherte Vorlage auswählen …' : 'Noch keine Vorlagen', ''),
      ...templates.map(template => new Option(template.name, template.id)));
    list.value = baseline?.id ?? '';
  }
  function availableModel() {
    return selectedModel && catalog.find(model => key(model) === key(selectedModel));
  }
  function renderOptions(preferred, keepUnavailable = true) {
    const model = availableModel();
    modelPicker.set(catalog.map(item => ({ id: key(item), label: item.name, selectedLabel: `${item.name} (${item.provider})`,
      detail: `${item.provider}/${item.id}` })), selectedModel && key(selectedModel), selectedModel && {
      label: `${selectedModel.provider}/${selectedModel.id}`, detail: catalogError ? 'Nicht geprüft' : 'Nicht verfügbar',
    });
    const levels = model?.levels ?? [];
    const options = levels.map(level => new Option(thinkingLabels[level] ?? level, level));
    if (preferred && !levels.includes(preferred) && keepUnavailable) {
      const fallback = new Option(`${thinkingLabels[preferred] ?? preferred} (${catalogError ? 'nicht geprüft' : 'nicht verfügbar'})`, preferred);
      fallback.disabled = true;
      options.unshift(fallback);
    }
    thinking.replaceChildren(...options);
    thinking.value = options.some(item => item.value === preferred) ? preferred : levels[0] ?? '';
    sync();
  }
  function fill(template) {
    baseline = template;
    selectedModel = template?.modelId ? { provider: template.provider, id: template.modelId } : undefined;
    name.value = template?.name ?? '';
    instructions.value = template?.instructions ?? '';
    renderList();
    renderOptions(template?.thinkingLevel);
  }
  function sync() {
    const blocked = Boolean(loading || writing || confirming), model = availableModel(), dirty = isDirty();
    list.disabled = blocked || !templates.length;
    add.disabled = blocked || !listLoaded;
    form.hidden = !baseline;
    name.disabled = instructions.disabled = blocked;
    modelPicker.disable(blocked || !baseline || !catalog.length);
    thinking.disabled = blocked || !model;
    remove.hidden = !baseline?.id;
    remove.disabled = blocked;
    discard.hidden = !dirty;
    discard.disabled = blocked;
    const draft = baseline && readDraft();
    const validChoice = (baseline?.id && sameModel(baseline, draft)) || model?.levels.includes(draft?.thinkingLevel);
    save.disabled = blocked || !listLoaded || !dirty || !draft?.name || !validChoice;
    const hint = $('template-model-status');
    const message = loading ? 'Modelloptionen werden geladen …' : catalogError || (!catalog.length ? 'Keine Modelle verfügbar. Verbinde zuerst einen Anbieter.'
      : selectedModel && !model ? 'Dieses Modell ist nicht mehr verfügbar. Wähle bei Bedarf ein anderes.'
        : model && !model.levels.includes(thinking.value) ? 'Die gespeicherte Denkstufe ist für dieses Modell nicht mehr verfügbar.' : '');
    hint.textContent = message;
    hint.hidden = !message;
  }
  function changed() {
    status(isDirty() ? 'Änderungen nicht gespeichert.' : '');
    sync();
  }
  async function canDiscard() {
    if (!isDirty()) return true;
    confirming = true;
    sync();
    try { return await confirmAction('Änderungen verwerfen?', 'Die ungespeicherten Änderungen an der Agentenvorlage gehen verloren.', 'Verwerfen', true); }
    finally { confirming = false; sync(); }
  }
  add.onclick = async () => {
    if (isDirty() && !await canDiscard()) return;
    fill(blank());
    status('');
    name.focus();
  };
  list.onchange = async () => {
    const id = list.value;
    if (isDirty() && !await canDiscard()) { list.value = baseline?.id ?? ''; return; }
    fill(templates.find(template => template.id === id));
    status('');
  };
  name.oninput = instructions.oninput = thinking.onchange = changed;
  discard.onclick = async () => {
    if (!await canDiscard()) return;
    fill(baseline?.id ? baseline : undefined);
    status('Änderungen verworfen.');
  };
  function perform(action) {
    if (writing) return writing;
    writing = Promise.resolve().then(action).catch(error => { status(error.message); return false; })
      .finally(() => { writing = undefined; sync(); });
    sync();
    return writing;
  }
  function saveDraft() {
    if (writing) return writing;
    if (save.disabled) return false;
    const draft = readDraft();
    return perform(async () => {
      status('Vorlage wird gespeichert …');
      const result = await api['agent-template-save'](draft);
      templates = result.templates;
      onChange(templates);
      fill(templates.find(template => template.id === result.id));
      status('Vorlage gespeichert.');
      return true;
    });
  }
  form.onsubmit = event => { event.preventDefault(); void saveDraft(); };
  remove.onclick = () => {
    if (!baseline?.id) return;
    const template = baseline;
    void perform(async () => {
      if (!await confirmAction('Agentenvorlage löschen?', `„${template.name}“ wird aus deinen Vorlagen entfernt. Chats und Projektanweisungen bleiben erhalten.`, 'Löschen', true)) return false;
      templates = await api['agent-template-delete'](template.id);
      onChange(templates);
      fill(templates[0]);
      status('Vorlage gelöscht.');
      return true;
    });
  };

  function open(id) {
    if (typeof id === 'string') repairId = id;
    if (writing || loading) return;
    status('Vorlagen werden geladen …');
    loading = Promise.allSettled([api['agent-templates-list'](), api['agent-template-models']()]).then(([saved, choices]) => {
      if (saved.status === 'fulfilled') { templates = saved.value; listLoaded = true; onChange(templates); }
      else listLoaded = false;
      catalog = choices.status === 'fulfilled' ? choices.value : [];
      catalogError = choices.status === 'rejected' ? choices.reason.message : '';
      if (!isDirty() && listLoaded) {
        const repair = repairId && templates.find(template => template.id === repairId);
        const existing = templates.find(template => template.id === baseline?.id);
        fill(repair || existing || (baseline?.id === null ? baseline : templates[0]));
      } else { renderList(); renderOptions(thinking.value); }
      repairId = undefined;
      status(saved.status === 'rejected' ? saved.reason.message : isDirty() ? 'Änderungen nicht gespeichert.' : '');
    }).finally(() => { loading = undefined; sync(); });
    sync();
  }
  fill();
  return { open, saveDraft, isDirty, pending: () => writing, closePicker: modelPicker.close };
}
