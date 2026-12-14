// ============================================================
//  AI Copilot & Notification Diagnostics Routes
// ============================================================
import { Router } from 'express';
import { readDb } from '../lib/db.js';
import { asyncHandler, AppError } from '../middleware/error.js';
import { analyzeSprintRisk, estimateCardAndSubtasks } from '../services/ai_copilot.js';
import { isResendConfigured, sendEmailViaResend } from '../services/email.js';
import { processExpiredSprintsForDb } from '../services/sprint_lifecycle.js';
import { processWeeklyDigestIfDue } from '../services/weekly_digest.js';

export const aiRouter = Router();

/** POST /api/ai/estimate-card */
aiRouter.post('/estimate-card', asyncHandler(async (req, res) => {
    const title = String(req.body?.title || '').trim();
    if (!title) {
        throw new AppError('Tahmin için görev başlığı gereklidir', 400);
    }
    const result = await estimateCardAndSubtasks({
        title,
        desc: req.body?.desc,
        issueType: req.body?.issueType,
        priority: req.body?.priority
    });
    res.json(result);
}));

/** GET /api/ai/sprint-risk */
aiRouter.get('/sprint-risk', (req, res) => {
    const db = readDb(req);
    const sprintId = req.query.sprintId ? String(req.query.sprintId) : undefined;
    const sprint = sprintId
        ? db.sprints.find(s => s.id === sprintId)
        : (db.sprints.find(s => s.active) || db.sprints.find(s => s.status !== 'closed') || db.sprints[0]);

    if (!sprint) {
        return res.json({ available: false, message: 'Analiz edilecek sprint bulunamadı.' });
    }

    const report = analyzeSprintRisk(sprint, db.cards, db.columns);
    return res.json({ available: true, ...report });
});

/** POST /api/ai/rollover-check */
aiRouter.post('/rollover-check', (req, res) => {
    const db = readDb(req);
    const result = processExpiredSprintsForDb(db, req);
    res.json({ ok: true, ...result });
});

/** GET /api/ai/email-status */
aiRouter.get('/email-status', (_req, res) => {
    res.json({ configured: isResendConfigured() });
});

/** POST /api/ai/test-email */
aiRouter.post('/test-email', asyncHandler(async (req, res) => {
    const targetEmail = String(req.body?.to || req.user?.email || (req.user?.username?.includes('@') ? req.user.username : '')).trim();
    if (!targetEmail || !targetEmail.includes('@')) {
        throw new AppError('Test maili için geçerli bir e-posta adresi gereklidir', 400);
    }

    const result = await sendEmailViaResend({
        to: targetEmail,
        subject: '✅ Kanban Resend E-posta Entegrasyonu Aktif',
        html: `<p>Merhaba <strong>${req.user?.name || 'Kullanıcı'}</strong>,</p><p>Kanban çalışma alanınızın Resend e-posta bildirimleri başarıyla yapılandırıldı.</p>`
    });

    if (!result.sent) {
        throw new AppError(`E-posta gönderilemedi: ${result.reason || 'Bilinmeyen hata'}`, 400);
    }

    res.json({ ok: true, id: result.id, to: targetEmail });
}));

/** POST /api/ai/weekly-digest */
aiRouter.post('/weekly-digest', asyncHandler(async (req, res) => {
    const db = readDb(req);
    const result = await processWeeklyDigestIfDue({
        db,
        workspaceName: req.tenantId || 'Kanban',
        tenantId: req.tenantId || 'personal',
        force: true,
        reqOrCtx: req
    });
    res.json({ ok: result.sent, ...result });
}));
