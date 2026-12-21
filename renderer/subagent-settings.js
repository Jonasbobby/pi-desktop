(function () {
  const TIERS = [
    { id: 'trivial', short: 'Sehr leicht', full: 'Sehr leichte Aufgaben', desc: 'Mechanische Suche, kleine Dateichecks und einfache Prüfungen.' },
    { id: 'simple', short: 'Leicht', full: 'Leichte Aufgaben', desc: 'Geradlinige Analysen, gezielte Code-Änderungen und Tests.' },
    { id: 'medium', short: 'Mittel', full: 'Mittlere Aufgaben', desc: 'Feature-Umsetzungen und Fehlerbehebungen über mehrere Dateien.' },
    { id: 'complex', short: 'Schwer', full: 'Schwere Aufgaben', desc: 'Architektur-Umbauten, tiefere Reviews und komplexe Fehlersuche.' },
    { id: 'advanced', short: 'Sehr schwer', full: 'Sehr schwere Aufgaben', desc: 'Besonders anspruchsvolle Konzepte und schwierige Entscheidungen.' },
  ];
  const TIER_IDS = TIERS.map(tier => tier.id);

  function emptyTiers() {
    return Object.fromEntries(TIER_IDS.map(id => [id, []]));
  }

  function cloneTiers(tiers) {
    return Object.fromEntries(TIER_IDS.map(id => [id, [...(tiers?.[id] || [])]]));
  }

  function tiersEqual(a, b) {
    return TIER_IDS.every(id => {
      const left = a?.[id] || [], right = b?.[id] || [];
      return left.length === right.length && left.every((key, index) => key === right[index]);
    });
  }

  function policyToTiers(policy) {
    if (policy?.tiers && typeof policy.tiers === 'object' && !Array.isArray(policy.tiers)) {
      return cloneTiers(policy.tiers);
    }
    const tiers = emptyTiers();
    if (!policy || policy.mode !== 'selected') return tiers;
    const allowed = [...new Set((policy.allowed || []).filter(key => typeof key === 'string'))];
    const allowedSet = new Set(allowed);
    const assigned = new Set();
    for (const pair of policy.uses || []) {
      if (!Array.isArray(pair) || pair.length !== 2) continue;
      const [key, level] = pair;
      if (!allowedSet.has(key) || !TIER_IDS.includes(level)) continue;
      assigned.add(key);
      if (!tiers[level].includes(key)) tiers[level].push(key);
    }
    for (const key of allowed) {
      if (assigned.has(key)) continue;
      for (const id of TIER_IDS) {
        if (!tiers[id].includes(key)) tiers[id].push(key);
      }
    }
    return tiers;
  }

  function nearestFilledNeighbor(tiers, tierId) {
    const index = TIER_IDS.indexOf(tierId);
    for (let distance = 1; distance < TIER_IDS.length; distance++) {
      if (index + distance < TIER_IDS.length && tiers[TIER_IDS[index + distance]].length) return TIERS[index + distance];
      if (index - distance >= 0 && tiers[TIER_IDS[index - distance]].length) return TIERS[index - distance];
    }
    return null;
  }

  function parseModelKey(key) {
    try {
      const parts = JSON.parse(key);
      if (Array.isArray(parts) && parts.length === 2) return parts;
    } catch {}
    return ['', key];
  }

  function createSubagentSettings({ api, mk, modelKey, getModels, openSettings, settingsPanelActive, settingsSwitchBlocked }) {
    const openButton = document.getElementById('subagents-open');
    const choice = document.getElementById('subagent-choice');
    const tabsHost = document.getElementById('subagent-tiers');
    const tierTitle = document.getElementById('subagent-tier-title');
    const tierDesc = document.getElementById('subagent-tier-desc');
    const addButton = document.getElementById('subagent-add-model');
    const picker = document.getElementById('subagent-model-picker');
    const pickerSearch = document.getElementById('subagent-picker-search');
    const pickerList = document.getElementById('subagent-picker-list');
    const priorityList = document.getElementById('subagent-tier-list');
    const status = document.getElementById('subagent-status');
    const discardButton = document.getElementById('subagents-discard');
    const saveButton = document.getElementById('subagents-save');

    let savedTiers, draftTiers, activeTier = 'simple', readToken = 0, saving = false, dragIndex = null, justSaved = false;

    if (picker && addButton) {
      picker.popover = 'auto';
      addButton.popoverTargetElement = picker;
      picker.addEventListener('toggle', event => {
        const open = event.newState === 'open';
        addButton.setAttribute('aria-expanded', String(open));
        if (open) {
          pickerSearch.value = '';
          renderPicker();
          pickerSearch.focus({ preventScroll: true });
        }
      });
    }

    const availableModels = () => getModels().filter(model => !model.virtual);
    const modelMap = () => new Map(availableModels().map(model => [modelKey(model), model]));

    function describeKey(key, map) {
      const found = map.get(key);
      if (found) {
        return {
          key,
          name: found.name || found.id,
          provider: found.provider,
          id: found.id,
          local: found.provider?.toLowerCase() === 'ollama',
          missing: false,
        };
      }
      const [provider, id] = parseModelKey(key);
      return { key, name: id || key, provider, id: id || key, local: provider?.toLowerCase() === 'ollama', missing: true };
    }

    function isDirty() {
      return Boolean(draftTiers && savedTiers && !tiersEqual(draftTiers, savedTiers));
    }

    function updateStatus(overrideText) {
      if (!draftTiers) return;
      const dirty = isDirty();
      const unique = new Set(TIER_IDS.flatMap(id => draftTiers[id])).size;
      const filled = TIER_IDS.filter(id => draftTiers[id].length > 0).length;
      saveButton.disabled = saving || !dirty;
      discardButton.disabled = saving || !dirty;
      if (overrideText) {
        status.textContent = overrideText;
        return;
      }
      status.textContent = `${unique} freigegebene Modelle in ${filled} von ${TIERS.length} Stufen.` +
        (dirty ? ' Ungespeicherte Änderungen.' : '');
    }

    function captureRowPositions() {
      return uiMotion.captureRows(priorityList, '.subagent-priority-row', row => row.dataset.modelKey);
    }

    function moveItem(from, to, focusAction) {
      if (!draftTiers || saving) return;
      const list = draftTiers[activeTier];
      if (to < 0 || to >= list.length || from === to) return;
      const previousPositions = captureRowPositions();
      const [moved] = list.splice(from, 1);
      list.splice(to, 0, moved);
      justSaved = false;
      render();
      previousPositions();
      if (focusAction) {
        const row = priorityList.querySelector(`.subagent-priority-row[data-index="${to}"]`);
        const button = row?.querySelector(`button[data-action="${focusAction}"]`);
        if (button && !button.disabled) button.focus({ preventScroll: true });
        else row?.querySelector('button:not(:disabled)')?.focus({ preventScroll: true });
      }
    }

    function removeItem(index) {
      if (!draftTiers || saving) return;
      const list = draftTiers[activeTier];
      if (index < 0 || index >= list.length) return;
      const hadFocus = priorityList.contains(document.activeElement);
      const focusAction = document.activeElement?.dataset?.action;
      const previousPositions = captureRowPositions();
      list.splice(index, 1);
      justSaved = false;
      render();
      previousPositions();
      if (hadFocus) {
        const targetRow = priorityList.querySelector(`.subagent-priority-row[data-index="${Math.min(index, list.length - 1)}"]`);
        const targetButton = (focusAction && targetRow?.querySelector(`button[data-action="${focusAction}"]:not(:disabled)`))
          || targetRow?.querySelector('button[data-action="remove"]')
          || targetRow?.querySelector('button:not(:disabled)');
        (targetButton || addButton)?.focus({ preventScroll: true });
      }
    }

    function renderTabs(map) {
      tabsHost.replaceChildren();
      for (let i = 0; i < TIERS.length; i++) {
        const tier = TIERS[i];
        const list = draftTiers[tier.id];
        const tab = mk('button', 'subagent-tier-tab');
        tab.type = 'button';
        tab.dataset.tier = tier.id;
        tab.setAttribute('role', 'tab');
        tab.setAttribute('aria-selected', String(tier.id === activeTier));
        tab.tabIndex = tier.id === activeTier ? 0 : -1;
        tab.onclick = () => {
          activeTier = tier.id;
          closePicker(false);
          render();
        };
        tab.onkeydown = event => {
          if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
          event.preventDefault();
          const next = TIERS[(i + (event.key === 'ArrowRight' ? 1 : TIERS.length - 1)) % TIERS.length];
          activeTier = next.id;
          closePicker(false);
          render();
          tabsHost.querySelector(`[data-tier="${next.id}"]`)?.focus({ preventScroll: true });
        };

        const top = mk('span', 'subagent-tier-top');
        top.append(mk('span', 'subagent-tier-name', tier.short), mk('span', 'subagent-tier-count', String(list.length)));

        const hint = mk('span', 'subagent-tier-hint');
        if (list.length) {
          hint.textContent = describeKey(list[0], map).name;
        } else {
          const neighbor = nearestFilledNeighbor(draftTiers, tier.id);
          hint.textContent = neighbor ? `→ ${neighbor.short}` : 'Leer';
        }
        tab.append(top, hint);
        tabsHost.append(tab);
      }
    }

    function renderList(map) {
      const tier = TIERS.find(item => item.id === activeTier) || TIERS[0];
      tierTitle.textContent = tier.full;
      tierDesc.textContent = tier.desc;
      const list = draftTiers[tier.id];
      priorityList.replaceChildren();

      if (!list.length) {
        const neighbor = nearestFilledNeighbor(draftTiers, tier.id);
        const empty = mk('div', 'subagent-empty-state');
        empty.append(
          mk('p', '', `Für „${tier.full}“ sind noch keine eigenen Modelle eingetragen.`),
          mk('p', 'usage-note', neighbor
            ? `Aktuell weicht Pi automatisch auf „${neighbor.full}“ aus.`
            : 'Ohne Zuordnung in mindestens einer Stufe starten keine Subagenten.'),
        );
        priorityList.append(empty);
        return;
      }

      list.forEach((key, index) => {
        const info = describeKey(key, map);
        const row = mk('div', `subagent-priority-row${index === 0 ? ' is-primary' : ''}${info.missing ? ' is-missing' : ''}`);
        row.draggable = !saving;
        row.dataset.index = String(index);
        row.dataset.modelKey = key;

        row.addEventListener('dragstart', event => {
          dragIndex = index;
          row.classList.add('is-dragging');
          if (event.dataTransfer) {
            event.dataTransfer.effectAllowed = 'move';
            event.dataTransfer.setData('text/plain', String(index));
          }
        });
        row.addEventListener('dragend', () => {
          dragIndex = null;
          for (const item of priorityList.querySelectorAll('.subagent-priority-row')) {
            item.classList.remove('is-dragging', 'drag-over-top', 'drag-over-bottom');
          }
        });
        row.addEventListener('dragover', event => {
          event.preventDefault();
          if (dragIndex === null) return;
          for (const item of priorityList.querySelectorAll('.subagent-priority-row')) {
            if (item !== row) item.classList.remove('drag-over-top', 'drag-over-bottom');
          }
          if (dragIndex === index) return;
          const rect = row.getBoundingClientRect();
          const before = event.clientY < rect.top + rect.height / 2;
          row.classList.toggle('drag-over-top', before);
          row.classList.toggle('drag-over-bottom', !before);
        });
        row.addEventListener('dragleave', event => {
          if (event.relatedTarget && row.contains(event.relatedTarget)) return;
          row.classList.remove('drag-over-top', 'drag-over-bottom');
        });
        row.addEventListener('drop', event => {
          event.preventDefault();
          if (dragIndex === null || dragIndex === index) return;
          const rect = row.getBoundingClientRect();
          const before = event.clientY < rect.top + rect.height / 2;
          let target = before ? index : index + 1;
          if (dragIndex < target) target--;
          moveItem(dragIndex, target);
        });

        const handle = mk('span', 'subagent-drag-handle', '⋮⋮');
        handle.title = 'Ziehen zum Sortieren';
        handle.setAttribute('aria-hidden', 'true');

        const rank = mk('span', 'subagent-rank', index === 0 ? '1 · Primär' : `${index + 1} · Fallback ${index}`);

        const body = mk('div', 'subagent-model-info');
        const titleLine = mk('div', 'subagent-model-title-line');
        titleLine.append(mk('span', 'subagent-model-name', info.name));
        if (info.local) titleLine.append(mk('span', 'subagent-badge is-local', 'Lokal'));
        if (info.missing) titleLine.append(mk('span', 'subagent-badge is-missing', 'Nicht verfügbar'));
        body.append(titleLine, mk('div', 'subagent-model-sub', `${info.provider}/${info.id}`));

        const controls = mk('div', 'subagent-row-actions');
        const up = mk('button', 'secondary subagent-icon-button', '↑');
        up.type = 'button';
        up.dataset.action = 'up';
        up.title = 'Nach oben';
        up.setAttribute('aria-label', `${info.name} nach oben verschieben`);
        up.disabled = index === 0;
        up.onclick = () => moveItem(index, index - 1, 'up');

        const down = mk('button', 'secondary subagent-icon-button', '↓');
        down.type = 'button';
        down.dataset.action = 'down';
        down.title = 'Nach unten';
        down.setAttribute('aria-label', `${info.name} nach unten verschieben`);
        down.disabled = index === list.length - 1;
        down.onclick = () => moveItem(index, index + 1, 'down');

        const remove = mk('button', 'secondary subagent-icon-button subagent-remove-button', '×');
        remove.type = 'button';
        remove.dataset.action = 'remove';
        remove.title = 'Aus dieser Stufe entfernen';
        remove.setAttribute('aria-label', `${info.name} aus dieser Stufe entfernen`);
        remove.onclick = () => removeItem(index);

        controls.append(up, down, remove);
        row.append(handle, rank, body, controls);
        priorityList.append(row);
      });
    }

    function renderPicker() {
      if (!draftTiers) return;
      const query = pickerSearch.value.trim().toLowerCase();
      const existing = new Set(draftTiers[activeTier]);
      const candidates = availableModels();
      pickerList.replaceChildren();
      if (!candidates.length) {
        pickerList.append(mk('p', 'usage-note subagent-picker-empty', 'Öffne zuerst ein Projekt, um verfügbare Modelle zu laden.'));
        return;
      }
      const matches = candidates.filter(model =>
        `${model.name || ''} ${model.provider} ${model.id}`.toLowerCase().includes(query),
      );
      if (!matches.length) {
        pickerList.append(mk('p', 'usage-note subagent-picker-empty', 'Keine Treffer.'));
        return;
      }
      for (const model of matches) {
        const key = modelKey(model);
        const added = existing.has(key);
        const item = mk('button', 'subagent-picker-item');
        item.type = 'button';
        item.dataset.modelKey = key;
        item.disabled = added;
        item.onclick = () => {
          if (draftTiers[activeTier].includes(key)) return;
          draftTiers[activeTier].push(key);
          justSaved = false;
          render();
          renderPicker();
        };
        const main = mk('span', 'subagent-picker-item-main');
        main.append(
          mk('span', 'subagent-picker-item-name', model.name || model.id),
          mk('span', 'subagent-picker-item-meta', `${model.provider}/${model.id}`),
        );
        const badge = added
          ? mk('span', 'subagent-badge is-added', 'Hinzugefügt')
          : model.provider?.toLowerCase() === 'ollama'
            ? mk('span', 'subagent-badge is-local', 'Lokal')
            : mk('span', 'subagent-badge', '+ Hinzufügen');
        item.append(main, badge);
        pickerList.append(item);
      }
    }

    function render() {
      if (!draftTiers) return;
      const map = modelMap();
      renderTabs(map);
      renderList(map);
      if (picker?.matches(':popover-open')) renderPicker();
      updateStatus(justSaved ? 'Gespeichert.' : undefined);
    }

    function closePicker(restoreFocus = true) {
      if (!picker?.matches(':popover-open')) return false;
      picker.hidePopover();
      if (restoreFocus) addButton.focus({ preventScroll: true });
      return true;
    }

    pickerSearch.oninput = renderPicker;

    discardButton.onclick = () => {
      if (!savedTiers || saving) return;
      const previousPositions = captureRowPositions();
      draftTiers = cloneTiers(savedTiers);
      justSaved = false;
      closePicker(false);
      render();
      previousPositions();
    };

    saveButton.onclick = async () => {
      if (!draftTiers || saving || saveButton.disabled) return;
      saving = true;
      closePicker(false);
      choice.inert = true;
      saveButton.disabled = true;
      discardButton.disabled = true;
      try {
        const saved = await api['subagent-policy-save']({ mode: 'selected', tiers: cloneTiers(draftTiers) });
        savedTiers = policyToTiers(saved);
        draftTiers = cloneTiers(savedTiers);
        justSaved = true;
        render();
      } catch (error) {
        status.textContent = error.message;
      } finally {
        saving = false;
        choice.inert = false;
        updateStatus(justSaved ? 'Gespeichert.' : undefined);
      }
    };

    openButton.onclick = async () => {
      if (settingsSwitchBlocked('subagents')) return;
      const read = ++readToken;
      savedTiers = undefined;
      draftTiers = undefined;
      justSaved = false;
      closePicker(false);
      choice.hidden = true;
      saveButton.disabled = true;
      discardButton.disabled = true;
      status.textContent = 'Einstellung wird geladen …';
      openSettings('subagents');
      try {
        const policy = await api['subagent-policy']();
        if (read !== readToken || !settingsPanelActive('subagents')) return;
        savedTiers = policyToTiers(policy);
        draftTiers = cloneTiers(savedTiers);
        choice.hidden = false;
        render();
      } catch (error) {
        if (read === readToken) status.textContent = error.message;
      }
    };

    return {
      refresh() { if (draftTiers && settingsPanelActive('subagents')) render(); },
      isSaving: () => saving,
      closePicker,
    };
  }

  globalThis.createSubagentSettings = createSubagentSettings;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { createSubagentSettings, policyToTiers, nearestFilledNeighbor, TIERS };
  }
})();
