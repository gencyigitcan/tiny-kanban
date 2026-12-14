// ============================================================
//  Safe Workspace Event Broadcaster (Node.js & Workers safe)
// ============================================================
import { dbContext, isNodeRuntime } from '../lib/db.js';

export function broadcastWorkspaceEvent(event: string, payload?: unknown, tenantOverride?: string): void {
    if (isNodeRuntime()) return;

    const store = dbContext.getStore();
    const binding = store?.envBindings?.WorkspaceAgent;
    if (!binding) return;

    const tenantId = tenantOverride || store?.activeTenantId || 'personal';
    const task = (async () => {
        try {
            const { getAgentByName } = await import('agents');
            const agent = await getAgentByName(binding, tenantId);
            await agent.fetch('https://workspace-agent/notify-event', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ event, payload })
            });
        } catch {
            // Non-fatal if DO unavailable
        }
    })();

    if (store?.executionCtx && typeof store.executionCtx.waitUntil === 'function') {
        store.executionCtx.waitUntil(task);
    }
}
