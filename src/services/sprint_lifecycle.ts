// ============================================================
//  Sprint Lifecycle & Automatic Rollover Service
// ============================================================
import { uid, logActivity, writeDbSync, getEnvironment } from '../lib/db.js';
import { dispatchBackgroundEmail, sendSprintRolloverEmail } from './email.js';
import type {
    BoardColumn,
    Card,
    DbSchema,
    Sprint,
    SprintCardSummary,
    SprintCloseReport,
    SprintMemberMetric
} from '../types/index.js';

export function isCardInDoneColumn(colId: string, columns?: BoardColumn[]): boolean {
    if (columns && columns.length > 0) {
        const found = columns.find(c => c.id === colId);
        if (found && typeof found.isDone === 'boolean') return found.isDone;
    }
    return colId === 'done';
}

export interface SprintMissingMetadataItem {
    id: string;
    key: string;
    title: string;
    missingAssignee: boolean;
    missingEffort: boolean;
}

export function findSprintIncompleteMetadata(sprintId: string, cards: Card[], columns?: BoardColumn[]): {
    missingEffortCards: SprintMissingMetadataItem[];
    unassignedCards: SprintMissingMetadataItem[];
    affectedCards: SprintMissingMetadataItem[];
    hasIssues: boolean;
} {
    // Only completed (Done), non-cancelled cards require assignee and spent effort before closing a sprint.
    // Incomplete or cancelled cards do not block sprint close.
    const sprintCards = (cards || []).filter(c => c.sprintId === sprintId && !c.cancelled && isCardInDoneColumn(c.col, columns));
    const missingEffortCards: SprintMissingMetadataItem[] = [];
    const unassignedCards: SprintMissingMetadataItem[] = [];
    const affectedCards: SprintMissingMetadataItem[] = [];

    for (const c of sprintCards) {
        const missingAssignee = !c.assignee || !c.assignee.trim();
        const hasWorklogs = Array.isArray(c.worklogs) && c.worklogs.length > 0;
        const missingEffort = (c.spentEffort === null || c.spentEffort === undefined || Number(c.spentEffort) <= 0) && !hasWorklogs;
        if (missingAssignee || missingEffort) {
            const item: SprintMissingMetadataItem = {
                id: c.id,
                key: c.key || c.id,
                title: c.title,
                missingAssignee,
                missingEffort
            };
            affectedCards.push(item);
            if (missingAssignee) unassignedCards.push(item);
            if (missingEffort) missingEffortCards.push(item);
        }
    }

    return {
        missingEffortCards,
        unassignedCards,
        affectedCards,
        hasIssues: affectedCards.length > 0
    };
}

export function buildSprintReport(
    sprint: Sprint,
    cards: Card[],
    columns?: BoardColumn[],
    options?: {
        incompleteAction?: 'backlog' | 'next_sprint';
        targetSprintId?: string | null;
        targetSprintName?: string | null;
        closedBy?: { id: string; name: string; username: string };
    }
): SprintCloseReport {
    const sprintCards = cards.filter(c => c.sprintId === sprint.id);
    const completedCards = sprintCards.filter(c => isCardInDoneColumn(c.col, columns));
    const incompleteCards = sprintCards.filter(c => !isCardInDoneColumn(c.col, columns));

    const committedSP = sprintCards.reduce((sum, c) => sum + (Number(c.storyPoints) || 0), 0);
    const completedSP = completedCards.reduce((sum, c) => sum + (Number(c.storyPoints) || 0), 0);
    const velocityPct = committedSP > 0 ? Math.round((completedSP / committedSP) * 100) : (completedCards.length ? 100 : 0);

    const totalEstimatedEffort = sprintCards.reduce((sum, c) => sum + (Number(c.estimatedEffort) || 0), 0);
    const totalSpentEffort = sprintCards.reduce((sum, c) => sum + (Number(c.spentEffort) || 0), 0);
    const effortVariance = totalSpentEffort - totalEstimatedEffort;

    const memberMap = new Map<string, { assigned: Card[]; completed: Card[] }>();
    sprintCards.forEach(c => {
        const key = (c.assignee || 'Atanmamış').trim();
        if (!memberMap.has(key)) memberMap.set(key, { assigned: [], completed: [] });
        const m = memberMap.get(key)!;
        m.assigned.push(c);
        if (isCardInDoneColumn(c.col, columns)) m.completed.push(c);
    });

    const memberMetrics: SprintMemberMetric[] = Array.from(memberMap.entries()).map(([name, data]) => {
        const cSP = data.completed.reduce((sum, c) => sum + (Number(c.storyPoints) || 0), 0);
        const est = data.assigned.reduce((sum, c) => sum + (Number(c.estimatedEffort) || 0), 0);
        const spent = data.assigned.reduce((sum, c) => sum + (Number(c.spentEffort) || 0), 0);
        return {
            name,
            assignedCardsCount: data.assigned.length,
            completedCardsCount: data.completed.length,
            completedSP: cSP,
            estimatedEffort: est,
            spentEffort: spent,
            effortVariance: spent - est,
            completedCardKeys: data.completed.map(c => c.key).filter(Boolean),
        };
    }).sort((a, b) => b.completedSP - a.completedSP || b.completedCardsCount - a.completedCardsCount);

    const mapSummary = (c: Card): SprintCardSummary => {
        const colDef = columns?.find(col => col.id === c.col);
        return {
            id: c.id,
            key: c.key || '',
            title: c.title,
            col: c.col,
            colName: colDef?.name || c.col,
            assignee: c.assignee || null,
            storyPoints: c.storyPoints ?? null,
            estimatedEffort: c.estimatedEffort ?? null,
            spentEffort: c.spentEffort ?? null,
            isDone: isCardInDoneColumn(c.col, columns),
        };
    };

    return {
        sprintId: sprint.id,
        sprintName: sprint.name,
        startDate: sprint.startDate,
        endDate: sprint.endDate,
        closedAt: sprint.closedAt || Date.now(),
        closedBy: options?.closedBy || sprint.closedBy,
        totalCards: sprintCards.length,
        completedCardsCount: completedCards.length,
        incompleteCardsCount: incompleteCards.length,
        incompleteAction: options?.incompleteAction || 'backlog',
        movedCardsCount: incompleteCards.length,
        targetSprintId: options?.targetSprintId || null,
        targetSprintName: options?.targetSprintName || null,
        committedSP,
        completedSP,
        velocityPct,
        totalEstimatedEffort,
        totalSpentEffort,
        effortVariance,
        memberMetrics,
        completedCards: completedCards.map(mapSummary),
        incompleteCards: incompleteCards.map(mapSummary),
    };
}

function addDaysStr(dateStr: string, days: number): string {
    const d = new Date(`${dateStr}T00:00:00Z`);
    if (isNaN(d.getTime())) {
        const now = new Date();
        now.setUTCDate(now.getUTCDate() + days);
        return now.toISOString().slice(0, 10);
    }
    d.setUTCDate(d.getUTCDate() + days);
    return d.toISOString().slice(0, 10);
}

function inferNextSprintName(sprints: Sprint[], closedSprint: Sprint): string {
    const match = closedSprint.name.match(/^(.*?)(\d+)\s*$/);
    if (match) {
        const prefix = match[1];
        const nextNum = parseInt(match[2], 10) + 1;
        const candidate = `${prefix}${nextNum}`;
        if (!sprints.some(s => s.name.toLowerCase() === candidate.toLowerCase())) {
            return candidate;
        }
    }
    return `Sprint ${sprints.length + 1}`;
}

export function createNextPlannedSprint(db: DbSchema, closedSprint: Sprint): Sprint {
    const durationDays = db.settings?.defaultSprintDays && db.settings.defaultSprintDays > 0
        ? db.settings.defaultSprintDays
        : 7;
    const todayStr = new Date().toISOString().slice(0, 10);
    const startDate = closedSprint.endDate ? addDaysStr(closedSprint.endDate, 1) : todayStr;
    const effectiveStart = startDate < todayStr ? todayStr : startDate;
    const endDate = addDaysStr(effectiveStart, durationDays - 1);

    const newSprint: Sprint = {
        id: uid(),
        name: inferNextSprintName(db.sprints, closedSprint),
        startDate: effectiveStart,
        endDate,
        active: false,
        status: 'planned',
        createdAt: Date.now()
    };
    db.sprints.push(newSprint);
    return newSprint;
}

export function completeSprintWithLifecycle(params: {
    db: DbSchema;
    sprint: Sprint;
    incompleteAction: 'backlog' | 'next_sprint';
    targetSprintId?: string | null;
    autoStartNext?: boolean;
    autoTriggered?: boolean;
    closedBy?: { id: string; name: string; username: string };
    reqOrCtx?: any;
}): { sprint: Sprint; report: SprintCloseReport; nextSprint: Sprint | null } {
    const {
        db,
        sprint,
        incompleteAction,
        autoStartNext = true,
        autoTriggered = false,
        reqOrCtx
    } = params;

    const closedBy = params.closedBy || { id: 'system-agent', name: 'Sprint Yaşam Döngüsü Ajanı', username: 'sprint-agent' };
    let targetSprint: Sprint | null = null;

    if (incompleteAction === 'next_sprint') {
        if (params.targetSprintId) {
            targetSprint = db.sprints.find(s => s.id === params.targetSprintId) || null;
        } else {
            targetSprint = db.sprints.find(s => s.id !== sprint.id && s.status !== 'closed' && !s.active) || null;
            if (!targetSprint) {
                targetSprint = createNextPlannedSprint(db, sprint);
            }
        }
    } else if (autoStartNext) {
        targetSprint = db.sprints.find(s => s.id !== sprint.id && s.status !== 'closed' && !s.active) || null;
        if (!targetSprint && autoTriggered) {
            targetSprint = createNextPlannedSprint(db, sprint);
        }
    }

    const missingMetadata = findSprintIncompleteMetadata(sprint.id, db.cards, db.columns);

    const report = buildSprintReport(sprint, db.cards, db.columns, {
        incompleteAction,
        targetSprintId: incompleteAction === 'next_sprint' ? (targetSprint?.id || null) : null,
        targetSprintName: incompleteAction === 'next_sprint' ? (targetSprint?.name || null) : null,
        closedBy,
    });

    // Move incomplete cards
    db.cards.forEach(c => {
        if (c.sprintId === sprint.id && !isCardInDoneColumn(c.col, db.columns)) {
            const destName = (incompleteAction === 'next_sprint' && targetSprint)
                ? `"${targetSprint.name}" sprintine`
                : 'Backlog\'a';
            c.sprintId = (incompleteAction === 'next_sprint' && targetSprint) ? targetSprint.id : null;
            c.activity = c.activity || [];
            c.activity.push({
                id: uid(),
                userId: closedBy.id,
                username: closedBy.username,
                name: closedBy.name,
                action: 'CARD_MOVE',
                details: `"${sprint.name}" sprinti ${autoTriggered ? 'otomatik ' : ''}tamamlandığında ${destName} aktarıldı.`,
                createdAt: Date.now(),
            });
        }
    });

    // Close expired/completed sprint
    sprint.active = false;
    sprint.status = 'closed';
    sprint.closedAt = Date.now();
    sprint.closedBy = closedBy;
    sprint.report = report;

    // Activate next sprint if requested
    let activatedNext: Sprint | null = null;
    if (autoStartNext && targetSprint) {
        db.sprints.forEach(s => {
            if (s.id !== targetSprint!.id) {
                s.active = false;
                if (s.status === 'active') s.status = 'closed';
            }
        });
        targetSprint.active = true;
        targetSprint.status = 'active';
        activatedNext = targetSprint;
    }

    const tenantId = reqOrCtx?.tenantId || 'personal';
    const env = reqOrCtx?.environment || getEnvironment(reqOrCtx);

    logActivity({
        userId: closedBy.id,
        username: closedBy.username,
        name: closedBy.name,
        userRole: autoTriggered ? 'system' : 'admin',
        action: 'SPRINT_COMPLETE',
        entityType: 'sprint',
        entityId: sprint.id,
        details: `"${sprint.name}" sprinti ${autoTriggered ? 'süresi dolduğu için otomatik ' : ''}tamamlandı (${report.completedCardsCount} tamamlandı, ${report.incompleteCardsCount} aktarıldı)${activatedNext ? ` → "${activatedNext.name}" başlatıldı` : ''}.`,
        workspaceId: tenantId,
        environment: env,
    }, reqOrCtx);

    db.notifications = db.notifications || [];
    for (const u of db.users || []) {
        const missingKeys = missingMetadata.affectedCards.slice(0, 5).map(x => x.key).join(', ');
        const hasMissingAlert = autoTriggered && missingMetadata.hasIssues;
        const notifText = hasMissingAlert
            ? `⚠️ "${sprint.name}" süresi dolduğu için otomatik kapatıldı! Efor veya ataması eksik ${missingMetadata.affectedCards.length} bilet var (${missingKeys}). Lütfen kontrol edip tamamlayın.`
            : `🏁 "${sprint.name}" sprinti tamamlandı! ${report.completedCardsCount} bilet bitti (${report.completedSP} SP).${activatedNext ? ` 🚀 "${activatedNext.name}" otomatik başlatıldı.` : ''}`;

        db.notifications.unshift({
            id: 'ntf-' + uid(),
            userId: u.id,
            senderId: closedBy.id,
            senderName: closedBy.name,
            cardId: missingMetadata.affectedCards[0]?.id || '',
            cardTitle: sprint.name,
            text: notifText,
            read: false,
            type: hasMissingAlert ? 'sprint-auto-closed-action-required' : 'sprint-completed',
            createdAt: Date.now(),
        });
    }

    dispatchBackgroundEmail(() => sendSprintRolloverEmail({
        db,
        closedSprint: sprint,
        report,
        nextSprint: activatedNext,
        autoTriggered,
        missingMetadata: missingMetadata.affectedCards,
        tenantId
    }));

    return { sprint, report, nextSprint: activatedNext };
}

export function processExpiredSprintsForDb(db: DbSchema, reqOrCtx?: any): {
    rolledOverCount: number;
    closedSprintNames: string[];
    startedSprintNames: string[];
} {
    const tenantId = reqOrCtx?.tenantId || 'personal';
    if (tenantId === 'demo' || db.settings?.autoRolloverSprints === false) {
        return { rolledOverCount: 0, closedSprintNames: [], startedSprintNames: [] };
    }

    const todayStr = new Date().toISOString().slice(0, 10);
    const expiredActive = (db.sprints || []).filter(
        s => s.active && s.status !== 'closed' && s.endDate && s.endDate < todayStr
    );

    if (expiredActive.length === 0) {
        return { rolledOverCount: 0, closedSprintNames: [], startedSprintNames: [] };
    }

    const closedSprintNames: string[] = [];
    const startedSprintNames: string[] = [];

    for (const sprint of expiredActive) {
        const result = completeSprintWithLifecycle({
            db,
            sprint,
            incompleteAction: 'next_sprint',
            autoStartNext: true,
            autoTriggered: true,
            reqOrCtx
        });
        closedSprintNames.push(result.sprint.name);
        if (result.nextSprint) startedSprintNames.push(result.nextSprint.name);
    }

    writeDbSync(db, reqOrCtx);
    return {
        rolledOverCount: closedSprintNames.length,
        closedSprintNames,
        startedSprintNames
    };
}
