// ============================================================
//  Sprint Routes
// ============================================================
import { Router } from 'express';
import { readDb, writeDbSync, uid, logActivity } from '../lib/db.js';
import { validate } from '../middleware/validate.js';
import { NotFoundError, AppError } from '../middleware/error.js';
import { createSprintSchema, updateSprintSchema, completeSprintSchema } from '../lib/schemas.js';
import {
    buildSprintReport,
    completeSprintWithLifecycle,
    findSprintIncompleteMetadata,
    processExpiredSprintsForDb
} from '../services/sprint_lifecycle.js';
import { broadcastWorkspaceEvent } from '../agents/broadcaster.js';
import type { Sprint, Card, BoardColumn } from '../types/index.js';

export const sprintRouter = Router();
export { buildSprintReport };

/** GET /api/sprints */
sprintRouter.get('/', (req, res) => {
    const db = readDb(req);
    processExpiredSprintsForDb(db, req);
    res.json(db.sprints);
});

/** GET /api/sprints/settings */
sprintRouter.get('/settings', (req, res) => {
    const db = readDb(req);
    res.json({
        autoRolloverSprints: db.settings?.autoRolloverSprints !== false,
        defaultSprintDays: db.settings?.defaultSprintDays || 14,
        emailNotificationsEnabled: db.settings?.emailNotificationsEnabled !== false
    });
});

/** PUT /api/sprints/settings */
sprintRouter.put('/settings', (req, res) => {
    const db = readDb(req);
    db.settings = db.settings || {};
    if (typeof req.body.autoRolloverSprints === 'boolean') {
        db.settings.autoRolloverSprints = req.body.autoRolloverSprints;
    }
    if (typeof req.body.defaultSprintDays === 'number' && req.body.defaultSprintDays >= 1 && req.body.defaultSprintDays <= 90) {
        db.settings.defaultSprintDays = Math.round(req.body.defaultSprintDays);
    }
    if (typeof req.body.emailNotificationsEnabled === 'boolean') {
        db.settings.emailNotificationsEnabled = req.body.emailNotificationsEnabled;
    }
    writeDbSync(db, req);
    res.json({
        autoRolloverSprints: db.settings.autoRolloverSprints !== false,
        defaultSprintDays: db.settings.defaultSprintDays || 14,
        emailNotificationsEnabled: db.settings.emailNotificationsEnabled !== false
    });
});

/** GET /api/sprints/:id/report */
sprintRouter.get('/:id/report', (req, res) => {
    const db = readDb(req);
    const sprint = db.sprints.find(s => s.id === req.params.id);
    if (!sprint) throw new NotFoundError('Sprint not found');

    if (sprint.report) {
        return res.json(sprint.report);
    }

    const report = buildSprintReport(sprint, db.cards, db.columns);
    return res.json(report);
});

/**
 * Computes Burndown and Burnup time-series data for a sprint
 */
export function buildSprintBurndown(sprint: Sprint, cards: Card[], columns?: BoardColumn[]) {
    function isCardDone(colId: string): boolean {
        if (columns && columns.length > 0) {
            const found = columns.find(c => c.id === colId);
            if (found && typeof found.isDone === 'boolean') return found.isDone;
        }
        return colId === 'done';
    }

    const sprintCards = cards.filter(c => c.sprintId === sprint.id || (sprint.report?.completedCards || []).some((sc: any) => sc.id === c.id));
    const committedSP = sprintCards.reduce((acc, c) => acc + (Number(c.storyPoints) || 0), 0) || (sprint.report?.committedSP || 0);

    const now = Date.now();
    const startMs = sprint.startDate ? new Date(sprint.startDate).getTime() : (sprint.createdAt || (now - 14 * 86400000));
    let endMs = sprint.endDate ? new Date(sprint.endDate).getTime() : (startMs + 14 * 86400000);
    if (endMs <= startMs) endMs = startMs + 14 * 86400000;

    const totalDays = Math.max(1, Math.min(60, Math.round((endMs - startMs) / 86400000)));

    const completedCards = sprintCards.filter(c => isCardDone(c.col) || (sprint.report?.completedCards || []).some((sc: any) => sc.id === c.id));
    const completedSPTotal = completedCards.reduce((acc, c) => acc + (Number(c.storyPoints) || 0), 0) || (sprint.report?.completedSP || 0);

    const days = [];
    for (let i = 0; i <= totalDays; i++) {
        const dayTime = startMs + i * 86400000;
        const dateStr = new Date(dayTime).toISOString().slice(0, 10);
        
        const idealRemainingSP = Math.max(0, Math.round((committedSP - (committedSP * (i / totalDays))) * 10) / 10);

        let completedSPByDay = 0;
        if (dayTime <= now || sprint.report) {
            for (const c of completedCards) {
                const sp = Number(c.storyPoints) || 0;
                const completedAt = c.slaCompletedAt || c.createdAt || startMs;
                if (completedAt <= dayTime + 86400000) {
                    completedSPByDay += sp;
                }
            }
        } else {
            completedSPByDay = completedSPTotal;
        }

        const actualRemainingSP = (dayTime <= now || sprint.report) ? Math.max(0, committedSP - completedSPByDay) : null;

        let dailyEffort = 0;
        for (const c of sprintCards) {
            if (Array.isArray(c.worklogs)) {
                for (const w of c.worklogs) {
                    if (w.date === dateStr) {
                        dailyEffort += Number(w.hours) || 0;
                    }
                }
            }
        }
        dailyEffort = Math.round(dailyEffort * 100) / 100;

        days.push({
            date: dateStr,
            dayIndex: i,
            dayLabel: `Gün ${i}`,
            idealRemainingSP,
            actualRemainingSP,
            totalScopeSP: committedSP,
            completedSP: (dayTime <= now || sprint.report) ? completedSPByDay : null,
            dailyEffort
        });
    }

    const remainingSP = Math.max(0, committedSP - completedSPTotal);
    return {
        sprint: {
            id: sprint.id,
            name: sprint.name,
            startDate: sprint.startDate,
            endDate: sprint.endDate,
            active: sprint.active,
            status: sprint.status,
            totalSP: committedSP,
            completedSP: completedSPTotal,
            remainingSP
        },
        days,
        summary: {
            totalCards: sprintCards.length,
            completedCardsCount: completedCards.length,
            committedSP,
            completedSP: completedSPTotal,
            remainingSP,
            velocityPct: committedSP > 0 ? Math.round((completedSPTotal / committedSP) * 100) : 0,
            status: remainingSP === 0 ? 'completed' : 'in_progress'
        }
    };
}

/** GET /api/sprints/:id/burndown */
sprintRouter.get('/:id/burndown', (req, res) => {
    const db = readDb(req);
    const sprint = db.sprints.find(s => s.id === req.params.id);
    if (!sprint) throw new NotFoundError('Sprint not found');

    const burndown = buildSprintBurndown(sprint, db.cards, db.columns);
    return res.json(burndown);
});

/** POST /api/sprints */
sprintRouter.post('/', validate(createSprintSchema), (req, res) => {
    const db = readDb(req);
    const sprint: Sprint = {
        id: uid(),
        name: req.body.name as string,
        startDate: (req.body.startDate as string | undefined) ?? null,
        endDate: (req.body.endDate as string | undefined) ?? null,
        active: false,
        status: 'planned',
        createdAt: Date.now(),
    };
    db.sprints.push(sprint);

    logActivity({
        userId: req.user?.id || 'admin',
        username: req.user?.username || 'admin',
        name: req.user?.name || 'Yönetici',
        userRole: req.user?.role || 'admin',
        action: 'SPRINT_CREATE',
        entityType: 'sprint',
        entityId: sprint.id,
        details: `"${sprint.name}" adında yeni sprint oluşturuldu.`,
        workspaceId: req.tenantId || 'personal',
        environment: req.environment || 'production',
    }, req);

    writeDbSync(db, req);
    res.status(201).json(sprint);
});

/** PUT /api/sprints/:id  — activating a sprint deactivates all others */
sprintRouter.put('/:id', validate(updateSprintSchema), (req, res) => {
    const db = readDb(req);
    const idx = db.sprints.findIndex(s => s.id === req.params.id);
    if (idx === -1) throw new NotFoundError('Sprint not found');

    if (req.body.active === true) {
        db.sprints.forEach(s => {
            s.active = false;
            if (s.status === 'active') s.status = 'closed';
        });
        req.body.status = 'active';
    }

    const allowed = ['name', 'startDate', 'endDate', 'active', 'status'] as const;
    for (const key of allowed) {
        if (req.body[key] !== undefined) {
            (db.sprints[idx] as unknown as Record<string, unknown>)[key] = req.body[key];
        }
    }

    logActivity({
        userId: req.user?.id || 'admin',
        username: req.user?.username || 'admin',
        name: req.user?.name || 'Yönetici',
        userRole: req.user?.role || 'admin',
        action: 'SPRINT_UPDATE',
        entityType: 'sprint',
        entityId: db.sprints[idx].id,
        details: `"${db.sprints[idx].name}" sprinti güncellendi${req.body.active ? ' ve aktif yapıldı' : ''}.`,
        workspaceId: req.tenantId || 'personal',
        environment: req.environment || 'production',
    }, req);

    writeDbSync(db, req);
    res.json(db.sprints[idx]);
});

/** GET /api/sprints/:id/completion-check */
sprintRouter.get('/:id/completion-check', (req, res) => {
    const db = readDb(req);
    const sprint = db.sprints.find(s => s.id === req.params.id);
    if (!sprint) throw new NotFoundError('Sprint not found');
    const check = findSprintIncompleteMetadata(sprint.id, db.cards, db.columns);
    res.json({ ready: !check.hasIssues, ...check });
});

/** POST /api/sprints/:id/complete  — Jira Complete Sprint workflow + Auto-Start Next */
sprintRouter.post('/:id/complete', validate(completeSprintSchema), (req, res) => {
    const db = readDb(req);
    const sprint = db.sprints.find(s => s.id === req.params.id);
    if (!sprint) throw new NotFoundError('Sprint not found');

    if (req.body.requireCompleteMetadata === true) {
        const check = findSprintIncompleteMetadata(sprint.id, db.cards, db.columns);
        if (check.hasIssues) {
            return res.status(409).json({
                error: `Sprint kapatılmadan önce efor veya ataması eksik ${check.affectedCards.length} bilet tamamlanmalıdır.`,
                code: 'SPRINT_INCOMPLETE_METADATA',
                ...check
            });
        }
    }

    const { incompleteAction, targetSprintId } = req.body;
    if (incompleteAction === 'next_sprint' && targetSprintId) {
        const targetSprint = db.sprints.find(s => s.id === targetSprintId);
        if (!targetSprint) {
            throw new AppError('Hedef sprint bulunamadı', 404);
        }
    }

    const closedBy = req.user ? {
        id: req.user.id,
        name: req.user.name,
        username: req.user.username,
    } : { id: 'admin', name: 'Yönetici', username: 'admin' };

    const result = completeSprintWithLifecycle({
        db,
        sprint,
        incompleteAction,
        targetSprintId,
        autoStartNext: req.body.autoStartNext !== false,
        autoTriggered: false,
        closedBy,
        reqOrCtx: req
    });

    writeDbSync(db, req);
    broadcastWorkspaceEvent('sprint_completed', { sprintId: result.sprint.id, nextSprintId: result.nextSprint?.id }, req.tenantId);
    return res.json({ ok: true, sprint: result.sprint, report: result.report, nextSprint: result.nextSprint });
});

/** DELETE /api/sprints/:id  — also unlinks cards */
sprintRouter.delete('/:id', (req, res) => {
    const db = readDb(req);
    const sprint = db.sprints.find(s => s.id === req.params.id);
    if (!sprint) throw new NotFoundError('Sprint not found');

    db.sprints = db.sprints.filter(s => s.id !== req.params.id);
    db.cards.forEach(c => { if (c.sprintId === req.params.id) c.sprintId = null; });

    logActivity({
        userId: req.user?.id || 'admin',
        username: req.user?.username || 'admin',
        name: req.user?.name || 'Yönetici',
        userRole: req.user?.role || 'admin',
        action: 'SPRINT_DELETE',
        entityType: 'sprint',
        entityId: req.params.id,
        details: `"${sprint.name}" sprinti silindi ve biletleri ayrıldı.`,
        workspaceId: req.tenantId || 'personal',
        environment: req.environment || 'production',
    }, req);

    writeDbSync(db, req);
    res.json({ ok: true });
});
