const modes = ['provider', 'selected', 'all'];
const modelKey = model => JSON.stringify([model.provider, model.id]);
function isModelKey(key) {
  if (typeof key !== 'string' || key.length > 1500) return false;
  try {
    const parts = JSON.parse(key);
    return Array.isArray(parts) && parts.length === 2 && parts.every(part => typeof part === 'string' && part.length > 0);
  } catch { return false; }
}
function normalizePolicy(value) {
  if (!modes.includes(value?.mode) || !Array.isArray(value?.allowed)) return { mode: 'provider', allowed: [] };
  return { mode: value.mode, allowed: [...new Set(value.allowed.slice(0, 1000).filter(isModelKey))] };
}
const compact = model => /(?:^|[-_ /])(?:mini|nano|flash|haiku|lite|small)(?:$|[-_ /])/i.test(`${model.id} ${model.name}`);
const thinkingLevels = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
const compareKey = (a, b) => a < b ? -1 : a > b ? 1 : 0;

function estimateWork({ complexity, prompt, systemPrompt = '' }) {
  const complex = complexity === 'complex';
  // A child starts without chat history. Approximate the shared instructions
  // and task, plus room for its own tools. This is not a tokenizer or a limit.
  const input = Math.ceil((Buffer.byteLength(prompt) + Buffer.byteLength(systemPrompt)) / 3) + (complex ? 8192 : 3072);
  return { input, output: complex ? 2048 : 768 };
}
function estimatedPrice(model, work) {
  const { input, output } = model.cost || {};
  if (![input, output].every(value => Number.isFinite(value) && value >= 0) || input + output === 0) return undefined;
  // Catalog prices can be useful for comparison, but do not determine billing or quotas.
  const price = (input * work.input + output * work.output) / 1_000_000;
  return Number.isFinite(price) ? price : undefined;
}
function fitsTask(model, { input, output }) {
  return model.api !== 'pi-virtual' && (model.type === undefined || model.type === 'chat') &&
    Array.isArray(model.input) && model.input.includes('text') &&
    Number.isFinite(model.contextWindow) && model.contextWindow >= input + output &&
    Number.isFinite(model.maxTokens) && model.maxTokens >= output;
}

function routeSubagent(models, current, policy, task) {
  if (!current) return undefined;
  const work = estimateWork(task), complex = task.complexity === 'complex';
  const allowed = new Set(policy.allowed), currentKey = modelKey(current);
  let candidates = models.filter(model => (policy.mode === 'all' || (policy.mode === 'selected'
    ? allowed.has(modelKey(model)) : model.provider === current.provider)) && fitsTask(model, work));
  if (!candidates.length) return undefined;
  if (candidates.length === 1) return { model: candidates[0], reason: 'single-fit' };
  let reasoningPreferred = false;
  if (complex) {
    const reasoning = candidates.filter(model => model.reasoning === true);
    if (reasoning.length === 1) return { model: reasoning[0], reason: 'reasoning' };
    reasoningPreferred = reasoning.length > 0 && reasoning.length < candidates.length;
    if (reasoning.length) candidates = reasoning;
    const active = candidates.find(model => modelKey(model) === currentKey);
    if (active) return { model: active, reason: 'current-model' };
  }

  const noReasoning = model => model.reasoning === false;
  const effort = (a, b) => Number(noReasoning(b)) - Number(noReasoning(a));
  const preferCurrent = (a, b) => Number(b.provider === current.provider) - Number(a.provider === current.provider) ||
    Number(modelKey(b) === currentKey) - Number(modelKey(a) === currentKey);
  const keyOrder = (a, b) => compareKey(modelKey(a), modelKey(b));
  const nameHint = (a, b) => (complex ? -1 : 1) * (Number(compact(b)) - Number(compact(a)));
  const withCost = candidates.map(model => ({ model, price: estimatedPrice(model, work) }));
  const priced = withCost.filter(item => item.price !== undefined).sort((a, b) => a.price - b.price ||
    (complex ? 0 : effort(a.model, b.model)) || preferCurrent(a.model, b.model) || nameHint(a.model, b.model) || keyOrder(a.model, b.model));
  const best = priced[0];
  const unpriced = withCost.filter(item => item.price === undefined).map(item => item.model).sort((a, b) =>
    (complex ? 0 : effort(a, b)) || nameHint(a, b) || preferCurrent(a, b) || keyOrder(a, b))[0];
  // Unknown prices don't cancel the comparison of known prices. For simple
  // work an unpriced model can still win on a concrete model characteristic.
  if (!complex && unpriced && noReasoning(unpriced) && (!best || !noReasoning(best.model)) && candidates.some(model => !noReasoning(model))) {
    return { model: unpriced, reason: 'low-effort' };
  }
  if (best) return { model: best.model, reason: priced.some(item => item.price > best.price) ? 'estimated-price'
    : unpriced ? 'known-price' : reasoningPreferred ? 'reasoning' : 'compatible' };
  if (!complex && compact(unpriced) && candidates.some(model => noReasoning(model) === noReasoning(unpriced) && !compact(model))) {
    return { model: unpriced, reason: 'catalog-hint' };
  }
  return { model: unpriced, reason: reasoningPreferred ? 'reasoning' : 'compatible' };
}

function subagentThinkingLevel(levels, parentLevel, complexity) {
  if (complexity === 'simple') return levels[0];
  if (levels.includes(parentLevel)) return parentLevel;
  const preferred = thinkingLevels.indexOf(parentLevel);
  for (let index = preferred - 1; index >= 0; index--) {
    if (levels.includes(thinkingLevels[index])) return thinkingLevels[index];
  }
  return levels[0];
}

module.exports = { modelKey, normalizePolicy, routeSubagent, subagentThinkingLevel };
