import { join } from 'node:path';
import { Type, getSupportedThinkingLevels } from '@earendil-works/pi-ai';
import { getAgentDir, type ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { readContextPath } from './context-files.cjs';
import { usageHeaders, codexUsageEvent, antigravityQuotaEvent } from './usage-headers.cjs';
import { registerDesktopSubagent } from './desktop-subagent.ts';
import { registerDesktopTemplates } from './desktop-template-session.ts';

// RPC only supports the standard extension dialogs. Encode the structured question
// in an editor request; Pi Desktop renders it as a choice card instead of an editor.
const questionTitle = 'pi-desktop:choice:v1';
const artifactInstructions = [
  'Pi Desktop can render interactive artifacts when useful or requested. Keep ordinary short answers as plain text.',
  'Standard Markdown task lists (- [ ] / - [x]) are automatically interactive in Pi Desktop. For a titled checklist or items with notes, you may write a fenced pi-checklist block containing JSON, e.g. {"version":1,"title":"Checkliste","items":[{"text":"Schritt 1","checked":false,"note":"Optionaler Hinweis"}]}.',
  'For explicitly marked technical terms (only when helpful, never blanket-mark ordinary words), you may link a term inline as [Begriff](#pi-term:kennung) and define it in a fenced pi-terms JSON block, e.g. {"version":1,"terms":[{"id":"kennung","term":"Begriff","summary":"Kurze Erklärung","example":"Optionales Beispiel","sources":[{"label":"Quelle","url":"https://example.org"}]}]}.',
  'For a longer derivation or collapsible explanation, you may write a fenced pi-explanation JSON block, e.g. {"version":1,"title":"Herleitung","summary":"Kurze Vorschau","content":"Ausführliche Erklärung in Markdown"} or with "steps":[...].',
  'For structured info cards, you may write a fenced pi-cards JSON block, e.g. {"version":1,"title":"Überblick","cards":[{"title":"Karte","badge":"Optional","subtitle":"Optional","body":"Kurzer Text","items":["Punkt 1"]}]}.',
  'For a side-by-side comparison with shared criteria (2 to 4 columns), you may write a fenced pi-compare JSON block, e.g. {"version":1,"title":"Stack vs. Heap","criteria":["Verwaltung","Zugriff"],"columns":[{"title":"Stack","values":{"Verwaltung":"Automatisch (LIFO)","Zugriff":"Sehr schnell"}},{"title":"Heap","values":{"Verwaltung":"Dynamisch","Zugriff":"Über Zeiger"}}]}.',
  'For a chart, write a fenced pi-chart block containing only JSON, e.g. {"type":"bar","title":"Example","data":[{"label":"Label","value":42}]}. Use type "bar" or "line" and real supplied values, or clearly label example data.',
  'For a clickable HTML prototype, write a fenced pi-preview block containing plain HTML. Use native details/summary, inputs and selects, or button popovertarget="id" with a section id="id" popover for interaction. No scripts, CSS, forms, links, or external resources are active. Explain that this is a prototype, not a running app.',
].join('\n');

export default function (pi: ExtensionAPI) {
  registerDesktopSubagent(pi);
  registerDesktopTemplates(pi);
  let pendingAntigravityQuota: Promise<void> | undefined;
  let lastAntigravityQuotaAt = 0;
  let lastAntigravityModelKey = '';
  async function requestAntigravityQuota(ctx: { mode?: string; model?: { provider: string; id: string; name?: string }; ui: { notify: (message: string) => void } }, force = false) {
    if (ctx.mode !== 'rpc' || ctx.model?.provider !== 'antigravity-acp') return;
    const model = { provider: ctx.model.provider, id: ctx.model.id, name: ctx.model.name };
    const modelKey = `${model.provider}/${model.id}`;
    const now = Date.now();
    if (!force && modelKey === lastAntigravityModelKey && now - lastAntigravityQuotaAt < 55000) return;
    if (pendingAntigravityQuota) {
      await pendingAntigravityQuota;
      return;
    }
    lastAntigravityQuotaAt = now;
    lastAntigravityModelKey = modelKey;
    pendingAntigravityQuota = new Promise<void>(resolve => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(done, 15000);
      timer.unref?.();
      try {
        pi.events.emit('antigravity-acp:quota:request', {
          reply(result: { ok?: boolean; quota?: unknown }) {
            if (result?.ok && result.quota && ctx.model?.provider === 'antigravity-acp') {
              const limits = antigravityQuotaEvent(result.quota, ctx.model);
              if (limits) ctx.ui.notify(`pi-desktop:usage:${JSON.stringify({ provider: 'antigravity-acp', limits })}`);
            }
            done();
          },
        });
      } catch { done(); }
    }).finally(() => { pendingAntigravityQuota = undefined; });
    await pendingAntigravityQuota;
  }
  pi.on('session_start', (_event, ctx) => {
    const timer = setTimeout(() => { void requestAntigravityQuota(ctx); }, 0);
    timer.unref?.();
  });
  pi.on('model_select', (_event, ctx) => { void requestAntigravityQuota(ctx); });
  pi.on('agent_end', (_event, ctx) => { void requestAntigravityQuota(ctx, true); });
  pi.on('before_agent_start', (event, ctx) => {
    if (ctx.mode !== 'rpc') return;
    event.systemPromptOptions.sections.desktop_artifacts = artifactInstructions;
    if (process.env.PI_DESKTOP_GENERAL_WORKSPACE !== '1') {
      event.systemPromptOptions.sections.desktop_activity = [
        'For each bash tool call, start command with a single Bash comment line: # Ziel: <short German description of the specific task>.',
        'Example: # Ziel: Prüft ob die Chatkopie nach einem Neustart erhalten bleibt',
        'Put the actual command on the next line. The first line is a user-visible activity label, not a result or reasoning.',
        'Describe the goal of the whole call in at most 96 characters, using only letters, spaces, commas and hyphens. No paths, commands, secrets or private data.',
      ].join('\n');
    }
    if (process.env.PI_DESKTOP_GENERAL_WORKSPACE === '1') {
      event.systemPromptOptions.cwd = '(no project folder)';
      // „Allgemein“ starts Pi without context files so no project instructions leak in.
      // Add only the global instructions file, read fresh for each turn.
      try {
        const { content } = readContextPath(join(getAgentDir(), 'AGENTS.md'));
        if (content.trim()) event.systemPromptOptions.sections.desktop_global = content;
      } catch { /* Global instructions are missing or unreadable. */ }
    }
  });
  pi.on('after_provider_response', (event, ctx) => {
    if (ctx.mode !== 'rpc' || !ctx.model) return;
    const limits = usageHeaders(event.headers, event.status);
    if (limits) ctx.ui.notify(`pi-desktop:usage:${JSON.stringify({ provider: ctx.model.provider, limits })}`);
  });
  pi.on('provider_stream_event', (event, ctx) => {
    if (ctx.mode !== 'rpc') return;
    const limits = codexUsageEvent(event.data);
    if (limits) ctx.ui.notify(`pi-desktop:usage:${JSON.stringify({ provider: event.provider, limits })}`);
  });
  pi.registerCommand('desktop-internal-context', {
    handler: async (nonce, ctx) => {
      if (ctx.mode !== 'rpc' || !/^[a-f0-9-]{36}$/.test(nonce)) return;
      const files = (ctx.getSystemPromptOptions().contextFiles ?? []).map(file => file.path);
      ctx.ui.notify(`pi-desktop:context:${nonce}:${JSON.stringify({ files, directory: getAgentDir() })}`);
    },
  });
  pi.registerCommand('desktop-internal-template-models', {
    handler: async (nonce, ctx) => {
      if (ctx.mode !== 'rpc' || !/^[a-f0-9-]{36}$/.test(nonce)) return;
      const models = ctx.modelRegistry.getAvailable().filter(model => model.api !== 'pi-virtual').map(model => ({
        provider: model.provider, id: model.id, name: model.name, levels: getSupportedThinkingLevels(model),
      }));
      ctx.ui.notify(`pi-desktop:template-models:${nonce}:${JSON.stringify(models)}`);
    },
  });
  pi.registerCommand('desktop-internal-ollama-refresh', {
    handler: async (_args, ctx) => {
      if (ctx.mode !== 'rpc') return;
      await ctx.modelRegistry.refresh({ allowNetwork: false });
      await ctx.reload();
    },
  });
  pi.registerCommand('desktop-internal-quota', {
    handler: async (_args, ctx) => {
      if (ctx.mode !== 'rpc') return;
      await requestAntigravityQuota(ctx, true);
    },
  });
  pi.registerCommand('desktop-internal-reload', {
    handler: async (_args, ctx) => { if (ctx.mode === 'rpc') await ctx.reload(); },
  });
  pi.registerTool({
    name: 'ask_user_choice',
    label: 'Auswahlfrage',
    description: 'Ask the user a clickable question when their input is needed. Offer 2–10 distinct options. Set multiple only when more than one answer is allowed. The user can also write an answer in their own words. Wait for the answer and respect a cancellation; do not assume an answer.',
    promptSnippet: 'Ask a clickable single-choice or multiple-choice question in Pi Desktop.',
    parameters: Type.Object({
      question: Type.String({ minLength: 1, maxLength: 1200 }),
      options: Type.Array(Type.String({ minLength: 1, maxLength: 300 }), { minItems: 2, maxItems: 10, uniqueItems: true }),
      multiple: Type.Optional(Type.Boolean()),
    }),
    async execute(_id, { question, options, multiple }, signal, _onUpdate, ctx) {
      const result = (text: string) => ({ content: [{ type: 'text' as const, text }], details: undefined });
      if (signal?.aborted || ctx.mode !== 'rpc') return result('No answer: cancelled or unavailable.');
      if (!question.trim() || options.some(option => !option.trim()) || new Set(options.map(option => option.trim())).size !== options.length) {
        return result('Invalid question: enter a question and distinct, non-empty options.');
      }
      const answer = await ctx.ui.editor(questionTitle, JSON.stringify({ question, options, multiple: multiple === true }));
      if (!answer || signal?.aborted) return result('No answer: the question was cancelled.');
      let reply: { indexes?: unknown; custom?: unknown };
      try {
        const decoded = JSON.parse(answer);
        reply = Array.isArray(decoded) ? { indexes: decoded, custom: '' } : decoded;
      } catch { return result('No answer: invalid selection.'); }
      const indexes = reply?.indexes;
      const custom = typeof reply?.custom === 'string' && reply.custom.length <= 4000 ? reply.custom.trim() : null;
      if (custom === null || !Array.isArray(indexes) || indexes.length > options.length ||
          new Set(indexes).size !== indexes.length || indexes.some(i => !Number.isInteger(i) || i < 0 || i >= options.length)) {
        return result('No answer: invalid selection.');
      }
      const count = indexes.length + Number(Boolean(custom));
      if (!count || (!multiple && count !== 1)) return result('No answer: invalid selection.');
      const lines = [];
      if (indexes.length) lines.push(`Selected: ${JSON.stringify(indexes.map(i => options[i]))}`);
      if (custom) lines.push(`Own answer: ${JSON.stringify(custom)}`);
      return result(lines.join('\n'));
    },
  });
}
