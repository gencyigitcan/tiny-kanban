// ============================================================
//  Kanban — Server Entry Point
//  Stack: Express 4 · TypeScript · Zod · helmet · morgan
// ============================================================
import express from 'express';
import fs from 'fs';
import path from 'path';
import helmet from 'helmet';
import cors from 'cors';
import morgan from 'morgan';
import rateLimit from 'express-rate-limit';

import {
    initDb,
    readDb,
    dbContext,
    getEnvironment,
    resolveStorageKey,
    loadTenantDbFromD1,
    saveTenantDbToD1,
    getTenantIndex,
    saveTenantIndex,
    ensurePersonalDbIntegrity,
    RequestContext
} from './lib/db.js';
import { createDefaultDemoDb } from './lib/demo_data.js';
import { cardRouter, checkAndNotifyDueSoonCards } from './routes/cards.js';
import { epicRouter } from './routes/epics.js';
import { sprintRouter } from './routes/sprints.js';
import { authRouter } from './routes/auth.js';
import { adminRouter } from './routes/admin.js';
import { labelsRouter } from './routes/labels.js';
import { notificationsRouter } from './routes/notifications.js';
import { columnRouter } from './routes/columns.js';
import { reportsRouter } from './routes/reports.js';
import { customFieldsRouter } from './routes/custom_fields.js';
import { automationsRouter } from './routes/automations.js';
import { templatesRouter } from './routes/templates.js';
import { aiRouter } from './routes/ai.js';
import { portalRouter } from './routes/portal.js';
import { viewsRouter } from './routes/views.js';
import { requireAuth } from './middleware/auth.js';
import { errorHandler } from './middleware/error.js';
import { processExpiredSprintsForDb } from './services/sprint_lifecycle.js';
import { processWeeklyDigestIfDue } from './services/weekly_digest.js';

// ── Init & Environment Check ──────────────────────────────
const isNode = typeof process !== 'undefined' && process.release?.name === 'node' && typeof globalThis.caches === 'undefined';
if (isNode) {
    try {
        const devVarsPath = path.join(process.cwd(), '.dev.vars');
        if (fs.existsSync(devVarsPath)) {
            const lines = fs.readFileSync(devVarsPath, 'utf-8').split(/\r?\n/);
            for (const line of lines) {
                const trimmed = line.trim();
                if (!trimmed || trimmed.startsWith('#')) continue;
                const eqIdx = trimmed.indexOf('=');
                if (eqIdx > 0) {
                    const k = trimmed.slice(0, eqIdx).trim();
                    const v = trimmed.slice(eqIdx + 1).trim();
                    if (k && !process.env[k]) process.env[k] = v;
                }
            }
        }
    } catch {}
    initDb();
}

const app = express();
app.disable('x-powered-by');
const PORT = Number(process.env.PORT) || 3000;

const SECURITY_HEADERS: Record<string, string> = {
    'Strict-Transport-Security': 'max-age=31536000; includeSubDomains; preload',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'Content-Security-Policy': "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' data: blob: https:; connect-src 'self' wss: ws: https://kanban.gencyigitcan.com; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'; upgrade-insecure-requests"
};

function applySecurityHeaders(response: Response): Response {
    if (response.status === 101 || (response as any).webSocket) return response;
    const headers = new Headers(response.headers);
    headers.delete('X-Powered-By');
    headers.delete('Server');
    for (const [key, val] of Object.entries(SECURITY_HEADERS)) {
        headers.set(key, val);
    }
    return new Response(response.body, {
        status: response.status,
        statusText: response.statusText,
        headers
    });
}

function isSensitivePathProbe(pathname: string): boolean {
    const lower = pathname.toLowerCase();
    return (
        lower.startsWith('/.env') ||
        lower.startsWith('/.dev.vars') ||
        lower.startsWith('/.git') ||
        lower === '/.assetsignore' ||
        lower === '/_headers' ||
        lower === '/_redirects' ||
        lower === '/_worker.js' ||
        lower === '/wrangler.toml' ||
        lower === '/package.json' ||
        lower === '/pnpm-lock.yaml' ||
        lower === '/schema.sql' ||
        lower === '/tsconfig.json'
    );
}

// ── Security middleware ────────────────────────────────────
app.use((req, res, next) => {
    if (isSensitivePathProbe(req.path)) {
        res.status(404).send('Not Found');
        return;
    }
    next();
});
app.use(helmet({
    contentSecurityPolicy: false,
    xPoweredBy: false,
}));
app.use((_req, res, next) => {
    for (const [key, val] of Object.entries(SECURITY_HEADERS)) {
        res.setHeader(key, val);
    }
    next();
});

app.use(cors({
    origin: process.env.CORS_ORIGIN ?? ['https://kanban.gencyigitcan.com', 'http://localhost:3000'],
    methods: ['GET', 'POST', 'PUT', 'DELETE'],
}));

// ── Rate limiting (API only - Node.js local mode only) ─────
if (isNode) {
    const apiLimiter = rateLimit({
        windowMs: 60_000,       // 1 minute
        max: 200,          // 200 requests / minute
        standardHeaders: true,
        legacyHeaders: false,
        message: { error: 'Too many requests, please slow down.' },
    });
    app.use('/api/', apiLimiter);
}

// ── Request parsing & logging ─────────────────────────────
app.use('/api/cards/:id/attachments', express.json({ limit: '2mb' }));
app.use(express.json({ limit: '128kb' }));
if (isNode) {
    app.use(morgan(process.env.NODE_ENV === 'production' ? 'combined' : 'dev'));
}

// Environment & Tenant detection middleware for Express
app.use((req, _res, next) => {
    req.environment = getEnvironment(req);
    next();
});

// ── Static files ──────────────────────────────────────────
app.use(express.static(path.join(process.cwd(), 'public')));

// ── API Routes ─────────────────────────────────────────────
app.use('/api/auth', authRouter);
app.use('/api/admin', adminRouter);

app.get('/api/users', requireAuth, (req, res) => {
    const db = readDb(req);
    const publicUsers = db.users.map(u => ({
        id: u.id,
        username: u.username,
        name: u.name,
        avatarColor: u.avatarColor
    }));
    res.json(publicUsers);
});

app.use('/api/labels', requireAuth, labelsRouter);
app.use('/api/notifications', requireAuth, notificationsRouter);

app.use('/api/cards', requireAuth, cardRouter);
app.use('/api/columns', requireAuth, columnRouter);
app.use('/api/custom-fields', requireAuth, customFieldsRouter);
app.use('/api/automations', requireAuth, automationsRouter);
app.use('/api/templates', requireAuth, templatesRouter);
app.use('/api/epics', requireAuth, epicRouter);
app.use('/api/sprints', requireAuth, sprintRouter);
app.use('/api/reports', requireAuth, reportsRouter);
app.use('/api/views', requireAuth, viewsRouter);
app.use('/api/ai', requireAuth, aiRouter);
app.use('/api/portal', portalRouter);

// ── Serve HTML Pages ──────────────────────────────────────
app.get('/', (_req, res) => {
    res.sendFile(path.join(process.cwd(), 'public', 'index.html'));
});
app.get('/portal', (_req, res) => {
    res.sendFile(path.join(process.cwd(), 'public', 'portal.html'));
});
app.get('/demo', (_req, res) => {
    res.redirect('/board?mode=demo');
});
app.get('/demo.html', (_req, res) => {
    res.redirect('/board?mode=demo');
});
app.get('/board', (_req, res) => {
    res.sendFile(path.join(process.cwd(), 'public', 'board.html'));
});
app.get('/login', (_req, res) => {
    res.sendFile(path.join(process.cwd(), 'public', 'board.html'));
});
app.get('/register', (_req, res) => {
    res.sendFile(path.join(process.cwd(), 'public', 'register.html'));
});

// ── 404 catch-all (API) ───────────────────────────────────
app.all('/api/*', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found' });
});

// ── Global error handler (must be last) ───────────────────
app.use(errorHandler);

// ── Cloudflare Workers Export ──────────────────────────────
let server: any = null;

export default {
    async fetch(request: Request, env: any, ctx: any) {
        if (!server) {
            // @ts-ignore
            const { httpServerHandler } = await import('cloudflare:node');
            server = httpServerHandler({
                port: PORT
            });
        }

        const url = new URL(request.url);

        if (isSensitivePathProbe(url.pathname)) {
            return applySecurityHeaders(new Response('Not Found', { status: 404 }));
        }

        // Route Cloudflare Agents SDK requests (/agents/:agent/:name)
        if (url.pathname.startsWith('/agents/')) {
            const { routeAgentRequest } = await import('agents');
            const agentResponse = await routeAgentRequest(request, env, { cors: true });
            if (agentResponse) return agentResponse;
        }

        // Serve static assets directly from Cloudflare Workers Assets / CDN
        if (!url.pathname.startsWith('/api/')) {
            if (url.pathname === '/login') {
                return Response.redirect(new URL('/board', request.url).toString(), 302);
            }
            try {
                const assetRes = await env.ASSETS.fetch(request);
                return applySecurityHeaders(assetRes);
            } catch (err) {
                console.error("ASSETS fetch failed:", err);
                return applySecurityHeaders(new Response("Not Found", { status: 404 }));
            }
        }

        const envName = getEnvironment(request, env);

        // Resolve active tenant from token or header
        const authHeader = request.headers.get('authorization');
        let initialTenantId = 'personal';
        const isDemoReq = request.headers.get('x-workspace') === 'demo' || 
                          request.headers.get('x-tenant-id') === 'demo' || 
                          url.searchParams.get('workspace') === 'demo';

        if (isDemoReq) {
            initialTenantId = 'demo';
        } else if (authHeader && authHeader.startsWith('Bearer ')) {
            const token = authHeader.split(' ')[1];
            if (token.includes(':')) {
                initialTenantId = token.split(':')[0];
            } else if (token.split('.').length === 3) {
                try {
                    const p = JSON.parse(Buffer.from(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
                    if (p && typeof p.tid === 'string' && p.tid) initialTenantId = p.tid;
                } catch {}
            }
        } else if (request.headers.get('x-tenant-id')) {
            initialTenantId = request.headers.get('x-tenant-id')!;
        } else if (request.headers.get('x-workspace')) {
            initialTenantId = request.headers.get('x-workspace')!;
        } else {
            const cookieHdr = request.headers.get('cookie') || '';
            const m = cookieHdr.match(/(?:^|;\s*)kanban_session=([^;]+)/);
            if (m && m[1]) {
                try {
                    const rawJwt = decodeURIComponent(m[1]);
                    if (rawJwt.split('.').length === 3) {
                        const p = JSON.parse(Buffer.from(rawJwt.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
                        if (p && typeof p.tid === 'string' && p.tid) initialTenantId = p.tid;
                    }
                } catch {}
            }
        }

        const tenantsMap = new Map<string, { db: any; dirty: boolean; key: string }>();
        let tenantIndex: any = undefined;

        if (env.DB) {
            try {
                // Ensure json_store table exists
                await env.DB.prepare("CREATE TABLE IF NOT EXISTS json_store (key TEXT PRIMARY KEY, value TEXT)").run();

                // Preload D1 keys: auth/admin/portal need all tenant:* rows; normal board requests only load active tenant + personal
                const indexKey = envName === 'test' ? 'test:tenants_index' : 'tenants_index';
                const dbKey = envName === 'test' ? 'test:db' : 'db';
                const demoKey = envName === 'test' ? 'test:demo' : 'demo';
                const tenantPrefix = envName === 'test' ? 'test:tenant:' : 'tenant:';
                const activeKey = resolveStorageKey(envName, initialTenantId);
                const needsDemo = initialTenantId === 'demo' || url.pathname.startsWith('/api/auth') || url.pathname.startsWith('/api/admin');
                const needsAllTenants = url.pathname.startsWith('/api/auth') || url.pathname.startsWith('/api/admin') || url.pathname.startsWith('/api/portal');

                let rows: any;
                if (needsAllTenants) {
                    rows = await env.DB.prepare(
                        `SELECT key, value FROM json_store WHERE key = ? OR key = ? OR key LIKE ?${needsDemo ? ' OR key = ?' : ''}`
                    ).bind(...(needsDemo ? [indexKey, dbKey, `${tenantPrefix}%`, demoKey] : [indexKey, dbKey, `${tenantPrefix}%`])).all();
                } else {
                    const keysToFetch = Array.from(new Set([indexKey, dbKey, activeKey, ...(needsDemo ? [demoKey] : [])]));
                    const placeholders = keysToFetch.map(() => '?').join(', ');
                    rows = await env.DB.prepare(`SELECT key, value FROM json_store WHERE key IN (${placeholders})`).bind(...keysToFetch).all();
                }
                if (rows && rows.results) {

                    for (const row of rows.results as any[]) {
                        if (!row.key || typeof row.value !== 'string') continue;
                        if (row.key === indexKey) {
                            try { tenantIndex = JSON.parse(row.value); } catch {}
                        } else if (row.key === dbKey) {
                            try {
                                const parsed = JSON.parse(row.value);
                                const changed = (envName === 'production' && (!parsed.cards || parsed.cards.length === 0)) ? ensurePersonalDbIntegrity(parsed) : false;
                                tenantsMap.set('personal', { db: parsed, dirty: changed, key: dbKey });
                            } catch {}
                        } else if (row.key === demoKey) {
                            try {
                                let parsed = JSON.parse(row.value);
                                let changed = false;
                                if (!parsed.users || parsed.users.length < 10 || !parsed.sprints || parsed.sprints.length < 104 || !parsed.cards || parsed.cards.length < 1000) {
                                    parsed = createDefaultDemoDb();
                                    changed = true;
                                }
                                tenantsMap.set('demo', { db: parsed, dirty: changed, key: demoKey });
                            } catch {}
                        } else if (row.key.startsWith(tenantPrefix)) {
                            const tId = row.key.slice(tenantPrefix.length);
                            try {
                                const parsed = JSON.parse(row.value);
                                tenantsMap.set(tId, { db: parsed, dirty: false, key: row.key });
                            } catch {}
                        }
                    }
                }
            } catch (err) {
                console.error("D1 batch preload failed:", err);
            }
        }

        // Ensure activeTenantId is loaded
        if (!tenantsMap.has(initialTenantId)) {
            const tenantDb = await loadTenantDbFromD1(env.DB, initialTenantId, envName);
            tenantsMap.set(initialTenantId, {
                db: tenantDb,
                dirty: false,
                key: resolveStorageKey(envName, initialTenantId)
            });
        }

        // Always ensure 'personal' is loaded (for auth and personal tickets)
        if (!tenantsMap.has('personal')) {
            const personalDb = await loadTenantDbFromD1(env.DB, 'personal', envName);
            tenantsMap.set('personal', {
                db: personalDb,
                dirty: false,
                key: resolveStorageKey(envName, 'personal')
            });
        }

        // Load 'demo' only when needed (demo workspace, auth, or admin)
        const shouldEnsureDemo = initialTenantId === 'demo' || url.pathname.startsWith('/api/auth') || url.pathname.startsWith('/api/admin');
        if (shouldEnsureDemo && !tenantsMap.has('demo')) {
            const demoDb = await loadTenantDbFromD1(env.DB, 'demo', envName);
            tenantsMap.set('demo', {
                db: demoDb,
                dirty: false,
                key: resolveStorageKey(envName, 'demo')
            });
        }

        // Ensure tenant index is loaded
        if (!tenantIndex) {
            tenantIndex = await getTenantIndex(envName, env.DB);
        }

        const contextStore: RequestContext = {
            envName,
            d1Binding: env.DB,
            envBindings: env,
            executionCtx: ctx,
            activeTenantId: initialTenantId,
            tenants: tenantsMap,
            index: tenantIndex,
            indexDirty: false
        };

        return dbContext.run(contextStore, async () => {
            const response = await server.fetch(request, env, ctx);
            const store = dbContext.getStore();
            if (store && store.d1Binding) {
                for (const item of store.tenants.values()) {
                    if (item.dirty) {
                        await saveTenantDbToD1(store.d1Binding, item.key, item.db);
                    }
                }
                if (store.index && store.indexDirty) {
                    await saveTenantIndex(store.index, store.envName, store.d1Binding);
                }
            }
            return applySecurityHeaders(response);
        });
    },

    async scheduled(_controller: any, env: any, ctx: any) {
        const envName = getEnvironment(undefined, env);
        if (!env?.DB) return;

        const index = await getTenantIndex(envName, env.DB);
        const tenantIds = ['personal', ...(index.workspaces || []).map((w: any) => w.id).filter((id: string) => id !== 'personal' && id !== 'demo')];

        for (const tId of tenantIds) {
            try {
                const db = await loadTenantDbFromD1(env.DB, tId, envName);
                const key = resolveStorageKey(envName, tId);
                const tenantsMap = new Map([[tId, { db, dirty: false, key }]]);
                const contextStore: RequestContext = {
                    envName,
                    d1Binding: env.DB,
                    envBindings: env,
                    executionCtx: ctx,
                    activeTenantId: tId,
                    tenants: tenantsMap,
                    index
                };

                await dbContext.run(contextStore, async () => {
                    const rollover = processExpiredSprintsForDb(db, { tenantId: tId, environment: envName });
                    await checkAndNotifyDueSoonCards(db, { tenantId: tId, environment: envName });
                    const wsMeta = (index.workspaces || []).find((w: any) => w.id === tId);
                    await processWeeklyDigestIfDue({
                        db,
                        workspaceName: wsMeta?.name || (tId === 'personal' ? 'Kişisel Alan' : tId),
                        tenantId: tId,
                        reqOrCtx: { tenantId: tId, environment: envName }
                    });
                    if (rollover.rolledOverCount > 0 || tenantsMap.get(tId)?.dirty) {
                        await saveTenantDbToD1(env.DB, key, db);
                    }
                });
            } catch (err) {
                console.warn(JSON.stringify({ event: 'cron_tenant_error', tenantId: tId, message: (err as Error)?.message }));
            }
        }
    }
};

// ── Server Start ───────────────────────────────────────────
const isRunningTests = process.env.NODE_ENV === 'test' || process.argv.some(arg => arg.includes('test'));
if (!isRunningTests) {
    app.listen(PORT, () => {
        console.log(`\n  🟣 Kanban v1.3.0\n`);
        console.log(`     My Board  → http://localhost:${PORT}/board.html`);
        console.log(`     Demo      → http://localhost:${PORT}/demo.html`);
        console.log(`     API       → http://localhost:${PORT}/api/cards\n`);
    });

    if (isNode) {
        // Schedule periodic 24-hour deadline inspections every 10 minutes
        setInterval(async () => {
            try {
                const env = 'production';
                const index = await getTenantIndex(env);
                const tenants = ['personal', ...index.workspaces.map(w => w.id).filter(id => id !== 'personal')];
                for (const tId of tenants) {
                    try {
                        const wsDb = readDb({ tenantId: tId, environment: env });
                        await checkAndNotifyDueSoonCards(wsDb, { tenantId: tId, environment: env });
                    } catch {}
                }
            } catch {}
        }, 10 * 60 * 1000).unref();
    }
}

export { app };
