const { app, BrowserWindow, clipboard, dialog, ipcMain, shell, Menu, nativeImage, net } = require('electron');
const { execFile } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { homedir } = require('node:os');
const { randomUUID, createHash } = require('node:crypto');
const { pathToFileURL } = require('node:url');
const extensionDir = app.isPackaged ? path.join(process.resourcesPath, 'pi-extension') : __dirname;
const unpackedApp = app.isPackaged ? path.join(process.resourcesPath, 'app.asar.unpacked') : __dirname;
const { Rpc, managedPi } = require(path.join(extensionDir, 'rpc.cjs'));
const { createRuntimeUpdates } = require('./main/updates.cjs');
const { createAppUpdater } = require('./main/app-updater.cjs');
const { npmSource, listNpmExtensions, changeNpmExtension, projectDecision, saveProjectDecision, supportsProjectApproval } = require('./main/extensions.cjs');
const ollama = require(path.join(extensionDir, 'main', 'ollama.cjs'));
const { registration, saveRegistrations } = require(path.join(extensionDir, 'main', 'ollama-config.cjs'));
const { loadAgentTemplates, saveAgentTemplate, saveAgentTemplateInstructions, deleteAgentTemplate, agentTemplateRevision, editableAgentTemplate, assertAgentTemplateRevision } = require(path.join(extensionDir, 'main', 'agent-templates.cjs'));
const { getChatOrganization, loadChatOrganization, removeChatOrganization, setChatOrganization } = require('./main/chat-organization.cjs');
const { getChatChecklists, setChatChecklistItem, removeChatChecklists } = require('./main/chat-checklists.cjs');
const { getMessageFavorites, findMessageFavorite, removeMessageFavorite, removeMessageFavoritesForChat, saveMessageFavorite } = require('./main/message-favorites.cjs');
const { assertProjectLocation, listedProjectIdentities, manualMoveFor, projectIdentities, projectIdentityById, prepareProjectMove, projectIdentityFor, ProjectMovedError, ProjectMoveOldPathBlockedError, ProjectUnavailableError, recentProjectPaths, startupProject, verifiedMove } = require('./main/project-identity.cjs');
const { MIN_LOADED_PROJECTS, MAX_LOADED_PROJECTS, DEFAULT_IDLE_TIMEOUT_MS, ESTIMATED_PROJECT_MB, loadPerformanceSettings, savePerformanceSettings, measureProcessMemoryMb, estimateMemoryForCount, systemMemoryMb, createProjectPool } = require('./main/project-pool.cjs');
const { relocateProject, copyChat } = require('./main/project-relocation.cjs');
const { builtins, commandList, parseCommand, modelInfo: basicModelInfo, modelUsageInfo, findModel } = require('./commands.cjs');
const { contextFiles, readContext, saveContext, projectContextDraft, createProjectContext, createGlobalContext } = require(path.join(extensionDir, 'context-files.cjs'));
const { promptImages } = require('./images.cjs');
const { loadChatImage } = require('./main/chat-image.cjs');
const { openLocalLink } = require('./main/chat-link.cjs');
const { promptTextSections } = require('./prompt-attachments.cjs');
const { createPdfReader } = require('./main/pdf-text.cjs');
const { readGitStatus, readGitDiff, readGitCommitPreview } = require('./main/git-changes.cjs');
const { prepareGitCommit, commitGitSelection } = require('./main/git-project-commit.cjs');
const projectPush = require('./main/git-project-push.cjs').createGitPush();
const { providerRuntime, providerList, clearAntigravityProfileAuth, AuthFlow } = require('./provider-auth.cjs');
const { chatManager, normalizedChatName } = require('./chat-sessions.cjs');
const { createChatIndex } = require('./chat-index.cjs');
const { createChatSearch } = require('./chat-search-worker.cjs');
const { chatMessageChecksum } = require('./chat-entry-target.cjs');
const { chatMessageMatches } = require('./chat-fulltext.cjs');
const { windowIconPixels } = require('./app-icon.cjs');
const { normalizePolicy, parsePolicy, fixedPolicy, validModelUses, validModelChanges, validTiers, normalizeTiers, tiersToAllowedAndUses } = require(path.join(extensionDir, 'subagent-routing.cjs'));
const bridge = path.join(extensionDir, 'desktop-bridge.ts');
const cwdGuard = path.join(unpackedApp, 'main', 'project-cwd.cjs');
const chatIndex = createChatIndex(path.join(unpackedApp, 'chat-index.cjs'));
const chatSearch = createChatSearch(path.join(unpackedApp, 'chat-search-worker.cjs'));
const pdfReader = createPdfReader(path.join(unpackedApp, 'main', 'pdf-text-worker.cjs'));
const internal = name => name?.startsWith('desktop-internal-');

const appId = 'Pi.Desktop.Local';
const page = path.join(__dirname, 'index.html');
const icon = path.join(__dirname, 'pi.ico');
const agentDir = app.isPackaged ? path.join(app.getPath('home'), '.pi', 'agent') : path.resolve(__dirname, '..');
app.setName('Pi Desktop');
app.setAppUserModelId(appId);
let window, backend, cwd, projectIdentity, general = false, busy = false, changing = false, quitting = false, readyToQuit = false, chatGeneration = 0;
const isTranscriptEvent = type => type === 'queue_update' || /^(message_|tool_execution_|agent_|compaction_|auto_retry_)/.test(type);
const generalProject = 'pi-desktop:general';
const temporaryProject = 'pi-desktop:temporary';
const temporaryIdentity = { projectId: temporaryProject, legacyProjectPath: null };
const isTemporary = (identity = projectIdentity) => identity?.projectId === temporaryProject;
const currentProject = () => isTemporary() ? temporaryProject : general ? generalProject : cwd;
const temporaryUnavailableCommands = new Set(['resume', 'name', 'fork', 'clone', 'export', 'reload', 'tree', 'import', 'share']);
let projects = [], lastProject, startup = projectArg(process.argv), promptPending = false, stopping = false;
const questions = new Map();
let authFlow, providerWork, invalidProjectStop, extensionWork, favoriteOperation = Promise.resolve();
const stoppingBackends = new Set();
const stoppingByProject = new Map();
function stopClient(client, projectId) {
  if (!client) return Promise.resolve();
  const stop = Promise.resolve(client.stop());
  stoppingBackends.add(stop);
  stop.finally(() => stoppingBackends.delete(stop));
  if (projectId) {
    const prior = stoppingByProject.get(projectId);
    const chained = prior ? prior.then(() => stop, () => stop) : stop;
    stoppingByProject.set(projectId, chained);
    chained.finally(() => { if (stoppingByProject.get(projectId) === chained) stoppingByProject.delete(projectId); });
  }
  return stop;
}
const projectPool = createProjectPool({ stopClient });
const isSetup = process.argv.includes('--create-shortcuts');
const json = (file, fallback) => {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
};
const projectFile = () => path.join(app.getPath('userData'), 'projects.json');
function saveProjectList(order) {
  const file = projectFile(), temporary = `${file}.${randomUUID()}.tmp`;
  try {
    fs.writeFileSync(temporary, JSON.stringify({ order, lastProject }, null, 2), { flag: 'wx', flush: true });
    fs.renameSync(temporary, file);
  } catch (error) {
    throw new Error(`Projektliste konnte nicht gespeichert werden: ${error.message}`);
  } finally { fs.rmSync(temporary, { force: true }); }
}
function updateProjectOrder(order) {
  saveProjectList(order);
  projects = order;
  return projects.filter(item => item !== generalProject);
}
const agentTemplatesFile = () => path.join(app.getPath('userData'), 'agent-templates.json');
const chatOrganizationFile = () => path.join(app.getPath('userData'), 'chat-organization.json');
const chatChecklistsFile = () => path.join(app.getPath('userData'), 'chat-checklists.json');
const messageFavoritesFile = () => path.join(app.getPath('userData'), 'message-favorites.json');
const subagentPolicyFile = () => path.join(app.getPath('userData'), 'subagent-models.json');
const performanceSettingsFile = () => path.join(app.getPath('userData'), 'performance-settings.json');
const extensionTrustFile = () => path.join(app.getPath('userData'), 'extension-trust.json');
const extensionProfile = () => path.resolve(process.env.PI_CODING_AGENT_DIR || path.join(app.getPath('home'), '.pi', 'agent'));
function projectDisplayLabel(directory, isGeneral, temporary = false) {
  if (temporary) return 'Temporärer Chat';
  if (isGeneral) return 'Allgemein';
  return path.basename(directory || '') || directory || 'Projekt';
}
async function performanceStatus() {
  const maxLoadedProjects = projectPool.maxLoaded();
  const pooledRaw = projectPool.list();
  const activePid = backend && !backend.ended ? (backend.child?.pid ?? null) : null;
  const pids = [activePid, ...pooledRaw.map(entry => entry.pid)].filter(Boolean);
  const measured = await measureProcessMemoryMb(pids);
  const activeProject = backend && !backend.ended && projectIdentity ? {
    projectId: projectIdentity.projectId,
    label: projectDisplayLabel(cwd, general, isTemporary()),
    cwd: general || isTemporary() ? null : cwd,
    general,
    temporary: isTemporary(),
    memoryMb: activePid ? (measured.get(activePid) ?? null) : null,
  } : null;
  const pooledProjects = pooledRaw.map(entry => ({
    projectId: entry.projectId,
    label: projectDisplayLabel(entry.cwd, entry.general, false),
    cwd: entry.general ? null : entry.cwd,
    general: entry.general,
    lastUsedAt: entry.lastUsedAt,
    memoryMb: entry.pid ? (measured.get(entry.pid) ?? null) : null,
  }));
  const allLoaded = [...(activeProject ? [activeProject] : []), ...pooledProjects];
  const measuredValues = allLoaded.map(item => item.memoryMb).filter(value => Number.isFinite(value) && value > 0);
  const nonGeneralMeasured = allLoaded.filter(item => !item.general && !item.temporary).map(item => item.memoryMb).filter(value => Number.isFinite(value) && value > 0);
  const averageSource = nonGeneralMeasured.length ? nonGeneralMeasured : measuredValues;
  const measuredAverageMb = averageSource.length
    ? Math.round(averageSource.reduce((sum, value) => sum + value, 0) / averageSource.length)
    : null;
  const totalMeasuredMb = measuredValues.length
    ? measuredValues.reduce((sum, value) => sum + value, 0)
    : null;
  return {
    maxLoadedProjects,
    minLoadedProjects: MIN_LOADED_PROJECTS,
    maxAllowedProjects: MAX_LOADED_PROJECTS,
    idleTimeoutMinutes: Math.round(DEFAULT_IDLE_TIMEOUT_MS / 60000),
    systemMemoryMb: systemMemoryMb(),
    estimatedPerProjectMb: ESTIMATED_PROJECT_MB,
    estimate: estimateMemoryForCount(maxLoadedProjects, { measuredAverageMb }),
    measuredAverageMb,
    totalMeasuredMb,
    activeProject,
    pooledProjects,
  };
}
function readSubagentPolicy() {
  try { return parsePolicy(JSON.parse(fs.readFileSync(subagentPolicyFile(), 'utf8'))); }
  catch (error) {
    if (error.code === 'ENOENT') return normalizePolicy(undefined);
    throw new Error('Subagent-Einstellungen konnten nicht gelesen werden.');
  }
}
function saveSubagentPolicy(policy) {
  const file = subagentPolicyFile(), temporary = `${file}.${randomUUID()}.tmp`;
  try {
    fs.writeFileSync(temporary, JSON.stringify(policy, null, 2), { flag: 'wx', flush: true });
    fs.renameSync(temporary, file);
    return policy;
  } finally { fs.rmSync(temporary, { force: true }); }
}
function assertSubagentPolicyIdle() {
  if (busy || changing || promptPending || stopping || quitting) throw new Error('Warte, bis Pi fertig ist, bevor du die Modellauswahl änderst.');
}
function projectArg(args) {
  const arg = args.find(arg => arg.startsWith('--project='));
  return arg?.slice('--project='.length);
}
function send(event) {
  if (window && !window.isDestroyed()) window.webContents.send('pi:event', event);
}
function argsForShortcut() {
  return app.isPackaged ? '' : `"${__dirname}"`;
}
function nodeExecutable() {
  const { node } = json(path.join(__dirname, 'runtime.json'), {});
  if (node) return node;
  const installed = process.env.ProgramFiles && path.join(process.env.ProgramFiles, 'nodejs', 'node.exe');
  return installed && fs.existsSync(installed) ? installed : 'node.exe';
}
function makeShortcuts() {
  const programs = path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs');
  fs.mkdirSync(programs, { recursive: true });
  const options = {
    target: process.execPath, args: argsForShortcut(), cwd: __dirname,
    description: 'Pi im eigenen Markdown-Fenster öffnen', icon, iconIndex: 0, appUserModelId: appId,
  };
  const start = path.join(programs, 'Pi Desktop.lnk');
  for (const file of [start, path.join(app.getPath('desktop'), 'Pi Desktop.lnk')]) {
    if (!shell.writeShortcutLink(file, 'create', options)) throw new Error(`Verknüpfung konnte nicht erstellt werden: ${file}`);
  }
  return start;
}
function clearQuestions(client) {
  for (const [id, request] of questions) {
    if (request.resolve) request.resolve(undefined);
    else client?.write({ type: 'extension_ui_response', id, cancelled: true });
  }
  questions.clear();
  send({ type: 'questions_cleared' });
}
function choiceEvent(event) {
  if (event.method !== 'editor' || event.title !== 'pi-desktop:choice:v1') return event;
  try {
    const { question, options, multiple } = JSON.parse(event.prefill);
    if (typeof question === 'string' && question.trim() && question.length <= 1200 &&
        Array.isArray(options) && options.length >= 2 && options.length <= 10 &&
        options.every(option => typeof option === 'string' && option.trim() && option.length <= 300)) {
      return { type: event.type, method: 'choice', id: event.id, title: question, options, multiple: multiple === true, timeout: event.timeout };
    }
  } catch { /* Invalid payload is treated as an ordinary editor request. */ }
  return event;
}
function eventFrom(client, event) {
  if (client !== backend) return;
  if (event.type === 'agent_start') busy = true;
  if (event.type === 'agent_settled') busy = false;
  if (event.type === 'extension_error' && event.extensionPath === 'command:desktop-internal-reload' && client.internalReload) {
    client.internalReload.error = event.error;
    return;
  }
  if (event.type === 'extension_ui_request' && event.method === 'notify' && event.message?.startsWith('pi-desktop:context:')) {
    const pending = client.contextQuery;
    if (pending && event.message.startsWith(pending.marker)) pending.data = event.message.slice(pending.marker.length);
    return;
  }
  if (event.type === 'extension_ui_request' && event.method === 'notify' && event.message?.startsWith('pi-desktop:template-models:')) {
    const pending = client.templateQuery;
    if (pending && event.message.startsWith(pending.marker)) pending.data = event.message.slice(pending.marker.length);
    return;
  }
  if (event.type === 'extension_ui_request' && event.method === 'notify' && event.message?.startsWith('pi-desktop:template-action:')) {
    const pending = client.templateAction;
    if (pending && event.message.startsWith(pending.marker)) pending.data = event.message.slice(pending.marker.length);
    return;
  }
  if (event.type === 'extension_ui_request' && event.method === 'notify' && event.message?.startsWith('pi-desktop:template-deactivated:')) {
    try {
      const { id, sessionId } = JSON.parse(event.message.slice('pi-desktop:template-deactivated:'.length));
      if (client.activeTemplate?.id === id && client.activeTemplate?.sessionId === sessionId) forgetActiveTemplate(client);
    } catch { /* Ignore incomplete notifications. */ }
    return;
  }
  if (event.type === 'extension_ui_request' && event.method === 'notify' && event.message?.startsWith('pi-desktop:usage:')) {
    try {
      const { provider, limits } = JSON.parse(event.message.slice('pi-desktop:usage:'.length));
      if (typeof provider === 'string' && limits) {
        client.reportedLimits ??= new Map();
        const timestamp = Date.now();
        const previous = client.reportedLimits.get(provider);
        const windows = new Map(limits.replaceWindows ? [] : (previous?.windows || []).map(window => [window.label, window]));
        for (const window of limits.windows || []) windows.set(window.label, { ...window, observedAt: timestamp });
        const counters = limits.counters?.map(item => ({ ...item, observedAt: timestamp })) ?? previous?.counters ?? [];
        const { replaceWindows: _replaceWindows, ...rest } = limits;
        const report = { ...previous, ...rest, timestamp, counters, windows: [...windows.values()].sort((a, b) => a.label.localeCompare(b.label)) };
        client.reportedLimits.set(provider, report);
        send({ type: 'limits_updated', provider, report });
      }
    } catch { /* An incomplete provider report should not affect the chat. */ }
    return;
  }
  if (event.type === 'extension_ui_request') event = choiceEvent(event);
  if (event.type === 'extension_ui_request' && ['select', 'confirm', 'input', 'editor', 'choice'].includes(event.method)) {
    const request = { ...event, expires: event.timeout ? Date.now() + event.timeout : Infinity };
    questions.set(event.id, request);
    if (event.timeout) setTimeout(() => { if (questions.get(event.id) === request) questions.delete(event.id); }, event.timeout).unref();
  }
  const chatEditorEvent = event.type === 'extension_ui_request' && event.method === 'set_editor_text';
  if (isTranscriptEvent(event.type) || chatEditorEvent) {
    // An idle session change can emit events during its hooks. The snapshot owns this transition interval.
    if (!client.switchingTranscript && client.chatGeneration) send({ ...event, chatGeneration: client.chatGeneration });
    return;
  }
  send(event);
}
function modelInfo(model) {
  const info = basicModelInfo(model);
  if (info?.provider === 'ollama') {
    const kind = ollama.isCloud(info.id) ? 'Cloud' : ollama.isLocalRegistration(model) ? 'Lokal' : 'Nicht geprüft';
    info.name = `${info.name} · ${kind}`;
  }
  return info;
}
async function availableModels(client) {
  const models = (await client.request('get_available_models')).models.map(modelInfo).filter(Boolean);
  client.cachedModels = models;
  return models;
}
async function availableCommandsFor(client) {
  const { commands } = await client.request('get_commands');
  client.cachedCommands = commands;
  return commands;
}
async function thinkingProfile(client, state) {
  const [current, { levels }] = await Promise.all([state ?? client.request('get_state'), client.request('get_available_thinking_levels')]);
  return { level: current.thinkingLevel, levels };
}
async function changeThinking(client, level) {
  const { levels } = await client.request('get_available_thinking_levels');
  if (!levels.includes(level)) throw new Error(`Verfügbare Denkstufen: ${levels.join(', ')}.`);
  await client.request('set_thinking_level', { level });
  await clearActiveTemplate(client);
  return { level: (await client.request('get_state')).thinkingLevel, levels };
}
const piDirectory = () => process.env.PI_CODING_AGENT_DIR || agentDir;
async function ollamaStatus() {
  const result = await ollama.status();
  const catalog = backend && !changing ? (await backend.request('get_available_models')).models : [];
  for (const local of result.models) {
    const model = catalog.find(item => item.provider === 'ollama' && item.id === local.id);
    local.enabled = ollama.isLocalRegistration(model) && (!local.context || ollama.compatible(model, local));
    if (local.enabled) local.configuredContext = model.contextWindow;
  }
  return result;
}
async function preflightSelection(client, provider, id) {
  if (provider !== 'ollama' || ollama.isCloud(id)) return;
  const { models } = await client.request('get_available_models');
  const model = models.find(item => item.provider === provider && item.id === id);
  if (!model) throw new Error('Das lokale Modell ist nicht mehr in Pi verfügbar.');
  await ollama.verifyModel(model, { project: !general, load: true });
}
async function switchModelAndReadThinking(client, provider, id) {
  await preflightSelection(client, provider, id);
  const selected = await client.request('set_model', { provider, modelId: id }, 900000);
  const state = await client.request('get_state');
  if ([selected, state.model].some(item => item?.provider !== provider || item.id !== id)) {
    client.modelBlocked = true;
    throw new Error('Pi hat den Modellwechsel nicht bestätigt. Bitte ein Modell erneut auswählen.');
  }
  client.modelBlocked = false;
  await clearActiveTemplate(client);
  return { model: modelInfo(state.model), thinking: await thinkingProfile(client, state), activeTemplate: null };
}
async function activateOllama(id) {
  const client = idleChatClient();
  changing = true;
  try {
    const command = 'desktop-internal-ollama-refresh';
    if (!client.extensionCommands?.has(command)) throw new Error('Bitte die Desktop-Erweiterung neu laden.');
    const local = await ollama.inspect(id, { project: !general, load: true });
    const { model, compaction } = registration(local);
    const { response } = await dialog.showMessageBox(window, {
      type: 'question', buttons: ['Abbrechen', 'Aktivieren und auswählen'], defaultId: 0, cancelId: 0,
      message: `${id} in Pi einrichten?`,
      detail: `Pi Desktop sichert und ergänzt models.json und settings.json im Pi-Profil. Der lokale Eintrag wird künftig nicht mehr von „ollama launch pi“ verwaltet.\n\nKontext: ${model.contextWindow} · Ausgabe: ${model.maxTokens} · Reserve: ${compaction.reserveTokens} · Letzte Tokens: ${compaction.keepRecentTokens}\n\nDer Standard und die Subagentenfreigaben bleiben unverändert.`,
    });
    if (response !== 1 || quitting || client !== backend) return null;
    checkActiveProject();
    saveRegistrations(piDirectory(), [local]);
    void projectPool.evictAll();
    const result = await client.request('prompt', { message: `/${command}` });
    if (result?.disposition !== 'handled') throw new Error('Das Modell wurde eingerichtet. Bitte Pi Desktop neu starten.');
    client.cachedModels = undefined;
    return { ...await switchModelAndReadThinking(client, 'ollama', id), models: await availableModels(client) };
  } finally { changing = false; }
}
async function checkChatModel(client, images = []) {
  if (client.modelBlocked) throw new Error('Bitte zuerst ausdrücklich ein verfügbares Modell auswählen.');
  const { model } = await client.request('get_state');
  const local = await ollama.verifyModel(model, { project: !general, load: true });
  if (local && images.length && !local.images) throw new Error('Das lokale Modell unterstützt keine Bilder.');
}
const OLLAMA_MARKER = Buffer.from('"ollama"');
async function sessionFileMentionsOllama(file) {
  if (!file) return true;
  let handle;
  try {
    handle = await fs.promises.open(file, 'r');
    const { size } = await handle.stat();
    if (size > 8 * 1024 * 1024) return true;
    const chunkSize = 256 * 1024, overlap = OLLAMA_MARKER.length - 1;
    const buffer = Buffer.allocUnsafe(chunkSize + overlap);
    let offset = 0, carry = 0;
    while (offset < size) {
      const { bytesRead } = await handle.read(buffer, carry, chunkSize, offset);
      if (!bytesRead) break;
      const total = carry + bytesRead;
      if (buffer.subarray(0, total).includes(OLLAMA_MARKER)) return true;
      carry = Math.min(overlap, total);
      buffer.copy(buffer, 0, total - carry, total);
      offset += bytesRead;
    }
    return false;
  } catch { return true; }
  finally { await handle?.close().catch(() => {}); }
}
// Pi can pick an authenticated provider when the saved model has disappeared from its catalog.
async function sessionFileStamp(file) {
  if (!file) return null;
  try {
    const info = await fs.promises.stat(file);
    return `${file}:${info.size}:${info.mtimeMs}`;
  } catch { return null; }
}
async function checkRestoredModel(client, state, messages) {
  client.checkedSessions ??= new Map();
  const fileStamp = await sessionFileStamp(state.sessionFile);
  client.lastSessionFile = state.sessionFile || null;
  client.lastSessionStamp = fileStamp;
  const cached = state.sessionId ? client.checkedSessions.get(state.sessionId) : undefined;
  if (cached && cached.fileStamp === fileStamp && cached.modelKey === `${state.model?.provider || ''}/${state.model?.id || ''}`) {
    client.checkedSession = state.sessionId;
    client.modelBlocked = cached.blocked;
    return;
  }
  client.checkedSession = state.sessionId;
  client.modelBlocked = false;
  if (state.model?.provider === 'ollama' && !ollama.isCloud(state.model.id)) {
    if (state.sessionId) client.checkedSessions.set(state.sessionId, { fileStamp, modelKey: `${state.model.provider}/${state.model.id}`, blocked: false });
    return;
  }
  const previous = messages.findLast(message => message.role === 'assistant');
  let expected;
  if (previous) expected = { provider: previous.provider, id: previous.model };
  else {
    const settings = json(path.join(piDirectory(), 'settings.json'), {});
    expected = { provider: settings.defaultProvider, id: settings.defaultModel };
  }
  if (messages.length && (previous?.provider === 'ollama' || await sessionFileMentionsOllama(state.sessionFile))) {
    const { entries, leafId } = await client.request('get_entries');
    const branch = new Map(entries.map(entry => [entry.id, entry]));
    for (let entry = branch.get(leafId); entry; entry = branch.get(entry.parentId)) {
      if (entry.type === 'model_change') { expected = { provider: entry.provider, id: entry.modelId }; break; }
      if (entry.message?.role === 'assistant') break;
    }
  }
  client.modelBlocked = expected.provider === 'ollama' && !ollama.isCloud(expected.id);
  if (state.sessionId) {
    client.checkedSessions.set(state.sessionId, { fileStamp, modelKey: `${state.model?.provider || ''}/${state.model?.id || ''}`, blocked: client.modelBlocked });
    while (client.checkedSessions.size > 64) client.checkedSessions.delete(client.checkedSessions.keys().next().value);
  }
}
function projectReference(identity) {
  const { projectId, legacyProjectPath } = identity;
  return { projectId, legacyProjectPath, ...(isTemporary(identity) && { temporary: true }) };
}
async function locateSearchHit(client, messages, { entryId, query, checksum }) {
  const unavailable = { index: null, ...(query && { query }) };
  if (!entryId) return unavailable;
  try {
    const { entries, leafId } = await client.request('get_entries', {}, 15000);
    const match = await chatIndex.locateEntry(managedPi(agentDir).packageDir, entries, leafId, entryId);
    const message = match?.count === messages.length && messages[match.index];
    // The RPC snapshot and the projection must agree at the native entry's exact position.
    const matchesQuery = !query || chatMessageMatches(message, query);
    const matchesChecksum = !checksum || chatMessageChecksum(message) === checksum;
    if (message && matchesQuery && matchesChecksum) return { index: match.index, ...(query && { query }) };
  } catch { /* Older runtimes and changed branches can still open the chat. */ }
  return unavailable;
}
function messagePlainText(content) {
  return typeof content === 'string' ? content :
    Array.isArray(content) ? content.filter(block => block?.type === 'text' && typeof block.text === 'string').map(block => block.text).join('\n\n') : '';
}
async function snapshot(client = backend, project = cwd, isGeneral = general, identity = projectIdentity, search, { reuseCatalog = false } = {}) {
  if (!client) throw new Error('Bitte zuerst ein Projekt öffnen.');
  const stateRequest = client.request('get_state');
  const [state, { messages }, models, commands, thinking] = await Promise.all([
    stateRequest,
    client.request('get_messages'),
    reuseCatalog && client.cachedModels ? Promise.resolve(client.cachedModels) : availableModels(client),
    reuseCatalog && client.cachedCommands ? Promise.resolve(client.cachedCommands) : availableCommandsFor(client),
    thinkingProfile(client, stateRequest),
  ]);
  await checkRestoredModel(client, state, messages);
  if (client.modelBlocked) state.model = undefined;
  try {
    const policy = readSubagentPolicy();
    if (policy.mode !== 'selected') saveSubagentPolicy(fixedPolicy(policy, models, state.model?.provider));
  } catch { /* Invalid policies must not block opening a chat. The runner denies unconfirmed models. */ }
  client.extensionCommands = new Set(commands.filter(command => command.source === 'extension').map(command => command.name));
  const temporary = isTemporary(identity);
  if (temporary && state.sessionFile) throw new Error('Pi hat keine temporäre Sitzung bestätigt.');
  const sessionSaved = Boolean(state.sessionFile && fs.existsSync(state.sessionFile));
  const availableCommands = commandList(commands.filter(command => !internal(command.name)));
  const searchJump = search && await locateSearchHit(client, messages, search);
  return { cwd: project, general: isGeneral, ...projectReference(identity), messages, ...(searchJump && { searchJump }), projects: projects.filter(item => item !== generalProject), sessionId: state.sessionId, sessionName: state.sessionName, sessionSaved, activeTemplate: publicActiveTemplate(client, state.sessionId), chatGeneration: client.chatGeneration, model: modelInfo(state.model), ...(client.modelBlocked && { startupError: 'Lokales Modell nicht verfügbar. Bitte ein Modell auswählen. Es wird kein Ersatzmodell verwendet.' }), thinking, models, commands: temporary ? availableCommands.filter(command => !temporaryUnavailableCommands.has(command.name)) : availableCommands, busy };
}
function sessionDir(identity = projectIdentity) {
  if (isTemporary(identity)) throw new Error('Temporäre Chats haben keinen Sitzungsordner.');
  return path.join(app.getPath('userData'), 'sessions', identity.sessionKey);
}
function preloadProjectChats(packageDir, project, sessions, projectId) {
  if (!sessions) return;
  void chatIndex.list(packageDir, project, sessions).then(chats => {
    if (!quitting && projectIdentity?.projectId === projectId) {
      send({ type: 'project_chats_preview', projectId, chats });
    }
  }).catch(() => {});
}
async function openProject(directory, { reload = false, sessionFile, keepExisting = false, expectedProjectId, expectedChatId, search, reusePool = !reload && !keepExisting } = {}) {
  if (changing || busy || promptPending || stopping || questions.size || quitting) throw new Error('Bitte zuerst die laufende Aktion beenden.');
  changing = true;
  try {
    const temporary = directory === temporaryProject;
    const isGeneral = temporary || directory === generalProject;
    const location = isGeneral ? path.join(app.getPath('userData'), 'general-workspace') : directory;
    if (isGeneral) fs.mkdirSync(location, { recursive: true });
    const identity = temporary ? temporaryIdentity : projectIdentityFor(app.getPath('userData'), location, { general: isGeneral, recent: projects });
    const project = isGeneral ? fs.realpathSync(location) : identity.directory;
    if (expectedProjectId && (identity.projectId !== expectedProjectId || !sessionFile || !fs.existsSync(sessionFile) ||
        path.relative(fs.realpathSync(sessionDir(identity)), path.dirname(sessionFile)) !== '')) {
      throw new Error('Der gesuchte Chat ist nicht mehr verfügbar. Starte die Suche erneut.');
    }
    if (cwd === project && projectIdentity?.projectId === identity.projectId && backend && !reload) return null;
    const { cli, root, packageDir, version } = managedPi(agentDir);
    const approval = isGeneral ? 'default' : projectDecision(extensionTrustFile(), identity);
    if (approval !== 'default' && !supportsProjectApproval(version)) {
      throw new Error('Die gespeicherte Projektfreigabe erfordert Pi 1.11.0 oder neuer.');
    }
    let sessionArgs, sessions;
    if (temporary) sessionArgs = ['--no-session'];
    else {
      sessions = sessionDir(identity);
      if (identity.previousLocations?.length) {
        if (!fs.lstatSync(sessions, { throwIfNoEntry: false })?.isDirectory()) {
          throw new Error('Der übernommene Sitzungsordner ist nicht verfügbar. Die Originalsitzungen wurden nicht gelöscht.');
        }
      } else fs.mkdirSync(sessions, { recursive: true });
      sessionArgs = ['--session-dir', sessions];
      if (!reload) sessionArgs.push('--continue');
      else if (sessionFile && fs.existsSync(sessionFile)) sessionArgs.push('--session', sessionFile);
    }
    const previous = backend;
    const previousProjectId = projectIdentity?.projectId;
    const previousCwd = cwd;
    const previousGeneral = general;
    const previousIdentity = projectIdentity;
    const canParkPrevious = Boolean(
      !keepExisting && previous && !previous.ended && previousProjectId &&
      previousProjectId !== identity.projectId && !isTemporary(previousIdentity) && projectPool.maxLoaded() > 1
    );
    let parkedPrevious = false;
    function releasePrevious() {
      if (!previous || parkedPrevious) return Promise.resolve();
      parkedPrevious = true;
      if (canParkPrevious) {
        projectPool.park({
          projectId: previousProjectId,
          cwd: previousCwd,
          general: previousGeneral,
          identity: previousIdentity,
          client: previous,
        });
        return Promise.resolve();
      }
      const stopPrevious = stopClient(previous, previousProjectId);
      return previousProjectId === identity.projectId ? stopPrevious : Promise.resolve();
    }
    await invalidProjectStop;
    await stoppingByProject.get(identity.projectId);
    if (quitting) return null;

    if (!temporary && !keepExisting && reusePool) {
      const pooled = projectPool.take(identity.projectId);
      if (pooled) {
        if (pooled.cwd === project && !pooled.client.ended && Boolean(pooled.general) === isGeneral && pooled.client.projectApproval === approval) {
          try {
            assertProjectLocation(identity, projects);
            backend = pooled.client;
            cwd = project;
            projectIdentity = identity;
            general = isGeneral;
            await releasePrevious();
            preloadProjectChats(packageDir, project, sessions, identity.projectId);
            let targetSession = sessionFile;
            if (!targetSession && pooled.client.lastSessionFile) {
              const currentStamp = await sessionFileStamp(pooled.client.lastSessionFile);
              if (currentStamp && currentStamp !== pooled.client.lastSessionStamp) {
                targetSession = pooled.client.lastSessionFile;
              }
            }
            if (targetSession) {
              pooled.client.switchingTranscript = true;
              try {
                const switched = await pooled.client.request('switch_session', { sessionPath: targetSession }, 900000);
                if (switched?.cancelled) throw new Error('Der Chatwechsel wurde abgebrochen.');
              } finally { pooled.client.switchingTranscript = false; }
            }
            const state = await snapshot(pooled.client, project, isGeneral, identity, search, { reuseCatalog: true });
            if (expectedChatId && state.sessionId !== expectedChatId) throw new Error('Pi hat den gesuchten Chat nicht geöffnet.');
            assertProjectLocation(identity, projects);
            if (pooled.client.ended) throw new Error('Pi wurde beendet.');
            lastProject = currentProject();
            const index = projects.findIndex(item => item.toLowerCase() === lastProject.toLowerCase());
            if (index < 0) projects.push(lastProject);
            else projects[index] = lastProject;
            try { saveProjectList(projects); }
            catch (error) { send({ type: 'notice', text: error.message }); }
            return activateTranscript(pooled.client, { ...state, projects: projects.filter(item => item !== generalProject) });
          } catch (error) {
            if (backend === pooled.client) {
              backend = undefined;
              clearQuestions(pooled.client);
            }
            await stopClient(pooled.client, identity.projectId);
            if (error instanceof ProjectMovedError || error instanceof ProjectUnavailableError) {
              if (!parkedPrevious && previous && !previous.ended) {
                backend = previous;
                cwd = previousCwd;
                projectIdentity = previousIdentity;
                general = previousGeneral;
              }
              throw error;
            }
            if (quitting) return null;
          }
        } else {
          await stopClient(pooled.client, identity.projectId);
        }
      }
    } else if (!temporary) {
      await projectPool.evict(identity.projectId);
    }

    if (!keepExisting) {
      backend = undefined;
      await releasePrevious();
      if (quitting) return null;
      cwd = project;
      projectIdentity = identity;
      general = isGeneral;
      send({ type: 'opening', cwd, general, ...projectReference(identity) });
      if (!temporary) preloadProjectChats(packageDir, project, sessions, identity.projectId);
    }
    assertProjectLocation(identity, projects);
    const generalArgs = isGeneral ? [
      '--no-tools', '--no-extensions', '--no-mcp', '--no-skills', '--no-prompt-templates', '--no-context-files',
      '--system-prompt', 'You are a helpful general-purpose assistant in Pi Desktop. This workspace has no project files or system tools.',
    ] : [];
    const guardArgs = identity.folderId ? ['--require', cwdGuard] : [];
    const approvalArgs = approval === 'allow' ? ['--approve'] : approval === 'block' ? ['--no-approve'] : [];
    const client = new Rpc(nodeExecutable(), [...guardArgs, cli, '--mode', 'rpc', ...approvalArgs, ...generalArgs, '--extension', bridge, ...sessionArgs], {
      cwd: project, env: { ...process.env, PI_MANAGED_INSTALL_ROOT: root, PI_DESKTOP_EXPECTED_FOLDER_ID: identity.folderId || '', PI_DESKTOP_GENERAL_WORKSPACE: isGeneral ? '1' : '', PI_DESKTOP_AGENT_TEMPLATES_FILE: agentTemplatesFile(), PI_DESKTOP_SUBAGENT_POLICY_FILE: isGeneral ? '' : subagentPolicyFile() },
    }, event => eventFrom(client, event), reason => {
      projectPool.removeClient(client);
      disconnectBackend(client, reason);
    });
    client.projectApproval = approval;
    if (!keepExisting) backend = client;
    let state;
    try {
      state = await snapshot(client, project, isGeneral, identity, search);
      if (expectedChatId && state.sessionId !== expectedChatId) throw new Error('Pi hat den gesuchten Chat nicht geöffnet.');
      assertProjectLocation(identity, projects);
      if (client.ended) throw new Error('Pi wurde beim Start beendet.');
    } catch (error) {
      if (backend === client) {
        backend = undefined;
        clearQuestions(client);
      }
      await stopClient(client, identity.projectId);
      throw error;
    }
    if (keepExisting) {
      // Publish the upgraded backend only when it can serve the same session.
      if (quitting) { await stopClient(client, identity.projectId); return null; }
      backend = client;
      cwd = project;
      projectIdentity = identity;
      general = isGeneral;
      await stopClient(previous, previousProjectId);
      if (backend !== client || client.ended) throw new Error('Pi wurde beim Start beendet.');
    }
    if (!temporary) {
      lastProject = currentProject();
      const index = projects.findIndex(item => item.toLowerCase() === lastProject.toLowerCase());
      if (index < 0) projects.push(lastProject);
      else projects[index] = lastProject;
      try { saveProjectList(projects); }
      catch (error) { send({ type: 'notice', text: error.message }); }
    }
    return activateTranscript(client, { ...state, projects: projects.filter(item => item !== generalProject) });
  } finally { changing = false; }
}
function locationForIdentity(identity) {
  const profile = fs.realpathSync(app.getPath('userData'));
  const generalWorkspace = identity.projectId === generalProject;
  let project = identity.directory;
  if (generalWorkspace) {
    try { project = fs.realpathSync(path.join(profile, 'general-workspace')); }
    catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  }
  const label = generalWorkspace ? 'Allgemein' : path.basename(project) || project;
  return { identity, projectId: identity.projectId, project, label, directory: path.join(profile, 'sessions', identity.sessionKey) };
}
function searchLocations() {
  return listedProjectIdentities(app.getPath('userData'), projects).map(locationForIdentity).filter(Boolean);
}
function locationForProjectId(projectId) {
  const identity = projectIdentityById(app.getPath('userData'), projectId);
  return identity ? locationForIdentity(identity) : undefined;
}
async function openChat(id, search) {
  const client = idleProjectClient();
  if (isTemporary()) throw new Error('Öffne zuerst Allgemein oder das zugehörige Projekt.');
  let sessionFile;
  changing = true;
  try {
    if (client && (!client.chatSessionId || client.chatSessionId === id)) {
      const state = await client.request('get_state');
      if (state?.sessionId === id) return search ? await snapshot(client, cwd, general, projectIdentity, search, { reuseCatalog: true }) : null;
    }
    sessionFile = await chatIndex.resolve(managedPi(agentDir).packageDir, cwd, sessionDir(), id);
    if (client) {
      const { state: opened } = await switchTranscript(client, () => client.request('switch_session', { sessionPath: sessionFile }, 900000), search);
      return opened;
    }
  } finally { changing = false; }
  return openProject(currentProject(), { reload: true, sessionFile, search });
}
async function openChatTarget(projectId, id, search, { listedOnly = true, keepExisting = false } = {}) {
  if (search?.entryId !== undefined) {
    if ((search.entryId !== null && (typeof search.entryId !== 'string' || !search.entryId || search.entryId.length > 512)) ||
        (search.query !== undefined && (typeof search.query !== 'string' || search.query.trim().length < 2 || search.query.length > 120)) ||
        (search.checksum !== undefined && (typeof search.checksum !== 'string' || !/^[a-f0-9]{64}$/.test(search.checksum)))) {
      throw new Error('Die Fundstelle ist ungültig. Starte die Suche erneut.');
    }
  }
  if (changing || busy || promptPending || stopping || questions.size || quitting) throw new Error('Bitte zuerst die laufende Aktion beenden.');
  const findLocation = () => listedOnly
    ? searchLocations().find(location => location.projectId === projectId)
    : locationForProjectId(projectId);
  const source = findLocation();
  if (!source) throw new Error(listedOnly ? 'Das Projekt ist nicht mehr in der Liste.' : 'Das Projekt ist nicht verfügbar.');
  if (source.projectId === projectIdentity?.projectId && backend) return openChat(id, search);
  let sessionFile;
  changing = true;
  try {
    assertProjectLocation(source.identity, projects);
    sessionFile = await chatIndex.resolve(managedPi(agentDir).packageDir, source.project, source.directory, id);
    const current = findLocation();
    if (!current || current.directory !== source.directory || current.project !== source.project) throw new Error('Die Zuordnung hat sich geändert. Starte die Suche erneut.');
  } finally { changing = false; }
  const directory = source.projectId === generalProject ? generalProject : source.project;
  return openProject(directory, { reload: true, sessionFile, expectedProjectId: projectId, expectedChatId: id, search, keepExisting, reusePool: !keepExisting });
}
async function openSearchHit(projectId, id, entryId, query) {
  const search = entryId !== undefined ? { entryId, query } : undefined;
  return openChatTarget(projectId, id, search);
}
function serializeFavorite(task) {
  const run = favoriteOperation.then(task, task);
  favoriteOperation = run.catch(() => {});
  return run;
}
async function toggleMessageFavorite(request) {
  return serializeFavorite(async () => {
    if (!request || typeof request !== 'object') throw new Error('Ungültiger Nachrichtenfavorit.');
    const { projectId, chatId, ordinal, source } = request;
    if (isTemporary() || typeof projectId !== 'string' || projectId !== projectIdentity?.projectId ||
        typeof chatId !== 'string' || !chatId || chatId.length > 512 || !Number.isInteger(ordinal) || ordinal < 0 ||
        typeof source !== 'string' || !source.trim() || source.length > 2_000_000) {
      throw new Error('Die Nachricht ist nicht mehr verfügbar. Öffne den Chat erneut.');
    }
    if (changing || busy || promptPending || stopping || questions.size || quitting || !backend) {
      throw new Error('Bitte zuerst die laufende Aktion beenden.');
    }
    const client = backend;
    checkActiveProject();
    const [state, { messages }, { entries, leafId }] = await Promise.all([
      client.request('get_state'), client.request('get_messages'), client.request('get_entries', {}, 15000),
    ]);
    if (client !== backend || projectIdentity?.projectId !== projectId || state.sessionId !== chatId) {
      throw new Error('Die Nachricht ist nicht mehr verfügbar. Öffne den Chat erneut.');
    }
    const located = await chatIndex.locateEntryByOrdinal(managedPi(agentDir).packageDir, entries, leafId, ordinal);
    const message = located?.count === messages.length && messages[located.index];
    if (!message || message.role !== 'assistant' || messagePlainText(message.content) !== source) {
      throw new Error('Die Nachricht ist nicht mehr verfügbar. Öffne den Chat erneut.');
    }
    const entryId = located.entryId;
    const existing = findMessageFavorite(messageFavoritesFile(), projectId, chatId, entryId);
    if (existing) {
      removeMessageFavorite(messageFavoritesFile(), projectId, chatId, entryId);
      return { favorite: false, entryId, ordinal };
    }
    let organization = {};
    try { organization = loadChatOrganization(chatOrganizationFile()).projects[projectId] ?? {}; } catch { /* A native name is enough. */ }
    const textPart = value => typeof value === 'string' && value !== 'unknown' ? value.slice(0, 256) : '';
    const record = saveMessageFavorite(messageFavoritesFile(), {
      projectId, chatId, entryId, checksum: located.checksum,
      preview: source.replace(/\s+/g, ' ').trim().slice(0, 300),
      projectLabel: projectIdentity.projectId === generalProject ? 'Allgemein' : path.basename(cwd) || cwd,
      chatName: (organization.chats?.[chatId]?.title || state.sessionName || 'Unbenannter Chat').replace(/[\r\n]+/g, ' ').slice(0, 200),
      model: textPart(message.model), provider: textPart(message.provider),
      timestamp: Number.isFinite(message.timestamp) && message.timestamp >= 0 ? message.timestamp : null,
      createdAt: Date.now(),
    });
    return { favorite: true, entryId, ordinal, record };
  });
}
async function locateFavoritesInChat(location, chatId, entryIds) {
  if (!location || !entryIds.length) return {};
  try { return await chatIndex.locateEntriesInFile(managedPi(agentDir).packageDir, location.project, location.directory, chatId, entryIds) || {}; }
  catch { return {}; }
}
// Remove only the legacy display override, and only after Pi has accepted the new name.
function clearLegacyChatTitle(chatId) {
  if (isTemporary() || !chatId) return;
  const file = chatOrganizationFile(), projectId = projectIdentity.projectId;
  try {
    if (getChatOrganization(file, projectId).chats[chatId]?.title) {
      setChatOrganization(file, projectId, chatId, { title: null });
    }
  } catch {
    throw new Error('Der Pi-Name wurde gespeichert, aber der bisherige lokale Titel konnte nicht entfernt werden.');
  }
}
async function favoritesForChat(projectId, chatId) {
  if (isTemporary() || projectId === temporaryProject || typeof projectId !== 'string' || typeof chatId !== 'string') return [];
  const records = getMessageFavorites(messageFavoritesFile()).filter(favorite =>
    favorite.projectId === projectId && favorite.chatId === chatId);
  if (!records.length) return [];
  const location = locationForProjectId(projectId);
  const locatedByEntry = await locateFavoritesInChat(location, chatId, records.map(record => record.entryId));
  return records.map(record => {
    const located = locatedByEntry[record.entryId] ?? null;
    return {
      ...record, ordinal: located?.ordinal ?? null, index: located?.index ?? null,
      status: !located ? 'entry-unavailable' : located.checksum === record.checksum ? 'ready' : 'changed',
    };
  });
}
async function resolvedMessageFavorites() {
  const records = getMessageFavorites(messageFavoritesFile());
  if (!records.length) return [];
  const userData = app.getPath('userData');
  let organization = {};
  try { organization = loadChatOrganization(chatOrganizationFile()).projects; } catch { /* Native titles remain available. */ }
  const byKey = new Map(records.map(record => [`${record.projectId}\u0000${record.chatId}\u0000${record.entryId}`, record]));
  const groups = new Map();
  for (const record of records) {
    if (!groups.has(record.projectId)) groups.set(record.projectId, []);
    groups.get(record.projectId).push(record);
  }
  for (const [projectId, group] of groups) {
    const identity = projectIdentityById(userData, projectId);
    const location = identity ? locationForIdentity(identity) : null;
    let chatsById;
    let projectAvailable = Boolean(identity && location);
    if (projectAvailable && projectId !== generalProject) {
      try { assertProjectLocation(identity, projects); } catch { projectAvailable = false; }
    }
    if (projectAvailable) {
      try {
        const chats = await chatIndex.list(managedPi(agentDir).packageDir, location.project, location.directory);
        chatsById = new Map(chats.map(chat => [chat.id, organization[projectId]?.chats?.[chat.id]?.title || chat.name || '']));
      } catch { projectAvailable = false; }
    }
    const availableByChat = new Map();
    for (const record of group) {
      const key = `${record.projectId}\u0000${record.chatId}\u0000${record.entryId}`;
      if (!projectAvailable) {
        byKey.set(key, { ...record, status: 'project-unavailable', projectLabel: location?.label || record.projectLabel, ordinal: null });
        continue;
      }
      const chatName = chatsById.get(record.chatId);
      if (chatName === undefined) {
        byKey.set(key, { ...record, status: 'chat-unavailable', projectLabel: location.label, ordinal: null });
        continue;
      }
      if (!availableByChat.has(record.chatId)) availableByChat.set(record.chatId, []);
      availableByChat.get(record.chatId).push({ record, key, chatName });
    }
    for (const [chatId, items] of availableByChat) {
      const locatedByEntry = await locateFavoritesInChat(location, chatId, items.map(item => item.record.entryId));
      for (const { record, key, chatName } of items) {
        const located = locatedByEntry[record.entryId] ?? null;
        byKey.set(key, {
          ...record, projectLabel: location.label, chatName: chatName || record.chatName,
          ordinal: located?.ordinal ?? null,
          status: !located ? 'entry-unavailable' : located.checksum === record.checksum ? 'ready' : 'changed',
        });
      }
    }
  }
  return records.map(record => byKey.get(`${record.projectId}\u0000${record.chatId}\u0000${record.entryId}`));
}
async function openFavorite(projectId, chatId, entryId) {
  const record = findMessageFavorite(messageFavoritesFile(), projectId, chatId, entryId);
  if (!record) throw new Error('Dieser Favorit ist nicht mehr vorhanden.');
  return openChatTarget(projectId, chatId, { entryId: record.entryId, checksum: record.checksum }, { listedOnly: false });
}
async function relocateSelectedProject(identity, { manual = false, move, oldPathBlocked = false } = {}) {
  const userData = app.getPath('userData');
  if (changing || busy || promptPending || stopping || questions.size || quitting) throw new Error('Bitte zuerst die laufende Aktion beenden.');
  changing = true;
  try {
    if (!move) {
      const choose = await askDesktop({ method: 'confirm', title: 'Projekt erneut verknüpfen?',
        message: `Bisheriger Ordner: ${identity.directory}\n\nWähle danach den neuen Projektordner.`,
        confirmLabel: 'Ordner wählen', cancelLabel: 'Abbrechen' });
      if (!choose || quitting) return null;
      const choice = await dialog.showOpenDialog(window, { title: 'Neuen Projektordner wählen',
        properties: ['openDirectory'], defaultPath: path.dirname(identity.directory) });
      if (choice.canceled || quitting) return null;
      move = prepareProjectMove(userData, { identity, destination: fs.realpathSync(choice.filePaths[0]) }, { manual });
    }
    const confirmed = await askDesktop({ method: 'confirm', title: manual ? 'Projekt manuell verknüpfen?' : 'Projektumzug übernehmen?',
      message: `Bisheriger Ordner: ${identity.directory}\nNeuer Ordner: ${move.destination}\n\n` +
        (oldPathBlocked ? 'Der verschobene Ordner wurde gefunden, aber der bisherige Pfad ist noch belegt oder nicht prüfbar. Du kannst ihn manuell mit dem neuen Ordner verknüpfen.\n\n' : '') +
        'Pi verwendet den neuen Ordner als Arbeitsverzeichnis und lädt dessen Projektkontext (z. B. AGENTS.md). ' +
        'Die Chats werden kopiert; die Originale bleiben als Sicherung erhalten. Absolute Pfade im Chatverlauf bleiben unverändert.',
      confirmLabel: manual ? 'Manuell verknüpfen' : 'Umzug übernehmen', cancelLabel: 'Abbrechen' });
    if (!confirmed || quitting) return null;
    verifiedMove(userData, move, { manual });
    await projectPool.evict(identity.projectId);
    if (backend && projectIdentity?.projectId === identity.projectId) {
      const previous = backend;
      disconnectBackend(previous, manual ? 'Pi wird für die Projektverknüpfung getrennt.' : 'Pi wird für den Projektumzug getrennt.');
      await stopClient(previous, identity.projectId);
    }
    await invalidProjectStop;
    await stoppingByProject.get(identity.projectId);
    if (quitting) return null;
    const manager = await chatManager(managedPi(agentDir).packageDir);
    if (typeof manager.forkFrom !== 'function') throw new Error('Diese Pi-Version unterstützt die Übernahme von Chats nicht.');
    await relocateProject(userData, manager, move, { cancelled: () => quitting, manual });
    projects = recentProjectPaths(userData, projects);
  } finally { changing = false; }
  if (quitting) return null;
  try { return await openProject(move.destination); }
  catch (error) {
    const result = manual ? 'Projekt verknüpft' : 'Projektumzug übernommen';
    return { projects: projects.filter(item => item !== generalProject), startupError: `${result}, aber Pi konnte nicht starten. ${error.message}` };
  }
}
async function openSelectedProject(directory) {
  try { return await openProject(directory); }
  catch (error) {
    if (error instanceof ProjectUnavailableError) return relocateSelectedProject(error.identity, { manual: true });
    if (!(error instanceof ProjectMovedError)) throw error;
    let move;
    try { move = prepareProjectMove(app.getPath('userData'), error.move); }
    catch (verificationError) {
      if (!(verificationError instanceof ProjectMoveOldPathBlockedError)) throw verificationError;
      return relocateSelectedProject(error.move.identity, { manual: true, move: verificationError.move, oldPathBlocked: true });
    }
    return relocateSelectedProject(move.identity, { move });
  }
}
function handle(name, handler) {
  ipcMain.handle(`pi:${name}`, (event, ...args) => {
    if (event.sender !== window?.webContents || event.senderFrame?.url !== pathToFileURL(page).href) {
      throw new Error('Unbekannter Absender.');
    }
    return handler(...args);
  });
}
function disconnectBackend(client, reason) {
  if (backend !== client) return;
  backend = undefined;
  busy = false;
  clearQuestions();
  send({ type: 'disconnected', reason, chatGeneration: client.chatGeneration });
}
function checkActiveProject() {
  const client = backend;
  try { assertProjectLocation(projectIdentity, projects); }
  catch (error) {
    if (client) {
      disconnectBackend(client, error.message);
      invalidProjectStop = stopClient(client, projectIdentity?.projectId).finally(() => { invalidProjectStop = undefined; });
    }
    throw error;
  }
}
function watchActiveProject() {
  if (!backend || changing || quitting || !projectIdentity?.folderId) return;
  try { checkActiveProject(); } catch { /* The disconnect event already carries the reason. */ }
}
function activateTranscript(client, state) {
  client.chatGeneration = ++chatGeneration;
  client.chatSessionId = state.sessionId;
  client.activeTemplate = undefined;
  return { ...state, activeTemplate: null, chatGeneration: client.chatGeneration };
}
async function switchTranscript(client, action, search) {
  client.switchingTranscript = true;
  let switched = false;
  try {
    checkActiveProject();
    const result = await action();
    if (result?.cancelled) return { result, state: null };
    switched = true;
    const state = await snapshot(client, cwd, general, projectIdentity, search, { reuseCatalog: true });
    if (client !== backend || client.ended) throw new Error('Der neue Chat ist nicht verfügbar.');
    checkActiveProject();
    return { result, state: activateTranscript(client, state) };
  } catch (error) {
    if (client === backend) {
      if (!switched) {
        try { switched = (await client.request('get_state', {}, 3000)).sessionId !== client.chatSessionId; }
        catch { switched = true; }
      }
      if (switched) {
        disconnectBackend(client, 'Der Chatwechsel konnte nicht bestätigt werden. Öffne den gewünschten Chat erneut.');
        await stopClient(client, projectIdentity?.projectId);
      }
    }
    throw error;
  } finally { client.switchingTranscript = false; }
}
async function newChat(client) {
  const { state } = await switchTranscript(client, () => client.request('new_session', {}, 900000));
  return state;
}
function askDesktop(question) {
  const id = randomUUID();
  return new Promise(resolve => {
    questions.set(id, { expires: Infinity, resolve, method: question.method, options: question.options });
    send({ type: 'extension_ui_request', id, ...question });
  });
}
async function runBuiltin(client, name, args) {
  if (builtins[name].unavailable) throw new Error(`/${name} wird in Pi Desktop noch nicht unterstützt.`);
  if (name === 'reload') {
    // Reserve the backend while obtaining the exact session; --continue could pick a different chat.
    changing = true;
    let state;
    try {
      state = await client.request('get_state');
      await projectPool.evictAll();
    }
    finally { changing = false; }
    return { state: await openProject(currentProject(), { reload: true, sessionFile: state.sessionFile }), text: 'Pi wurde neu geladen.' };
  }
  changing = true;
  const request = (type, properties) => client.request(type, properties, 900000);
  try {
    switch (name) {
      case 'login': return { authDialog: { provider: args, view: 'login' } };
      case 'logout': return { authDialog: { provider: args, view: 'logout' } };
      case 'model': {
        if (!args) return { text: 'Wähle ein Modell im Dropdown unter dem Chat.' };
        const models = await availableModels(client);
        const matches = findModel(models, args);
        if (!matches.length) throw new Error(`Modell nicht verfügbar: ${args}`);
        if (matches.length > 1) throw new Error('Mehrere Treffer. Verwende /model anbieter/modell.');
        const { provider, id } = matches[0];
        return { models, ...await switchModelAndReadThinking(client, provider, id) };
      }
      case 'thinking': {
        const thinking = args ? await changeThinking(client, args) : await thinkingProfile(client);
        return { thinking, ...(args && { activeTemplate: null }), text: `Denkstufe: ${thinking.level}. Verfügbar: ${thinking.levels.join(', ')}.` };
      }
      case 'new': return { state: await newChat(client) };
      case 'resume': return { chatList: true };
      case 'name': {
        if (args) await request('set_session_name', { name: normalizedChatName(args) });
        const state = await request('get_state');
        if (args) clearLegacyChatTitle(state.sessionId);
        return { text: `Chatname: ${state.sessionName || 'Nicht benannt'}`, chatsChanged: Boolean(args) };
      }
      case 'session': {
        const [stats, state] = await Promise.all([request('get_session_stats'), request('get_state')]);
        return { text: `${state.sessionName || 'Unbenannter Chat'} · ${stats.userMessages} Nutzernachrichten · ${stats.assistantMessages} Pi-Nachrichten · ${stats.tokens.total} Tokens` };
      }
      case 'fork': {
        const { messages } = await request('get_fork_messages');
        if (!messages.length) return { text: 'Es gibt noch keine Nachricht zum Abzweigen.' };
        const options = messages.map(({ text }, i) => `${i + 1}. ${text.replace(/\s+/g, ' ').trim().slice(0, 100)}`);
        const selected = await askDesktop({ method: 'select', title: 'Chat abzweigen',
          message: 'Wähle die Nachricht, vor der ein neuer Chat beginnen soll.', options, confirmLabel: 'Abzweigen' });
        if (!selected || backend !== client || quitting) return {};
        const { result, state } = await switchTranscript(client, () => request('fork', { entryId: messages[options.indexOf(selected)].entryId }));
        return state ? { state, draft: result.text } : {};
      }
      case 'clone': {
        const { state } = await switchTranscript(client, () => request('clone'));
        return state ? { state, text: 'Chat wurde dupliziert.' } : {};
      }
      case 'compact': {
        await checkChatModel(client);
        const result = await request('compact', args ? { customInstructions: args } : {});
        return { state: await snapshot(), text: `Chatkontext zusammengefasst (${result.tokensBefore} Tokens vorher).` };
      }
      case 'copy': {
        const { text } = await request('get_last_assistant_text');
        if (text) clipboard.writeText(text);
        return { text: text ? 'Letzte Pi-Antwort kopiert.' : 'Noch keine Pi-Antwort zum Kopieren.' };
      }
      case 'export': {
        const pick = await dialog.showSaveDialog(window, {
          title: 'Chat als HTML exportieren', defaultPath: path.join(general ? app.getPath('documents') : cwd, 'pi-chat.html'), filters: [{ name: 'HTML', extensions: ['html'] }],
        });
        if (pick.canceled) return {};
        const { path: output } = await request('export_html', { outputPath: pick.filePath });
        return { text: `Chat exportiert: ${output}` };
      }
      case 'hotkeys': return { text: 'Enter: senden · Strg+Enter: Zeilenumbruch · /: Befehlsliste · ↑/↓: auswählen · Tab: übernehmen · Esc: Liste schließen' };
      case 'changelog': {
        const { packageDir } = managedPi(agentDir);
        const text = fs.readFileSync(path.join(packageDir, 'CHANGELOG.md'), 'utf8');
        return { text: (text.split(/^## /m).find((section, index) => index > 0 && !/^\[?unreleased/i.test(section)) || text).trim().slice(0, 8000) };
      }
      case 'quit': app.quit(); return {};
      default: throw new Error('Unbekannter Desktop-Befehl.');
    }
  } finally { changing = false; }
}
function idleProjectClient() {
  if (!cwd) throw new Error('Bitte zuerst ein Projekt öffnen.');
  if (busy || changing || promptPending || stopping || questions.size || quitting) throw new Error('Bitte zuerst die laufende Aktion beenden.');
  checkActiveProject();
  return backend;
}
function idleChatClient() {
  const client = idleProjectClient();
  if (!client) throw new Error('Bitte zuerst einen Chat öffnen.');
  return client;
}
async function availableTemplateModels() {
  if (!backend) return [];
  const client = idleChatClient();
  if (!client.extensionCommands?.has('desktop-internal-template-models')) throw new Error('Pi kann die Modelloptionen für Vorlagen nicht melden.');
  const nonce = randomUUID(), pending = { marker: `pi-desktop:template-models:${nonce}:` };
  changing = true;
  client.templateQuery = pending;
  try {
    await client.request('prompt', { message: `/desktop-internal-template-models ${nonce}` });
    const catalog = JSON.parse(pending.data ?? 'null');
    if (client !== backend || !Array.isArray(catalog)) throw new Error('Die Modelloptionen sind nicht verfügbar.');
    return catalog.filter(item => typeof item?.provider === 'string' && typeof item.id === 'string' && Array.isArray(item.levels))
      .map(({ provider, id, name, levels }) => ({ provider, id, name: typeof name === 'string' ? name : id,
        levels: levels.filter(level => ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'].includes(level)) }))
      .filter(model => model.levels.length);
  } finally { client.templateQuery = undefined; changing = false; }
}
const summarizeTemplate = ({ id, name, provider, modelId, thinkingLevel }) => ({ id, name, provider, modelId, thinkingLevel });
function publicActiveTemplate(client, sessionId = client.chatSessionId) {
  const active = client.activeTemplate;
  return active && active.sessionId === sessionId ? summarizeTemplate(active) : null;
}
function forgetActiveTemplate(client) {
  client.activeTemplate = undefined;
  if (backend === client) send({ type: 'template_changed', activeTemplate: null, chatGeneration: client.chatGeneration });
}
async function requestTemplateAction(client, action, sessionId, suffix = '') {
  const nonce = randomUUID(), pending = { marker: `pi-desktop:template-action:${nonce}:` };
  client.templateAction = pending;
  try {
    const session = Buffer.from(sessionId).toString('base64url');
    const result = await client.request('prompt', { message: `/desktop-internal-template ${nonce} ${action} ${session}${suffix}` });
    const report = JSON.parse(pending.data ?? 'null');
    if (client !== backend || result?.disposition !== 'handled' || !(report?.ok === true || typeof report?.error === 'string')) {
      throw new Error('Pi hat den Vorlagenzustand nicht bestätigt.');
    }
    return report;
  } finally { client.templateAction = undefined; }
}
async function disconnectUnconfirmedTemplate(client) {
  forgetActiveTemplate(client);
  disconnectBackend(client, 'Pi wurde getrennt, weil der Vorlagenzustand nicht bestätigt werden konnte. Öffne den Chat erneut.');
  await client.stop();
}
async function clearActiveTemplate(client) {
  const active = client.activeTemplate;
  if (!active) return;
  try {
    const result = await requestTemplateAction(client, 'clear', active.sessionId);
    if (!result.ok) throw new Error(result.error);
  } catch (error) {
    await disconnectUnconfirmedTemplate(client);
    throw error;
  }
  if (client.activeTemplate) forgetActiveTemplate(client);
}
async function applyAgentTemplate(id) {
  const client = idleChatClient();
  const template = loadAgentTemplates(agentTemplatesFile()).find(item => item.id === id);
  if (!template) return { error: 'Diese Agentenvorlage ist nicht mehr vorhanden.', repair: true };
  if (!client.extensionCommands?.has('desktop-internal-template')) throw new Error('Pi unterstützt das Anwenden von Agentenvorlagen nicht.');
  changing = true;
  try {
    const before = await client.request('get_state');
    if (!modelInfo(before.model)) return { error: 'Wähle zuerst ein Modell direkt aus, bevor du eine Vorlage anwendest.' };
    await preflightSelection(client, template.provider, template.modelId);
    if (before.model.provider !== template.provider || (template.provider === 'ollama' && ollama.isCloud(template.modelId) && !ollama.isCloud(before.model.id))) {
      const confirmed = await askDesktop({ method: 'confirm', title: 'Modellanbieter wechseln?',
        message: `Die Vorlage „${template.name}“ verwendet ${template.provider} statt ${before.model.provider}. Neue Nachrichten gehen an den gewählten Anbieter.`,
        confirmLabel: 'Vorlage anwenden', cancelLabel: 'Abbrechen' });
      if (!confirmed) return null;
    }
    if (quitting || client !== backend || client.chatSessionId !== before.sessionId) return null;
    checkActiveProject();
    try {
      const result = await requestTemplateAction(client, 'apply', before.sessionId, ` ${template.id} ${agentTemplateRevision(template)}`);
      if (result.unsafe) throw new Error(result.error);
      if (!result.ok) return { error: result.error, repair: result.repair === true };
      const after = await client.request('get_state');
      if (after.sessionId !== before.sessionId || after.model?.provider !== template.provider || after.model?.id !== template.modelId ||
          after.thinkingLevel !== template.thinkingLevel) throw new Error('Pi hat den Modellwechsel nicht bestätigt.');
      const thinking = await thinkingProfile(client, after);
      if (client !== backend || quitting) return null;
      client.modelBlocked = false;
      client.activeTemplate = { ...summarizeTemplate(template), sessionId: after.sessionId };
      return { model: modelInfo(after.model), thinking, activeTemplate: publicActiveTemplate(client) };
    } catch (error) {
      await disconnectUnconfirmedTemplate(client);
      throw error;
    }
  } finally { changing = false; }
}
function contextClient() {
  if (general) throw new Error('„Allgemein“ hat keine Projektdateien.');
  return idleChatClient();
}
function contextAreaClient() {
  // The global instructions file is also effective without a project folder.
  return general ? idleChatClient() : contextClient();
}
async function loadedContext(client) {
  if (!client.extensionCommands?.has('desktop-internal-context')) throw new Error('Die Desktop-Erweiterung ist nicht geladen.');
  const nonce = randomUUID();
  const pending = { marker: `pi-desktop:context:${nonce}:` };
  client.contextQuery = pending;
  try {
    await client.request('prompt', { message: `/desktop-internal-context ${nonce}` });
    const report = JSON.parse(pending.data ?? 'null');
    if (!Array.isArray(report?.files) || typeof report.directory !== 'string' || !path.isAbsolute(report.directory)) {
      throw new Error('Pi hat keine gültigen Kontextdateien gemeldet.');
    }
    return contextFiles(report.files, cwd, report.directory);
  } finally { client.contextQuery = undefined; }
}
function requireContextReload(client) {
  if (!client.extensionCommands?.has('desktop-internal-reload')) throw new Error('Die Desktop-Erweiterung ist nicht geladen.');
}
async function reloadEditedContext(client) {
  // The bridge reads the global file afresh for each turn in Allgemein.
  if (general) return {};
  const hadTemplate = Boolean(client.activeTemplate);
  const templateNote = hadTemplate ? ' Die aktive Agentenvorlage wurde beim Neuladen gelöst.' : '';
  changing = true;
  const reload = client.internalReload = {};
  try {
    await clearActiveTemplate(client);
    const result = await client.request('prompt', { message: '/desktop-internal-reload' }, 900000);
    if (result?.disposition !== 'handled' || reload.error) throw new Error(reload.error || 'Pi hat das Neuladen nicht bestätigt.');
    const { models, commands, model, thinking } = await snapshot();
    return { state: { models, commands, model, thinking }, ...(templateNote && { warning: `Gespeichert.${templateNote}` }) };
  } catch (error) {
    return { warning: `Datei gespeichert, aber Pi konnte die Änderungen nicht neu laden. Verwende /reload. (${error.message})${client.activeTemplate ? '' : templateNote}` };
  } finally { client.internalReload = undefined; changing = false; }
}
async function doProviderAction(mode, providerId, method) {
  if (isTemporary()) throw new Error('Wechsle für die An- oder Abmeldung zuerst zu Allgemein oder einem Projekt.');
  if (changing || busy || promptPending || stopping || questions.size || quitting) throw new Error('Warte, bis Pi fertig ist.');
  if (typeof providerId !== 'string' || !providerId || providerId.length > 200) throw new Error('Ungültiger Anbieter.');
  changing = true;
  const flow = mode === 'login' ? (authFlow = new AuthFlow(send)) : undefined;
  let completed = false, previous;
  try {
    previous = backend ? await backend.request('get_state') : null;
    const { runtime, SettingsManager, getAgentDir } = await providerRuntime(managedPi(agentDir).packageDir);
    if (mode === 'login') {
      const provider = runtime.getProvider(providerId);
      if (!(method === 'oauth' ? provider?.auth.oauth : method === 'api_key' && provider?.auth.apiKey?.login)) {
        return { error: 'Diese Anmeldemethode ist für den Anbieter nicht verfügbar.' };
      }
      if (flow.controller.signal.aborted) return { cancelled: true };
      const settings = SettingsManager.create(cwd || getAgentDir(), getAgentDir());
      const hadNodeEnv = Object.prototype.hasOwnProperty.call(process.env, 'NODE');
      const previousNodeEnv = process.env.NODE;
      if (!process.env.NODE) {
        const nodeBin = nodeExecutable();
        if (nodeBin) process.env.NODE = nodeBin;
      }
      try { await runtime.login(providerId, method, flow.interaction, { getDeviceId: () => settings.getOrCreateDeviceId() }); }
      finally {
        if (!hadNodeEnv) delete process.env.NODE;
        else process.env.NODE = previousNodeEnv;
        await settings.flush();
      }
    } else {
      if (providerId === 'antigravity-acp' && backend && !backend.ended && backend.extensionCommands?.has('antigravity-acp')) {
        await backend.request('prompt', { message: '/antigravity-acp logout' }, 30000).catch(() => undefined);
      }
      await runtime.logout(providerId);
      if (providerId === 'antigravity-acp') clearAntigravityProfileAuth(getAgentDir());
      backend?.reportedLimits?.delete(providerId);
    }
    await runtime.settleCredentialWrites();
    completed = true;
  } catch (error) {
    if (flow?.controller.signal.aborted) return { cancelled: true };
    if (error?.name !== 'CredentialSynchronizationError' && error?.constructor?.name !== 'CredentialSynchronizationError') {
      // Do not forward provider errors: they can include token URLs or credentials.
      return { error: mode === 'login' ? 'Anmeldung fehlgeschlagen. Prüfe deine Eingaben und versuche es erneut.' : 'Abmelden fehlgeschlagen.' };
    }
    completed = true;
  } finally {
    authFlow = undefined;
    flow?.close();
    changing = false;
  }
  if (!completed || quitting) return {};
  await projectPool.evictAll();
  if (!previous) return {};
  try { return { state: await openProject(currentProject(), { reload: true, sessionFile: previous.sessionFile }) }; }
  catch { return { warning: 'Anmeldung aktualisiert, aber der Chat konnte nicht neu geladen werden. Öffne das Projekt erneut.' }; }
}
function startProviderAction(...args) {
  if (providerWork) throw new Error('Eine Anmeldung ist bereits aktiv.');
  providerWork = doProviderAction(...args).finally(() => { providerWork = undefined; });
  return providerWork;
}
const runtimeUpdates = createRuntimeUpdates({
  findRuntime: () => managedPi(agentDir),
  isOnline: () => net.isOnline(),
  nodeExecutable,
  isQuitting: () => quitting,
  hasLiveBackend: () => Boolean(backend && !backend.ended),
  reserveInstallation() {
    if (isTemporary()) throw new Error('Wechsle vor dem Aktualisieren zu Allgemein oder einem Projekt.');
    if (busy || changing || promptPending || stopping || questions.size || quitting) throw new Error('Warte, bis Pi fertig ist.');
    const project = currentProject() || generalProject;
    changing = true;
    return {
      readPreviousState: () => backend?.request('get_state'),
      release: () => { changing = false; },
      reconnect: async sessionFile => {
        await projectPool.evictAll();
        return openProject(project, { reload: true, sessionFile, keepExisting: true });
      },
    };
  },
});
const appUpdater = createAppUpdater({
  currentVersion: app.getVersion(),
  isPackaged: app.isPackaged,
  isOnline: () => net.isOnline(),
  isQuitting: () => quitting,
  canInstall: () => !busy && !changing && !promptPending && !stopping && !questions.size,
  onStatus: state => send({ type: 'app_update', ...state }),
});
function gitBranch(directory) {
  return new Promise(resolve => {
    if (!directory || general) return resolve(null);
    execFile('git', ['-C', directory, 'rev-parse', '--abbrev-ref', 'HEAD'], {
      timeout: 3000, windowsHide: true, maxBuffer: 4096,
    }, (error, stdout) => {
      if (error) return resolve(null);
      const branch = stdout.trim();
      resolve(branch && branch !== 'HEAD' && !/[\r\n]/.test(branch) ? branch : null);
    });
  });
}
let gitInspection, gitWritePending = false;
const gitInspections = new Set();
async function trackGitWork(work) {
  gitInspections.add(work);
  try { return await work; }
  finally { gitInspections.delete(work); }
}
async function inspectGit(read) {
  if (!backend || !cwd || general || changing || quitting) return { status: 'unavailable' };
  checkActiveProject();
  const directory = cwd, identity = projectIdentity, client = backend;
  gitInspection?.abort();
  const job = gitInspection = new AbortController();
  try {
    const result = await trackGitWork(read(directory, job.signal));
    if (job.signal.aborted || identity !== projectIdentity || client !== backend || changing) return { status: 'unavailable' };
    checkActiveProject();
    return result;
  } finally { if (gitInspection === job) gitInspection = undefined; }
}
async function commitProjectSelection(selection, revision, message) {
  const client = backend, directory = cwd, identity = projectIdentity;
  const available = () => client && client === backend && identity === projectIdentity && directory === cwd && directory &&
    !general && !changing && !busy && !stopping && !promptPending && !questions.size && !quitting && window && !window.isDestroyed();
  if (gitWritePending || !available()) return { status: 'unavailable' };
  checkActiveProject();
  gitWritePending = true;
  try {
    const prepared = await trackGitWork(prepareGitCommit(directory, selection, revision, message, AbortSignal.timeout(20000)));
    if (prepared.status !== 'ready') return prepared;
    if (!available()) return { status: 'changed' };
    checkActiveProject();
    const labels = prepared.labels.slice(0, 8).map(label => `• ${label.replace(/[\p{Cc}]/gu, ' ').slice(0, 160)}`).join('\n');
    const more = prepared.labels.length > 8 ? `\n… ${prepared.labels.length - 8} weitere, siehe Vorschau.` : '';
    const subject = prepared.message.split('\n')[0].slice(0, 160);
    const author = `${prepared.author.name} <${prepared.author.email}>`;
    const committer = prepared.author.name === prepared.committer.name && prepared.author.email === prepared.committer.email
      ? '' : `\nCommitter: ${prepared.committer.name} <${prepared.committer.email}>`;
    const { response } = await dialog.showMessageBox(window, {
      type: 'question', title: 'Lokalen Git-Commit bestätigen', defaultId: 1, cancelId: 1, noLink: true,
      buttons: ['Commit erstellen', 'Abbrechen'], message: 'Ausgewählte vorgemerkte Dateien lokal committen?',
      detail: `Projekt: ${directory}\nBranch: ${prepared.branch}\nAutor: ${author}${committer}\n\nNachricht: ${subject}\n\n${labels}${more}\n\nWeitere vorgemerkte Dateien bleiben erhalten: ${prepared.excluded}. Es wird nichts gepusht.`,
    });
    if (response !== 0) return { status: 'cancelled' };
    if (!available()) return { status: 'changed' };
    checkActiveProject();
    changing = true;
    gitInspection?.abort();
    try { return await trackGitWork(commitGitSelection(directory, selection, revision, message, prepared.approval)); }
    finally { changing = false; }
  } finally { gitWritePending = false; }
}
async function pushProjectBranch(key, revision) {
  const client = backend, directory = cwd, identity = projectIdentity;
  const available = () => {
    if (!client || client !== backend || identity !== projectIdentity || !directory || cwd !== directory || general || busy ||
        stopping || promptPending || questions.size || quitting || !window || window.isDestroyed()) return false;
    checkActiveProject();
    return true;
  };
  if (gitWritePending || changing || !available()) return { status: 'unavailable' };
  gitWritePending = changing = true;
  gitInspection?.abort();
  try {
    return await trackGitWork(projectPush.submit(directory, key, revision, async info => {
      const { response } = await dialog.showMessageBox(window, {
        type: 'question', title: 'Git-Push bestätigen', defaultId: 1, cancelId: 1, noLink: true,
        buttons: ['Jetzt pushen', 'Abbrechen'], message: `${info.commits.length} Commit(s) an ${info.remote} übertragen?`,
        detail: `Projekt: ${directory}\nZiel: ${info.url}\nBranch: ${info.branch} → ${info.destination}\nStand: ${info.base.slice(0, 12)} → ${info.head.slice(0, 12)}\n\nAlle angezeigten Commits des gesamten Repositorys werden übertragen, auch außerhalb des Projektordners. Keine Tags oder uncommitteten Änderungen.`,
      });
      return response === 0;
    }, available));
  } finally { gitWritePending = changing = false; }
}
function extensionStatus() {
  const packages = listNpmExtensions(extensionProfile());
  if (!projectIdentity?.folderId || general || isTemporary()) return { packages, project: null };
  checkActiveProject();
  return { packages, project: { id: projectIdentity.projectId, path: cwd, decision: projectDecision(extensionTrustFile(), projectIdentity) } };
}

async function updateExtensions({ action, source, projectId, decision }) {
  if (extensionWork || providerWork || changing || busy || promptPending || stopping || questions.size || quitting) {
    throw new Error('Warte, bis Pi fertig ist.');
  }
  const projectChange = action === 'trust';
  if (projectChange && (general || !projectIdentity?.folderId || projectId !== projectIdentity.projectId || !['allow', 'block'].includes(decision))) {
    throw new Error('Das Projekt ist nicht mehr geöffnet oder die Freigabe ist ungültig.');
  }
  if (!projectChange && !['install', 'remove'].includes(action)) throw new Error('Unbekannte Paketaktion.');
  const runtime = managedPi(agentDir), profile = extensionProfile();
  if (!supportsProjectApproval(runtime.version)) throw new Error('Aktualisiere zuerst die Pi-Laufzeit auf mindestens 1.11.0.');
  const identity = projectIdentity, client = backend, project = currentProject();
  if (identity?.folderId) checkActiveProject();
  const installing = action === 'install', allow = decision === 'allow';
  const pkg = projectChange ? null : npmSource(source);
  if (action === 'remove' && !listNpmExtensions(profile).includes(pkg)) throw new Error('Dieses globale npm-Paket ist nicht eingetragen.');
  if (projectChange && projectDecision(extensionTrustFile(), identity) === decision) return { cancelled: true };

  changing = true;
  const work = (async () => {
    let sessionFile;
    try {
      const answer = await dialog.showMessageBox(window, {
        type: 'warning', title: 'Pi-Erweiterungen', noLink: true, defaultId: 1, cancelId: 1,
        buttons: [projectChange ? (allow ? 'Projekt freigeben' : 'Lokale Ressourcen blockieren') : (installing ? 'Global installieren' : 'Global entfernen'), 'Abbrechen'],
        message: projectChange ? (allow ? 'Lokale Pi-Ressourcen dieses Projekts zulassen?' : 'Lokale Pi-Ressourcen dieses Projekts blockieren?')
          : `${pkg} global ${installing ? 'installieren' : 'entfernen'}?`,
        detail: projectChange ? `${identity.directory}\n\n${allow
          ? 'Die Freigabe umfasst auch lokale Pi-Einstellungen, MCP-Server und weitere Projektressourcen. Erweiterungen und Server können Code mit deinen Benutzerrechten ausführen. Gib nur Projekte frei, denen du vertraust.'
          : 'Pi Desktop lädt für diesen Ordner keine durch Projektvertrauen geschützten Ressourcen. Globale Erweiterungen bleiben verfügbar.'}`
          : installing ? 'Dieses npm-Paket wird in deinem Pi-Profil eingerichtet und kann in allen normalen Projekten Code mit deinen Benutzerrechten ausführen. Installiere nur Pakete, denen du vertraust.'
            : 'Das Paket wird aus deinem Pi-Profil entfernt. Projektlokale Installationen bleiben unverändert.',
      });
      if (answer.response !== 0 || quitting) return { cancelled: true };
      if (identity !== projectIdentity || client !== backend) throw new Error('Der aktive Pi-Prozess hat sich geändert. Versuche es erneut.');
      if (busy || promptPending || stopping || questions.size) throw new Error('Warte, bis Pi fertig ist.');
      if (identity?.folderId) checkActiveProject();
      const reconnect = Boolean(project && !general && client);
      if (reconnect) ({ sessionFile } = await client.request('get_state', {}, 5000));
      if (quitting || client !== backend) return { cancelled: true };
      if (identity?.folderId) checkActiveProject();
      if (projectChange) saveProjectDecision(extensionTrustFile(), identity, decision);
      else await changeNpmExtension({ node: nodeExecutable(), runtime, profile, workspace: app.getPath('userData'), action, source: pkg });
      await projectPool.evictAll();
      if (!reconnect || quitting) return {};
    } finally { changing = false; }
    try {
      if (identity?.folderId) assertProjectLocation(identity, projects);
      return { state: await openProject(project, { reload: true, sessionFile }) };
    } catch (error) { return { warning: `Gespeichert, aber Pi konnte nicht neu geladen werden: ${error.message}` }; }
  })();
  extensionWork = work;
  try { return await work; } finally { extensionWork = undefined; }
}

function handlers() {
  handle('extensions-status', extensionStatus);
  handle('extensions-package', (action, source) => {
    if (!['install', 'remove'].includes(action)) throw new Error('Unbekannte Paketaktion.');
    return updateExtensions({ action, source });
  });
  handle('extensions-trust', (projectId, decision) => updateExtensions({ action: 'trust', projectId, decision }));
  handle('close-window', () => { if (window && !window.isDestroyed()) window.close(); });
  handle('git-branch', () => { checkActiveProject(); return gitBranch(cwd); });
  handle('git-status', () => inspectGit(readGitStatus));
  handle('git-diff', (file, layer) => inspectGit((directory, signal) => readGitDiff(directory, file, layer, signal)));
  handle('git-commit-preview', (selection, revision) => inspectGit((directory, signal) => readGitCommitPreview(directory, selection, revision, signal)));
  handle('git-commit-local', commitProjectSelection);
  handle('git-push-target', () => inspectGit(projectPush.destination));
  handle('git-push-preview', key => inspectGit((directory, signal) => projectPush.preview(directory, key, signal)));
  handle('git-push-confirm', pushProjectBranch);
  handle('pi-update-check', runtimeUpdates.check);
  handle('pi-update-install', runtimeUpdates.install);
  handle('app-update-state', appUpdater.getState);
  handle('app-update-check', appUpdater.check);
  handle('app-update-download', appUpdater.download);
  handle('app-update-install', appUpdater.install);
  handle('copy-code', text => {
    if (typeof text !== 'string' || text.length > 2_000_000) throw new Error('Der Codeblock ist zu groß oder ungültig.');
    clipboard.writeText(text);
  });
  handle('copy-answer', text => {
    if (typeof text !== 'string' || !text.trim() || text.length > 2_000_000) throw new Error('Die Antwort ist leer, zu groß oder ungültig.');
    clipboard.writeText(text);
  });
  handle('chat-org-get', projectId => {
    if (isTemporary() || projectId !== projectIdentity?.projectId) throw new Error('Das Projekt ist nicht mehr geöffnet.');
    return getChatOrganization(chatOrganizationFile(), projectId);
  });
  handle('chat-org-set', (projectId, chatId, patch) => {
    if (isTemporary() || changing || projectId !== projectIdentity?.projectId) throw new Error('Das Projekt ist nicht mehr verfügbar.');
    checkActiveProject();
    if (patch && Object.hasOwn(patch, 'title')) throw new Error('Bitte verwende „Umbenennen…“.');
    return setChatOrganization(chatOrganizationFile(), projectId, chatId, patch);
  });
  handle('chat-checklists-get', (projectId, chatId) => {
    if (isTemporary()) return {};
    if (projectId !== projectIdentity?.projectId) throw new Error('Das Projekt ist nicht mehr geöffnet.');
    return getChatChecklists(chatChecklistsFile(), projectId, chatId);
  });
  handle('chat-checklist-set', (projectId, chatId, itemKey, checked) => {
    if (isTemporary()) throw new Error('Temporäre Chats werden nicht gespeichert.');
    if (changing || projectId !== projectIdentity?.projectId) throw new Error('Das Projekt ist nicht mehr verfügbar.');
    checkActiveProject();
    return setChatChecklistItem(chatChecklistsFile(), projectId, chatId, itemKey, checked);
  });
  handle('favorites-for-chat', favoritesForChat);
  handle('favorites-list', () => resolvedMessageFavorites());
  handle('favorite-toggle', toggleMessageFavorite);
  handle('favorite-remove', (projectId, chatId, entryId) => serializeFavorite(async () => {
    removeMessageFavorite(messageFavoritesFile(), projectId, chatId, entryId);
    return { favorite: false, entryId };
  }));
  handle('favorite-open', openFavorite);
  handle('agent-templates-list', () => loadAgentTemplates(agentTemplatesFile()).map(editableAgentTemplate));
  handle('agent-template-models', availableTemplateModels);
  handle('agent-template-save', async draft => {
    const file = agentTemplatesFile();
    const saved = loadAgentTemplates(file).find(template => template.id === draft?.id);
    if (draft?.id != null) assertAgentTemplateRevision(saved, draft.revision);
    const sameModel = saved && saved.provider === draft.provider && saved.modelId === draft.modelId && saved.thinkingLevel === draft.thinkingLevel;
    const catalog = sameModel ? null : await availableTemplateModels();
    const { id, templates } = saveAgentTemplate(file, draft, catalog);
    void projectPool.evictAll();
    return { id, templates: templates.map(editableAgentTemplate) };
  });
  handle('agent-template-instructions', (id, revision, instructions) => {
    const result = saveAgentTemplateInstructions(agentTemplatesFile(), id, revision, instructions);
    void projectPool.evictAll();
    return { id: result.id, templates: result.templates.map(editableAgentTemplate) };
  });
  handle('agent-template-delete', async id => {
    if (backend?.activeTemplate?.id === id) {
      const client = idleChatClient();
      changing = true;
      try { await clearActiveTemplate(client); }
      finally { changing = false; }
    }
    const remaining = deleteAgentTemplate(agentTemplatesFile(), id).map(editableAgentTemplate);
    void projectPool.evictAll();
    return remaining;
  });
  handle('agent-templates-summary', () => loadAgentTemplates(agentTemplatesFile()).map(summarizeTemplate));
  handle('agent-template-apply', applyAgentTemplate);
  handle('agent-template-clear', async () => {
    const client = idleChatClient();
    changing = true;
    try { await clearActiveTemplate(client); }
    finally { changing = false; }
  });
  handle('performance-settings-get', () => performanceStatus());
  handle('performance-settings-save', async value => {
    if (changing || quitting) throw new Error('Bitte warte, bis der laufende Projektwechsel abgeschlossen ist.');
    const saved = savePerformanceSettings(performanceSettingsFile(), value);
    await projectPool.setMaxLoaded(saved.maxLoadedProjects);
    return performanceStatus();
  });
  handle('project-pool-clear', async () => {
    if (changing || quitting) throw new Error('Bitte warte, bis der laufende Projektwechsel abgeschlossen ist.');
    await projectPool.evictAll();
    return performanceStatus();
  });
  handle('subagent-policy', readSubagentPolicy);
  handle('subagent-policy-save', value => {
    assertSubagentPolicyIdle();
    const previous = readSubagentPolicy();
    if (value?.mode !== 'selected') throw new Error('Bitte die Modelle einzeln freigeben.');
    if (value.tiers !== undefined) {
      if (!validTiers(value.tiers)) throw new Error('Ungültige Einsatzstufen für Subagenten.');
      const tiers = normalizeTiers(value.tiers);
      const { allowed, uses } = tiersToAllowedAndUses(tiers);
      if (!validModelUses(uses)) throw new Error('Es können höchstens 1.000 Modelle eingestuft werden.');
      return saveSubagentPolicy(parsePolicy({ mode: 'selected', allowed, uses, tiers }));
    }
    const policy = parsePolicy({ mode: 'selected', allowed: value.allowed, uses: previous.uses });
    const { changes = [] } = value;
    if (!validModelChanges(changes)) throw new Error('Ungültige Einsatzstufen für Subagenten.');
    const changed = new Set(changes.map(([key]) => key));
    policy.uses = policy.uses.filter(([key]) => !changed.has(key));
    for (const [key, levels] of changes) for (const level of levels) policy.uses.push([key, level]);
    if (!validModelUses(policy.uses)) throw new Error('Es können höchstens 1.000 Modelle eingestuft werden.');
    return saveSubagentPolicy(policy);
  });
  handle('window-icon', accent => {
    if (process.platform !== 'win32') return;
    const size = 64, pixels = windowIconPixels(accent, size);
    if (pixels) window.setIcon(nativeImage.createFromBitmap(pixels, { width: size, height: size }));
  });
  handle('window-appearance', appearance => {
    if (process.platform !== 'win32' || !window || window.isDestroyed()) return;
    const resolved = appearance === 'light' ? 'light' : 'dark';
    if (typeof window.setTitleBarOverlay === 'function') window.setTitleBarOverlay(titleBarOverlayOptions(resolved));
    window.setBackgroundColor(windowBackgroundColor(resolved));
  });
  handle('usage', async () => {
    const client = backend;
    if (!client) return null;
    const generation = client.chatGeneration;
    const stateRequest = client.request('get_state');
    const [state, stats, thinking] = await Promise.all([
      stateRequest, client.request('get_session_stats').catch(() => null), thinkingProfile(client, stateRequest).catch(() => undefined),
    ]);
    if (client !== backend || generation !== client.chatGeneration || client.switchingTranscript) return null;
    const model = modelUsageInfo(state.model, thinking);
    if (model?.provider === 'antigravity-acp' && !busy && !changing && !promptPending && client.extensionCommands?.has('desktop-internal-quota')) {
      const cached = client.reportedLimits?.get('antigravity-acp');
      if (!cached || Date.now() - cached.timestamp > 60000) {
        await client.request('prompt', { message: '/desktop-internal-quota' }, 15000).catch(() => undefined);
        if (client !== backend || generation !== client.chatGeneration || client.switchingTranscript) return null;
      }
    }
    return {
      model, statistics: stats && { context: stats.contextUsage, tokens: stats.tokens, cost: stats.cost?.total },
      limits: model && client.reportedLimits?.get(model.provider),
    };
  });
  handle('providers', async () => {
    try {
      const { runtime } = await providerRuntime(managedPi(agentDir).packageDir);
      return await providerList(runtime);
    } catch { throw new Error('Pi konnte den Anbieterkatalog nicht laden.'); }
  });
  handle('auth-start', (provider, method) => startProviderAction('login', provider, method));
  handle('auth-logout', provider => startProviderAction('logout', provider));
  handle('auth-reply', (id, value) => authFlow?.reply(id, value));
  handle('auth-cancel', () => authFlow?.cancel());
  handle('auth-link', async id => { const url = authFlow?.links.get(id); if (url) await shell.openExternal(url); });
  handle('init', async () => {
    const requested = startup;
    startup = undefined;
    try {
      const userData = app.getPath('userData');
      projects = recentProjectPaths(userData, projects);
      const preferred = lastProject && recentProjectPaths(userData, [lastProject])[0];
      const candidates = projects.includes(preferred) ? [preferred, ...projects] : projects;
      return await openProject(requested || startupProject(userData, candidates) || generalProject);
    }
    catch (error) { return { projects: projects.filter(item => item !== generalProject), startupError: error.message }; }
  });
  handle('general', () => openProject(generalProject));
  handle('temporary', () => openProject(temporaryProject));
  handle('choose', async () => {
    if (changing || busy || questions.size) return null;
    const result = await dialog.showOpenDialog(window, { title: 'Projektordner öffnen', properties: ['openDirectory'], defaultPath: (!general && cwd) || path.join(homedir(), 'Documents', 'Coding') });
    if (!result.canceled) return openSelectedProject(result.filePaths[0]);
    return null;
  });
  handle('recent', directory => {
    if (!projects.includes(directory) && directory !== cwd) throw new Error('Unbekanntes Projekt.');
    return openSelectedProject(directory);
  });
  handle('project-relink', directory => {
    if (typeof directory !== 'string' || directory === generalProject || !projects.includes(directory)) throw new Error('Unbekanntes Projekt.');
    if (directory === currentProject()) throw new Error('Wechsle zuerst zu einem anderen Projekt.');
    const identity = manualMoveFor(app.getPath('userData'), directory);
    if (!identity) throw new Error('Für dieses Projekt ist keine gespeicherte Zuordnung vorhanden.');
    return relocateSelectedProject(identity, { manual: true });
  });
  handle('project-move', (directory, anchor, after) => {
    if (changing || quitting) throw new Error('Bitte warte, bis der Projektwechsel abgeschlossen ist.');
    if (directory === anchor || typeof after !== 'boolean' || directory === generalProject || anchor === generalProject ||
        !projects.includes(directory) || !projects.includes(anchor)) throw new Error('Ungültige Projektposition.');
    const order = projects.filter(item => item !== directory);
    order.splice(order.indexOf(anchor) + Number(after), 0, directory);
    return updateProjectOrder(order);
  });
  handle('project-remove', directory => {
    if (typeof directory !== 'string' || directory === generalProject || !projects.includes(directory)) throw new Error('Unbekanntes Projekt.');
    if (directory === currentProject()) throw new Error('Das aktive Projekt kann nicht aus der Liste entfernt werden.');
    const normalized = process.platform === 'win32' ? directory.toLowerCase() : directory;
    for (const entry of projectPool.list()) {
      const entryDir = entry.cwd && (process.platform === 'win32' ? entry.cwd.toLowerCase() : entry.cwd);
      if (entryDir === normalized) void projectPool.evict(entry.projectId);
    }
    return updateProjectOrder(projects.filter(item => item !== directory));
  });
  handle('pdf-text', data => pdfReader.extract(data));
  handle('pdf-text-cancel', () => pdfReader.close());
  handle('prompt', async (message, queueMode, attachments, textSections) => {
    if (!backend || changing || promptPending || stopping || quitting || (!queueMode && (busy || questions.size))) throw new Error('Pi ist noch nicht bereit.');
    checkActiveProject();
    if (typeof message !== 'string' || message.length > 200000) throw new Error('Ungültige oder zu lange Nachricht.');
    const sections = promptTextSections(textSections);
    if (!message.trim() && !sections.length) throw new Error('Ungültige oder zu lange Nachricht.');
    if (queueMode !== undefined && !['steer', 'followUp'].includes(queueMode)) throw new Error('Unbekannter Warteschlangenmodus.');
    if (queueMode && !busy) throw new Error('Der laufende Auftrag ist beendet. Prüfe deinen Entwurf und sende ihn bei Bedarf erneut.');
    const client = backend;
    const command = parseCommand(message);
    if (isTemporary() && temporaryUnavailableCommands.has(command?.name)) throw new Error('Dieser Befehl ist im temporären Chat nicht verfügbar.');
    if (internal(command?.name)) throw new Error('Dieser Befehl ist für Pi Desktop reserviert.');
    const builtin = command && Object.hasOwn(builtins, command.name);
    const images = promptImages(attachments);
    if (images.length + sections.length > 4) throw new Error('Maximal vier Anhänge pro Nachricht.');
    if ((images.length || sections.length) && (builtin || client.extensionCommands?.has(command?.name))) throw new Error('Befehle können nicht zusammen mit Anhängen ausgeführt werden.');
    if (queueMode && (builtin || client.extensionCommands?.has(command?.name))) throw new Error('Diesen Befehl erst ausführen, wenn Pi wieder bereit ist.');
    if (builtin) return { disposition: 'handled', ...await runBuiltin(client, command.name, command.args) };
    const wasBusy = busy;
    promptPending = busy = true;
    try {
      await checkChatModel(client, images);
      if (client !== backend || stopping || quitting) throw new Error('Die Anfrage wurde abgebrochen.');
      const finalMessage = [message.trim() ? message : '', ...sections].filter(Boolean).join('\n\n');
      const result = await client.request('prompt', { message: finalMessage, streamingBehavior: queueMode, ...(images.length && { images }) }, 900000);
      if (result?.disposition === 'handled') {
        const state = await client.request('get_state').catch(() => null);
        if (!wasBusy) busy = Boolean(state?.isStreaming || state?.isCompacting);
        const thinking = state && await thinkingProfile(client, state).catch(() => undefined);
        return { ...result, busy, ...(state && { model: modelInfo(state.model) ?? null, thinking, activeTemplate: publicActiveTemplate(client, state.sessionId) }) };
      }
      return result;
    } catch (error) { if (!wasBusy) busy = false; throw error; }
    finally { promptPending = false; }
  });
  handle('ollama-status', ollamaStatus);
  handle('ollama-activate', activateOllama);
  handle('set-model', async (provider, id) => {
    const client = idleChatClient();
    if (![provider, id].every(value => typeof value === 'string' && value.length > 0 && value.length <= 2048)) throw new Error('Ungültiges Modell.');
    changing = true;
    try { return await switchModelAndReadThinking(client, provider, id); }
    finally { changing = false; }
  });
  handle('set-thinking', async level => {
    const client = idleChatClient();
    changing = true;
    try { return await changeThinking(client, level); }
    finally { changing = false; }
  });
  handle('abort', async mode => {
    if (mode !== 'current' && mode !== 'all') throw new Error('Unbekannter Stopp-Modus.');
    const client = backend;
    if (!client || !busy || stopping) return;
    stopping = true;
    try {
      if (mode === 'all') await client.request('clear_queue');
      const abort = client.request('abort');
      clearQuestions(client);
      await abort;
    } finally { stopping = false; }
  });
  handle('new', async () => {
    const client = idleProjectClient();
    if (!client) return openProject(currentProject(), { reload: true });
    changing = true;
    try { return await newChat(client); }
    finally { changing = false; }
  });
  handle('chats', async () => {
    if (isTemporary()) return { chats: [] };
    const project = cwd, client = backend, identity = projectIdentity;
    if (!project) return null;
    try {
      const [state, chats] = await Promise.all([client?.request('get_state'), chatIndex.list(managedPi(agentDir).packageDir, project, sessionDir(identity))]);
      if (client !== backend || project !== cwd || identity !== projectIdentity) return null;
      return { chats, activeId: state?.sessionId, activeName: state?.sessionName };
    } catch (error) {
      if (quitting || client !== backend || project !== cwd) return null;
      throw error;
    }
  });
  handle('chat-open', id => openChat(id));
  handle('chat-copy', async (projectId, id) => {
    const client = idleProjectClient();
    if (isTemporary() || projectId !== projectIdentity.projectId) throw new Error('Das Quellprojekt ist nicht mehr aktiv.');
    let destination, copyId;
    changing = true;
    try {
      const profile = fs.realpathSync(app.getPath('userData'));
      const targets = () => listedProjectIdentities(profile, projects).filter(item => item.projectId !== projectId);
      const choices = targets();
      if (!choices.length) throw new Error('Öffne zuerst ein weiteres Projekt.');
      const options = choices.map(item => item.projectId === generalProject ? 'Allgemein' : item.directory);
      const selected = await askDesktop({ method: 'select', title: 'Chat kopieren', message: 'Wähle das Zielprojekt.', options, confirmLabel: 'Weiter' });
      const target = choices[options.indexOf(selected)];
      if (!target || backend !== client || quitting) return;
      const verify = () => {
        const current = targets().find(item => item.projectId === target.projectId);
        if (backend !== client || busy || quitting || projectIdentity?.projectId !== projectId || !current ||
            current.directory !== target.directory || current.sessionKey !== target.sessionKey || current.folderId !== target.folderId) {
          throw new Error('Das Projekt hat sich geändert. Bitte erneut auswählen.');
        }
        checkActiveProject();
        assertProjectLocation(current);
      };
      verify();
      const packageDir = managedPi(agentDir).packageDir;
      const source = await chatIndex.resolve(packageDir, cwd, sessionDir(), id);
      const before = fs.statSync(source, { bigint: true });
      const confirmed = await askDesktop({ method: 'confirm', title: 'Chat kopieren?',
        message: `Ziel: ${selected}\n\nDer gesamte gespeicherte Verlauf einschließlich aller Zweige, Anhänge und Werkzeugausgaben wird kopiert. Er kann vertrauliche Daten enthalten. Die Kopie öffnet sich im Zielprojekt. Das Original bleibt erhalten.`,
        confirmLabel: 'Kopieren und öffnen', cancelLabel: 'Abbrechen' });
      if (!confirmed) return;
      verify();
      if (target.projectId === generalProject) fs.mkdirSync(path.join(profile, 'general-workspace'), { recursive: true });
      destination = locationForIdentity(target);
      copyId = await copyChat(source, id, cwd, destination, before, verify);
    } finally { changing = false; }
    try {
      return await openChatTarget(destination.projectId, copyId, undefined, { keepExisting: true });
    } catch (error) {
      throw new Error(`Kopie in „${destination.label}“ gespeichert, aber nicht geöffnet. ${error.message}`);
    }
  });
  handle('chat-search', async query => {
    if (typeof query !== 'string' || query.length > 120 || query.trim().length < 2) throw new Error('Gib zwischen 2 und 120 Zeichen ein.');
    const locations = searchLocations();
    let organization;
    try { organization = loadChatOrganization(chatOrganizationFile()).projects; } catch { /* Stored chat titles remain searchable. */ }
    const sources = locations.map(({ projectId, project, directory }) => ({ projectId, project, directory,
      titles: Object.fromEntries(Object.entries(organization?.[projectId]?.chats ?? {}).filter(([, entry]) => entry.title).map(([id, entry]) => [id, entry.title])),
    }));
    const result = await chatSearch.search(sources, query);
    if (!result) return null;
    const labels = new Map(locations.map(location => [location.projectId, location.label]));
    return { ...result, hits: result.hits.map(hit => ({ ...hit, projectLabel: labels.get(hit.projectId) })) };
  });
  handle('chat-search-cancel', () => chatSearch.cancel());
  handle('chat-search-open', openSearchHit);
  handle('chat-rename', async (id, text) => {
    if (isTemporary()) throw new Error('Temporäre Chats werden nicht benannt.');
    const client = idleProjectClient(), name = normalizedChatName(text);
    changing = true;
    try {
      const state = await client?.request('get_state');
      if (state && state.sessionId === id) await client.request('set_session_name', { name });
      else await chatIndex.rename(managedPi(agentDir).packageDir, cwd, sessionDir(), id, name);
      clearLegacyChatTitle(id);
      return name;
    } finally { changing = false; }
  });
  handle('chat-delete', async id => {
    if (isTemporary()) throw new Error('Verlasse den temporären Chat, um ihn zu verwerfen.');
    const client = idleProjectClient();
    changing = true;
    try {
      const current = await client?.request('get_state');
      const isActive = Boolean(current && current.sessionId === id);
      const dir = sessionDir();
      const packageDir = managedPi(agentDir).packageDir;
      const saved = !isActive || Boolean(current.sessionFile && fs.existsSync(current.sessionFile));
      if (saved) await chatIndex.resolve(packageDir, cwd, dir, id);
      const confirmed = await askDesktop({
        method: 'confirm', title: 'Chat löschen', danger: true, cancelLabel: 'Abbrechen',
        message: `${saved ? 'Diesen Chat in den Papierkorb verschieben?' : 'Diesen ungespeicherten Chat verwerfen?'}\n\n${isActive ? 'Es wird kein neuer Chat geöffnet.' : client ? 'Der aktuell geöffnete Chat bleibt unverändert.' : 'Die Chatliste bleibt geöffnet.'}`,
        confirmLabel: saved ? 'In den Papierkorb' : 'Verwerfen',
      });
      if (!confirmed || backend !== client || busy || questions.size || quitting) return {};
      let state;
      if (isActive) {
        // Stop Pi before trashing its current file so shutdown hooks cannot recreate it.
        backend = undefined;
        await client.stop();
        state = { cwd, general, ...projectReference(projectIdentity), projects: projects.filter(item => item !== generalProject), chatGeneration: ++chatGeneration, messages: [], models: [], commands: [], busy: false };
      }
      try {
        if (saved) await shell.trashItem(await chatIndex.resolve(packageDir, cwd, dir, id));
        try { removeChatOrganization(chatOrganizationFile(), projectIdentity?.projectId, id); } catch { /* The chat is already deleted. */ }
        try { removeChatChecklists(chatChecklistsFile(), projectIdentity?.projectId, id); } catch { /* Checklists must not block deletion. */ }
        try { removeMessageFavoritesForChat(messageFavoritesFile(), projectIdentity?.projectId, id); } catch { /* Favorites must not block deletion. */ }
      } catch {
        return { state, warning: 'Der Chat konnte nicht in den Papierkorb verschoben werden. Die App hat ihn nicht gelöscht.' };
      }
      return { state, deleted: true };
    } finally { changing = false; }
  });
  handle('reply', (id, value) => {
    const request = questions.get(id);
    if (!request) return;
    questions.delete(id);
    if (Date.now() >= request.expires) return;
    if (request.resolve) {
      request.resolve(request.method === 'confirm' ? value === true : request.options.includes(value) ? value : undefined);
      return;
    }
    if (!backend) return;
    let data = { cancelled: true };
    if (request.method === 'confirm' && typeof value === 'boolean') data = { confirmed: value };
    else if (request.method === 'choice') {
      const indexes = value?.indexes;
      const custom = typeof value?.custom === 'string' && value.custom.length <= 4000 ? value.custom.trim() : null;
      if (custom !== null && Array.isArray(indexes) && indexes.length <= request.options.length &&
          new Set(indexes).size === indexes.length && indexes.every(index => Number.isInteger(index) && index >= 0 && index < request.options.length)) {
        const count = indexes.length + Number(Boolean(custom));
        if (count > 0 && (request.multiple || count === 1)) data = { value: JSON.stringify({ indexes, custom }) };
      }
    } else if (typeof value === 'string' && value.length <= 200000 && (request.method !== 'select' || request.options.includes(value))) data = { value };
    backend.write({ type: 'extension_ui_response', id, ...data });
  });
  handle('context-list', async () => {
    const client = contextAreaClient();
    changing = true;
    try {
      client.editableContext = await loadedContext(client);
      if (general) {
        // Pi runs without context files here; expose only the global file for editing.
        const globalName = path.join(process.env.PI_CODING_AGENT_DIR || agentDir, 'AGENTS.md');
        for (const [id, file] of contextFiles([globalName], cwd, process.env.PI_CODING_AGENT_DIR || agentDir)) {
          if (![...client.editableContext.values()].some(item => item.target === file.target)) client.editableContext.set(id, file);
        }
      }
      const availableDraft = general ? null : projectContextDraft(cwd);
      const draft = client.contextDraft = availableDraft && { ...availableDraft, id: randomUUID() };
      return { draft, files: [...client.editableContext].map(([id, file]) => ({ id, ...file })) };
    } finally { changing = false; }
  });
  handle('context-read', id => {
    const file = contextAreaClient().editableContext?.get(id);
    if (general && file?.scope !== 'global') throw new Error('Nur die globalen Anweisungen sind in „Allgemein“ verfügbar.');
    const { content, revision } = readContext(file);
    return { content, revision };
  });
  handle('context-save', async (id, revision, content) => {
    const client = contextAreaClient();
    requireContextReload(client);
    const file = client.editableContext?.get(id);
    if (general && file?.scope !== 'global') throw new Error('Nur die globalen Anweisungen sind in „Allgemein“ verfügbar.');
    if (file?.scope === 'global') {
      changing = true;
      try {
        const { response } = await dialog.showMessageBox(window, {
          type: 'warning', buttons: ['Abbrechen', 'Speichern'], defaultId: 0, cancelId: 0, noLink: true,
          message: 'Globale Anweisungen speichern?', detail: `${file.target}\n\nDiese Änderung kann alle Pi-Projekte betreffen.`,
        });
        if (response !== 1) return { cancelled: true };
        if (backend !== client || quitting) throw new Error('Der Chat ist nicht mehr verfügbar.');
      } finally { changing = false; }
    }
    const saved = saveContext(file, revision, content);
    if (saved.changed && file?.scope === 'global') void projectPool.evictAll();
    return { revision: saved.revision, ...(saved.changed && await reloadEditedContext(client)) };
  });
  handle('context-global-create', async content => {
    const client = contextAreaClient();
    requireContextReload(client);
    const { revision, ...file } = createGlobalContext(process.env.PI_CODING_AGENT_DIR || agentDir, content);
    const id = randomUUID();
    client.editableContext ??= new Map();
    client.editableContext.set(id, file);
    void projectPool.evictAll();
    return { file: { id, ...file }, revision, ...await reloadEditedContext(client) };
  });
  handle('context-create', async (id, content) => {
    const client = contextClient();
    requireContextReload(client);
    if (!client.contextDraft || client.contextDraft.id !== id) throw new Error('Öffne die Anweisungen für das aktuelle Projekt erneut.');
    const { name, target, revision } = createProjectContext(cwd, content);
    client.contextDraft = null;
    const file = { name, target, scope: 'project' };
    client.editableContext.set(id, file);
    return { file: { id, ...file }, revision, ...await reloadEditedContext(client) };
  });
  handle('chat-image', href => loadChatImage(href));
  handle('link', async href => {
    if (typeof href !== 'string' || href.length > 4096) throw new Error('Ungültiger Link.');
    if (!/^https?:\/\//i.test(href)) {
      const generation = chatGeneration, project = currentProject(), owner = window;
      return openLocalLink(href, {
        directory: general ? null : cwd, shell,
        active: () => !quitting && !changing && owner === window && !owner.isDestroyed() &&
          generation === chatGeneration && project === currentProject(),
        async confirm({ path: target, action }) {
          const labels = { html: 'HTML öffnen', folder: 'Ordner öffnen', file: 'Datei öffnen', reveal: 'Im Explorer zeigen' };
          const note = action === 'html' ? 'HTML kann im Browser Skripte ausführen und Inhalte aus dem Internet laden.'
            : action === 'reveal' ? 'Diese Datei wird nur markiert, nicht ausgeführt.' : 'Nur öffnen, wenn du dem Ziel vertraust.';
          const result = await dialog.showMessageBox(owner, {
            type: 'question', title: 'Lokaler Link', message: `${labels[action]}?`, detail: `${target}\n\n${note}`,
            buttons: ['Abbrechen', labels[action]], defaultId: 0, cancelId: 0, noLink: true,
          });
          return result.response === 1;
        },
      });
    }
    const url = new URL(href);
    if (url.username || url.password) throw new Error('Links mit Zugangsdaten werden nicht geöffnet.');
    const confirmed = await askDesktop({ method: 'confirm', title: 'Link im Browser öffnen?',
      message: url.href, confirmLabel: 'Im Browser öffnen', cancelLabel: 'Abbrechen' });
    if (confirmed && !quitting) await shell.openExternal(url.href);
  });
}
function windowBackgroundColor(appearance) {
  return appearance === 'light' ? '#f8f7f5' : '#17171d';
}
function titleBarOverlayOptions(appearance) {
  return {
    color: '#00000000',
    symbolColor: appearance === 'light' ? '#282433' : '#eeedf4',
    height: 47,
  };
}
function createWindow() {
  Menu.setApplicationMenu(null);
  window = new BrowserWindow({
    width: 1180, height: 840, minWidth: 650, minHeight: 500, backgroundColor: windowBackgroundColor('dark'),
    title: 'Pi Desktop', icon, show: false, autoHideMenuBar: true,
    ...(process.platform === 'win32' ? {
      titleBarStyle: 'hidden',
      titleBarOverlay: titleBarOverlayOptions('dark'),
    } : {}),
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false, devTools: false },
  });
  window.setAppDetails({ appId, appIconPath: app.isPackaged ? process.execPath : icon, relaunchCommand: `"${process.execPath}" ${argsForShortcut()}`, relaunchDisplayName: 'Pi Desktop' });
  const contents = window.webContents;
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  contents.on('will-navigate', event => event.preventDefault());
  contents.on('will-frame-navigate', event => {
    if (!event.isMainFrame && event.url !== 'about:srcdoc') event.preventDefault();
  });
  contents.on('will-redirect', event => event.preventDefault());
  contents.session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  contents.session.setPermissionCheckHandler(() => false);
  contents.session.on('will-download', event => event.preventDefault());
  const projectWatch = setInterval(watchActiveProject, 2000);
  window.on('focus', watchActiveProject);
  window.once('closed', () => clearInterval(projectWatch));
  window.once('ready-to-show', () => window.show());
  window.loadFile(page);
}

if (isSetup) {
  app.whenReady().then(() => { makeShortcuts(); app.exit(0); }).catch(error => { console.error(error); app.exit(1); });
} else if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', async (_event, args) => {
    if (!window || window.isDestroyed()) return;
    if (window.isMinimized()) window.restore();
    window.focus();
    const project = projectArg(args);
    if (!project) return;
    try {
      const state = await openProject(project);
      if (state) send({ type: 'snapshot', state });
    } catch (error) { send({ type: 'notice', text: error.message }); }
  });
  app.whenReady().then(() => {
    const saved = json(projectFile(), []);
    // Legacy profiles stored the most recently opened folder first, without a separate startup choice.
    const order = Array.isArray(saved) ? saved : saved?.order;
    projects = Array.isArray(order) ? order.filter(item => typeof item === 'string') : [];
    lastProject = projects.includes(saved?.lastProject) ? saved.lastProject : projects[0];
    const perf = loadPerformanceSettings(performanceSettingsFile());
    void projectPool.setMaxLoaded(perf.maxLoadedProjects);
    handlers();
    createWindow();
  });
  app.on('window-all-closed', () => app.quit());
  app.once('will-quit', event => {
    const closing = [chatIndex.close(), chatSearch.close(), pdfReader.close(), ...gitInspections].filter(Boolean);
    if (!closing.length) return;
    event.preventDefault();
    void Promise.allSettled(closing).then(() => app.quit());
  });
  app.on('before-quit', event => {
    if (readyToQuit) return;
    // Let the renderer finish or cancel an editor save before stopping Pi.
    if (window && !window.isDestroyed()) {
      event.preventDefault();
      setImmediate(() => { if (window && !window.isDestroyed()) window.close(); });
      return;
    }
    quitting = true;
    gitInspection?.abort();
    const pendingUpdate = runtimeUpdates.cancelInstallation();
    if (pendingUpdate) {
      event.preventDefault();
      pendingUpdate.then(() => app.quit(), () => app.quit());
      return;
    }
    if (providerWork) {
      event.preventDefault();
      authFlow?.cancel();
      providerWork.then(() => app.quit(), () => app.quit());
      return;
    }
    if (extensionWork) {
      event.preventDefault();
      extensionWork.then(() => app.quit(), () => app.quit());
      return;
    }
    if (invalidProjectStop) {
      event.preventDefault();
      invalidProjectStop.then(() => app.quit());
      return;
    }
    if (projectPool.size()) void projectPool.evictAll();
    if (!backend && !stoppingBackends.size) return;
    event.preventDefault();
    if (backend && !backend.stopping) {
      clearQuestions(backend);
      stopClient(backend, projectIdentity?.projectId);
    }
    if (!stoppingBackends.size) { readyToQuit = true; app.quit(); return; }
    void Promise.allSettled([...stoppingBackends]).then(() => {
      if (!stoppingBackends.size && (!backend || backend.ended)) readyToQuit = true;
      app.quit();
    });
  });
}
