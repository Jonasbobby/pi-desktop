(() => {
  const DEFAULT_RANGE = { low: 110, typical: 150, high: 220 };

  function formatMemory(mb) {
    if (!Number.isFinite(mb) || mb <= 0) return '—';
    if (mb >= 1024) return `${(mb / 1024).toFixed(1).replace('.', ',')} GB`;
    return `${Math.round(mb)} MB`;
  }

  function describeCount(count) {
    if (count <= 1) return 'Nur das aktive Projekt bleibt geladen. Projektwechsel starten Pi jedes Mal neu.';
    const bg = count - 1;
    return `Aktives Projekt + bis zu ${bg} ${bg === 1 ? 'Projekt' : 'Projekte'} im Hintergrund für sofortigen Wechsel.`;
  }

  function createPerformanceSettings({ api, mk }) {
    const slider = document.getElementById('performance-max-projects');
    const output = document.getElementById('performance-max-value');
    const modeSummary = document.getElementById('performance-mode-summary');
    const ramValue = document.getElementById('performance-ram-value');
    const ramDetail = document.getElementById('performance-ram-detail');
    const ramFill = document.getElementById('performance-ram-fill');
    const liveTotal = document.getElementById('performance-live-total');
    const loadedList = document.getElementById('performance-loaded-list');
    const idleNote = document.getElementById('performance-idle-note');
    const status = document.getElementById('performance-status');
    const clearButton = document.getElementById('performance-clear-pool');
    const refreshButton = document.getElementById('performance-refresh');

    let current = null;
    let saving = false;
    let loading = false;

    function estimateFor(count) {
      const range = current?.estimatedPerProjectMb || DEFAULT_RANGE;
      const lowMb = count * (range.low || DEFAULT_RANGE.low);
      const typicalMb = count * (range.typical || DEFAULT_RANGE.typical);
      const highMb = count * (range.high || DEFAULT_RANGE.high);
      const avg = current?.measuredAverageMb;
      const calibratedMb = Number.isFinite(avg) && avg > 0 ? Math.round(count * avg) : null;
      return { lowMb, typicalMb, highMb, calibratedMb };
    }

    function renderEstimate(count) {
      output.textContent = `${count} ${count === 1 ? 'Projekt' : 'Projekte'}`;
      modeSummary.textContent = describeCount(count);
      const estimate = estimateFor(count);
      const systemMb = current?.systemMemoryMb || 0;
      const headlineMb = estimate.calibratedMb ?? estimate.typicalMb;
      ramValue.textContent = `ca. ${formatMemory(estimate.lowMb)} – ${formatMemory(estimate.highMb)}`;
      const parts = [];
      if (estimate.calibratedMb) {
        parts.push(`Richtwert nach aktuellem Projekt: ~${formatMemory(estimate.calibratedMb)}`);
      } else {
        parts.push(`Richtwert: ~${formatMemory(estimate.typicalMb)} (~${formatMemory((current?.estimatedPerProjectMb?.typical) || DEFAULT_RANGE.typical)} pro Projekt)`);
      }
      if (systemMb > 0) {
        const percent = Math.min(100, (headlineMb / systemMb) * 100);
        parts.push(`entspricht ~${percent < 1 ? '< 1' : percent.toFixed(1).replace('.', ',')} % von ${formatMemory(systemMb)} System-RAM`);
        ramFill.style.width = `${Math.max(4, Math.min(100, percent * 2.5))}%`;
        ramFill.classList.toggle('is-high', percent >= 20);
      } else {
        ramFill.style.width = `${Math.round((count / 6) * 100)}%`;
        ramFill.classList.remove('is-high');
      }
      ramDetail.textContent = parts.join(' · ');
    }

    function renderLoaded() {
      loadedList.replaceChildren();
      const items = [];
      if (current?.activeProject) items.push({ ...current.activeProject, role: 'active' });
      for (const item of current?.pooledProjects || []) items.push({ ...item, role: 'pooled' });
      if (current?.totalMeasuredMb) {
        liveTotal.textContent = `Aktuell gemessen: ${formatMemory(current.totalMeasuredMb)} (${items.length} ${items.length === 1 ? 'Prozess' : 'Prozesse'})`;
      } else if (items.length) {
        liveTotal.textContent = `${items.length} ${items.length === 1 ? 'Projektprozess' : 'Projektprozesse'} geladen`;
      } else {
        liveTotal.textContent = 'Aktuell ist kein Projektprozess geladen.';
      }
      if (!items.length) {
        loadedList.append(mk('p', 'usage-note performance-empty', 'Derzeit sind keine Projekte im Speicher geladen.'));
      } else {
        for (const item of items) {
          const row = mk('div', `performance-project-row${item.role === 'active' ? ' is-active' : ''}`);
          const info = mk('div', 'performance-project-info');
          const titleLine = mk('div', 'performance-project-title-line');
          titleLine.append(
            mk('span', 'performance-project-name', item.label || 'Projekt'),
            mk('span', `subagent-badge${item.role === 'active' ? ' is-added' : ''}`, item.role === 'active' ? 'Aktiv' : 'Im Hintergrund'),
          );
          info.append(titleLine);
          if (item.cwd) info.append(mk('span', 'performance-project-path', item.cwd));
          const mem = mk('span', 'performance-project-ram', item.memoryMb ? formatMemory(item.memoryMb) : '—');
          row.append(info, mem);
          loadedList.append(row);
        }
      }
      const pooledCount = current?.pooledProjects?.length || 0;
      clearButton.disabled = saving || loading || pooledCount === 0;
      if (current?.idleTimeoutMinutes) {
        idleNote.textContent = `Inaktive Hintergrund-Projekte werden nach ${current.idleTimeoutMinutes} Minuten automatisch entladen. Projekte mit MCP-Servern oder großen Erweiterungen können zusätzlich Arbeitsspeicher nutzen.`;
      }
    }

    function applyStatus(data) {
      current = data;
      slider.min = String(data.minLoadedProjects || 1);
      slider.max = String(data.maxAllowedProjects || 6);
      slider.value = String(data.maxLoadedProjects || 3);
      renderEstimate(Number(slider.value));
      renderLoaded();
    }

    async function refresh() {
      if (loading) return;
      loading = true;
      slider.disabled = refreshButton.disabled = clearButton.disabled = true;
      status.textContent = 'Speicherstatus wird geladen …';
      try {
        const data = await api['performance-settings-get']();
        applyStatus(data);
        status.textContent = '';
      } catch (error) {
        status.textContent = error?.message || 'Leistungseinstellungen konnten nicht geladen werden.';
      } finally {
        loading = false;
        slider.disabled = refreshButton.disabled = saving;
        clearButton.disabled = saving || !(current?.pooledProjects?.length);
      }
    }

    async function save(nextCount) {
      if (saving) return;
      saving = true;
      slider.disabled = refreshButton.disabled = clearButton.disabled = true;
      status.textContent = 'Einstellung wird gespeichert …';
      try {
        const data = await api['performance-settings-save']({ maxLoadedProjects: nextCount });
        applyStatus(data);
        status.textContent = `Gespeichert: maximal ${data.maxLoadedProjects} ${data.maxLoadedProjects === 1 ? 'Projekt' : 'Projekte'} gleichzeitig geladen.`;
      } catch (error) {
        if (current) {
          slider.value = String(current.maxLoadedProjects);
          renderEstimate(current.maxLoadedProjects);
        }
        status.textContent = error?.message || 'Einstellung konnte nicht gespeichert werden.';
      } finally {
        saving = false;
        slider.disabled = refreshButton.disabled = false;
        clearButton.disabled = !(current?.pooledProjects?.length);
      }
    }

    async function clearPool() {
      if (saving) return;
      saving = true;
      slider.disabled = refreshButton.disabled = clearButton.disabled = true;
      status.textContent = 'Hintergrund-Projekte werden entladen …';
      try {
        const data = await api['project-pool-clear']();
        applyStatus(data);
        status.textContent = 'Alle Hintergrund-Projekte wurden entladen.';
      } catch (error) {
        status.textContent = error?.message || 'Hintergrund-Projekte konnten nicht entladen werden.';
      } finally {
        saving = false;
        slider.disabled = refreshButton.disabled = false;
        clearButton.disabled = !(current?.pooledProjects?.length);
      }
    }

    slider.addEventListener('input', () => {
      renderEstimate(Number(slider.value));
    });
    slider.addEventListener('change', () => {
      void save(Number(slider.value));
    });
    refreshButton.addEventListener('click', () => { void refresh(); });
    clearButton.addEventListener('click', () => { void clearPool(); });

    renderEstimate(Number(slider.value) || 3);

    return {
      refresh,
      isSaving: () => saving,
    };
  }

  globalThis.createPerformanceSettings = createPerformanceSettings;
  if (typeof module === 'object' && module.exports) {
    module.exports = { createPerformanceSettings, formatMemory, describeCount };
  }
})();
