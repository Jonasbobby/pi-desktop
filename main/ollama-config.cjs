const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { baseUrl, validId } = require('./ollama.cjs');

const record = value => value && typeof value === 'object' && !Array.isArray(value);
function registration(local) {
  const { id, context: contextWindow, images, thinking } = local;
  if (!validId(id) || !local.text || !Number.isSafeInteger(contextWindow) || contextWindow < 2048) throw new Error('Das lokale Modell hat keinen ausreichend großen bestätigten Kontext.');
  const maxTokens = Math.min(4096, Math.floor(contextWindow / 4));
  // Qwen via Ollama OpenAI endpoint only outputs text with reasoning_effort: 'none'.
  // Map all levels to 'none' so Pi sends the working value; user can still choose 'off'.
  const map = thinking ? { off: 'none', minimal: 'none', low: 'none', medium: 'none', high: 'none', xhigh: 'none', max: 'none' } : {};
  const model = {
    id, contextWindow, maxTokens, input: images ? ['text', 'image'] : ['text'], reasoning: thinking,
    // Keep Pi's stable ID for sessions and permissions. Only the wire request uses Ollama's local-only suffix.
    samplingParams: { model: `${id}:local` },
    compat: { maxTokensField: 'max_tokens', supportsReasoningEffort: thinking },
    ...(thinking && { thinkingLevelMap: map }),
  };
  const compaction = { reserveTokens: Math.min(8192, Math.floor(contextWindow * 3 / 8)), keepRecentTokens: Math.min(12000, Math.floor(contextWindow / 4)) };
  return { model, compaction };
}
function configure(config, settings, locals) {
  config.providers ??= {};
  if (!record(config.providers)) throw new Error('Ungültige Pi-Anbieterkonfiguration.');
  // Pi requires a nonempty placeholder for OpenAI-compatible servers. Ollama does not require credentials.
  const provider = config.providers.ollama ??= { baseUrl, api: 'openai-completions', apiKey: 'ollama', models: [] };
  if (provider.baseUrl !== baseUrl || provider.api !== 'openai-completions' || !Array.isArray(provider.models)) {
    throw new Error('Der vorhandene Ollama-Anbieter verwendet eine andere Konfiguration. Es wurde nichts geändert.');
  }
  settings.compaction ??= {};
  if (!record(settings.compaction)) throw new Error('Ungültige Pi-Komprimierungseinstellungen.');
  const overrides = settings.compaction.modelOverrides ??= {};
  if (!record(overrides)) throw new Error('Ungültige modellbezogene Pi-Komprimierungseinstellungen.');
  for (const local of locals) {
    const { model, compaction } = registration(local);
    const entries = provider.models.filter(item => item?.id === model.id);
    const existing = entries[0];
    const key = `ollama/${model.id}`;
    const diffFields = existing ? Object.entries(model).filter(([field, value]) => field !== 'thinkingLevelMap' && JSON.stringify(existing[field]) !== JSON.stringify(value)) : [];
    if (entries.length > 1 || provider.models.some(item => item?.id === `${model.id}:local`) ||
        (existing && existing._launch !== true && diffFields.length) ||
        (existing?.baseUrl && existing.baseUrl !== baseUrl) || existing?.samplingParamsByThinkingLevel ||
        (Object.hasOwn(overrides, key) && !Object.entries(compaction).every(([field, value]) => overrides[key]?.[field] === value))) {
      throw new Error('Eigene oder doppelte Modelleinstellungen vorhanden. Bitte die Pi-Konfiguration manuell prüfen.');
    }
    if (existing) {
      Object.assign(existing, model);
      delete existing._launch;
    } else provider.models.push(model);
    overrides[key] ??= compaction;
  }
}
function load(file) {
  try {
    const stat = fs.lstatSync(file, { throwIfNoEntry: false });
    if (!stat) return { file, data: {} };
    if (!stat.isFile()) throw new Error();
    const original = fs.readFileSync(file, 'utf8');
    const data = JSON.parse(original);
    if (!record(data)) throw new Error();
    return { file, original, data };
  } catch { throw new Error(`${path.basename(file)} konnte nicht sicher gelesen werden.`); }
}
function saveRegistrations(directory, locals) {
  const models = load(path.join(directory, 'models.json')), settings = load(path.join(directory, 'settings.json'));
  configure(models.data, settings.data, locals);
  const suffix = randomUUID();
  const changes = [settings, models].filter(item => item.original === undefined || JSON.stringify(JSON.parse(item.original)) !== JSON.stringify(item.data));
  const written = [];
  try {
    for (const item of changes) {
      item.temp = `${item.file}.${suffix}.tmp`;
      if (item.original !== undefined) fs.writeFileSync(`${item.file}.${suffix}.bak`, item.original, { mode: 0o600, flag: 'wx', flush: true });
      item.next = JSON.stringify(item.data, null, 2) + '\n';
      fs.writeFileSync(item.temp, item.next, { mode: 0o600, flag: 'wx', flush: true });
    }
    for (const item of changes) {
      if (load(item.file).original !== item.original) throw new Error();
      fs.renameSync(item.temp, item.file);
      written.push(item);
    }
    return changes.length > 0;
  } catch {
    for (const item of written.reverse()) {
      if (fs.readFileSync(item.file, 'utf8') !== item.next) continue;
      if (item.original === undefined) fs.unlinkSync(item.file);
      else fs.renameSync(`${item.file}.${suffix}.bak`, item.file);
    }
    throw new Error('Die Pi-Konfiguration konnte nicht sicher gespeichert werden. Bitte die Dateien und Sicherungen prüfen.');
  } finally {
    for (const item of changes) if (item.temp) fs.rmSync(item.temp, { force: true });
  }
}
module.exports = { registration, saveRegistrations };
