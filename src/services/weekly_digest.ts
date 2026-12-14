// ============================================================
//  Weekly Executive Digest Service (Cron + Manual Trigger)
// ============================================================
import { writeDbSync } from '../lib/db.js';
import { sendWeeklyDigestEmail } from './email.js';
import { isCardInDoneColumn } from './sprint_lifecycle.js';
import type { Card, DbSchema } from '../types/index.js';

export function buildWeeklyDigestData(db: DbSchema) {
    const now = Date.now();
    const sevenDaysAgo = now - 7 * 24 * 3600 * 1000;
    const threeDaysAheadStr = new Date(now + 3 * 24 * 3600 * 1000).toISOString().slice(0, 10);

    const completedThisWeek: Card[] = [];
    const dueSoonCards: Card[] = [];
    let totalSpentHours = 0;

    for (const c of db.cards || []) {
        const isDone = isCardInDoneColumn(c.col, db.columns);
        if (isDone && ((c.slaCompletedAt && c.slaCompletedAt >= sevenDaysAgo) || (c.updatedAt && c.updatedAt >= sevenDaysAgo))) {
            completedThisWeek.push(c);
        }
        if (!isDone && c.dueDate && c.dueDate <= threeDaysAheadStr) {
            dueSoonCards.push(c);
        }
        for (const wl of c.worklogs || []) {
            if (wl.createdAt >= sevenDaysAgo) {
                totalSpentHours += Number(wl.hours) || 0;
            }
        }
    }

    return {
        completedThisWeek,
        dueSoonCards,
        totalSpentHours: Math.round(totalSpentHours * 100) / 100
    };
}

export async function processWeeklyDigestIfDue(params: {
    db: DbSchema;
    workspaceName: string;
    tenantId: string;
    force?: boolean;
    reqOrCtx?: any;
}): Promise<{ sent: boolean; reason?: string }> {
    const { db, workspaceName, tenantId, force = false, reqOrCtx } = params;
    if (tenantId === 'demo') return { sent: false, reason: 'demo_skipped' };

    const now = Date.now();
    const d = new Date(now);
    const isMondayMorning = d.getUTCDay() === 1 && d.getUTCHours() >= 6 && d.getUTCHours() <= 10;
    const lastSent = db.settings?.lastWeeklyDigestAt || 0;
    const sixDaysMs = 6 * 24 * 3600 * 1000;

    if (!force && (!isMondayMorning || now - lastSent < sixDaysMs)) {
        return { sent: false, reason: 'not_due' };
    }

    const digest = buildWeeklyDigestData(db);
    const res = await sendWeeklyDigestEmail({
        db,
        workspaceName,
        completedThisWeek: digest.completedThisWeek,
        dueSoonCards: digest.dueSoonCards,
        totalSpentHours: digest.totalSpentHours,
        tenantId
    });

    if (res.sent) {
        db.settings = db.settings || {};
        db.settings.lastWeeklyDigestAt = now;
        if (reqOrCtx) writeDbSync(db, reqOrCtx);
    }

    return res;
}
