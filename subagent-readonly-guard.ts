import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';

const ANTIGRAVITY_RUNTIME_KEY = Symbol.for('pi-antigravity-acp:runtime');
const PERMISSION_TOOL_NAME = 'antigravity_acp_permission';
const READ_ONLY_PI_TOOLS = new Set(['read', 'grep', 'find', 'ls', PERMISSION_TOOL_NAME]);

type SharedAntigravityRuntime = {
  runtime?: {
    getPermissionMode?: () => string;
    setPermissionMode?: (mode: string) => Promise<void>;
  };
};

const isAntigravityProvider = (provider?: string) =>
  ['antigravity-acp', 'antigravity-acp-cli'].includes((provider || '').toLowerCase());

function failClosed(reason: string): never {
  process.stderr.write(`${reason}\n`);
  process.exit(78);
}

export async function enforceAntigravityReadOnly(
  pi: ExtensionAPI,
  provider?: string,
  onFailClosed: (reason: string) => void = failClosed,
): Promise<boolean> {
  const shared = (globalThis as Record<symbol, SharedAntigravityRuntime | undefined>)[ANTIGRAVITY_RUNTIME_KEY];
  const runtime = shared?.runtime;
  if (runtime?.setPermissionMode && runtime?.getPermissionMode) {
    try {
      if (runtime.getPermissionMode() !== 'default') {
        await runtime.setPermissionMode('default');
      }
      if (runtime.getPermissionMode() !== 'default') {
        if (isAntigravityProvider(provider)) {
          onFailClosed('Antigravity ACP Read-Only-Modus konnte nicht bestätigt werden.');
        }
        return false;
      }
    } catch (error) {
      if (isAntigravityProvider(provider)) {
        const message = error instanceof Error ? error.message : String(error);
        onFailClosed(`Antigravity ACP Read-Only-Modus fehlgeschlagen: ${message}`);
      }
      return false;
    }
    if (isAntigravityProvider(provider)) {
      const active = pi.getActiveTools();
      const hasPermissionTool = pi.getAllTools().some(tool => tool.name === PERMISSION_TOOL_NAME);
      if (hasPermissionTool && !active.includes(PERMISSION_TOOL_NAME)) {
        pi.setActiveTools([...active, PERMISSION_TOOL_NAME]);
      }
    }
    return true;
  }
  if (isAntigravityProvider(provider)) {
    onFailClosed('Antigravity ACP Read-Only-Schutz ist nicht verfügbar; schreibgeschützter Subagent abgebrochen.');
  }
  return false;
}

export default function registerSubagentReadOnlyGuard(pi: ExtensionAPI) {
  pi.on('session_start', async (_event, ctx) => {
    await enforceAntigravityReadOnly(pi, ctx.model?.provider);
  });
  pi.on('model_select', async (event) => {
    await enforceAntigravityReadOnly(pi, event.model?.provider);
  });
  pi.on('before_agent_start', async (_event, ctx) => {
    await enforceAntigravityReadOnly(pi, ctx.model?.provider);
  });
  pi.on('tool_call', (event) => {
    if (!READ_ONLY_PI_TOOLS.has(event.toolName)) {
      return { block: true, reason: 'Schreibgeschützter Subagent: nur Lese-Werkzeuge sind erlaubt.' };
    }
    return undefined;
  });
}
