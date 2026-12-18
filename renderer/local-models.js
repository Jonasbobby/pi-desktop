(function () {
  const formatSize = bytes => !Number.isFinite(bytes) ? 'Größe unbekannt'
    : bytes < 1024 ** 3 ? `${Math.round(bytes / 1024 ** 2)} MiB` : `${(bytes / 1024 ** 3).toLocaleString('de-DE', { maximumFractionDigits: 2 })} GiB`;
  const message = error => error?.message?.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') || 'Ollama ist nicht erreichbar.';

  function createLocalModels({ api, select, current, blocked, project }) {
    const list = document.getElementById('local-models-list');
    const status = document.getElementById('local-models-status');
    const version = document.getElementById('local-models-version');
    const reload = document.getElementById('local-refresh');
    let pending = false;

    function sync() {
      reload.disabled = pending;
      for (const button of list.querySelectorAll('button[data-model-id]')) {
        const active = button.dataset.modelId === current() && button.dataset.enabled === 'true';
        button.setAttribute('aria-pressed', String(active));
        button.classList.toggle('is-active', active);
        button.textContent = active ? 'Aktiv' : button.dataset.enabled === 'true' ? 'Auswählen' : 'In Pi aktivieren';
        button.disabled = active || pending || blocked() || button.dataset.unavailable === 'true';
      }
    }

    function card(model) {
      const item = document.createElement('article');
      item.className = 'local-model-card';
      item.setAttribute('role', 'listitem');
      const title = document.createElement('h4');
      title.textContent = model.id;
      const details = document.createElement('p');
      details.className = 'usage-note';
      const context = model.context ? model.context.toLocaleString('de-DE') : 'unbekannt';
      const note = !model.text ? 'Kein Textchat' : !model.tools || (model.context ?? model.configuredContext) < 8192 ? 'Nur Allgemein und Temporär' : '';
      details.textContent = [formatSize(model.size), `Kontext ${context}`, model.tools ? 'Werkzeuge' : 'Ohne Werkzeuge',
        model.images && 'Bilder', model.thinking && 'Denken', note].filter(Boolean).join(' · ');
      const button = document.createElement('button');
      button.type = 'button';
      button.className = model.enabled ? 'secondary' : 'primary';
      button.dataset.modelId = model.id;
      button.dataset.enabled = String(model.enabled);
      button.dataset.unavailable = String(!model.text || Boolean(note && project()));
      button.addEventListener('click', async () => {
        if (pending || blocked()) return;
        pending = true;
        sync();
        status.textContent = `${model.id} wird geprüft …`;
        try {
          if (await select(model)) {
            pending = false;
            return refresh();
          }
          status.textContent = 'Modellauswahl abgebrochen.';
        } catch (error) { status.textContent = message(error); }
        pending = false;
        sync();
      });
      item.append(title, details, button);
      return item;
    }

    async function refresh() {
      if (pending) return;
      pending = true;
      list.replaceChildren();
      version.hidden = true;
      status.textContent = 'Lokale Modelle werden geladen …';
      sync();
      try {
        const result = await api['ollama-status']();
        version.textContent = `Ollama ${result.version} · Verbunden`;
        version.hidden = false;
        const count = result.models.length;
        status.textContent = count ? `${count} ${count === 1 ? 'lokales Modell' : 'lokale Modelle'} gefunden.` : 'Keine lokalen Modelle gefunden.';
        if (result.failed) status.textContent += ` Nicht überprüfbar: ${result.failed}.`;
        list.append(...result.models.map(card));
      } catch (error) { status.textContent = message(error); }
      finally { pending = false; sync(); }
    }

    reload.onclick = refresh;
    return { refresh, sync };
  }
  window.createLocalModels = createLocalModels;
})();
