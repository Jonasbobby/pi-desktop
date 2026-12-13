import { getSupportedThinkingLevels } from '@earendil-works/pi-ai';
import type { ExtensionAPI, ExtensionContext } from '@earendil-works/pi-coding-agent';
import { agentTemplateRevision, loadAgentTemplates } from './main/agent-templates.cjs';

type Binding = {
  id: string;
  sessionId: string;
  provider: string;
  modelId: string;
  thinkingLevel: ExtensionContext['thinkingLevel'];
  instructions: string;
};

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const sameModel = (a: ExtensionContext['model'], b: ExtensionContext['model']) => a?.provider === b?.provider && a?.id === b?.id;

export function registerDesktopTemplates(pi: ExtensionAPI) {
  const file = process.env.PI_DESKTOP_AGENT_TEMPLATES_FILE;
  if (!file) return;
  let binding: Binding | undefined, switching = false;

  function matches(ctx: ExtensionContext, current: Binding) {
    return ctx.sessionManager.getSessionId() === current.sessionId && ctx.model?.provider === current.provider &&
      ctx.model?.id === current.modelId && ctx.thinkingLevel === current.thinkingLevel;
  }
  function deactivate(ctx: ExtensionContext) {
    if (!binding) return;
    const { id, sessionId } = binding;
    binding = undefined;
    ctx.ui.notify(`pi-desktop:template-deactivated:${JSON.stringify({ id, sessionId })}`);
  }
  pi.on('session_start', (_event, ctx) => deactivate(ctx));
  const deactivateIfChanged = (ctx: ExtensionContext) => {
    if (binding && !switching && !matches(ctx, binding)) deactivate(ctx);
  };
  pi.on('model_select', (_event, ctx) => deactivateIfChanged(ctx));
  pi.on('thinking_level_select', (_event, ctx) => deactivateIfChanged(ctx));
  pi.on('context_with_system', ({ messages }, ctx) => {
    const leading = messages[0];
    if (ctx.mode !== 'rpc' || !binding || switching || !matches(ctx, binding) || !binding.instructions.trim() || leading?.role !== 'system') return;
    // Only the outgoing model context changes. Do not write a system delta to
    // the transcript: it could otherwise be inherited by a fork or a clone.
    return { messages: [{ ...leading, sections: { ...leading.sections,
      desktop_agent_template: `<agent_template>\n${binding.instructions}\n</agent_template>`,
    } }, ...messages.slice(1)] };
  });
  pi.registerCommand('desktop-internal-template', {
    handler: async (args, ctx) => {
      const [nonce, action, encodedSession, id, revision] = args.trim().split(/\s+/);
      if (ctx.mode !== 'rpc' || !uuid.test(nonce ?? '') || !encodedSession || encodedSession.length > 512) return;
      const reply = (result: { ok?: true; error?: string; repair?: true; unsafe?: true }) =>
        ctx.ui.notify(`pi-desktop:template-action:${nonce}:${JSON.stringify(result)}`);
      const sessionId = Buffer.from(encodedSession, 'base64url').toString('utf8');
      if (sessionId !== ctx.sessionManager.getSessionId()) return reply({ error: 'Der Chat hat sich geändert. Wähle die Vorlage erneut.' });
      if (action === 'clear') { deactivate(ctx); return reply({ ok: true }); }
      if (action !== 'apply' || !uuid.test(id ?? '') || !/^[a-f0-9]{64}$/.test(revision ?? '')) return;

      let template;
      try { template = loadAgentTemplates(file).find(item => item.id === id); }
      catch { return reply({ error: 'Die Agentenvorlage konnte nicht gelesen werden.', repair: true }); }
      if (!template || agentTemplateRevision(template) !== revision) {
        return reply({ error: 'Die Vorlage wurde verändert oder entfernt. Wähle sie erneut.', repair: true });
      }
      const previousModel = ctx.model, previousLevel = ctx.thinkingLevel, previousBinding = binding;
      if (!previousModel || (previousModel.provider === 'unknown' && previousModel.id === 'unknown')) {
        return reply({ error: 'Wähle zuerst ein Modell direkt aus, bevor du eine Vorlage anwendest.' });
      }
      const target = ctx.modelRegistry.getAvailable().find(model => model.provider === template.provider && model.id === template.modelId && model.api !== 'pi-virtual');
      if (!target || !getSupportedThinkingLevels(target).includes(template.thinkingLevel)) {
        return reply({ error: 'Modell oder Denkstufe dieser Vorlage ist nicht verfügbar.', repair: true });
      }
      const next = { ...template, sessionId };
      switching = true;
      try {
        if (!sameModel(ctx.model, target) && !await pi.setModel(target)) throw new Error();
        if (ctx.thinkingLevel !== next.thinkingLevel) pi.setThinkingLevel(next.thinkingLevel);
        if (!matches(ctx, next)) throw new Error();
        binding = next;
      } catch {
        let restored = false;
        try {
          if (ctx.sessionManager.getSessionId() === sessionId) {
            if (!sameModel(ctx.model, previousModel)) await pi.setModel(previousModel);
            if (ctx.thinkingLevel !== previousLevel) pi.setThinkingLevel(previousLevel);
            restored = ctx.sessionManager.getSessionId() === sessionId && sameModel(ctx.model, previousModel) && ctx.thinkingLevel === previousLevel;
          }
        } catch { /* The Desktop must stop this connection rather than send with unknown settings. */ }
        binding = restored ? previousBinding : undefined;
        return restored ? reply({ error: 'Die Vorlage konnte nicht angewendet werden. Das bisherige Modell und die Denkstufe bleiben aktiv.', repair: true })
          : reply({ error: 'Der vorherige Modellzustand konnte nicht bestätigt werden.', unsafe: true });
      } finally { switching = false; }
      reply({ ok: true });
    },
  });
}
