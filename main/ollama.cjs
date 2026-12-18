const origin = 'http://127.0.0.1:11434';
const baseUrl = `${origin}/v1`;
const isCloud = id => typeof id === 'string' && /(?:^|[:/-])cloud(?:$|:)/i.test(id);
const remote = model => Boolean(model?.remote_host || model?.remote_model || model?.remote || model?.cloud || model?.details?.remote_host || model?.details?.remote_model);
const validId = id => typeof id === 'string' && id.length <= 256 && /^[\w][\w.-]*(?:\/[\w][\w.-]*)*(?::[\w][\w.-]*)?$/.test(id) && !isCloud(id) && !/:local$/i.test(id);
const positive = value => Number.isSafeInteger(value) && value > 0;
const invalid = () => new Error('Ollama hat ungültige Modelldaten geliefert.');

async function request(path, body, timeout = 4000) {
  const signal = AbortSignal.timeout(timeout);
  try {
    const response = await fetch(`${origin}/api/${path}`, {
      signal, redirect: 'error', ...(body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
    });
    if (!response.ok) throw new Error(response.status === 404 ? 'Das lokale Modell ist nicht mehr verfügbar.' : `Ollama meldet HTTP ${response.status}.`);
    const data = await response.json();
    if (!data || typeof data !== 'object' || Array.isArray(data) || data.error) throw invalid();
    return data;
  } catch (error) {
    if (signal.aborted || error.name === 'TimeoutError') throw new Error('Ollama antwortet nicht rechtzeitig.');
    if (error instanceof SyntaxError) throw invalid();
    if (error instanceof TypeError) throw new Error('Ollama ist nicht erreichbar. Bitte Ollama installieren oder starten.');
    throw error;
  }
}

async function inventory(path) {
  const { models } = await request(path);
  if (!Array.isArray(models) || !models.every(item => typeof (item?.name ?? item?.model) === 'string')) throw invalid();
  return models.filter(item => !remote(item) && validId(item.name ?? item.model) && (!item.model || validId(item.model)));
}
function runningContext(running, id) {
  const value = running.find(item => (item.name ?? item.model) === id)?.context_length;
  return positive(value) ? value : undefined;
}
async function describe(tag, running) {
  const id = tag.name ?? tag.model;
  const info = await request('show', { model: `${id}:local` });
  if (remote(info)) return;
  const capabilities = info.capabilities ?? tag.capabilities;
  if (!Array.isArray(capabilities) || !capabilities.every(value => typeof value === 'string')) throw invalid();
  // model_info.*.context_length is the architecture maximum, not the serving window.
  const configured = Number(info.parameters?.match?.(/^\s*num_ctx\s+(\d+)\s*$/m)?.[1]);
  const context = runningContext(running, id) ?? (positive(info.serving_context_length) ? info.serving_context_length : positive(configured) ? configured : undefined);
  return { id, size: positive(tag.size) ? tag.size : undefined, context, text: capabilities.includes('completion'),
    tools: capabilities.includes('tools'), images: capabilities.includes('vision'), thinking: capabilities.includes('thinking') };
}
async function status() {
  const [{ version }, tags, running] = await Promise.all([request('version'), inventory('tags'), inventory('ps')]);
  if (typeof version !== 'string' || !/^\d+\.\d+[\w.+-]*$/.test(version)) throw invalid();
  const unique = [...new Map(tags.map(tag => [tag.name ?? tag.model, tag])).values()];
  const models = [];
  let failed = 0;
  for (let i = 0; i < unique.length; i += 4) {
    const results = await Promise.allSettled(unique.slice(i, i + 4).map(tag => describe(tag, running)));
    for (const result of results) {
      if (result.status === 'rejected') failed++;
      else if (result.value) models.push(result.value);
    }
  }
  return { version, models, failed };
}
function checkCapabilities(local, project) {
  if (!local?.text) throw new Error('Dieses Modell unterstützt keinen lokalen Textchat.');
  if (project && !local.tools) throw new Error('Ohne Werkzeuge nur in Allgemein oder Temporär verwendbar.');
  if (project && local.context && local.context < 8192) throw new Error('Zu wenig Kontext für Projektwerkzeuge. Bitte Allgemein oder Temporär verwenden.');
}
async function inspect(id, { project = false, load = false } = {}) {
  if (!validId(id)) throw new Error('Ungültiges lokales Modell.');
  const [tags, running] = await Promise.all([inventory('tags'), inventory('ps')]);
  const tag = tags.find(item => (item.name ?? item.model) === id);
  if (!tag) throw new Error('Das lokale Modell ist nicht mehr installiert. Bitte ein anderes Modell auswählen.');
  const local = await describe(tag, running);
  checkCapabilities(local, project);
  // Only an explicit selection may load weights. Status checks never generate or load anything.
  if (!local.context && load) {
    await request('generate', { model: `${id}:local`, prompt: '', stream: false }, 60000);
    local.context = runningContext(await inventory('ps'), id);
    checkCapabilities(local, project);
  }
  if (!local.context) throw new Error('Kontext unbekannt. Das Modell unter „Lokale KI“ erneut auswählen.');
  return local;
}
function isLocalRegistration(model) {
  return model?.provider === 'ollama' && validId(model.id) && model.api === 'openai-completions' && model.baseUrl === baseUrl &&
    model.samplingParams?.model === `${model.id}:local` && Object.values(model.samplingParamsByThinkingLevel || {}).every(params => !Object.hasOwn(params, 'model'));
}
function compatible(model, local) {
  return isLocalRegistration(model) && model.id === local.id && positive(model.contextWindow) && model.contextWindow <= local.context &&
    positive(model.maxTokens) && model.maxTokens <= Math.floor(model.contextWindow / 4) && model.input?.includes('text') &&
    (!model.input.includes('image') || local.images) && (!model.reasoning || local.thinking);
}
async function verifyModel(model, options = {}) {
  if (model?.provider !== 'ollama' || isCloud(model.id)) return;
  if (!isLocalRegistration(model)) throw new Error('Das Modell ist nicht für lokale Anfragen eingerichtet. Bitte unter „Lokale KI“ aktivieren.');
  const local = await inspect(model.id, options);
  if (!compatible(model, local)) throw new Error('Die Pi-Modellgrenzen oder Fähigkeiten stimmen nicht mit Ollama überein. Bitte unter „Lokale KI“ prüfen.');
  return local;
}
async function subagentModels(models, policy) {
  const allowed = new Set(policy.allowed);
  const candidates = models.filter(model => model.provider === 'ollama' && allowed.has(JSON.stringify([model.provider, model.id])) && isLocalRegistration(model));
  if (!candidates.length) return models;
  const catalog = await status().catch(() => null);
  return models.map(model => {
    if (!candidates.includes(model)) return model;
    const local = catalog?.models.find(item => item.id === model.id);
    return { ...model, supportsTools: Boolean(local?.text && local.tools && local.context >= 8192 && compatible(model, local)) };
  });
}
module.exports = { baseUrl, validId, isCloud, status, inspect, isLocalRegistration, compatible, verifyModel, subagentModels };
