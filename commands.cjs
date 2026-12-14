const builtins = Object.fromEntries([
  ['model', 'Modell auswählen: /model [anbieter/modell]'],
  ['thinking', 'Denkstufe anzeigen oder ändern: /thinking [stufe]'],
  ['new', 'Neuen Chat starten'],
  ['resume', 'Einen früheren Desktop-Chat öffnen'],
  ['name', 'Chatnamen anzeigen oder ändern: /name [name]'],
  ['session', 'Statistik zum aktuellen Chat anzeigen'],
  ['fork', 'Chat vor einer früheren Nachricht abzweigen'],
  ['clone', 'Den aktuellen Chat duplizieren'],
  ['compact', 'Chatkontext zusammenfassen: /compact [anweisungen]'],
  ['copy', 'Letzte Pi-Antwort kopieren'],
  ['export', 'Chat als HTML speichern'],
  ['hotkeys', 'Tastenkürzel anzeigen'],
  ['changelog', 'Versionshinweise anzeigen'],
  ['reload', 'Pi und die Befehlsliste neu laden'],
  ['quit', 'Pi Desktop beenden'],
  ['settings', 'Pi-Einstellungen öffnen', true],
  ['scoped-models', 'Modellzyklus konfigurieren', true],
  ['login', 'Bei einem Modellanbieter anmelden: /login [anbieter]'],
  ['logout', 'Bei einem Modellanbieter abmelden: /logout [anbieter]'],
  ['llama', 'llama.cpp-Modelle verwalten', true],
  ['tree', 'Im Sitzungsbaum navigieren', true],
  ['import', 'JSONL-Sitzung importieren', true],
  ['share', 'Chat hochladen und teilen', true],
  ['bug', 'Fehlerbericht vorbereiten', true],
  ['trust', 'Projektvertrauen verwalten', true],
  ['mcp', 'MCP-Server verwalten', true],
].map(([name, description, unavailable = false]) => [name, { name, description, source: 'desktop', unavailable }]));

function commandList(resources) {
  const commands = new Map(Object.entries(builtins));
  for (const { name, description, source } of resources) {
    if (!commands.has(name)) commands.set(name, { name, description, source });
  }
  return [...commands.values()];
}

// Only recognize slash commands at the start; paths such as /src/app are ordinary text.
function parseCommand(message) {
  const match = /^\/([\w.:-]+)(?=\s|$)\s*([\s\S]*)$/.exec(message.trim());
  return match && { name: match[1], args: match[2] };
}

function modelInfo(model) {
  if (!model?.id || !model.provider || (model.id === 'unknown' && model.provider === 'unknown')) return;
  return {
    id: model.id, provider: model.provider, name: model.name || model.id,
    ...(Array.isArray(model.input) && { supportsImages: model.input.includes('image') }),
    ...(model.api === 'pi-virtual' && { virtual: true }),
  };
}
function modelUsageInfo(model, thinking) {
  const info = modelInfo(model);
  if (!info) return null;
  const tokenLimit = value => Number.isSafeInteger(value) && value > 0 ? value : undefined;
  // Some catalogs use zero for an unknown price. Only show known positive base rates.
  const prices = Object.fromEntries(['input', 'output', 'cacheRead', 'cacheWrite']
    .filter(key => Number.isFinite(model.cost?.[key]) && model.cost[key] > 0)
    .map(key => [key, model.cost[key]]));
  return {
    ...info, contextWindow: tokenLimit(model.contextWindow), maxOutput: tokenLimit(model.maxTokens),
    prices, tieredPrices: Boolean(model.cost?.tiers?.length), thinking,
  };
}
function findModel(models, query) {
  const key = query.toLowerCase();
  const exact = models.filter(model => `${model.provider}/${model.id}`.toLowerCase() === key);
  return exact.length ? exact : models.filter(model => model.id.toLowerCase() === key);
}

module.exports = { builtins, commandList, parseCommand, modelInfo, modelUsageInfo, findModel };
