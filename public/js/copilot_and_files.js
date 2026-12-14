// ============================================================
//  copilot_and_files.js — Modular AI Copilot, Attachments & Workload UI
// ============================================================

(function () {
    function esc(s) {
        return String(s ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
    }

    // ── 1. AI Story Point & Subtask Estimation in Card Modal ──
    window.runAICardEstimate = async function () {
        const titleEl = document.getElementById('cardTitle');
        const descEl = document.getElementById('cardDesc');
        const typeEl = document.getElementById('cardIssueType');
        const priEl = document.getElementById('cardPriority');
        const btn = document.getElementById('btnAiEstimateCard');

        const title = titleEl?.value.trim();
        if (!title) {
            if (typeof showToast === 'function') showToast('Önce görev başlığını yazın', 'warn');
            return;
        }

        const origText = btn ? btn.innerHTML : '';
        if (btn) {
            btn.disabled = true;
            btn.innerHTML = '⏳ Analiz Ediliyor...';
        }

        try {
            const res = await API.estimateCardWithAI({
                title,
                desc: descEl?.value || '',
                issueType: typeEl?.value || 'task',
                priority: priEl?.value || 'medium'
            });

            const spEl = document.getElementById('cardSP');
            const estEl = document.getElementById('cardEstimatedEffort');
            if (spEl && res.storyPoints) spEl.value = res.storyPoints;
            if (estEl && res.estimatedEffort) estEl.value = res.estimatedEffort;

            // Add suggested subtasks if empty or append via existing subtask input
            if (Array.isArray(res.suggestedSubtasks) && res.suggestedSubtasks.length > 0) {
                const subInput = document.getElementById('newSubtaskInput');
                const addBtn = document.getElementById('addSubtaskBtn');
                if (subInput && addBtn) {
                    for (const text of res.suggestedSubtasks) {
                        subInput.value = text;
                        addBtn.click();
                    }
                }
            }

            if (typeof showToast === 'function') {
                showToast(`✨ AI Önerisi (${res.storyPoints} SP, ${res.estimatedEffort} sa): ${res.rationale}`, 'success');
            }
        } catch (err) {
            if (typeof showToast === 'function') showToast('AI önerisi alınamadı: ' + (err.message || ''), 'error');
        } finally {
            if (btn) {
                btn.disabled = false;
                btn.innerHTML = origText || '✨ AI ile SP & Alt Görev Öner';
            }
        }
    };

    // ── 2. Card Attachments & Screenshot Upload ─────────────
    let currentAttachmentCardId = null;

    window.renderCardAttachments = function (card) {
        currentAttachmentCardId = card?.id || null;
        const listEl = document.getElementById('cardAttachmentsList');
        const wrapEl = document.getElementById('cardAttachmentsGroup');
        if (!listEl || !wrapEl) return;

        if (!card || !card.id) {
            wrapEl.style.display = 'none';
            listEl.innerHTML = '';
            return;
        }

        wrapEl.style.display = 'block';
        const items = Array.isArray(card.attachments) ? card.attachments : [];
        if (items.length === 0) {
            listEl.innerHTML = '<div style="font-size:12px;color:var(--text-muted);padding:6px 0;">Henüz dosya veya ekran görüntüsü eklenmedi. (Dosya seçebilir veya panodan Ctrl+V ile yapıştırabilirsiniz)</div>';
            return;
        }

        listEl.innerHTML = items.map(att => {
            const isImg = att.mimeType && att.mimeType.startsWith('image/');
            const kb = Math.max(1, Math.round((att.size || 0) / 1024));
            const previewSrc = att.dataUrl || att.url;
            const thumb = isImg
                ? `<a href="${esc(att.url)}" target="_blank" rel="noopener"><img src="${esc(previewSrc)}" alt="${esc(att.name)}" style="width:44px;height:44px;object-fit:cover;border-radius:6px;border:1px solid var(--border);"></a>`
                : `<div style="width:44px;height:44px;border-radius:6px;background:var(--surface-2);display:flex;align-items:center;justify-content:center;font-size:18px;">📄</div>`;

            return `<div style="display:flex;align-items:center;gap:10px;padding:6px 8px;border:1px solid var(--border);border-radius:8px;background:var(--surface);">
                ${thumb}
                <div style="flex:1;min-width:0;">
                    <a href="${esc(att.url)}" target="_blank" rel="noopener" style="font-size:12.5px;font-weight:600;color:var(--text-primary);text-decoration:none;display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(att.name)}</a>
                    <div style="font-size:11px;color:var(--text-muted);">${kb} KB · ${esc(att.uploadedBy || 'Ekip')}</div>
                </div>
                <button type="button" class="btn btn-ghost btn-xs" onclick="window.deleteCardAttachment('${esc(card.id)}','${esc(att.id)}')" style="color:var(--danger);">🗑</button>
            </div>`;
        }).join('');
    };

    window.uploadCardAttachmentFile = function (file) {
        if (!file || !currentAttachmentCardId) return;
        if (file.size > 1_500_000) {
            if (typeof showToast === 'function') showToast('Dosya boyutu en fazla 1.5 MB olabilir', 'warn');
            return;
        }
        const reader = new FileReader();
        reader.onload = async () => {
            try {
                const res = await API.uploadAttachment(currentAttachmentCardId, {
                    name: file.name || `ekran-goruntusu-${Date.now()}.png`,
                    mimeType: file.type || 'image/png',
                    size: file.size,
                    dataUrl: reader.result
                });
                const target = (window.cards || []).find(c => c.id === currentAttachmentCardId);
                if (target) {
                    target.attachments = res.attachments;
                    window.renderCardAttachments(target);
                }
                if (typeof showToast === 'function') showToast('📎 Dosya/ekran görüntüsü eklendi', 'success');
            } catch (err) {
                if (typeof showToast === 'function') showToast('Yükleme başarısız: ' + (err.message || ''), 'error');
            }
        };
        reader.readAsDataURL(file);
    };

    window.deleteCardAttachment = async function (cardId, attId) {
        try {
            const res = await API.deleteAttachment(cardId, attId);
            const target = (window.cards || []).find(c => c.id === cardId);
            if (target) {
                target.attachments = res.attachments;
                window.renderCardAttachments(target);
            }
            if (typeof showToast === 'function') showToast('Ek silindi', 'info');
        } catch (err) {
            if (typeof showToast === 'function') showToast('Silinemedi: ' + (err.message || ''), 'error');
        }
    };

    // Paste screenshot directly when card modal is open
    document.addEventListener('paste', (e) => {
        const modal = document.getElementById('cardModal');
        if (!modal || !modal.classList.contains('open') || !currentAttachmentCardId) return;
        const items = e.clipboardData?.items || [];
        for (const item of items) {
            if (item.type && item.type.startsWith('image/')) {
                const file = item.getAsFile();
                if (file) {
                    window.uploadCardAttachmentFile(file);
                    break;
                }
            }
        }
    });

    // ── 3. Team Workload & Capacity Modal ───────────────────
    window.showWorkloadBalancerModal = async function () {
        try {
            const data = await API.getWorkload();
            let modal = document.getElementById('workloadModal');
            if (!modal) {
                modal = document.createElement('div');
                modal.id = 'workloadModal';
                modal.className = 'modal-overlay';
                modal.innerHTML = `<div class="modal" style="max-width:760px;width:95%;">
                    <div class="modal-header">
                        <h2 class="modal-title">⚖️ Ekip Kapasite &amp; İş Yükü Dengeleme</h2>
                        <button class="modal-close" onclick="document.getElementById('workloadModal').classList.remove('open')">✕</button>
                    </div>
                    <div class="modal-body" id="workloadModalBody"></div>
                </div>`;
                document.body.appendChild(modal);
            }
            const rows = (data.members || []).map(m => {
                const barColor = m.status === 'overloaded' ? '#ef4444' : m.status === 'balanced' ? '#10b981' : '#3b82f6';
                const badge = m.status === 'overloaded' ? '🔴 Aşırı Yüklü' : m.status === 'balanced' ? '🟢 Dengeli' : '🔵 Müsait';
                return `<div style="padding:10px 12px;border:1px solid var(--border);border-radius:8px;margin-bottom:8px;background:var(--surface);">
                    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
                        <strong>${esc(m.name)}</strong>
                        <span style="font-size:12px;">${badge} · <strong>%${m.utilizationPct}</strong> (${m.estimatedHours}/${m.weeklyCapacityHours} sa · ${m.assignedOpenCards} açık bilet · ${m.totalSP} SP)</span>
                    </div>
                    <div style="height:8px;background:var(--surface-2);border-radius:999px;overflow:hidden;">
                        <div style="height:100%;width:${Math.min(100, m.utilizationPct)}%;background:${barColor};"></div>
                    </div>
                </div>`;
            }).join('');

            const suggestions = (data.suggestions || []).map(s => `<li>${esc(s)}</li>`).join('');
            document.getElementById('workloadModalBody').innerHTML = `
                <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;flex-wrap:wrap;gap:8px;">
                    <span style="font-size:13px;color:var(--text-secondary);">Kapsam: <strong>${esc(data.sprintName)}</strong> (${data.totalOpenCards} açık bilet)</span>
                    <button type="button" class="btn btn-primary btn-sm" onclick="window.triggerWeeklyDigestNow()">📧 Haftalık Yönetici Özeti Gönder</button>
                </div>
                ${rows}
                <div style="margin-top:14px;padding:12px;background:rgba(79,70,229,0.08);border:1px solid rgba(79,70,229,0.25);border-radius:8px;">
                    <strong style="font-size:13px;">✨ Dengeleme Önerileri</strong>
                    <ul style="margin:6px 0 0;padding-left:18px;font-size:12.5px;">${suggestions}</ul>
                </div>
            `;
            modal.classList.add('open');
        } catch (err) {
            if (typeof showToast === 'function') showToast('İş yükü raporu alınamadı: ' + (err.message || ''), 'error');
        }
    };

    window.triggerWeeklyDigestNow = async function () {
        try {
            const res = await API.sendWeeklyDigest();
            if (res.ok) {
                if (typeof showToast === 'function') showToast('📧 Haftalık yönetici özeti gönderildi!', 'success');
            } else {
                if (typeof showToast === 'function') showToast('Özet gönderilemedi: ' + (res.reason || 'Alıcı veya anahtar yok'), 'warn');
            }
        } catch (err) {
            if (typeof showToast === 'function') showToast('Hata: ' + (err.message || ''), 'error');
        }
    };

    // ── 4. PWA Service Worker & Desktop Notifications ────────
    if ('serviceWorker' in navigator) {
        navigator.serviceWorker.register('/sw.js').catch(() => {});
    }

    window.requestDesktopNotificationPermission = async function () {
        if (!('Notification' in window)) {
            if (typeof showToast === 'function') showToast('Tarayıcınız masaüstü bildirimlerini desteklemiyor.', 'warn');
            return false;
        }
        if (Notification.permission === 'granted') return true;
        const perm = await Notification.requestPermission();
        if (perm === 'granted' && typeof showToast === 'function') {
            showToast('🔔 Masaüstü & mobil bildirimler aktif edildi!', 'success');
        }
        return perm === 'granted';
    };

    window.showDesktopNotification = function (title, body) {
        if ('Notification' in window && Notification.permission === 'granted' && document.hidden) {
            try {
                new Notification(title, { body, icon: '/favicon.svg' });
            } catch {}
        }
    };
})();
