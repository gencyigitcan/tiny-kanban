// ============================================================
//  views_export_prefs.js — Saved Views, Report Exports & Preferences
// ============================================================
(function () {
    let savedViews = [];

    function esc(s) {
        return String(s ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
    }

    // ── 1. Saved Smart Views Bar ─────────────────────────────
    async function initSavedViewsBar() {
        const filterBar = document.querySelector('.filter-bar') || document.querySelector('.board-controls');
        if (!filterBar || document.getElementById('savedViewsBar')) return;

        const bar = document.createElement('div');
        bar.id = 'savedViewsBar';
        bar.style.cssText = 'display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:6px 0;margin-top:4px;font-size:12px;';
        filterBar.insertAdjacentElement('afterend', bar);

        try {
            savedViews = await API.getSavedViews();
        } catch {
            savedViews = [];
        }
        renderSavedViewsBar();
    }

    function renderSavedViewsBar() {
        const bar = document.getElementById('savedViewsBar');
        if (!bar) return;

        const chips = (savedViews || []).map(v => `
            <span style="display:inline-flex;align-items:center;gap:5px;background:var(--surface);border:1px solid var(--border);border-radius:999px;padding:3px 10px;">
                <button type="button" onclick="window.applySavedView('${esc(v.id)}')" style="background:none;border:none;color:var(--text-primary);font-size:12px;font-weight:600;cursor:pointer;padding:0;">🔖 ${esc(v.name)}</button>
                <button type="button" onclick="window.deleteSavedViewById('${esc(v.id)}')" title="Görünümü Sil" style="background:none;border:none;color:var(--text-muted);cursor:pointer;font-size:11px;padding:0 2px;">✕</button>
            </span>
        `).join('');

        bar.innerHTML = `
            <span style="color:var(--text-muted);font-weight:600;">Kayıtlı Görünümler:</span>
            ${chips || '<span style="color:var(--text-muted);">Henüz kayıtlı görünüm yok</span>'}
            <button type="button" class="btn btn-ghost btn-xs" onclick="window.promptSaveCurrentView()" style="font-size:11.5px;color:var(--accent);font-weight:600;">+ Mevcut Filtreyi Kaydet</button>
        `;
    }

    window.promptSaveCurrentView = async function () {
        const name = prompt('Bu filtre görünümü için bir ad girin (ör. "Acil İşlerim"):');
        if (!name || !name.trim()) return;

        const filters = {
            search: document.getElementById('searchInput')?.value || '',
            priority: document.getElementById('filterPriority')?.value || '',
            epicId: document.getElementById('filterEpic')?.value || '',
            sprintId: document.getElementById('filterSprint')?.value || '',
            issueType: document.getElementById('filterIssueType')?.value || ''
        };

        try {
            const created = await API.createSavedView({ name: name.trim(), filters });
            savedViews.push(created);
            renderSavedViewsBar();
            if (typeof showToast === 'function') showToast(`🔖 "${created.name}" görünümü kaydedildi`, 'success');
        } catch (err) {
            if (typeof showToast === 'function') showToast('Görünüm kaydedilemedi: ' + (err.message || ''), 'error');
        }
    };

    window.applySavedView = function (id) {
        const view = savedViews.find(v => v.id === id);
        if (!view) return;
        const f = view.filters || {};
        const setVal = (elId, val) => {
            const el = document.getElementById(elId);
            if (el) {
                el.value = val || '';
                el.dispatchEvent(new Event('input', { bubbles: true }));
                el.dispatchEvent(new Event('change', { bubbles: true }));
            }
        };
        setVal('searchInput', f.search);
        setVal('filterPriority', f.priority);
        setVal('filterEpic', f.epicId);
        setVal('filterSprint', f.sprintId);
        setVal('filterIssueType', f.issueType);
        if (typeof renderAll === 'function') renderAll();
        if (typeof showToast === 'function') showToast(`🔖 "${view.name}" uygulandı`, 'info');
    };

    window.deleteSavedViewById = async function (id) {
        try {
            await API.deleteSavedView(id);
            savedViews = savedViews.filter(v => v.id !== id);
            renderSavedViewsBar();
        } catch (err) {
            if (typeof showToast === 'function') showToast('Silinemedi: ' + (err.message || ''), 'error');
        }
    };

    // ── 2. Report Export Modal (CSV & PDF Sprint Report) ─────
    window.showExportReportModal = function () {
        let modal = document.getElementById('exportReportModal');
        if (!modal) {
            modal = document.createElement('div');
            modal.id = 'exportReportModal';
            modal.className = 'modal-overlay';
            modal.innerHTML = `<div class="modal" style="max-width:480px;width:95%;">
                <div class="modal-header">
                    <h2 class="modal-title">📊 Rapor Dışa Aktar (CSV &amp; PDF)</h2>
                    <button class="modal-close" onclick="document.getElementById('exportReportModal').classList.remove('open')">✕</button>
                </div>
                <div class="modal-body" style="display:flex;flex-direction:column;gap:12px;">
                    <p style="margin:0;font-size:13px;color:var(--text-secondary);">Tüm kartları, harcanan eforları ve sprint metriklerini Excel uyumlu CSV veya yazdırılabilir PDF raporu olarak indirin.</p>
                    <button type="button" class="btn btn-primary" onclick="API.downloadCsvExport().catch(e=>showToast(e.message,'error'))">📥 Tüm Kartlar &amp; Efor Dökümü (Excel CSV)</button>
                    <button type="button" class="btn btn-ghost" style="border:1px solid var(--border);" onclick="API.openPrintableSprintReport('active').catch(e=>showToast(e.message,'error'))">🖨️ Aktif Sprint Raporu (PDF / Yazdır)</button>
                </div>
            </div>`;
            document.body.appendChild(modal);
        }
        modal.classList.add('open');
    };

    // ── 3. User Notification, Capacity & Sprint Cycle Preferences Modal ──
    window.showUserPreferencesModal = async function () {
        try {
            const [prefs, sprintCfg] = await Promise.all([
                API.getPreferences(),
                API.getSprintSettings().catch(() => ({ autoRolloverSprints: true, defaultSprintDays: 7, emailNotificationsEnabled: true }))
            ]);
            const ep = prefs.emailPreferences || {};
            let modal = document.getElementById('userPrefsModal');
            if (!modal) {
                modal = document.createElement('div');
                modal.id = 'userPrefsModal';
                modal.className = 'modal-overlay';
                modal.innerHTML = `<div class="modal" style="max-width:540px;width:95%;">
                    <div class="modal-header">
                        <h2 class="modal-title">⚙️ Bildirim, Kapasite &amp; Sprint Döngü Ayarları</h2>
                        <button class="modal-close" onclick="document.getElementById('userPrefsModal').classList.remove('open')">✕</button>
                    </div>
                    <div class="modal-body" id="userPrefsModalBody"></div>
                </div>`;
                document.body.appendChild(modal);
            }

            const pushPerm = ('Notification' in window) ? Notification.permission : 'unsupported';
            const pushLabel = pushPerm === 'granted' ? '✅ Masaüstü Bildirimleri Aktif' : '🔔 Masaüstü / Mobil Bildirimleri Aç';
            const curDays = Number(sprintCfg.defaultSprintDays || 7);

            document.getElementById('userPrefsModalBody').innerHTML = `
                <div style="margin-bottom:14px;padding:12px;border:1px solid rgba(79,70,229,0.28);background:rgba(79,70,229,0.06);border-radius:10px;">
                    <div style="font-size:13px;font-weight:700;margin-bottom:8px;">🔄 Sprint Döngü Ayarları (Hibrit: Linear / Jira)</div>
                    <div class="form-row" style="gap:10px;margin-bottom:8px;">
                        <div class="form-group" style="flex:1;margin-bottom:0;">
                            <label class="form-label">Döngü Modu</label>
                            <select id="prefSprintMode" class="form-select">
                                <option value="auto" ${sprintCfg.autoRolloverSprints !== false ? 'selected' : ''}>⚡ Otomatik Devir (Süre dolunca kapat &amp; yenisini aç)</option>
                                <option value="manual" ${sprintCfg.autoRolloverSprints === false ? 'selected' : ''}>✋ Manuel Kapatma (Kullanıcı kapatır)</option>
                            </select>
                        </div>
                        <div class="form-group" style="flex:1;margin-bottom:0;">
                            <label class="form-label">Varsayılan Süre</label>
                            <select id="prefSprintDays" class="form-select">
                                <option value="7" ${curDays === 7 ? 'selected' : ''}>7 Gün (Haftalık)</option>
                                <option value="14" ${curDays === 14 ? 'selected' : ''}>14 Gün (2 Haftalık)</option>
                                <option value="21" ${curDays === 21 ? 'selected' : ''}>21 Gün (3 Haftalık)</option>
                                <option value="30" ${curDays === 30 ? 'selected' : ''}>30 Gün (Aylık)</option>
                            </select>
                        </div>
                    </div>
                    <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
                        <label style="display:flex;align-items:center;gap:6px;font-size:12.5px;margin:0;"><input type="checkbox" id="prefWsEmails" ${sprintCfg.emailNotificationsEnabled !== false ? 'checked' : ''}> Çalışma alanı e-posta bildirimleri aktif</label>
                        <button type="button" class="btn btn-ghost btn-xs" onclick="window.runManualRolloverCheck && window.runManualRolloverCheck()" style="color:#4f46e5;font-weight:600;">⚡ Şimdi Kontrol Et</button>
                    </div>
                </div>
                <div style="margin-bottom:14px;padding:10px 12px;border:1px solid var(--border);border-radius:8px;display:flex;justify-content:space-between;align-items:center;">
                    <span style="font-size:13px;font-weight:600;">Tarayıcı Anlık Bildirimleri</span>
                    <button type="button" class="btn btn-ghost btn-sm" onclick="window.requestDesktopNotificationPermission && window.requestDesktopNotificationPermission()">${pushLabel}</button>
                </div>
                <div class="form-group">
                    <label class="form-label">Haftalık Çalışma Kapasitesi (Saat)</label>
                    <input id="prefWeeklyCap" class="form-input" type="number" min="1" max="100" value="${Number(prefs.weeklyCapacityHours || 40)}">
                </div>
                <div style="font-size:13px;font-weight:600;margin:10px 0 8px;">📧 Resend E-posta Bildirim Tercihleri</div>
                <label style="display:flex;align-items:center;gap:8px;margin-bottom:6px;font-size:13px;"><input type="checkbox" id="prefCreate" ${ep.onCardCreate !== false ? 'checked' : ''}> Yeni talep oluşturulduğunda</label>
                <label style="display:flex;align-items:center;gap:8px;margin-bottom:6px;font-size:13px;"><input type="checkbox" id="prefMove" ${ep.onCardMove !== false ? 'checked' : ''}> Kart kolonu / durumu değiştiğinde</label>
                <label style="display:flex;align-items:center;gap:8px;margin-bottom:6px;font-size:13px;"><input type="checkbox" id="prefAssign" ${ep.onCardAssign !== false ? 'checked' : ''}> Bana görev atandığında</label>
                <label style="display:flex;align-items:center;gap:8px;margin-bottom:6px;font-size:13px;"><input type="checkbox" id="prefComment" ${ep.onComment !== false ? 'checked' : ''}> Yorum eklendiğinde</label>
                <label style="display:flex;align-items:center;gap:8px;margin-bottom:6px;font-size:13px;"><input type="checkbox" id="prefSprint" ${ep.onSprintComplete !== false ? 'checked' : ''}> Sprint tamamlandığında / devredildiğinde</label>
                <label style="display:flex;align-items:center;gap:8px;margin-bottom:14px;font-size:13px;"><input type="checkbox" id="prefDigest" ${ep.onWeeklyDigest !== false ? 'checked' : ''}> Haftalık yönetici özeti (Admin)</label>
                <button type="button" class="btn btn-primary" style="width:100%;" onclick="window.saveUserPreferences()">Tüm Ayarları Kaydet</button>
            `;
            modal.classList.add('open');
        } catch (err) {
            if (typeof showToast === 'function') showToast('Tercihler alınamadı: ' + (err.message || ''), 'error');
        }
    };

    window.runManualRolloverCheck = async function () {
        try {
            const res = await API.triggerSprintRolloverCheck();
            if (res.rolledOverCount > 0) {
                if (typeof showToast === 'function') showToast(`⚡ ${res.rolledOverCount} süresi dolan sprint kapatıldı ve yeni sprint başlatıldı!`, 'success');
                if (typeof window.reloadAppData === 'function') await window.reloadAppData();
            } else {
                if (typeof showToast === 'function') showToast('Süresi dolmuş aktif sprint bulunmuyor.', 'info');
            }
        } catch (err) {
            if (typeof showToast === 'function') showToast('Kontrol edilemedi: ' + (err.message || ''), 'error');
        }
    };

    window.saveUserPreferences = async function () {
        try {
            await Promise.all([
                API.updatePreferences({
                    weeklyCapacityHours: Number(document.getElementById('prefWeeklyCap')?.value || 40),
                    emailPreferences: {
                        onCardCreate: !!document.getElementById('prefCreate')?.checked,
                        onCardMove: !!document.getElementById('prefMove')?.checked,
                        onCardAssign: !!document.getElementById('prefAssign')?.checked,
                        onComment: !!document.getElementById('prefComment')?.checked,
                        onSprintComplete: !!document.getElementById('prefSprint')?.checked,
                        onWeeklyDigest: !!document.getElementById('prefDigest')?.checked
                    }
                }),
                API.updateSprintSettings({
                    autoRolloverSprints: document.getElementById('prefSprintMode')?.value !== 'manual',
                    defaultSprintDays: Number(document.getElementById('prefSprintDays')?.value || 7),
                    emailNotificationsEnabled: !!document.getElementById('prefWsEmails')?.checked
                })
            ]);
            document.getElementById('userPrefsModal')?.classList.remove('open');
            if (typeof showToast === 'function') showToast('✅ Bildirim, kapasite ve sprint döngü ayarları kaydedildi', 'success');
        } catch (err) {
            if (typeof showToast === 'function') showToast('Kaydedilemedi: ' + (err.message || ''), 'error');
        }
    };

    document.addEventListener('DOMContentLoaded', () => {
        setTimeout(initSavedViewsBar, 900);
    });
})();
