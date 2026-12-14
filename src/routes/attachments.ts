// ============================================================
//  Card Attachments & Screenshots Routes (R2 + D1 Fallback)
// ============================================================
import { Router } from 'express';
import { dbContext, readDb, writeDbSync, uid, logActivity, getEnvironment } from '../lib/db.js';
import { AppError, NotFoundError, asyncHandler } from '../middleware/error.js';
import type { CardAttachment } from '../types/index.js';

export const attachmentsRouter = Router({ mergeParams: true });

const ALLOWED_MIME_TYPES = new Set([
    'image/png',
    'image/jpeg',
    'image/webp',
    'image/gif',
    'application/pdf',
    'text/plain',
    'text/csv',
    'application/json'
]);

const MAX_ATTACHMENT_BYTES = 1_500_000; // 1.5 MB safe limit for Workers/D1

function sanitizeFileName(name: string): string {
    return String(name || 'dosya')
        .replace(/[^a-zA-Z0-9._-]/g, '_')
        .slice(0, 100);
}

function decodeBase64DataUrl(dataUrl: string): { mimeType: string; bytes: Uint8Array } {
    const match = dataUrl.match(/^data:([^;]+);base64,(.+)$/);
    if (!match) {
        throw new AppError('Geçersiz dosya formatı (base64 data URL bekleniyor)', 400);
    }
    const mimeType = match[1].toLowerCase().trim();
    const base64 = match[2];
    const binaryStr = Buffer.from(base64, 'base64');
    return { mimeType, bytes: new Uint8Array(binaryStr) };
}

/** GET /api/cards/:id/attachments */
attachmentsRouter.get('/', (req, res) => {
    const cardId = (req.params as { id: string }).id;
    const db = readDb(req);
    const card = db.cards.find(c => c.id === cardId);
    if (!card) throw new NotFoundError('Card not found');
    res.json({ attachments: card.attachments || [] });
});

/** POST /api/cards/:id/attachments */
attachmentsRouter.post('/', asyncHandler(async (req, res) => {
    const db = readDb(req);
    const card = db.cards.find(c => c.id === req.params.id);
    if (!card) throw new NotFoundError('Card not found');

    const { name, dataUrl } = req.body || {};
    if (!name || !dataUrl || typeof dataUrl !== 'string') {
        throw new AppError('Dosya adı ve içeriği gereklidir', 400);
    }

    const { mimeType, bytes } = decodeBase64DataUrl(dataUrl);
    if (!ALLOWED_MIME_TYPES.has(mimeType)) {
        throw new AppError(`Desteklenmeyen dosya türü: ${mimeType}`, 400);
    }
    if (bytes.byteLength > MAX_ATTACHMENT_BYTES) {
        throw new AppError('Dosya boyutu 1.5 MB sınırını aşamaz', 400);
    }

    const attId = 'att-' + uid();
    const safeName = sanitizeFileName(name);
    const tenantId = req.tenantId || 'personal';
    const r2Bucket = dbContext.getStore()?.envBindings?.ATTACHMENTS;

    let storageKey: string | undefined;
    let storedDataUrl: string | undefined = dataUrl;

    if (r2Bucket && typeof r2Bucket.put === 'function') {
        storageKey = `attachments/${tenantId}/${card.id}/${attId}-${safeName}`;
        await r2Bucket.put(storageKey, bytes, {
            httpMetadata: { contentType: mimeType }
        });
        storedDataUrl = undefined;
    }

    const attachment: CardAttachment = {
        id: attId,
        name: safeName,
        mimeType,
        size: bytes.byteLength,
        url: `/api/cards/${card.id}/attachments/${attId}/file`,
        storageKey,
        dataUrl: storedDataUrl,
        uploadedBy: req.user?.name || 'Kullanıcı',
        createdAt: Date.now()
    };

    card.attachments = card.attachments || [];
    card.attachments.push(attachment);
    card.updatedAt = Date.now();
    writeDbSync(db, req);

    logActivity({
        userId: req.user?.id || 'unknown',
        username: req.user?.username || 'unknown',
        name: req.user?.name || 'Kullanıcı',
        userRole: req.user?.role || 'user',
        action: 'CARD_UPDATE',
        entityType: 'card',
        entityId: card.id,
        details: `'${card.title}' (${card.key}) biletine dosya eklendi: ${safeName} (${Math.round(bytes.byteLength / 1024)} KB)`,
        workspaceId: tenantId,
        environment: req.environment || getEnvironment(req)
    }, req);

    res.status(201).json({ ok: true, attachment, attachments: card.attachments });
}));

/** GET /api/cards/:id/attachments/:attId/file */
attachmentsRouter.get('/:attId/file', asyncHandler(async (req, res) => {
    const db = readDb(req);
    const card = db.cards.find(c => c.id === req.params.id);
    if (!card) throw new NotFoundError('Card not found');

    const att = (card.attachments || []).find(a => a.id === req.params.attId);
    if (!att) throw new NotFoundError('Attachment not found');

    res.setHeader('Content-Type', att.mimeType || 'application/octet-stream');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    const isImage = att.mimeType?.startsWith('image/');
    res.setHeader('Content-Disposition', `${isImage ? 'inline' : 'attachment'}; filename="${att.name}"`);

    const r2Bucket = dbContext.getStore()?.envBindings?.ATTACHMENTS;
    if (att.storageKey && r2Bucket && typeof r2Bucket.get === 'function') {
        const obj = await r2Bucket.get(att.storageKey);
        if (!obj) throw new NotFoundError('File object not found in storage');
        const buf = Buffer.from(await obj.arrayBuffer());
        res.send(buf);
        return;
    }

    if (att.dataUrl) {
        const { bytes } = decodeBase64DataUrl(att.dataUrl);
        res.send(Buffer.from(bytes));
        return;
    }

    throw new NotFoundError('File data unavailable');
}));

/** DELETE /api/cards/:id/attachments/:attId */
attachmentsRouter.delete('/:attId', asyncHandler(async (req, res) => {
    const db = readDb(req);
    const card = db.cards.find(c => c.id === req.params.id);
    if (!card) throw new NotFoundError('Card not found');

    card.attachments = card.attachments || [];
    const idx = card.attachments.findIndex(a => a.id === req.params.attId);
    if (idx === -1) throw new NotFoundError('Attachment not found');

    const [removed] = card.attachments.splice(idx, 1);
    const r2Bucket = dbContext.getStore()?.envBindings?.ATTACHMENTS;
    if (removed.storageKey && r2Bucket && typeof r2Bucket.delete === 'function') {
        await r2Bucket.delete(removed.storageKey).catch(() => {});
    }

    card.updatedAt = Date.now();
    writeDbSync(db, req);

    res.json({ ok: true, attachments: card.attachments });
}));
