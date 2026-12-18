import { readFileSync } from 'node:fs';
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import type { AssistantMessage } from '@earendil-works/pi-ai';
import { StringEnum, Type } from '@earendil-works/pi-ai';
import { subagentModels, verifyModel } from './main/ollama.cjs';
import { Rpc } from './rpc.cjs';
import { parsePolicy, routeSubagent, subagentThinkingLevel, taskLevels } from './subagent-routing.cjs';

const roles = {
  scout: 'Explore the project. Return relevant paths and facts. Do not edit files.',
  planner: 'Develop a concrete implementation plan. Do not edit files.',
  reviewer: 'Review relevant code and report actionable findings. Do not edit files.',
  worker: 'Implement only the delegated task. Avoid changing unrelated files and report what changed.',
} as const;
const maxAgents = 4;
const readOnlyTools = 'read,grep,find,ls';
const writeTools = `${readOnlyTools},edit,write`;
const maxAnswer = 12000;

export function registerDesktopSubagent(pi: ExtensionAPI) {
  const policyFile = process.env.PI_DESKTOP_SUBAGENT_POLICY_FILE;
  if (!policyFile) return;
  let running = 0;
  pi.on('session_start', (_event, ctx) => {
    if (ctx.mode !== 'rpc') return;
    // In Pi Desktop, don't leave the original tool as an unfiltered alternative to the model policy.
    const tools = pi.getActiveTools();
    if (tools.includes('subagent')) pi.setActiveTools(tools.filter(name => name !== 'subagent'));
  });
  pi.on('tool_result', event => {
    if (event.toolName === 'desktop_subagent' && (event.details as { failed?: boolean })?.failed) return { isError: true };
  });
  pi.registerTool({
    name: 'desktop_subagent',
    label: 'Subagent',
    description: 'Delegate one focused development task in an isolated Pi session using an automatically selected, user-approved model. Call this tool separately for independent tasks. Role controls capabilities; complexity selects one of five task tiers and respects user-defined model assignments.',
    promptSnippet: 'Delegate focused development tasks to subagents with automatic model selection.',
    promptGuidelines: [
      'Use desktop_subagent only when an isolated, focused task can save context or run productively in parallel. Do small tasks yourself. Give each subagent only the context it needs, and review its result.',
      'When a workflow asks for the subagent tool, use desktop_subagent for each step, in the requested order if tasks depend on each other.',
      'Set complexity to trivial (mechanical lookup), simple (straightforward work), medium (work with several interacting details), complex (architecture or difficult review), or advanced (particularly difficult reasoning). Choose by the actual task, not by role or desired model. Do not delegate file edits unless the user asked to make changes.',
    ],
    parameters: Type.Object({
      task: Type.String({ minLength: 1, maxLength: 20000, description: 'A focused, self-contained task' }),
      summary: Type.Optional(Type.String({ description: 'Short display label in the user’s language. Use 2–6 words (at most 56 characters), e.g. Tests prüfen. Describe the goal without file names, paths, commands or punctuation.' })),
      role: StringEnum(['scout', 'planner', 'reviewer', 'worker'] as const),
      complexity: StringEnum(taskLevels, { description: 'Task difficulty: trivial, simple, medium, complex, or advanced.' }),
    }),
    async execute(_id, args, signal, onUpdate, ctx) {
      let selectedModel: { provider: string; id: string; name?: string } | undefined;
      let selectionReason: string | undefined, tierMatch: string | undefined;
      const usageMessages: AssistantMessage[] = [];
      const startedAt = Date.now();
      const reportedTokens = (messages: AssistantMessage[]) => messages.reduce((total, message) => {
        const usage = message.usage;
        return total + [usage?.input, usage?.output, usage?.cacheRead, usage?.cacheWrite]
          .reduce((sum, value) => sum + (Number.isFinite(value) ? value! : 0), 0);
      }, 0);
      const answer = (text: string, failed = false, phase = signal?.aborted ? 'aborted' : failed ? 'failed' : 'done', tool?: string) => ({
        content: [{ type: 'text' as const, text }],
        details: { role: args.role, provider: selectedModel?.provider, model: selectedModel?.id, modelName: selectedModel?.name,
          selectionReason, taskComplexity: args.complexity, tierMatch,
          durationMs: Date.now() - startedAt, tokens: reportedTokens(usageMessages), phase, tool, failed },
      });
      if (ctx.mode !== 'rpc') return answer('Subagent-Routing ist nur in Pi Desktop verfügbar.', true);
      if (signal?.aborted) return answer('Subagent abgebrochen.', true);
      const atCapacity = () => answer('Vier Subagenten laufen bereits. Führe diese Aufgabe nach den laufenden Aufträgen aus.', true);
      if (running >= maxAgents) return atCapacity();
      let policy;
      try {
        policy = parsePolicy(JSON.parse(readFileSync(policyFile, 'utf8')));
      } catch {
        return answer('Subagent-Einstellungen konnten nicht gelesen werden. Es wurde keine Anfrage gestartet.', true);
      }
      if (policy.mode !== 'selected') return answer('Bitte zuerst die Modelle unter Einstellungen → Subagenten freigeben.', true);
      const prompt = `${roles[args.role]}\nKeep the result concise. Do not start further subagents.\n\nTask: ${args.task}`;
      const models = await subagentModels(ctx.modelRegistry.getAvailable(), policy);
      if (signal?.aborted) return answer('Subagent abgebrochen.', true);
      // Parallel calls may have filled the remaining slots while probing Ollama.
      if (running >= maxAgents) return atCapacity();
      const decision = routeSubagent(models, ctx.model, policy, {
        complexity: args.complexity, prompt, systemPrompt: ctx.getSystemPrompt(), readOnly: args.role !== 'worker',
      });
      if (!decision) return answer('Kein verfügbares, freigegebenes Subagent-Modell passt zu Einsatzstufe, Texteingabe und Kontextgröße. Prüfe Einstellungen → Subagenten. Es wurde keine Anfrage gestartet.', true);
      const cli = process.argv[1];
      if (!cli) return answer('Pi konnte den Subagent-Prozess nicht starten.', true);
      const { model, reason } = decision;
      selectedModel = model;
      selectionReason = reason;
      tierMatch = decision.tierMatch;
      const chosen = `${model.provider}/${model.id}`;
      const taskTitle = `${args.role} → ${chosen}`;
      let complete!: (error?: string) => void;
      const settled = new Promise<string | undefined>(resolve => { complete = resolve; });
      const child = new Rpc(process.execPath, [cli, '--mode', 'rpc', '--no-session', '--no-approve', '--no-mcp', '--tools', args.role === 'worker' ? writeTools : readOnlyTools], {
        cwd: ctx.cwd, env: { ...process.env, PI_DESKTOP_SUBAGENT_POLICY_FILE: '', PI_DESKTOP_AGENT_TEMPLATES_FILE: '' },
      }, event => {
        if (event.type === 'message_end' && event.message?.role === 'assistant') usageMessages.push(event.message);
        if (event.type === 'tool_execution_start') onUpdate?.(answer(`${taskTitle}\nTool: ${event.toolName}`, false, 'running', event.toolName));
        if (event.type === 'agent_settled') complete();
      }, () => complete('Subagent-Prozess wurde beendet.'));
      running++;
      const abort = () => { complete('Subagent abgebrochen.'); void child.stop(); };
      const timeout = setTimeout(() => { complete('Subagent hat das Zeitlimit erreicht.'); void child.stop(); }, 180000);
      signal?.addEventListener('abort', abort, { once: true });
      try {
        if (signal?.aborted) { abort(); return answer('Subagent abgebrochen.', true); }
        onUpdate?.(answer(`${taskTitle}\nStartet …`, false, 'starting'));
        // Use the exact provider + id and fail rather than let the child pick a fallback.
        const selected = await child.request('set_model', { provider: model.provider, modelId: model.id });
        if (signal?.aborted) return answer('Subagent abgebrochen.', true);
        if (selected?.provider !== model.provider || selected?.id !== model.id || selected?.api === 'pi-virtual') {
          return answer(`${taskTitle}\nDas freigegebene Modell wurde nicht bestätigt. Es wurde keine Anfrage gestartet.`, true);
        }
        const verificationFailure = await Promise.race([verifyModel(selected, { project: true }).then(() => undefined), settled]);
        if (signal?.aborted) return answer('Subagent abgebrochen.', true);
        if (verificationFailure) return answer(`${taskTitle}\n${verificationFailure}`, true);
        const { levels } = await child.request('get_available_thinking_levels');
        const level = subagentThinkingLevel(levels, ctx.thinkingLevel, args.complexity);
        if (level) await child.request('set_thinking_level', { level });
        onUpdate?.(answer(`${taskTitle}\nLäuft …`, false, 'running'));
        if (signal?.aborted) return answer('Subagent abgebrochen.', true);
        const response = await child.request('prompt', { message: prompt });
        if (response?.disposition === 'handled') return answer(`${taskTitle}\nDie Eingabe wurde vom Subagenten nicht ausgeführt.`, true);
        const failure = await settled;
        if (failure) return answer(`${taskTitle}\n${failure}`, true);
        const last = usageMessages.at(-1);
        if (last?.stopReason === 'error' || last?.stopReason === 'aborted') return answer(`${taskTitle}\nDie Modellanfrage ist fehlgeschlagen oder wurde abgebrochen.`, true);
        const { text } = await child.request('get_last_assistant_text');
        const summary = typeof text === 'string' ? text.trim().slice(0, maxAnswer) : '';
        return answer(`${taskTitle}\n\n${summary || 'Keine Textantwort erhalten.'}`, !summary);
      } catch {
        if (signal?.aborted) return answer('Subagent abgebrochen.', true);
        return answer(`${taskTitle}\nSubagent konnte nicht ausgeführt werden. Es wurde kein Ersatzmodell verwendet.`, true);
      } finally {
        signal?.removeEventListener('abort', abort);
        clearTimeout(timeout);
        try {
          await child.stop();
          for (const message of usageMessages) pi.appendUsage({ kind: 'subagent', provider: message.provider, model: message.model, usage: message.usage, note: args.role });
        } finally { running--; }
      }
    },
  });
}
