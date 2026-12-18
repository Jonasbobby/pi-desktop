const modes = ['provider', 'selected', 'all'];
const taskLevels = Object.freeze(['trivial', 'simple', 'medium', 'complex', 'advanced']);
const taskBudgets = new Map([
  ['trivial', [2048, 512]], ['simple', [3072, 768]], ['medium', [5120, 1280]],
  ['complex', [8192, 2048]], ['advanced', [12288, 3072]],
]);
const modelKey = model => JSON.stringify([model.provider, model.id]);
function isModelKey(key) {
  if (typeof key !== 'string' || key.length > 1500) return false;
  try {
    const parts = JSON.parse(key);
    return Array.isArray(parts) && parts.length === 2 && parts.every(part => typeof part === 'string' && part.length > 0);
  } catch { return false; }
}
const modelUsePair = pair => `${pair[0]}\u0000${pair[1]}`;
function validModelUses(value) {
  return Array.isArray(value) && value.length <= 1000 * taskLevels.length && value.every(pair => Array.isArray(pair) && pair.length === 2 &&
    isModelKey(pair[0]) && JSON.stringify(JSON.parse(pair[0])) === pair[0] && taskLevels.includes(pair[1])) &&
    new Set(value.map(modelUsePair)).size === value.length && new Set(value.map(pair => pair[0])).size <= 1000;
}
// One change entry carries the complete intended set of levels for one model.
function validModelChanges(value) {
  return Array.isArray(value) && value.length <= 1000 && value.every(entry => Array.isArray(entry) && entry.length === 2 &&
    isModelKey(entry[0]) && JSON.stringify(JSON.parse(entry[0])) === entry[0] && Array.isArray(entry[1]) &&
    entry[1].length <= taskLevels.length && entry[1].every(level => taskLevels.includes(level)) &&
    new Set(entry[1]).size === entry[1].length) && new Set(value.map(entry => entry[0])).size === value.length;
}
function groupModelUses(uses) {
  const grouped = new Map();
  for (const [key, level] of uses) {
    if (!grouped.has(key)) grouped.set(key, new Set());
    grouped.get(key).add(level);
  }
  return grouped;
}
const emptyTiers = () => Object.fromEntries(taskLevels.map(level => [level, []]));
function validTiers(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const keys = Object.keys(value);
  if (keys.some(key => !taskLevels.includes(key))) return false;
  const unique = new Set();
  for (const level of taskLevels) {
    const entries = value[level];
    if (entries === undefined) continue;
    if (!Array.isArray(entries) || entries.length > 1000) return false;
    const seen = new Set();
    for (const key of entries) {
      if (!isModelKey(key) || JSON.stringify(JSON.parse(key)) !== key || seen.has(key)) return false;
      seen.add(key);
      unique.add(key);
    }
  }
  return unique.size <= 1000;
}
function normalizeTiers(value) {
  const tiers = emptyTiers();
  if (!value || typeof value !== 'object') return tiers;
  for (const level of taskLevels) {
    const entries = Array.isArray(value[level]) ? value[level] : [];
    const seen = new Set();
    for (const key of entries) {
      if (!isModelKey(key)) continue;
      const canonical = JSON.stringify(JSON.parse(key));
      if (seen.has(canonical)) continue;
      seen.add(canonical);
      tiers[level].push(canonical);
    }
  }
  return tiers;
}
function tiersToAllowedAndUses(tiers) {
  const allowed = [];
  const seen = new Set();
  const uses = [];
  for (const level of taskLevels) {
    for (const key of tiers[level] || []) {
      if (!seen.has(key)) {
        seen.add(key);
        allowed.push(key);
      }
      uses.push([key, level]);
    }
  }
  return { allowed, uses };
}
function policyToTiers(policy) {
  if (policy?.tiers && validTiers(policy.tiers)) return normalizeTiers(policy.tiers);
  const tiers = emptyTiers();
  if (!policy || policy.mode !== 'selected') return tiers;
  const allowed = [...new Set((policy.allowed || []).filter(isModelKey).map(key => JSON.stringify(JSON.parse(key))))];
  const allowedSet = new Set(allowed);
  const assigned = new Set();
  for (const pair of policy.uses || []) {
    if (!Array.isArray(pair) || pair.length !== 2) continue;
    const [rawKey, level] = pair;
    if (!isModelKey(rawKey) || !taskLevels.includes(level)) continue;
    const key = JSON.stringify(JSON.parse(rawKey));
    if (!allowedSet.has(key)) continue;
    assigned.add(key);
    if (!tiers[level].includes(key)) tiers[level].push(key);
  }
  // Carry over legacy "Automatisch" models (allowed without explicit tier) to the end of each tier so nothing disappears on upgrade.
  for (const key of allowed) {
    if (assigned.has(key)) continue;
    for (const level of taskLevels) {
      if (!tiers[level].includes(key)) tiers[level].push(key);
    }
  }
  return tiers;
}
function normalizePolicy(value) {
  if (!modes.includes(value?.mode) || !Array.isArray(value?.allowed)) return { mode: 'provider', allowed: [], uses: [] };
  const base = { mode: value.mode, allowed: [...new Set(value.allowed.filter(isModelKey))], uses: validModelUses(value.uses) ? value.uses : [] };
  if (value.tiers !== undefined && validTiers(value.tiers)) base.tiers = normalizeTiers(value.tiers);
  return base;
}
const isOllama = model => model.provider?.toLowerCase() === 'ollama';
const isAntigravityAcp = model => ['antigravity-acp', 'antigravity-acp-cli'].includes(model.provider?.toLowerCase());
const isConcreteModel = model => !model.virtual && model.api !== 'pi-virtual';
function legacyAllows(mode, model, provider) {
  // Neither the new-profile default nor a legacy provider rule is an Ollama or Antigravity ACP opt-in.
  return !isOllama(model) && !isAntigravityAcp(model) && (mode === 'all' || (mode === 'provider' && model.provider === provider));
}
function fixedPolicy(policy, models, provider) {
  if (policy.mode === 'selected') return policy;
  const allowed = models.filter(model => isConcreteModel(model) && legacyAllows(policy.mode, model, provider)).map(modelKey);
  return { mode: 'selected', allowed: [...new Set(allowed)], uses: policy.uses };
}
function parsePolicy(value) {
  if (!modes.includes(value?.mode) || !Array.isArray(value?.allowed) ||
    (value.uses !== undefined && !validModelUses(value.uses)) ||
    (value.tiers !== undefined && !validTiers(value.tiers))) {
    throw new Error('Ungültige Subagent-Einstellungen.');
  }
  return normalizePolicy(value);
}
const compact = model => /(?:^|[-_ /])(?:mini|nano|flash|haiku|lite|small)(?:$|[-_ /])/i.test(`${model.id} ${model.name}`);
const thinkingLevels = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
const compareKey = (a, b) => a < b ? -1 : a > b ? 1 : 0;

function estimateWork({ complexity, prompt, systemPrompt = '' }) {
  const [toolBudget, output] = taskBudgets.get(complexity) || taskBudgets.get('simple');
  // A child starts without chat history. Approximate instructions and the task,
  // plus room for its tools. This is not a tokenizer or a limit.
  const input = Math.ceil((Buffer.byteLength(prompt) + Buffer.byteLength(systemPrompt)) / 3) + toolBudget;
  return { input, output };
}
function estimatedPrice(model, work) {
  const { input, output } = model.cost || {};
  if (![input, output].every(value => Number.isFinite(value) && value >= 0) || input + output === 0) return undefined;
  // Catalog prices can be useful for comparison, but do not determine billing or quotas.
  const price = (input * work.input + output * work.output) / 1_000_000;
  return Number.isFinite(price) ? price : undefined;
}
function fitsTask(model, { input, output }) {
  // Ollama needs verified tool metadata from Desktop; the Pi chat model schema has no such flag.
  const toolCapable = isOllama(model) ? model.supportsTools === true : model.supportsTools !== false;
  return isConcreteModel(model) && toolCapable && (model.type === undefined || model.type === 'chat') &&
    Array.isArray(model.input) && model.input.includes('text') &&
    Number.isSafeInteger(model.contextWindow) && model.contextWindow >= input + output &&
    Number.isSafeInteger(model.maxTokens) && model.maxTokens >= output;
}

function adjacentLevels(complexity) {
  const index = taskLevels.indexOf(complexity);
  const ordered = [];
  for (let distance = 1; distance < taskLevels.length; distance++) {
    if (index + distance < taskLevels.length) ordered.push(taskLevels[index + distance]);
    if (index - distance >= 0) ordered.push(taskLevels[index - distance]);
  }
  return ordered;
}
function rankAllSubagents(candidates, current, work, complexity) {
  const remaining = [...candidates];
  const ranked = [];
  while (remaining.length) {
    const pick = rankSubagent(remaining, current, work, complexity);
    ranked.push(pick);
    const chosenKey = modelKey(pick.model);
    const index = remaining.findIndex(model => modelKey(model) === chosenKey);
    if (index === -1) break;
    remaining.splice(index, 1);
  }
  return ranked;
}
function routeSubagentCandidates(models, current, policy, task, options = {}) {
  if (!current || !taskLevels.includes(task.complexity)) return [];
  const work = estimateWork(task);
  const unavailable = options.unavailableKeys;
  const applyCooldown = list => {
    if (!unavailable?.size) return list;
    const ready = list.filter(item => !unavailable.has(modelKey(item.model)));
    const cooledDown = list.filter(item => unavailable.has(modelKey(item.model)));
    return [...ready, ...cooledDown];
  };

  if (policy.mode === 'selected' && policy.tiers && validTiers(policy.tiers)) {
    const eligibleByKey = new Map();
    for (const model of models) {
      if (fitsTask(model, work, task)) eligibleByKey.set(modelKey(model), model);
    }
    const seen = new Set();
    const ordered = [];
    const appendTier = (level, tierMatch) => {
      for (const key of policy.tiers[level] || []) {
        if (seen.has(key)) continue;
        const model = eligibleByKey.get(key);
        if (!model) continue;
        seen.add(key);
        ordered.push({ model, reason: 'priority', tierMatch });
      }
    };
    appendTier(task.complexity, 'assigned');
    if (options.allowAdjacentTiers !== false) {
      for (const level of adjacentLevels(task.complexity)) appendTier(level, 'fallback');
    }
    return applyCooldown(ordered);
  }

  const allowed = new Set(policy.allowed), uses = groupModelUses(policy.uses || []);
  const eligible = models.filter(model => (policy.mode === 'selected'
    ? allowed.has(modelKey(model)) : legacyAllows(policy.mode, model, current.provider)) && fitsTask(model, work, task));
  const matched = eligible.filter(model => uses.get(modelKey(model))?.has(task.complexity));
  const automatic = eligible.filter(model => !uses.has(modelKey(model)));
  // Respect explicit tier exclusions when neither the requested tier nor "Automatisch" has any eligible model.
  if (!matched.length && !automatic.length) return [];

  const seen = new Set();
  const ordered = [];
  const appendGroup = (group, tierMatch) => {
    const fresh = group.filter(model => !seen.has(modelKey(model)));
    if (!fresh.length) return;
    for (const pick of rankAllSubagents(fresh, current, work, task.complexity)) {
      const key = modelKey(pick.model);
      if (seen.has(key)) continue;
      seen.add(key);
      ordered.push(uses.size ? { ...pick, tierMatch } : pick);
    }
  };

  appendGroup(matched, 'assigned');
  appendGroup(automatic, 'automatic');
  if (uses.size && options.allowAdjacentTiers !== false) {
    for (const level of adjacentLevels(task.complexity)) {
      const group = eligible.filter(model => uses.get(modelKey(model))?.has(level));
      appendGroup(group, 'fallback');
    }
  }

  return applyCooldown(ordered);
}
function routeSubagent(models, current, policy, task) {
  return routeSubagentCandidates(models, current, policy, task)[0];
}
function rankSubagent(candidates, current, work, complexity) {
  const complex = complexity === 'complex' || complexity === 'advanced';
  const currentKey = modelKey(current);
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
  if (complexity === 'trivial' || complexity === 'simple') return levels[0];
  if (levels.includes(parentLevel)) return parentLevel;
  const preferred = thinkingLevels.indexOf(parentLevel);
  for (let index = preferred - 1; index >= 0; index--) {
    if (levels.includes(thinkingLevels[index])) return thinkingLevels[index];
  }
  return levels[0];
}

module.exports = {
  modelKey, taskLevels, validModelUses, validModelChanges, validTiers, normalizeTiers,
  tiersToAllowedAndUses, policyToTiers, normalizePolicy, parsePolicy, fixedPolicy,
  routeSubagent, routeSubagentCandidates, subagentThinkingLevel,
};
