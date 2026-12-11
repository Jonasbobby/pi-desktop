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
function knownPrice(model) {
  const { input, output } = model.cost || {};
  if (![input, output].every(value => Number.isFinite(value) && value >= 0)) return undefined;
  const estimate = input + output / 4;
  return estimate > 0 ? estimate : undefined;
}
function routeSubagent(models, current, policy, complexity) {
  if (!current) return undefined;
  const allowed = new Set(policy.allowed);
  let candidates = models.filter(model => policy.mode === 'all' || (policy.mode === 'selected'
    ? allowed.has(modelKey(model)) : model.provider === current.provider));
  if (!candidates.length) return undefined;
  const active = candidates.find(model => modelKey(model) === modelKey(current));
  if (complexity === 'complex') {
    if (active) return active;
    const reasoning = candidates.filter(model => model.reasoning);
    if (reasoning.length) candidates = reasoning;
    const larger = candidates.filter(model => !compact(model));
    if (larger.length) candidates = larger;
  }
  // Price 0 can mean a subscription or unknown pricing; it isn't a free request.
  const allPriced = candidates.every(model => knownPrice(model) !== undefined);
  if (allPriced) {
    const sameProvider = model => Number(model.provider === current.provider);
    return [...candidates].sort((a, b) => knownPrice(a) - knownPrice(b) || sameProvider(b) - sameProvider(a) || modelKey(a).localeCompare(modelKey(b)))[0];
  }
  if (complexity !== 'complex') {
    const smaller = candidates.filter(compact);
    if (smaller.length) return smaller.find(model => model.provider === current.provider) || smaller[0];
  }
  return active || candidates.find(model => model.provider === current.provider) || candidates[0];
}
module.exports = { modelKey, normalizePolicy, routeSubagent };
