// ============================================================
//  Saved Smart Views Routes (Linear / JQL-style Saved Filters)
// ============================================================
import { Router } from 'express';
import { z } from 'zod';
import { readDb, writeDbSync, uid } from '../lib/db.js';
import { validate } from '../middleware/validate.js';
import { NotFoundError } from '../middleware/error.js';
import type { SavedView } from '../types/index.js';

export const viewsRouter = Router();

const createViewSchema = z.object({
    name: z.string().min(1, 'Görünüm adı boş olamaz').max(60).trim(),
    shared: z.boolean().optional().default(true),
    filters: z.object({
        search: z.string().max(120).optional(),
        priority: z.string().max(20).optional(),
        epicId: z.string().max(80).optional(),
        sprintId: z.string().max(80).optional(),
        assignee: z.string().max(100).optional(),
        issueType: z.string().max(30).optional(),
        onlyMine: z.boolean().optional()
    }).default({})
});

/** GET /api/views */
viewsRouter.get('/', (req, res) => {
    const db = readDb(req);
    const userId = req.user?.id || '';
    const views = (db.savedViews || []).filter(v => v.shared !== false || v.ownerId === userId);
    res.json(views);
});

/** POST /api/views */
viewsRouter.post('/', validate(createViewSchema), (req, res) => {
    const db = readDb(req);
    db.savedViews = db.savedViews || [];
    const view: SavedView = {
        id: 'vw-' + uid(),
        name: req.body.name,
        ownerId: req.user?.id || 'system',
        shared: req.body.shared !== false,
        filters: req.body.filters || {},
        createdAt: Date.now()
    };
    db.savedViews.push(view);
    writeDbSync(db, req);
    res.status(201).json(view);
});

/** DELETE /api/views/:id */
viewsRouter.delete('/:id', (req, res) => {
    const db = readDb(req);
    const before = (db.savedViews || []).length;
    db.savedViews = (db.savedViews || []).filter(v => v.id !== req.params.id);
    if (db.savedViews.length === before) {
        throw new NotFoundError('Saved view not found');
    }
    writeDbSync(db, req);
    res.json({ ok: true });
});
