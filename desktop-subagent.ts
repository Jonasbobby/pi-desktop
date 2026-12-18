import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import type { AssistantMessage } from '@earendil-works/pi-ai';
import { StringEnum, Type } from '@earendil-works/pi-ai';
import { subagentModels, verifyModel } from './main/ollama.cjs';
import { Rpc } from './rpc.cjs';
import { modelKey, parsePolicy, routeSubagentCandidates, subagentThinkingLevel, taskLevels } from './subagent-routing.cjs';

const readOnlyGuardExtension = path.join(path.dirname(fileURLToPath(import.meta.url)), 'subagent-readonly-guard.ts');

const roles = {
  scout: 'Explore the project. Return relevant paths and facts. Do not edit files.',
  planner: 'Develop a concrete implementation plan. Do not edit files.',
  reviewer: 'Review relevant code and report actionable findings. Do not edit files.',
  worker: 'Implement only the delegated task. Avoid changing unrelated files and report what changed.',
} as const;
const maxAgents = 4;
const readOnlyTools = 'read,grep,find,ls';
const readOnlyToolNames = new Set(readOnlyTools.split(','));
const writeTools = `${readOnlyTools},edit,write`;
const maxAnswer = 12000;
const subagentTimeoutMs = 180000;
const unavailableCooldownMs = 5 * 60_000;
const maxFallbackAttempts = 5;

type CandidateModel = { provider: string; id: string; name?: string };
type AttemptState = {
  settled: Promise<string | undefined>;
  complete: (error?: string) => void;
  mutatedWorkspace: boolean;
  usageMessages: AssistantMessage[];
  taskTitle: string;
};

const modelLabel = (model: CandidateModel) => model.name || `${model.provider}/${model.id}`;
const unavailableUntil = new Map<string, number>();
const activeUnavailableKeys = (now = Date.now()) => {
  const keys = new Set<string>();
  for (const [key, expiresAt] of unavailableUntil) {
    if (expiresAt > now) keys.add(key);
    else unavailableUntil.delete(key);
  }
  return keys;
};
const markUnavailable = (model: CandidateModel) => {
  unavailableUntil.set(modelKey(model), Date.now() + unavailableCooldownMs);
};
const clearUnavailable = (model: CandidateModel) => {
  unavailableUntil.delete(modelKey(model));
};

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
      let selectedModel: CandidateModel | undefined;
      let selectionReason: string | undefined, tierMatch: string | undefined;
      let attempts = 0;
      const skippedLabels: string[] = [];
      const failedLabels: string[] = [];
      const allUsageMessages: AssistantMessage[] = [];
      const startedAt = Date.now();
      const reportedTokens = (messages: AssistantMessage[]) => messages.reduce((total, message) => {
        const usage = message.usage;
        return total + [usage?.input, usage?.output, usage?.cacheRead, usage?.cacheWrite]
          .reduce((sum, value) => sum + (Number.isFinite(value) ? value! : 0), 0);
      }, 0);
      const fallbackFrom = () => [...new Set([...skippedLabels, ...failedLabels])];
      const answer = (text: string, failed = false, phase = signal?.aborted ? 'aborted' : failed ? 'failed' : 'done', tool?: string) => {
        const fallbacks = fallbackFrom();
        return {
          content: [{ type: 'text' as const, text }],
          details: { role: args.role, provider: selectedModel?.provider, model: selectedModel?.id, modelName: selectedModel?.name,
            selectionReason, taskComplexity: args.complexity, tierMatch,
            ...(fallbacks.length ? { fallbackFrom: fallbacks } : {}),
            ...(attempts ? { attempts } : {}),
            durationMs: Date.now() - startedAt, tokens: reportedTokens(allUsageMessages), phase, tool, failed },
        };
      };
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
      const task = { complexity: args.complexity, prompt, systemPrompt: ctx.getSystemPrompt(), readOnly: args.role !== 'worker' };
      const cooldownKeys = activeUnavailableKeys();
      const allCandidates = routeSubagentCandidates(models, ctx.model, policy, task, { unavailableKeys: cooldownKeys });
      if (!allCandidates.length) return answer('Kein verfügbares, freigegebenes Subagent-Modell passt zu Einsatzstufe, Texteingabe und Kontextgröße. Prüfe Einstellungen → Subagenten. Es wurde keine Anfrage gestartet.', true);
      if (cooldownKeys.size) {
        const preferred = routeSubagentCandidates(models, ctx.model, policy, task);
        const firstKey = modelKey(allCandidates[0].model);
        const skippedIndex = preferred.findIndex((item: { model: CandidateModel }) => modelKey(item.model) === firstKey);
        if (skippedIndex > 0) {
          for (const item of preferred.slice(0, skippedIndex)) {
            if (cooldownKeys.has(modelKey(item.model))) skippedLabels.push(modelLabel(item.model));
          }
        }
      }
      const candidates = allCandidates.slice(0, maxFallbackAttempts);
      const cli = process.argv[1];
      if (!cli) return answer('Pi konnte den Subagent-Prozess nicht starten.', true);

      let child: Rpc | undefined;
      let childAlive = false;
      let needsReset = false;
      let timedOut = false;
      let currentAttempt: AttemptState | undefined;
      const readOnly = args.role !== 'worker';
      const childArgs = [
        cli, '--mode', 'rpc', '--no-session', '--no-approve', '--no-mcp', '--tools', readOnly ? readOnlyTools : writeTools,
        ...(readOnly ? ['-e', readOnlyGuardExtension] : []),
      ];
      const childOptions = {
        cwd: ctx.cwd,
        env: { ...process.env, PI_DESKTOP_SUBAGENT_POLICY_FILE: '', PI_DESKTOP_AGENT_TEMPLATES_FILE: '' },
      };
      const spawnChild = () => {
        const spawned = new Rpc(process.execPath, childArgs, childOptions, event => {
          if (child !== spawned) return;
          if (readOnly && event.type === 'extension_ui_request' && ['select', 'confirm', 'input', 'editor'].includes(event.method)) {
            spawned.write({ type: 'extension_ui_response', id: event.id, cancelled: true });
            return;
          }
          if (event.type === 'message_end' && event.message?.role === 'assistant') {
            allUsageMessages.push(event.message);
            currentAttempt?.usageMessages.push(event.message);
          }
          if (event.type === 'tool_execution_start') {
            if (args.role === 'worker' && !readOnlyToolNames.has(event.toolName) && currentAttempt) currentAttempt.mutatedWorkspace = true;
            if (currentAttempt && event.toolName !== 'antigravity_acp_permission') {
              onUpdate?.(answer(`${currentAttempt.taskTitle}\nTool: ${event.toolName}`, false, 'running', event.toolName));
            }
          }
          if (event.type === 'agent_settled') currentAttempt?.complete();
        }, () => {
          if (child !== spawned) return;
          childAlive = false;
          currentAttempt?.complete('Subagent-Prozess wurde beendet.');
        });
        child = spawned;
        childAlive = true;
        needsReset = false;
        return spawned;
      };
      const ensureChild = async () => {
        if (child && childAlive && !child.ended) {
          if (!needsReset) return child;
          try {
            await child.request('new_session', {}, 10000);
            needsReset = false;
            return child;
          } catch {
            // Fall through to respawn a clean child process.
          }
        }
        const stale = child;
        child = undefined;
        childAlive = false;
        needsReset = false;
        if (stale) await stale.stop().catch(() => {});
        return spawnChild();
      };

      running++;
      const abort = () => { currentAttempt?.complete('Subagent abgebrochen.'); void child?.stop(); };
      const timeout = setTimeout(() => { timedOut = true; currentAttempt?.complete('Subagent hat das Zeitlimit erreicht.'); void child?.stop(); }, subagentTimeoutMs);
      signal?.addEventListener('abort', abort, { once: true });
      const triedModels: string[] = [];
      let lastFailure = 'Subagent konnte nicht ausgeführt werden.';
      let lastTaskTitle = '';

      try {
        for (let index = 0; index < candidates.length; index++) {
          const decision = candidates[index];
          if (signal?.aborted) return answer('Subagent abgebrochen.', true);
          if (timedOut) return answer(`${lastTaskTitle || args.role}\nSubagent hat das Zeitlimit erreicht.`, true);
          const { model, reason } = decision;
          selectedModel = model;
          selectionReason = reason;
          tierMatch = decision.tierMatch;
          attempts++;
          const chosen = `${model.provider}/${model.id}`;
          const taskTitle = `${args.role} → ${chosen}`;
          lastTaskTitle = taskTitle;
          triedModels.push(chosen);

          let complete!: (error?: string) => void;
          const settled = new Promise<string | undefined>(resolve => { complete = resolve; });
          const attempt: AttemptState = { settled, complete, mutatedWorkspace: false, usageMessages: [], taskTitle };

          const failCandidate = async (message: string) => {
            lastFailure = message;
            markUnavailable(model);
            if (index < candidates.length - 1) failedLabels.push(modelLabel(model));
            currentAttempt = undefined;
            if (!childAlive || child?.ended) {
              const dead = child;
              child = undefined;
              childAlive = false;
              needsReset = false;
              if (dead) await dead.stop().catch(() => {});
            }
          };

          try {
            onUpdate?.(answer(
              failedLabels.length ? `${taskTitle}\nWechselt auf Ersatzmodell …` : `${taskTitle}\nStartet …`,
              false, 'starting',
            ));
            const activeChild = await ensureChild();
            if (signal?.aborted) return answer('Subagent abgebrochen.', true);
            currentAttempt = attempt;
            // Use the exact provider + id and fail rather than let the child pick a fallback silently.
            const selected = await activeChild.request('set_model', { provider: model.provider, modelId: model.id });
            if (signal?.aborted) return answer('Subagent abgebrochen.', true);
            if (selected?.provider !== model.provider || selected?.id !== model.id || selected?.api === 'pi-virtual') {
              await failCandidate('Das freigegebene Modell wurde nicht bestätigt.');
              continue;
            }
            const verificationFailure = await Promise.race([
              verifyModel(selected, { project: true }).then(() => undefined, error => error instanceof Error ? error.message : 'Modellprüfung fehlgeschlagen.'),
              attempt.settled,
            ]);
            if (signal?.aborted) return answer('Subagent abgebrochen.', true);
            if (timedOut) return answer(`${taskTitle}\nSubagent hat das Zeitlimit erreicht.`, true);
            if (verificationFailure) {
              await failCandidate(verificationFailure);
              continue;
            }
            const { levels } = await activeChild.request('get_available_thinking_levels');
            const level = subagentThinkingLevel(levels, ctx.thinkingLevel, args.complexity);
            if (level) await activeChild.request('set_thinking_level', { level });
            onUpdate?.(answer(`${taskTitle}\nLäuft …`, false, 'running'));
            if (signal?.aborted) return answer('Subagent abgebrochen.', true);
            needsReset = true;
            const response = await activeChild.request('prompt', { message: prompt });
            if (response?.disposition === 'handled') {
              await failCandidate('Die Eingabe wurde vom Subagenten nicht ausgeführt.');
              continue;
            }
            const failure = await attempt.settled;
            if (signal?.aborted) return answer('Subagent abgebrochen.', true);
            if (timedOut) return answer(`${taskTitle}\nSubagent hat das Zeitlimit erreicht.`, true);
            if (failure) {
              if (attempt.mutatedWorkspace) {
                return answer(`${taskTitle}\n${failure} Kein automatischer Modellwechsel nach bereits ausgeführten Dateiänderungen.`, true);
              }
              await failCandidate(failure);
              continue;
            }
            const last = attempt.usageMessages.at(-1);
            if (last?.stopReason === 'error' || last?.stopReason === 'aborted') {
              if (signal?.aborted) return answer('Subagent abgebrochen.', true);
              const rawError = typeof (last as { errorMessage?: unknown }).errorMessage === 'string'
                ? (last as { errorMessage: string }).errorMessage.trim() : '';
              const failReason = rawError ? rawError.slice(0, 240) : 'Die Modellanfrage ist fehlgeschlagen oder wurde abgebrochen.';
              if (attempt.mutatedWorkspace) {
                return answer(`${taskTitle}\n${failReason} Kein automatischer Modellwechsel nach bereits ausgeführten Dateiänderungen.`, true);
              }
              await failCandidate(failReason);
              continue;
            }
            const { text } = await activeChild.request('get_last_assistant_text');
            const summary = typeof text === 'string' ? text.trim().slice(0, maxAnswer) : '';
            currentAttempt = undefined;
            clearUnavailable(model);
            return answer(`${taskTitle}\n\n${summary || 'Keine Textantwort erhalten.'}`, !summary);
          } catch (error) {
            if (signal?.aborted) return answer('Subagent abgebrochen.', true);
            if (timedOut) return answer(`${taskTitle}\nSubagent hat das Zeitlimit erreicht.`, true);
            const message = error instanceof Error && error.message.trim()
              ? error.message.trim().slice(0, 240)
              : 'Subagent konnte nicht ausgeführt werden.';
            if (attempt.mutatedWorkspace) {
              return answer(`${taskTitle}\n${message} Kein automatischer Modellwechsel nach bereits ausgeführten Dateiänderungen.`, true);
            }
            await failCandidate(message);
          }
        }
        if (triedModels.length > 1) {
          return answer(`${lastTaskTitle}\nKein freigegebenes Subagent-Modell war verfügbar (versucht: ${triedModels.join(', ')}). Letzter Fehler: ${lastFailure}`, true);
        }
        return answer(`${lastTaskTitle}\n${lastFailure}`, true);
      } finally {
        currentAttempt = undefined;
        signal?.removeEventListener('abort', abort);
        clearTimeout(timeout);
        try {
          if (child) await child.stop().catch(() => {});
          for (const message of allUsageMessages) pi.appendUsage({ kind: 'subagent', provider: message.provider, model: message.model, usage: message.usage, note: args.role });
        } finally { running--; }
      }
    },
  });
}
