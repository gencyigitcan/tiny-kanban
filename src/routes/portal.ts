// ============================================================
//  External Customer / Stakeholder Request Portal Routes
// ============================================================
import { Router } from 'express';
import { z } from 'zod';
import { readDb, writeDbSync, uid, logActivity, getEnvironment } from '../lib/db.js';
import { validate } from '../middleware/validate.js';
import { AppError, NotFoundError, asyncHandler } from '../middleware/error.js';
import { dispatchBackgroundEmail, sendCardCreatedEmail } from '../services/email.js';
import { broadcastWorkspaceEvent } from '../agents/workspace_agent.js';
import type { Card } from '../types/index.js';

export const portalRouter = Router();

const portalSubmitSchema = z.object({
    title: z.string().min(3, 'Talep başlığı en az 3 karakter olmalıdır').max(200).trim(),
    desc: z.string().max(2000).optional().default(''),
    priority: z.enum(['high', 'medium', 'low']).optional().default('medium'),
    requesterName: z.string().min(2, 'Ad Soyad gereklidir').max(100).trim(),
    requesterEmail: z.string().email('Geçerli bir e-posta adresi giriniz').trim(),
    dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
    workspaceId: z.string().max(80).optional()
});

/** POST /api/portal/submit */
portalRouter.post('/submit', validate(portalSubmitSchema), asyncHandler(async (req, res) => {
    const body = req.body;
    const tenantId = (body.workspaceId && body.workspaceId !== 'demo') ? body.workspaceId : 'personal';
    const env = req.environment || getEnvironment(req);
    const db = readDb({ tenantId, environment: env });

    if (db.settings?.portalEnabled === false) {
        throw new AppError('Bu çalışma alanı için harici talep portalı devre dışı bırakılmıştır.', 403);
    }

    db.taskCounter = (db.taskCounter ?? 0) + 1;
    const key = `TK-${db.taskCounter}`;
    const firstCol = (db.columns && db.columns[0]?.id) || 'todo';
    const slaHours = body.priority === 'high' ? 24 : null;

    const card: Card = {
        id: uid(),
        key,
        title: body.title,
        desc: body.desc || '',
        issueType: 'task',
        assignee: '',
        priority: body.priority,
        col: firstCol,
        startDate: new Date().toISOString().slice(0, 10),
        dueDate: body.dueDate ?? null,
        labels: [],
        storyPoints: null,
        estimatedEffort: null,
        spentEffort: null,
        subtasks: [],
        comments: [],
        worklogs: [],
        epicId: null,
        sprintId: null,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        reporterId: 'portal',
        reporterName: body.requesterName,
        reporterEmail: body.requesterEmail.toLowerCase(),
        activity: []
    };
    if (slaHours) {
        card.slaTargetHours = slaHours;
        card.slaDueAt = Date.now() + slaHours * 3600 * 1000;
    }

    db.cards.push(card);

    // Notify admins in workspace
    db.notifications = db.notifications || [];
    for (const u of db.users || []) {
        if (u.role === 'admin' || u.role === 'superadmin') {
            db.notifications.unshift({
                id: 'ntf-' + uid(),
                userId: u.id,
                senderId: 'portal',
                senderName: body.requesterName,
                cardId: card.id,
                cardTitle: card.title,
                text: `📩 Harici Portal Talebi (${card.key}): ${body.requesterName} "${card.title}" talebini oluşturdu.`,
                type: 'portal-request',
                read: false,
                createdAt: Date.now()
            });
        }
    }

    writeDbSync(db, { tenantId, environment: env });

    logActivity({
        userId: 'portal',
        username: body.requesterEmail.toLowerCase(),
        name: body.requesterName,
        userRole: 'external',
        action: 'CARD_CREATE',
        entityType: 'card',
        entityId: card.id,
        details: `[HARİCİ PORTAL] '${card.title}' (${card.key}) talebi ${body.requesterName} (${body.requesterEmail}) tarafından oluşturuldu.`,
        workspaceId: tenantId,
        environment: env
    }, { tenantId, environment: env });

    dispatchBackgroundEmail(() => sendCardCreatedEmail({
        db,
        card,
        creatorName: body.requesterName,
        creatorEmail: body.requesterEmail,
        tenantId
    }));

    broadcastWorkspaceEvent('card_created', { cardId: card.id, key: card.key }, tenantId);

    const colName = (db.columns || []).find(c => c.id === card.col)?.name || card.col;
    res.status(201).json({
        ok: true,
        key: card.key,
        title: card.title,
        status: colName,
        createdAt: card.createdAt
    });
}));

/** GET /api/portal/track?key=TK-10&email=user@example.com */
portalRouter.get('/track', (req, res) => {
    const key = String(req.query.key || '').trim().toUpperCase();
    const email = String(req.query.email || '').trim().toLowerCase();
    const tenantId = req.query.workspaceId ? String(req.query.workspaceId).trim() : 'personal';

    if (!key || !email || !email.includes('@')) {
        throw new AppError('Talep numarası (örn. TK-12) ve e-posta adresi gereklidir', 400);
    }

    const env = req.environment || getEnvironment(req);
    const db = readDb({ tenantId: tenantId === 'demo' ? 'personal' : tenantId, environment: env });
    const card = db.cards.find(
        c => c.key?.toUpperCase() === key && c.reporterEmail?.toLowerCase() === email
    );

    if (!card) {
        throw new NotFoundError('Bu numara ve e-posta ile eşleşen talep bulunamadı');
    }

    const colName = (db.columns || []).find(c => c.id === card.col)?.name || card.col;
    res.json({
        key: card.key,
        title: card.title,
        status: colName,
        priority: card.priority,
        assignee: card.assignee || 'Ekip İncelemesinde',
        startDate: card.startDate,
        dueDate: card.dueDate,
        createdAt: card.createdAt,
        updatedAt: card.updatedAt || card.createdAt
    });
});
