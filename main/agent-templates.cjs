const fs = require('node:fs');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');

const VERSION = 1;
const MAX_TEMPLATES = 100;
const MAX_MODEL_FIELD_LENGTH = 256;
const LEVELS = new Set(['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CONTROL = /[\p{Cc}\u2028\u2029]/u;

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isModelField(value) {
  return typeof value === 'string' && value.trim().length > 0 &&
    value.length <= MAX_MODEL_FIELD_LENGTH && !CONTROL.test(value);
}

function validateInstructions(instructions) {
  if (typeof instructions !== 'string' || instructions.length > 20000) {
    throw new Error('Die Anweisung darf bis zu 20.000 Zeichen lang sein.');
  }
}

function normalizeTemplate(draft, allowCreate) {
  if (!isRecord(draft)) throw new Error('Ungültige Agentenvorlage.');
  const { id, name, provider, modelId, thinkingLevel, instructions = '' } = draft;
  if (!(allowCreate && id === null) && !(typeof id === 'string' && UUID.test(id))) {
    throw new Error('Ungültige Vorlagen-ID.');
  }
  if (typeof name !== 'string' || CONTROL.test(name) || !name.trim() || name.trim().length > 80) {
    throw new Error('Gib der Vorlage einen Namen mit 1 bis 80 Zeichen.');
  }
  if (!isModelField(provider) || !isModelField(modelId) || !LEVELS.has(thinkingLevel)) {
    throw new Error('Wähle ein gültiges Modell und eine Denkstufe.');
  }
  validateInstructions(instructions);
  return { id, name: name.trim(), provider, modelId, thinkingLevel, instructions };
}

function loadAgentTemplates(file) {
  let content;
  try {
    content = fs.readFileSync(file, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }

  try {
    const data = JSON.parse(content);
    if (!isRecord(data) || data.version !== VERSION || !Array.isArray(data.templates) ||
        data.templates.length > MAX_TEMPLATES) throw new Error();
    const ids = new Set(), names = new Set();
    return data.templates.map(entry => {
      const template = normalizeTemplate(entry, false);
      const id = template.id.toLowerCase(), name = template.name.toLowerCase();
      if (ids.has(id) || names.has(name)) throw new Error();
      ids.add(id);
      names.add(name);
      return template;
    });
  } catch { throw new Error('Die gespeicherten Agentenvorlagen konnten nicht gelesen werden. Die Datei wurde nicht überschrieben.'); }
}

function writeAgentTemplates(file, templates) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = path.join(path.dirname(file), `.agent-templates-${randomUUID()}.tmp`);
  const content = `${JSON.stringify({ version: VERSION, templates }, null, 2)}\n`;
  const fd = fs.openSync(temp, 'wx', 0o600);
  let replaced = false;
  try {
    try {
      fs.writeFileSync(fd, content, 'utf8');
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(temp, file);
    replaced = true;
  } finally {
    if (!replaced) fs.rmSync(temp, { force: true });
  }
}

function saveAgentTemplate(file, draft, catalog) {
  const templates = loadAgentTemplates(file);
  const template = normalizeTemplate(draft, true);
  const index = template.id === null ? -1 : templates.findIndex(({ id }) => id === template.id);
  const previous = templates[index];
  if (template.id !== null) assertAgentTemplateRevision(previous, draft.revision);
  if (index === -1 && templates.length >= MAX_TEMPLATES) throw new Error('Es können bis zu 100 Agentenvorlagen gespeichert werden.');
  if (templates.some(({ name }, i) => i !== index && name.toLowerCase() === template.name.toLowerCase())) {
    throw new Error('Eine Vorlage mit diesem Namen gibt es bereits.');
  }

  // An unchanged selection remains editable even when it disappears from the catalog.
  if (!previous || previous.provider !== template.provider || previous.modelId !== template.modelId ||
      previous.thinkingLevel !== template.thinkingLevel) {
    if (!Array.isArray(catalog) || !catalog.some((model) =>
      model?.provider === template.provider && model.id === template.modelId &&
      Array.isArray(model.levels) && model.levels.includes(template.thinkingLevel))) {
      throw new Error('Das Modell oder die Denkstufe ist nicht verfügbar.');
    }
  }

  if (index === -1) {
    template.id = randomUUID();
    templates.push(template);
  } else {
    templates[index] = template;
  }
  writeAgentTemplates(file, templates);
  return { templates, id: template.id };
}

function deleteAgentTemplate(file, id) {
  const templates = loadAgentTemplates(file);
  const remaining = templates.filter((template) => template.id !== id);
  if (remaining.length !== templates.length) writeAgentTemplates(file, remaining);
  return remaining;
}

const agentTemplateRevision = template => createHash('sha256').update(JSON.stringify(template)).digest('hex');
const instructionsRevision = template => createHash('sha256').update(JSON.stringify(template.instructions)).digest('hex');
const editableAgentTemplate = template => ({ ...template, revision: agentTemplateRevision(template), instructionsRevision: instructionsRevision(template) });

function assertAgentTemplateRevision(template, expected, revisionOf = agentTemplateRevision) {
  if (!template) throw new Error('Diese Agentenvorlage ist nicht mehr vorhanden. Dein Entwurf wurde nicht gespeichert.');
  if (expected !== revisionOf(template)) {
    throw new Error('Die Agentenvorlage wurde seit dem Öffnen geändert. Dein Entwurf wurde nicht gespeichert. Kopiere ihn, bevor du die Vorlage neu öffnest.');
  }
}

function saveAgentTemplateInstructions(file, id, revision, instructions) {
  validateInstructions(instructions);
  const templates = loadAgentTemplates(file);
  const index = templates.findIndex(template => template.id === id);
  const previous = templates[index];
  // Only edits to the instructions conflict; metadata may have changed independently.
  assertAgentTemplateRevision(previous, revision, instructionsRevision);
  if (previous.instructions !== instructions) {
    templates[index] = { ...previous, instructions };
    writeAgentTemplates(file, templates);
  }
  return { templates, id };
}

module.exports = { loadAgentTemplates, saveAgentTemplate, saveAgentTemplateInstructions, deleteAgentTemplate,
  agentTemplateRevision, assertAgentTemplateRevision, editableAgentTemplate };
