const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { pathToFileURL } = require('node:url');

async function loadExtensionProviders(sdk, runtime, agentDir) {
  if (!sdk.DefaultResourceLoader || !sdk.SettingsManager) return;
  try {
    const settingsManager = sdk.SettingsManager.create(agentDir, agentDir);
    const loader = new sdk.DefaultResourceLoader({
      cwd: agentDir,
      agentDir,
      settingsManager,
      noSkills: true,
      noPromptTemplates: true,
      noThemes: true,
      noContextFiles: true,
    });
    await loader.reload();
    const extRuntime = loader.getExtensions?.()?.runtime;
    for (const { name, config } of extRuntime?.pendingProviderRegistrations || []) {
      try { runtime.registerProvider(name, config); } catch { /* Ignore incompatible extension provider. */ }
    }
    for (const { provider } of extRuntime?.pendingNativeProviderRegistrations || []) {
      try { runtime.registerNativeProvider(provider); } catch { /* Ignore incompatible native provider. */ }
    }
  } catch { /* Extension loading must not break built-in provider management. */ }
}

async function providerRuntime(packageDir) {
  const sdk = await import(pathToFileURL(path.join(packageDir, 'dist', 'index.js')).href);
  const { ModelRuntime, SettingsManager, getAgentDir } = sdk;
  const runtime = await ModelRuntime.create({ refreshOnCreate: false });
  await loadExtensionProviders(sdk, runtime, getAgentDir());
  return { runtime, SettingsManager, getAgentDir };
}

function clearAntigravityProfileAuth(agentDir) {
  if (typeof agentDir !== 'string' || !agentDir) return;
  const base = path.join(agentDir, 'antigravity-acp-provider');
  for (const target of [
    path.join(base, 'gemini', 'antigravity-acp', 'acp_token.json'),
    path.join(base, 'sessions.json'),
  ]) {
    try { fs.rmSync(target, { force: true }); } catch { /* Ignore missing or locked files. */ }
  }
}
async function providerList(runtime) {
  const ids = new Set((await runtime.listCredentials({ signal: AbortSignal.timeout(15000) })).map(item => item.providerId));
  const providers = runtime.getProviders().map(provider => {
    const stored = ids.delete(provider.id);
    const methods = [];
    if (provider.auth.oauth) methods.push({ id: 'oauth', label: provider.auth.oauth.loginLabel || provider.auth.oauth.name });
    if (provider.auth.apiKey?.login) methods.push({ id: 'api_key', label: provider.auth.apiKey.name || 'API-Schlüssel' });
    return { id: provider.id, name: provider.name, stored, methods };
  });
  for (const id of ids) providers.push({ id, name: id, stored: true, methods: [] });
  return providers.sort((a, b) => a.name.localeCompare(b.name));
}

class AuthFlow {
  constructor(send) {
    this.send = send;
    this.controller = new AbortController();
    this.links = new Map();
    this.timeout = setTimeout(() => this.cancel(), 600000);
    const signal = this.controller.signal;
    this.interaction = { signal, prompt: item => this.prompt(item), notify: event => this.notify(event) };
  }
  prompt(item) {
    const signal = AbortSignal.any([this.controller.signal, ...(item.signal ? [item.signal] : [])]);
    if (signal.aborted) return Promise.reject(signal.reason);
    const id = randomUUID();
    const { type, message, placeholder, options } = item;
    return new Promise((resolve, reject) => {
      const finish = (callback, result) => {
        signal.removeEventListener('abort', abort);
        if (this.pending?.id === id) this.pending = undefined;
        this.send({ type: 'auth_prompt_closed', id });
        callback(result);
      };
      const abort = () => finish(reject, signal.reason);
      signal.addEventListener('abort', abort, { once: true });
      this.pending = { id, options, reply: value => finish(resolve, value) };
      this.send({ type: 'auth_prompt', id, method: type, message, placeholder, options });
    });
  }
  reply(id, value) {
    if (!this.pending || this.pending.id !== id || typeof value !== 'string' || value.length > 20000) return;
    if (this.pending.options && !this.pending.options.some(option => option.id === value)) return;
    this.pending.reply(value);
  }
  link(href, label) {
    try {
      const url = new URL(href);
      if (url.protocol !== 'https:' || url.username || url.password) return null;
      const id = randomUUID();
      this.links.set(id, url.href);
      return { id, label: label || url.hostname };
    } catch { return null; }
  }
  notify(event) {
    if (this.controller.signal.aborted) return;
    const links = [];
    let message, code;
    if (event.type === 'auth_url') {
      links.push(this.link(event.url, 'Anmeldung im Browser öffnen'));
      message = event.instructions || 'Melde dich im Browser an.';
    } else if (event.type === 'device_code') {
      links.push(this.link(event.verificationUri, 'Anmeldeseite öffnen'));
      code = event.userCode;
      message = 'Gib diesen Code auf der Anmeldeseite ein.';
    } else {
      for (const item of event.links || []) links.push(this.link(item.url, item.label));
      message = event.message;
    }
    this.send({ type: 'auth_notice', message, code, links: links.filter(Boolean), keepLinks: !links.length });
  }
  cancel() { this.controller.abort(new Error('Anmeldung abgebrochen')); }
  close() { clearTimeout(this.timeout); this.links.clear(); this.cancel(); }
}
module.exports = { providerRuntime, providerList, clearAntigravityProfileAuth, AuthFlow };
