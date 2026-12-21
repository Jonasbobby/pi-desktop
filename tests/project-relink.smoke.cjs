// Exercise the live renderer, preload, and main-process IPC with a synthetic project.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { app, BrowserWindow, dialog } = require('electron');
const { chatManager } = require('../chat-sessions.cjs');
const { projectIdentityFor } = require('../main/project-identity.cjs');
const { managedPi } = require('../rpc.cjs');

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'pi-relink-smoke-')));
const profile = path.join(root, 'profile'), config = path.join(root, 'config');
const from = path.join(root, 'project-original'), to = path.join(root, 'project-copy');
const general = 'pi-desktop:general';
for (const folder of [profile, config, from, to]) fs.mkdirSync(folder);
app.setPath('userData', profile);
process.env.PI_CODING_AGENT_DIR = config;
process.env.PI_OFFLINE = '1';
process.env.PI_SKIP_VERSION_CHECK = '1';
process.env.HOME = process.env.XDG_CONFIG_HOME = path.join(root, 'git-home');
fs.mkdirSync(process.env.HOME);
const registry = path.join(profile, 'project-identities.json');
const organization = path.join(profile, 'chat-organization.json');
const read = file => fs.readFileSync(file, 'utf8');
const deadline = setTimeout(() => { console.error('Project relink smoke timed out'); app.exit(1); }, 45000);
app.on('quit', () => {
  clearTimeout(deadline);
  try { fs.rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }); } catch { /* Chromium can still hold temporary profile files open. */ }
});
async function until(label, check) {
  for (let attempt = 0; attempt < 160; attempt++) {
    if (await check()) return;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  assert.fail(label);
}

async function verify() {
  const manager = await chatManager(managedPi(path.resolve(__dirname, '../..')).packageDir);
  const identity = projectIdentityFor(profile, from);
  if (!identity.folderId || !projectIdentityFor(path.join(root, 'capability-check'), to).folderId) {
    console.log('Skipped: filesystem has no stable folder identity');
    app.exit(0);
    return;
  }
  const git = (...args) => execFileSync('git', ['-C', to, ...args], { windowsHide: true,
    env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: path.join(root, 'absent-git-config') } });
  git('init', '--quiet', '--template=', '--initial-branch=feature/demo');
  git('config', 'user.name', 'Synthetic Git Fixture');
  git('config', 'user.email', 'fixture@example.invalid');
  git('config', 'commit.gpgSign', 'false');
  const tracked = path.join(to, 'notiz.txt'), targetIndex = path.join(to, '.git', 'index');
  fs.writeFileSync(tracked, 'Ausgang\n');
  git('add', '--', 'notiz.txt'); git('commit', '--quiet', '--no-gpg-sign', '-m', 'Fixture');
  fs.writeFileSync(tracked, 'Vorgemerkter Inhalt\n');
  git('add', '--', 'notiz.txt');
  fs.writeFileSync(tracked, 'Nicht vorgemerkter Inhalt\n');
  const indexBefore = fs.readFileSync(targetIndex);
  const originalHead = git('rev-parse', 'HEAD').toString('utf8').trim();
  const journal = manager.create(from, path.join(profile, 'sessions', identity.sessionKey));
  journal.appendMessage({ role: 'user', content: [{ type: 'text', text: 'Isolated test' }], timestamp: 1700000000000 });
  journal.appendMessage({ role: 'assistant', content: [{ type: 'text', text: 'Original chat body' }], provider: 'offline', model: 'test', api: 'openai-completions',
    timestamp: 1700000000010, stopReason: 'stop', usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } } });
  journal.appendSessionInfo('Original chat');
  const source = journal.getSessionFile(), sessionId = journal.getSessionId(), original = read(source), initialRegistry = read(registry);
  const neighbor = path.join(profile, 'neighbor');
  fs.mkdirSync(neighbor);
  fs.writeFileSync(path.join(profile, 'projects.json'), JSON.stringify([general, neighbor, from]));
  let relinkTarget = to, commitAnswer = 1, beforeCommitAnswer;
  let commitConfirmations = 0;
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [relinkTarget] });
  dialog.showMessageBox = async (_window, options) => {
    assert.equal(options.title, 'Lokalen Git-Commit bestätigen');
    assert.equal(options.defaultId, options.cancelId);
    assert.match(options.detail, /feature\/demo.*[\s\S]*notiz\.txt.*[\s\S]*nichts gepusht/);
    assert.match(options.detail, /Eigene lokale Nachricht/);
    commitConfirmations++;
    beforeCommitAnswer?.();
    return { response: commitAnswer };
  };
  require('../main.cjs');
  await until('Desktop window did not appear', () => BrowserWindow.getAllWindows().some(win => win.webContents.getURL().endsWith('/index.html') && !win.webContents.isLoading()));
  const window = BrowserWindow.getAllWindows()[0];
  const run = script => window.webContents.executeJavaScript(`(() => {
    const $ = id => document.getElementById(id);
    const menu = (trigger, label) => {
      trigger.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
      const button = [...$('context-menu').querySelectorAll('button')].find(item => item.textContent === label);
      if (!button || button.disabled) throw new Error('Unavailable menu item: ' + label);
      button.click();
    };
    ${script}
  })()`, true);
  const ask = label => run(`return [...$('ask-actions').querySelectorAll('button')].find(b => b.textContent === ${JSON.stringify(label)})?.click();`);
  const openMenu = () => run(`menu([...document.querySelectorAll('.project-open-button')].find(b => b.title === ${JSON.stringify(from)}), 'Projekt erneut verknüpfen…');`);
  const selectFolder = async () => {
    await openMenu();
    await until('Real project-relink IPC did not open folder confirmation', () => run("return $('ask-title').textContent === 'Projekt erneut verknüpfen?' && $('ask').open;"));
    await ask('Ordner wählen');
    await until('Relink details did not appear', () => run("return $('ask-title').textContent === 'Projekt manuell verknüpfen?' && $('ask').open;"));
    const detail = await run("return $('ask-message').textContent;");
    assert.ok(detail.includes(from) && detail.includes(to) && detail.includes('Arbeitsverzeichnis'));
  };
  await until('Allgemein and inactive project did not load', () => run("return $('title').textContent === 'Allgemein' && !document.querySelector('.project-open-button')?.disabled && document.querySelectorAll('.project-open-button').length === 3;"));
  await selectFolder();
  await ask('Abbrechen');
  await until('Cancellation did not unlock the project menu', () => run("return !$('ask').open && [...document.querySelectorAll('.project-open-button')].every(b => !b.disabled);"));
  assert.equal(read(registry), initialRegistry);
  assert.equal(read(source), original);
  await selectFolder();
  await ask('Manuell verknüpfen');
  await until('Chat was not reopened in the new project', () => run("return $('title').textContent.includes('project-copy / Original chat') && Boolean(document.querySelector('.chat-row'));"));
  const sidebar = () => run("return [...document.querySelectorAll('.project-open-button')].slice(1).map(button => button.title);");
  assert.deepEqual(await sidebar(), [neighbor, to], 'relink preserves the folder position');
  const updated = JSON.parse(read(registry)).projects[0];
  assert.equal(updated.projectId, identity.projectId);
  assert.equal(updated.directory, to);
  assert.equal(read(source), original);
  assert.match(await run("return document.body.innerText;"), /Original chat body/);
  const { hits } = await run("return window.pi['chat-search']('Original chat body');");
  assert.deepEqual(hits.map(hit => [hit.projectId, hit.id, hit.projectLabel]), [[identity.projectId, sessionId, 'project-copy']]);

  const initialSize = window.getContentSize();
  window.setContentSize(690, 500);
  await until('Real Git branch did not appear in a narrow window', () => run("return innerWidth < 750 && !$('git-branch').hidden && $('git-branch').textContent === 'feature/demo';"));
  const chatWidth = await run("return $('chat-column').getBoundingClientRect().width;");
  await run("$('git-branch').click();");
  await until('Real Git status did not show both layers', () => run("return document.querySelectorAll('.git-changes-group button').length === 2;"));
  assert.equal(await run("return $('chat-column').getBoundingClientRect().width;"), chatWidth, 'the Git view overlays rather than squeezes the chat on a narrow window');
  const selectDiff = index => run(`document.querySelectorAll('.git-changes-group button')[${index}].click();`);
  const patch = prefix => until(`Git diff did not show ${prefix}`, () => run(`return document.querySelector('.git-changes-patch').textContent.includes(${JSON.stringify(prefix)});`));
  await selectDiff(0);
  await patch('+Vorgemerkter Inhalt');
  assert.deepEqual(await run(`return [
    document.querySelectorAll('.git-changes-patch .git-diff-meta').length > 0,
    document.querySelectorAll('.git-changes-patch .git-diff-hunk').length > 0,
    document.querySelectorAll('.git-changes-patch .git-diff-add').length > 0,
    document.querySelectorAll('.git-changes-patch .git-diff-del').length > 0,
  ];`), [true, true, true, true], 'Git diff view should classify meta, hunk, add and del lines');
  assert.ok(!(await run("return document.querySelector('.git-changes-patch').textContent;")).includes('Nicht vorgemerkter Inhalt'));
  await run("document.querySelector('.git-changes-detail > button').click();");
  await selectDiff(1);
  await patch('+Nicht vorgemerkter Inhalt');
  await run(`
    document.querySelector('.git-changes-detail > button').click();
    const options = document.querySelectorAll('.git-changes-group input[type=checkbox]');
    if (options.length !== 1) throw new Error('Only the staged layer should offer selection');
    options[0].click();
    [...document.querySelectorAll('.git-commit-actions button')].find(button => button.textContent === 'Commit-Vorschau …').click();
  `);
  await until('Commit preview did not load', () => run("return document.querySelector('.git-commit-files pre')?.textContent.includes('+Vorgemerkter Inhalt');"));
  assert.ok(!(await run("return document.querySelector('.git-commit-files pre').textContent;")).includes('Nicht vorgemerkter Inhalt'));
  assert.match(await run("return document.querySelector('.git-commit-message textarea').value;"), /notiz\.txt/);
  const recheck = () => run("[...document.querySelectorAll('.git-commit-preview button')].find(button => button.textContent === 'Vorschau prüfen').click();");
  await run("document.querySelector('.git-commit-message textarea').value = 'Eigene lokale Nachricht';");
  await recheck();
  await until('Unchanged stage not confirmed', () => run("return document.querySelector('.git-commit-preview [role=status]').textContent.includes('sind unverändert');"));
  assert.deepEqual(fs.readFileSync(targetIndex), indexBefore);
  git('add', '--', 'notiz.txt'); // Explicit test-only edit to the isolated index.
  const changedIndex = fs.readFileSync(targetIndex);
  await recheck();
  await until('Changed stage not detected', () => run("return document.querySelector('.git-commit-preview [role=status]').textContent.includes('Git-Stand geändert');"));
  assert.deepEqual(await run("return [document.querySelector('.git-commit-message textarea').value, Boolean(document.querySelector('.git-commit-files pre'))];"), ['Eigene lokale Nachricht', false]);
  assert.deepEqual(fs.readFileSync(targetIndex), changedIndex);
  const localCommit = () => run("document.querySelector('.git-commit-preview .primary').click();");
  const refreshPreview = async () => {
    await run("[...document.querySelectorAll('.git-commit-preview button')].find(button => button.textContent === 'Vorschau neu laden').click();");
    await until('Commit action was not enabled after the new preview', () => run("return !document.querySelector('.git-commit-preview .primary').disabled;"));
  };
  const commitStatus = phrase => until(`Local Git commit status missing: ${phrase}`, () => run(`return document.querySelector('.git-commit-preview [role=status]').textContent.includes(${JSON.stringify(phrase)});`));
  await refreshPreview();
  await localCommit();
  await commitStatus('Commit abgebrochen');
  assert.equal(commitConfirmations, 1);
  assert.equal(git('rev-parse', 'HEAD').toString('utf8').trim(), originalHead);
  assert.deepEqual(fs.readFileSync(targetIndex), changedIndex);

  commitAnswer = 0;
  beforeCommitAnswer = () => {
    fs.writeFileSync(tracked, 'Während der Bestätigung neu vorgemerkt\n');
    git('add', '--', 'notiz.txt');
  };
  await localCommit();
  await commitStatus('Git-Stand geändert');
  assert.equal(git('rev-parse', 'HEAD').toString('utf8').trim(), originalHead);
  const finalIndex = fs.readFileSync(targetIndex);
  beforeCommitAnswer = undefined;
  await refreshPreview();
  await localCommit();
  await commitStatus('Nicht gepusht');
  assert.equal(commitConfirmations, 3);
  assert.equal(git('show', 'HEAD:notiz.txt').toString('utf8'), 'Während der Bestätigung neu vorgemerkt\n');
  assert.equal(git('show', '-s', '--format=%B', 'HEAD').toString('utf8').trim(), 'Eigene lokale Nachricht');
  assert.deepEqual(fs.readFileSync(targetIndex), finalIndex);
  app.emit('second-instance', {}, [`--project=${general}`]);
  await until('Git panel survived a change to the folderless workspace', () => run("return $('title').textContent === 'Allgemein' && $('workspace').hidden && $('git-branch').hidden && !$('new').disabled;"));
  assert.deepEqual(await run("return window.pi['git-status']();"), { status: 'unavailable' });
  window.setContentSize(...initialSize);
  // Simulate an existing profile from before the two title controls were combined.
  require('../main/chat-organization.cjs').setChatOrganization(organization, identity.projectId, sessionId,
    { title: 'Local title', pinned: true, group: 'Study' });
  app.emit('second-instance', {}, [`--project=${to}`]);
  await until('Legacy title not restored after the Git check', () => run("return $('title').textContent === 'project-copy / Local title' && !$('new').disabled;"));
  assert.deepEqual(await run(`menu(document.querySelector('.chat-row'), 'Umbenennen…');
    const values = [$('chat-name').value, !$('chat-name-note').hidden && $('chat-name-note').textContent.includes('Original chat')];
    $('chat-rename-cancel').click(); return values;`), ['Local title', true]);
  assert.equal(JSON.parse(read(organization)).projects[identity.projectId].chats[sessionId].title, 'Local title');
  const previousOrganization = read(organization);
  await run("menu(document.querySelector('.chat-row'), 'Gruppe…'); $('chat-group-new').value = 'Do not save';");
  app.emit('second-instance', {}, [`--project=${general}`]);
  await until('Project switch did not close the old organization dialog', () => run("return !$('chat-group').open && $('title').textContent === 'Allgemein' && !$('new').disabled;"));
  await run("$('chat-group-form').dispatchEvent(new Event('submit', { cancelable: true }));");
  assert.equal(read(organization), previousOrganization);
  app.emit('second-instance', {}, [`--project=${to}`]);
  await until('Chat title was not restored after switching projects', () => run("return $('title').textContent.endsWith(' / Local title');"));
  assert.equal(read(organization), previousOrganization);
  assert.equal(read(source), original);
  // A favorite must survive relinking the same project back to the original folder.
  await run(`
    const article = [...document.querySelectorAll('article.assistant')].find(node => node.textContent.includes('Original chat body'));
    article.querySelector('.answer-head').focus();
    article.querySelector('.answer-favorite').click();
  `);
  await until('Star was not saved before relinking back', () => run("return [...document.querySelectorAll('article.assistant')].find(node => node.textContent.includes('Original chat body'))?.querySelector('.answer-favorite')?.textContent === '★';"));
  const favoritesBefore = JSON.parse(read(path.join(profile, 'message-favorites.json'))).favorites;
  assert.equal(favoritesBefore[0].projectId, identity.projectId);
  app.emit('second-instance', {}, [`--project=${general}`]);
  await until('Allgemein did not reopen for the second relink', () => run("return $('title').textContent === 'Allgemein' && !$('new').disabled;"));
  relinkTarget = from;
  await run(`menu([...document.querySelectorAll('.project-open-button')].find(button => button.title === ${JSON.stringify(to)}), 'Projekt erneut verknüpfen…');`);
  await until('Second relink confirmation did not appear', () => run("return $('ask-title').textContent === 'Projekt erneut verknüpfen?' && $('ask').open;"));
  await ask('Ordner wählen');
  await until('Second relink details did not appear', () => run("return $('ask-title').textContent === 'Projekt manuell verknüpfen?' && $('ask').open;"));
  assert.ok((await run("return $('ask-message').textContent;")).includes(from));
  await ask('Manuell verknüpfen');
  await until('Chat was not reopened at the original folder', () => run("return $('title').textContent.endsWith(' / Local title') && !$('new').disabled;"));
  assert.equal(JSON.parse(read(registry)).projects[0].directory, from);
  assert.deepEqual(await sidebar(), [neighbor, from], 'relink back preserves the folder position');
  assert.equal(read(source), original);
  await run(`
    const article = [...document.querySelectorAll('article.assistant')].find(node => node.textContent.includes('Original chat body'));
    article.dispatchEvent(new PointerEvent('pointerover', { bubbles: true }));
    article.querySelector('.answer-head').focus();
  `);
  await until('Favorite was lost after relinking back', () => run("return [...document.querySelectorAll('article.assistant')].find(node => node.textContent.includes('Original chat body'))?.querySelector('.answer-favorite')?.textContent === '★';"));
  await run(`menu([...document.querySelectorAll('.project-open-button')].find(button => button.title === ${JSON.stringify(from)}), 'Git-Änderungen');`);
  await until('Git panel did not explain a project without Git', () => run("return $('workspace-content').textContent.includes('liegt nicht in einem Git-Repository');"));
  await run(`$('workspace-close').click(); menu(document.querySelector('.chat-row'), 'Umbenennen…');
    $('chat-name').value = 'Unified name'; $('chat-rename-save').click();`);
  await until('Legacy title still conceals the saved name', () => run(`return !$('chat-rename').open &&
    $('title').textContent.endsWith(' / Unified name') && document.querySelector('.chat-title').textContent === '★ Unified name';`));
  assert.deepEqual(JSON.parse(read(organization)).projects[identity.projectId].chats[sessionId], { pinned: true, group: 'Study' });
  assert.equal((await run('return window.pi.chats();')).activeName, 'Unified name');
  require('../main/chat-organization.cjs').setChatOrganization(organization, identity.projectId, sessionId, { title: 'Another legacy title' });
  const beforeQuery = read(organization);
  await run("return window.pi.prompt('/name');");
  assert.equal(read(organization), beforeQuery, 'reading the native name does not remove a local title');
  await run("return window.pi.prompt('/name Command name');");
  assert.equal((await run('return window.pi.chats();')).activeName, 'Command name');
  assert.deepEqual(JSON.parse(read(organization)).projects[identity.projectId].chats[sessionId], { pinned: true, group: 'Study' });
  console.log('Project relink, Git preview/confirmed local commit, legacy title migration and favorites passed through real IPC and managed Pi');
  app.quit();
}
verify().catch(error => { console.error(error); app.exit(1); });
