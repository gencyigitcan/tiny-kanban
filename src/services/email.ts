// ============================================================
//  Resend Email Service (Workers & Node.js compatible)
//  Sends transactional notifications for tickets, changes, and sprints
// ============================================================
import { dbContext } from '../lib/db.js';
import type { Card, DbSchema, Sprint, SprintCloseReport, User } from '../types/index.js';

export interface EmailResult {
    sent: boolean;
    id?: string;
    reason?: string;
}

function getEnvVar(key: string): string | undefined {
    const store = dbContext.getStore();
    const fromBinding = store?.envBindings?.[key];
    if (typeof fromBinding === 'string' && fromBinding.trim()) return fromBinding.trim();
    if (typeof process !== 'undefined' && process.env?.[key]) {
        return String(process.env[key]).trim();
    }
    return undefined;
}

function escapeHtml(str: unknown): string {
    return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function formatPriorityLabel(p?: string): string {
    if (p === 'high') return '🔴 Yüksek';
    if (p === 'low') return '🟢 Düşük';
    return '🟠 Orta';
}

function formatScheduleText(card: Card): string {
    const parts: string[] = [];
    if (card.startDate) parts.push(`Başlangıç: ${card.startDate}`);
    if (card.dueDate) parts.push(`Bitiş: ${card.dueDate}`);
    if (card.slaDueAt) {
        const d = new Date(card.slaDueAt);
        if (!isNaN(d.getTime())) {
            parts.push(`SLA Hedefi: ${d.toISOString().slice(0, 16).replace('T', ' ')} UTC`);
        }
    }
    return parts.length > 0 ? parts.join(' · ') : 'Belirtilmedi';
}

function wrapEmailLayout(title: string, badge: string, bodyHtml: string, ctaUrl?: string, ctaLabel?: string): string {
    const ctaBlock = ctaUrl
        ? `<div style="margin-top:24px;">
             <a href="${escapeHtml(ctaUrl)}" style="display:inline-block;background:#4f46e5;color:#ffffff;text-decoration:none;font-weight:600;font-size:14px;padding:11px 22px;border-radius:8px;">
               ${escapeHtml(ctaLabel || 'Panoyu Aç')}
             </a>
           </div>`
        : '';

    return `<!DOCTYPE html>
<html lang="tr">
<head><meta charset="UTF-8"></head>
<body style="margin:0;padding:0;background:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#0f172a;">
  <div style="max-width:600px;margin:28px auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:14px;overflow:hidden;box-shadow:0 4px 20px rgba(15,23,42,0.06);">
    <div style="background:linear-gradient(135deg,#0f172a,#1e293b);padding:20px 24px;color:#ffffff;">
      <div style="font-size:12px;letter-spacing:0.06em;text-transform:uppercase;color:#94a3b8;font-weight:600;">${escapeHtml(badge)}</div>
      <h1 style="margin:6px 0 0;font-size:18px;font-weight:700;color:#ffffff;">${escapeHtml(title)}</h1>
    </div>
    <div style="padding:24px;font-size:14px;line-height:1.6;color:#334155;">
      ${bodyHtml}
      ${ctaBlock}
    </div>
    <div style="padding:14px 24px;background:#f8fafc;border-top:1px solid #e2e8f0;font-size:12px;color:#64748b;">
      Kanban Çevik Proje Yönetimi · Otomatik Bilgilendirme Sistemi
    </div>
  </div>
</body>
</html>`;
}

export function isResendConfigured(): boolean {
    return Boolean(getEnvVar('RESEND_API_KEY'));
}

export async function sendEmailViaResend(params: {
    to: string | string[];
    subject: string;
    html: string;
}): Promise<EmailResult> {
    const store = dbContext.getStore();
    if (store?.envName === 'test' || (typeof process !== 'undefined' && process.env?.NODE_ENV === 'test')) {
        return { sent: false, reason: 'skipped_in_test_env' };
    }
    const apiKey = getEnvVar('RESEND_API_KEY');
    if (!apiKey) {
        return { sent: false, reason: 'RESEND_API_KEY not configured' };
    }

    const from = getEnvVar('RESEND_FROM_EMAIL') || 'Kanban <info@gencyigitcan.com>';
    const recipients = (Array.isArray(params.to) ? params.to : [params.to])
        .map(e => String(e || '').trim())
        .filter(e => e.includes('@') && !e.endsWith('.demo'));

    if (recipients.length === 0) {
        return { sent: false, reason: 'No valid deliverable email recipients' };
    }

    try {
        const res = await fetch('https://api.resend.com/emails', {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${apiKey}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                from,
                to: Array.from(new Set(recipients)),
                subject: params.subject,
                html: params.html
            })
        });

        if (!res.ok) {
            const errText = await res.text().catch(() => '');
            console.warn(JSON.stringify({ event: 'resend_error', status: res.status, body: errText.slice(0, 300) }));
            return { sent: false, reason: `Resend HTTP ${res.status}` };
        }

        const data = await res.json().catch(() => ({})) as { id?: string };
        return { sent: true, id: data.id };
    } catch (err: any) {
        console.warn(JSON.stringify({ event: 'resend_exception', message: err?.message || 'unknown' }));
        return { sent: false, reason: err?.message || 'network_error' };
    }
}

export function dispatchBackgroundEmail(task: () => Promise<EmailResult>): void {
    const store = dbContext.getStore();
    const promise = task().catch(() => ({ sent: false, reason: 'unhandled' }));
    if (store?.executionCtx && typeof store.executionCtx.waitUntil === 'function') {
        store.executionCtx.waitUntil(promise);
    }
}

function isEmailAllowedForRecipient(db: DbSchema, email: string, eventKey: 'onCardCreate' | 'onCardMove' | 'onCardAssign' | 'onComment' | 'onSprintComplete'): boolean {
    const lower = email.trim().toLowerCase();
    const user = (db.users || []).find(
        u => u.email?.toLowerCase() === lower || u.username?.toLowerCase() === lower
    );
    if (!user || !user.emailPreferences) return true;
    return user.emailPreferences[eventKey] !== false;
}

function findUserEmail(db: DbSchema, nameOrUsername?: string | null): string | undefined {
    if (!nameOrUsername) return undefined;
    const needle = nameOrUsername.trim().toLowerCase();
    const user = (db.users || []).find(
        (u: User) =>
            u.name?.toLowerCase() === needle ||
            u.username?.toLowerCase() === needle ||
            u.email?.toLowerCase() === needle
    );
    if (!user) return undefined;
    if (user.email && user.email.includes('@')) return user.email;
    if (user.username && user.username.includes('@')) return user.username;
    return undefined;
}

export async function sendCardCreatedEmail(params: {
    db: DbSchema;
    card: Card;
    creatorName: string;
    creatorEmail?: string;
    tenantId?: string;
}): Promise<EmailResult> {
    if (params.db.settings?.emailNotificationsEnabled === false) {
        return { sent: false, reason: 'disabled_by_workspace_settings' };
    }
    if (params.tenantId === 'demo') {
        return { sent: false, reason: 'skipped_for_demo_tenant' };
    }

    const recipients = new Set<string>();
    if (params.card.reporterEmail && params.card.reporterEmail.includes('@')) {
        if (isEmailAllowedForRecipient(params.db, params.card.reporterEmail, 'onCardCreate')) {
            recipients.add(params.card.reporterEmail);
        }
    }
    if (params.creatorEmail && params.creatorEmail.includes('@')) {
        if (isEmailAllowedForRecipient(params.db, params.creatorEmail, 'onCardCreate')) {
            recipients.add(params.creatorEmail);
        }
    }
    const assigneeEmail = findUserEmail(params.db, params.card.assignee);
    if (assigneeEmail && isEmailAllowedForRecipient(params.db, assigneeEmail, 'onCardCreate')) {
        recipients.add(assigneeEmail);
    }

    if (recipients.size === 0) {
        return { sent: false, reason: 'no_recipients' };
    }

    const appUrl = getEnvVar('APP_URL') || '';
    const boardUrl = appUrl ? `${appUrl.replace(/\/$/, '')}/board` : undefined;
    const scheduleText = formatScheduleText(params.card);
    const createdAtText = new Date(params.card.createdAt).toLocaleString('tr-TR', { timeZone: 'Europe/Istanbul' });

    const bodyHtml = `
      <p>Merhaba,</p>
      <p><strong>${escapeHtml(params.creatorName)}</strong> tarafından yeni bir talep/görev oluşturuldu.</p>
      <table style="width:100%;border-collapse:collapse;margin:16px 0;font-size:13px;">
        <tr><td style="padding:8px 10px;border:1px solid #e2e8f0;background:#f8fafc;font-weight:600;width:150px;">Talep Anahtarı</td><td style="padding:8px 10px;border:1px solid #e2e8f0;"><strong>${escapeHtml(params.card.key)}</strong></td></tr>
        <tr><td style="padding:8px 10px;border:1px solid #e2e8f0;background:#f8fafc;font-weight:600;">Başlık</td><td style="padding:8px 10px;border:1px solid #e2e8f0;">${escapeHtml(params.card.title)}</td></tr>
        <tr><td style="padding:8px 10px;border:1px solid #e2e8f0;background:#f8fafc;font-weight:600;">Oluşturan</td><td style="padding:8px 10px;border:1px solid #e2e8f0;">${escapeHtml(params.creatorName)} (${escapeHtml(createdAtText)})</td></tr>
        <tr><td style="padding:8px 10px;border:1px solid #e2e8f0;background:#f8fafc;font-weight:600;">Atanan Kişi</td><td style="padding:8px 10px;border:1px solid #e2e8f0;">${escapeHtml(params.card.assignee || 'Atanmadı')}</td></tr>
        <tr><td style="padding:8px 10px;border:1px solid #e2e8f0;background:#f8fafc;font-weight:600;">Öncelik</td><td style="padding:8px 10px;border:1px solid #e2e8f0;">${escapeHtml(formatPriorityLabel(params.card.priority))}</td></tr>
        <tr><td style="padding:8px 10px;border:1px solid #e2e8f0;background:#f8fafc;font-weight:600;">Zamanlama</td><td style="padding:8px 10px;border:1px solid #e2e8f0;">${escapeHtml(scheduleText)}</td></tr>
      </table>
      ${params.card.desc ? `<div style="padding:12px;background:#f8fafc;border-left:3px solid #4f46e5;border-radius:4px;margin-top:12px;"><strong>Açıklama:</strong><br>${escapeHtml(params.card.desc)}</div>` : ''}
    `;

    return sendEmailViaResend({
        to: Array.from(recipients),
        subject: `[${params.card.key}] Yeni Talep Oluşturuldu: ${params.card.title}`,
        html: wrapEmailLayout(`${params.card.key} · ${params.card.title}`, 'YENİ TALEP BİLDİRİMİ', bodyHtml, boardUrl, 'Talebi Panoda Görüntüle')
    });
}

export async function sendCardUpdatedEmail(params: {
    db: DbSchema;
    card: Card;
    actorName: string;
    changes: string[];
    eventKey?: 'onCardMove' | 'onCardAssign' | 'onComment';
    tenantId?: string;
    extraEmails?: string[];
}): Promise<EmailResult> {
    if (params.db.settings?.emailNotificationsEnabled === false) {
        return { sent: false, reason: 'disabled_by_workspace_settings' };
    }
    if (params.tenantId === 'demo' || params.changes.length === 0) {
        return { sent: false, reason: 'skipped' };
    }

    const canSendTo = (email: string) =>
        !params.eventKey || isEmailAllowedForRecipient(params.db, email, params.eventKey);

    const recipients = new Set<string>();
    if (params.card.reporterEmail && params.card.reporterEmail.includes('@') && canSendTo(params.card.reporterEmail)) {
        recipients.add(params.card.reporterEmail);
    }
    const assigneeEmail = findUserEmail(params.db, params.card.assignee);
    if (assigneeEmail && canSendTo(assigneeEmail)) recipients.add(assigneeEmail);
    for (const extra of params.extraEmails || []) {
        if (extra && extra.includes('@') && canSendTo(extra)) recipients.add(extra);
    }

    if (recipients.size === 0) return { sent: false, reason: 'no_recipients' };

    const appUrl = getEnvVar('APP_URL') || '';
    const boardUrl = appUrl ? `${appUrl.replace(/\/$/, '')}/board` : undefined;

    const changeItems = params.changes.map(c => `<li style="margin-bottom:6px;">${escapeHtml(c)}</li>`).join('');
    const bodyHtml = `
      <p><strong>${escapeHtml(params.actorName)}</strong>, <strong>${escapeHtml(params.card.key)} (${escapeHtml(params.card.title)})</strong> talebinde güncelleme yaptı:</p>
      <ul style="padding-left:20px;margin:14px 0;">${changeItems}</ul>
      <p style="font-size:13px;color:#64748b;">Güncel Zamanlama: ${escapeHtml(formatScheduleText(params.card))}</p>
    `;

    return sendEmailViaResend({
        to: Array.from(recipients),
        subject: `[${params.card.key}] Güncelleme: ${params.card.title}`,
        html: wrapEmailLayout(`${params.card.key} · ${params.card.title}`, 'TALEP GÜNCELLEMESİ', bodyHtml, boardUrl, 'Panoda İncele')
    });
}

export async function sendSprintRolloverEmail(params: {
    db: DbSchema;
    closedSprint: Sprint;
    report: SprintCloseReport;
    nextSprint?: Sprint | null;
    autoTriggered: boolean;
    missingMetadata?: { id: string; key: string; title: string; missingAssignee: boolean; missingEffort: boolean }[];
    tenantId?: string;
}): Promise<EmailResult> {
    if (params.db.settings?.emailNotificationsEnabled === false) {
        return { sent: false, reason: 'disabled_by_workspace_settings' };
    }
    if (params.tenantId === 'demo') {
        return { sent: false, reason: 'skipped_for_demo_tenant' };
    }

    const recipients = (params.db.users || [])
        .filter(u => u.emailPreferences?.onSprintComplete !== false)
        .map(u => u.email || (u.username?.includes('@') ? u.username : ''))
        .filter(e => e && e.includes('@'));

    if (recipients.length === 0) return { sent: false, reason: 'no_recipients' };

    const appUrl = getEnvVar('APP_URL') || '';
    const boardUrl = appUrl ? `${appUrl.replace(/\/$/, '')}/board` : undefined;
    const modeLabel = params.autoTriggered ? 'Otomatik Sprint Devri' : 'Sprint Tamamlandı';

    const nextSprintBlock = params.nextSprint
        ? `<div style="margin-top:16px;padding:14px;background:#eef2ff;border:1px solid #c7d2fe;border-radius:8px;">
             <strong>🚀 Yeni Aktif Sprint Başladı:</strong> ${escapeHtml(params.nextSprint.name)}<br>
             <span style="font-size:13px;color:#4338ca;">Tarih Aralığı: ${escapeHtml(params.nextSprint.startDate || '-')} → ${escapeHtml(params.nextSprint.endDate || '-')}</span>
           </div>`
        : '';

    const missingItems = params.missingMetadata || [];
    const missingBlock = missingItems.length > 0
        ? `<div style="margin-top:16px;padding:14px;background:#fffbeb;border:1px solid #fde68a;border-radius:8px;">
             <strong style="color:#92400e;">⚠️ Efor veya Ataması Eksik Biletler (${missingItems.length} adet)</strong>
             <p style="margin:6px 0 8px;font-size:13px;color:#78350f;">Süre dolduğu için sprint kapatıldı; ancak aşağıdaki biletlerin eksik bilgilerini panodan tamamlamanız önerilir:</p>
             <ul style="margin:0;padding-left:18px;font-size:13px;color:#78350f;">
               ${missingItems.slice(0, 12).map(m => {
                   const reasons = [m.missingAssignee ? 'Kişi atanmamış' : '', m.missingEffort ? 'Efor girilmemiş' : ''].filter(Boolean).join(', ');
                   return `<li><strong>${escapeHtml(m.key)}</strong> — ${escapeHtml(m.title)} <em>(${escapeHtml(reasons)})</em></li>`;
               }).join('')}
             </ul>
           </div>`
        : '';

    const bodyHtml = `
      <p><strong>${escapeHtml(params.closedSprint.name)}</strong> sprinti ${params.autoTriggered ? 'zamanı dolduğu için otomatik olarak' : ''} tamamlandı.</p>
      <table style="width:100%;border-collapse:collapse;margin:16px 0;font-size:13px;">
        <tr><td style="padding:8px 10px;border:1px solid #e2e8f0;background:#f8fafc;font-weight:600;">Tamamlanan Bilet</td><td style="padding:8px 10px;border:1px solid #e2e8f0;">${params.report.completedCardsCount} / ${params.report.totalCards}</td></tr>
        <tr><td style="padding:8px 10px;border:1px solid #e2e8f0;background:#f8fafc;font-weight:600;">Tamamlanan Story Point</td><td style="padding:8px 10px;border:1px solid #e2e8f0;">${params.report.completedSP} / ${params.report.committedSP} SP (%${params.report.velocityPct})</td></tr>
        <tr><td style="padding:8px 10px;border:1px solid #e2e8f0;background:#f8fafc;font-weight:600;">Devredilen Açık Bilet</td><td style="padding:8px 10px;border:1px solid #e2e8f0;">${params.report.incompleteCardsCount} adet</td></tr>
      </table>
      ${nextSprintBlock}
      ${missingBlock}
    `;

    return sendEmailViaResend({
        to: recipients,
        subject: `🏁 ${params.closedSprint.name} Tamamlandı${params.nextSprint ? ` → ${params.nextSprint.name} Başladı` : ''}`,
        html: wrapEmailLayout(params.closedSprint.name, modeLabel.toUpperCase(), bodyHtml, boardUrl, 'Sprint Raporunu Gör')
    });
}

export async function sendWeeklyDigestEmail(params: {
    db: DbSchema;
    workspaceName: string;
    completedThisWeek: Card[];
    dueSoonCards: Card[];
    totalSpentHours: number;
    tenantId?: string;
}): Promise<EmailResult> {
    if (params.db.settings?.emailNotificationsEnabled === false) {
        return { sent: false, reason: 'disabled_by_workspace_settings' };
    }
    if (params.tenantId === 'demo') {
        return { sent: false, reason: 'skipped_for_demo_tenant' };
    }

    const recipients = (params.db.users || [])
        .filter(u => u.role === 'admin' || u.role === 'superadmin')
        .filter(u => u.emailPreferences?.onWeeklyDigest !== false)
        .map(u => u.email || (u.username?.includes('@') ? u.username : ''))
        .filter(e => e && e.includes('@'));

    if (recipients.length === 0) return { sent: false, reason: 'no_admin_recipients' };

    const appUrl = getEnvVar('APP_URL') || '';
    const boardUrl = appUrl ? `${appUrl.replace(/\/$/, '')}/board` : undefined;

    const completedRows = params.completedThisWeek.slice(0, 10).map(c =>
        `<li><strong>${escapeHtml(c.key)}</strong> — ${escapeHtml(c.title)} (${escapeHtml(c.assignee || 'Atanmamış')})</li>`
    ).join('') || '<li>Bu hafta tamamlanan bilet yok.</li>';

    const dueSoonRows = params.dueSoonCards.slice(0, 10).map(c =>
        `<li><strong>${escapeHtml(c.key)}</strong> — ${escapeHtml(c.title)} (Teslim: ${escapeHtml(c.dueDate || '-')})</li>`
    ).join('') || '<li>Yaklaşan kritik teslim tarihi yok.</li>';

    const bodyHtml = `
      <p><strong>${escapeHtml(params.workspaceName)}</strong> çalışma alanı için haftalık yönetici özeti:</p>
      <table style="width:100%;border-collapse:collapse;margin:14px 0;font-size:13px;">
        <tr><td style="padding:8px 10px;border:1px solid #e2e8f0;background:#f8fafc;font-weight:600;">Bu Hafta Tamamlanan</td><td style="padding:8px 10px;border:1px solid #e2e8f0;">${params.completedThisWeek.length} bilet</td></tr>
        <tr><td style="padding:8px 10px;border:1px solid #e2e8f0;background:#f8fafc;font-weight:600;">Kaydedilen Toplam Efor</td><td style="padding:8px 10px;border:1px solid #e2e8f0;">${params.totalSpentHours} saat</td></tr>
        <tr><td style="padding:8px 10px;border:1px solid #e2e8f0;background:#f8fafc;font-weight:600;">Yaklaşan / Geciken Teslim</td><td style="padding:8px 10px;border:1px solid #e2e8f0;">${params.dueSoonCards.length} bilet</td></tr>
      </table>
      <h3 style="font-size:14px;margin:16px 0 6px;">✅ Tamamlanan Biletler</h3>
      <ul style="padding-left:20px;margin:0 0 12px;">${completedRows}</ul>
      <h3 style="font-size:14px;margin:16px 0 6px;">⏰ Yaklaşan Teslim Tarihleri</h3>
      <ul style="padding-left:20px;margin:0;">${dueSoonRows}</ul>
    `;

    return sendEmailViaResend({
        to: recipients,
        subject: `📊 Haftalık Yönetici Özeti — ${params.workspaceName}`,
        html: wrapEmailLayout(params.workspaceName, 'HAFTALIK YÖNETİCİ ÖZETİ', bodyHtml, boardUrl, 'Panoyu ve Raporları Aç')
    });
}
