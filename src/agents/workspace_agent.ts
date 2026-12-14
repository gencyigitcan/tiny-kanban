// ============================================================
//  WorkspaceAgent — Cloudflare Agents SDK + Durable Object
//  Manages real-time WebSocket sync, autonomous sprint rollover,
//  and AI Copilot RPC per workspace tenant.
// ============================================================
import { Agent, callable, getAgentByName } from 'agents';
import type { Connection } from 'agents';
import {
    dbContext,
    loadTenantDbFromD1,
    resolveStorageKey,
    saveTenantDbToD1,
    type Environment,
    type RequestContext
} from '../lib/db.js';
import { processExpiredSprintsForDb } from '../services/sprint_lifecycle.js';
import { estimateCardAndSubtasks } from '../services/ai_copilot.js';

export interface WorkspaceAgentEnv {
    DB?: any;
    AI?: any;
    RESEND_API_KEY?: string;
    RESEND_FROM_EMAIL?: string;
    APP_URL?: string;
    APP_ENV?: string;
    WorkspaceAgent?: any;
}

export interface WorkspaceAgentState {
    tenantId: string;
    lastSyncAt: number;
    activeConnections: number;
    lastEvent: string | null;
    lastSprintCheckAt: number;
    lastRolloverSummary: string | null;
}

export class WorkspaceAgent extends Agent<WorkspaceAgentEnv, WorkspaceAgentState> {
    protected declare env: WorkspaceAgentEnv;
    initialState: WorkspaceAgentState = {
        tenantId: 'personal',
        lastSyncAt: 0,
        activeConnections: 0,
        lastEvent: null,
        lastSprintCheckAt: 0,
        lastRolloverSummary: null
    };

    async onStart(): Promise<void> {
        // Infer tenantId from Durable Object instance name if available
        const agentName = this.name || 'personal';
        if (this.state.tenantId !== agentName) {
            this.setState({ ...this.state, tenantId: agentName });
        }

        // Ensure autonomous 15-minute sprint & maintenance schedule is active
        const existingSchedules = this.getSchedules();
        const hasMaintenance = existingSchedules.some(s => s.callback === 'runAutonomousMaintenance');
        if (!hasMaintenance) {
            await this.scheduleEvery(900, 'runAutonomousMaintenance');
        }
    }

    onConnect(connection: Connection): void {
        const count = Array.from(this.getConnections()).length;
        this.setState({
            ...this.state,
            activeConnections: count,
            lastSyncAt: Date.now()
        });
        connection.send(JSON.stringify({
            type: 'agent_connected',
            tenantId: this.state.tenantId,
            activeConnections: count,
            ts: Date.now()
        }));
    }

    onClose(): void {
        const count = Array.from(this.getConnections()).length;
        this.setState({
            ...this.state,
            activeConnections: count
        });
    }

    onMessage(connection: Connection, message: string | ArrayBuffer): void {
        if (typeof message !== 'string') return;
        try {
            const parsed = JSON.parse(message);
            if (parsed.type === 'ping') {
                connection.send(JSON.stringify({ type: 'pong', ts: Date.now() }));
            }
        } catch {
            // Ignore non-JSON frames
        }
    }

    async onRequest(request: Request): Promise<Response> {
        const url = new URL(request.url);
        if (request.method === 'POST' && url.pathname.endsWith('/notify-event')) {
            const body = await request.json().catch(() => ({})) as { event?: string; payload?: unknown };
            const eventName = body.event || 'board_updated';
            const now = Date.now();
            this.setState({
                ...this.state,
                lastSyncAt: now,
                lastEvent: eventName
            });
            this.broadcast(JSON.stringify({
                type: 'board_updated',
                event: eventName,
                payload: body.payload ?? null,
                ts: now
            }));
            return Response.json({ ok: true, connections: Array.from(this.getConnections()).length });
        }
        return Response.json({ ok: true, state: this.state });
    }

    @callable()
    getAgentStatus(): WorkspaceAgentState {
        return {
            ...this.state,
            activeConnections: Array.from(this.getConnections()).length
        };
    }

    @callable()
    async estimateTicket(payload: { title: string; desc?: string; issueType?: string; priority?: string }) {
        return await estimateCardAndSubtasks(payload, this.env?.AI);
    }

    @callable()
    async triggerSprintRolloverCheck() {
        return await this.runAutonomousMaintenance();
    }

    async runAutonomousMaintenance(): Promise<{ rolledOverCount: number; closedSprintNames: string[]; startedSprintNames: string[] }> {
        const tenantId = this.state.tenantId || this.name || 'personal';
        const envName: Environment = (this.env?.APP_ENV === 'preview' || this.env?.APP_ENV === 'test') ? 'test' : 'production';
        const now = Date.now();

        if (!this.env?.DB || tenantId === 'demo') {
            this.setState({ ...this.state, lastSprintCheckAt: now });
            return { rolledOverCount: 0, closedSprintNames: [], startedSprintNames: [] };
        }

        const storageKey = resolveStorageKey(envName, tenantId);
        const db = await loadTenantDbFromD1(this.env.DB, tenantId, envName);
        const tenantsMap = new Map([[tenantId, { db, dirty: false, key: storageKey }]]);
        const contextStore: RequestContext = {
            envName,
            d1Binding: this.env.DB,
            envBindings: this.env as Record<string, any>,
            activeTenantId: tenantId,
            tenants: tenantsMap
        };

        const result = dbContext.run(contextStore, () => {
            return processExpiredSprintsForDb(db, { tenantId, environment: envName });
        });

        if (result.rolledOverCount > 0) {
            await saveTenantDbToD1(this.env.DB, storageKey, db);
            const summary = `Kapatılan: ${result.closedSprintNames.join(', ')} → Başlatılan: ${result.startedSprintNames.join(', ')}`;
            this.setState({
                ...this.state,
                lastSprintCheckAt: now,
                lastSyncAt: now,
                lastEvent: 'sprint_auto_rollover',
                lastRolloverSummary: summary
            });
            this.broadcast(JSON.stringify({
                type: 'board_updated',
                event: 'sprint_auto_rollover',
                payload: result,
                ts: now
            }));
        } else {
            this.setState({ ...this.state, lastSprintCheckAt: now });
        }

        return result;
    }
}

/**
 * Helper to notify the workspace's Durable Object Agent from any Express route
 * so connected WebSocket clients receive instant real-time updates.
 */
export function broadcastWorkspaceEvent(event: string, payload?: unknown, tenantOverride?: string): void {
    const store = dbContext.getStore();
    const binding = store?.envBindings?.WorkspaceAgent;
    if (!binding) return;

    const tenantId = tenantOverride || store?.activeTenantId || 'personal';
    const task = (async () => {
        try {
            const agent = await getAgentByName(binding, tenantId);
            await agent.fetch('https://workspace-agent/notify-event', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ event, payload })
            });
        } catch {
            // Non-fatal in local/test or if DO unavailable
        }
    })();

    if (store?.executionCtx && typeof store.executionCtx.waitUntil === 'function') {
        store.executionCtx.waitUntil(task);
    }
}
