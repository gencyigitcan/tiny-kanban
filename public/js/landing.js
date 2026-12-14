/* ============================================================
   KANBAN v1.3 – APPLE-GRADE 2026 LANDING PAGE CONTROLLER
   Interactive Showcase Tabs & Secure Gateway Handlers
   ============================================================ */

document.addEventListener('DOMContentLoaded', () => {
    // ── 1. Apple Stage Showcase Tab Switcher ──────────────────
    const tabButtons = document.querySelectorAll('.stage-tab-btn');
    const stageViews = document.querySelectorAll('.stage-view');

    tabButtons.forEach(btn => {
        btn.addEventListener('click', () => {
            const targetId = btn.getAttribute('data-target');
            if (!targetId) return;

            // Update active state on buttons
            tabButtons.forEach(b => b.classList.remove('active'));
            btn.classList.add('active');

            // Switch active view with smooth fade
            stageViews.forEach(view => {
                if (view.id === targetId) {
                    view.classList.add('active');
                } else {
                    view.classList.remove('active');
                }
            });
        });
    });

    // ── 2. Quick Fill Credentials Helper ──────────────────────
    window.fillHeroCredentials = function(username, password) {
        const u = document.getElementById('heroUsername');
        const p = document.getElementById('heroPassword');
        if (u) u.value = username;
        if (p) p.value = password;
        if (u) u.focus();
    };

    // ── 3. Kurumsal Canlı Giriş Formu (Hero Login) ────────────
    const heroLoginForm = document.getElementById('heroLoginForm');
    const heroLoginMsg = document.getElementById('heroLoginMsg');
    const heroLoginBtn = document.getElementById('heroLoginBtn');

    if (heroLoginForm) {
        heroLoginForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            const username = document.getElementById('heroUsername')?.value.trim();
            const password = document.getElementById('heroPassword')?.value;
            if (!username || !password) return;

            if (heroLoginMsg) {
                heroLoginMsg.className = 'msg-banner';
                heroLoginMsg.style.display = 'none';
            }
            if (heroLoginBtn) {
                heroLoginBtn.disabled = true;
                heroLoginBtn.innerHTML = '<span>Giriş Yapılıyor…</span> ⏳';
            }

            try {
                const res = await fetch('/api/auth/login', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ username, password })
                });
                const data = await res.json();
                if (!res.ok) {
                    throw new Error(data.error || 'Giriş yapılamadı.');
                }

                // Token ve kullanıcı bilgisini localStorage'a kaydet
                if (data.token) {
                    localStorage.setItem('kanban_token', data.token);
                    localStorage.setItem('tiny_kanban_token', data.token);
                }
                if (data.user) {
                    localStorage.setItem('kanban_user', JSON.stringify(data.user));
                }

                if (heroLoginMsg) {
                    heroLoginMsg.className = 'msg-banner success';
                    heroLoginMsg.textContent = '✓ Giriş başarılı! Çalışma alanınıza yönlendiriliyorsunuz...';
                    heroLoginMsg.style.display = 'block';
                }

                setTimeout(() => {
                    window.location.href = '/board';
                }, 400);
            } catch (err) {
                if (heroLoginMsg) {
                    heroLoginMsg.className = 'msg-banner error';
                    heroLoginMsg.textContent = err.message || 'Kullanıcı adı veya şifre hatalı.';
                    heroLoginMsg.style.display = 'block';
                }
                if (heroLoginBtn) {
                    heroLoginBtn.disabled = false;
                    heroLoginBtn.innerHTML = '<span>Giriş Yap ve Panoyu Aç</span> ➔';
                }
            }
        });
    }

    // ── 4. 30 Günlük Özel Alan Talep Formu ─────────────────────
    const reqForm = document.getElementById('demoRequestForm');
    const reqName = document.getElementById('req-name');
    const reqEmail = document.getElementById('req-email');
    const reqMsg = document.getElementById('demo-req-message');

    if (reqForm) {
        reqForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            if (reqMsg) {
                reqMsg.style.display = 'none';
                reqMsg.textContent = '';
            }

            try {
                const res = await fetch('/api/auth/request-demo', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        name: reqName?.value.trim() || '',
                        email: reqEmail?.value.trim() || ''
                    })
                });
                const data = await res.json();
                if (!res.ok) {
                    throw new Error(data.error || 'Talep iletilemedi.');
                }

                if (reqMsg) {
                    reqMsg.style.color = '#34d399';
                    reqMsg.textContent = '✓ Talebiniz başarıyla alındı! Yönetici onayının ardından erişim bilgileriniz iletilecektir.';
                    reqMsg.style.display = 'block';
                }
                if (reqName) reqName.value = '';
                if (reqEmail) reqEmail.value = '';
            } catch (err) {
                if (reqMsg) {
                    reqMsg.style.color = '#f87171';
                    reqMsg.textContent = err.message || 'Talep gönderilirken hata oluştu.';
                    reqMsg.style.display = 'block';
                }
            }
        });
    }

    // ── 5. Dynamic Navbar Scroll Elevation ─────────────────────
    const navbar = document.querySelector('header.apple-nav');
    window.addEventListener('scroll', () => {
        if (!navbar) return;
        if (window.scrollY > 30) {
            navbar.style.background = 'rgba(6, 9, 15, 0.94)';
            navbar.style.boxShadow = '0 10px 30px rgba(0, 0, 0, 0.5)';
        } else {
            navbar.style.background = 'rgba(6, 9, 15, 0.82)';
            navbar.style.boxShadow = 'none';
        }
    }, { passive: true });

    // ── 6. Embedded Live Interactive Demo Board ──────────────
    const demoGrid = document.getElementById('liveDemoBoardGrid');
    const demoSprintBadge = document.getElementById('liveDemoSprintBadge');
    const demoPersonaFilter = document.getElementById('liveDemoPersonaFilter');
    const demoQuickForm = document.getElementById('liveDemoQuickAddForm');
    const demoStatusText = document.getElementById('liveDemoStatusText');
    const demoAgentBadge = document.getElementById('liveAgentBadge');

    if (demoGrid) {
        const DEMO_HEADERS = { 'X-Workspace': 'demo', 'X-Tenant-Id': 'demo' };
        let demoCards = [];
        let demoColumns = [];
        let demoSprints = [];
        let draggedCardId = null;

        function escHtml(s) {
            return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
        }

        function getInitials(name) {
            const parts = String(name || 'AT').trim().split(/\s+/);
            return parts.slice(0, 2).map(p => p[0] || '').join('').toUpperCase() || 'AT';
        }

        function setDemoStatus(msg) {
            if (demoStatusText) demoStatusText.textContent = msg;
        }

        async function loadLiveDemoBoard() {
            try {
                const [cardsRes, colsRes, sprintsRes] = await Promise.all([
                    fetch('/api/cards', { headers: DEMO_HEADERS }),
                    fetch('/api/columns', { headers: DEMO_HEADERS }),
                    fetch('/api/sprints', { headers: DEMO_HEADERS })
                ]);
                if (!cardsRes.ok) throw new Error('Demo verileri alınamadı');
                demoCards = await cardsRes.json();
                demoColumns = colsRes.ok ? await colsRes.json() : [
                    { id: 'todo', name: 'Yapılacak', color: '#94a3b8' },
                    { id: 'doing', name: 'Yapılıyor', color: '#38bdf8' },
                    { id: 'done', name: 'Tamamlandı', color: '#34d399', isDone: true }
                ];
                demoSprints = sprintsRes.ok ? await sprintsRes.json() : [];
                renderLiveDemoBoard();
            } catch (err) {
                setDemoStatus('Demo sunucusuna bağlanılamadı');
            }
        }

        function renderLiveDemoBoard() {
            const activeSprint = demoSprints.find(s => s.active) || demoSprints[0];
            if (demoSprintBadge) {
                demoSprintBadge.textContent = activeSprint
                    ? `⚡ ${activeSprint.name} (${activeSprint.startDate || ''} → ${activeSprint.endDate || ''})`
                    : '⚡ Aktif Sprint';
            }

            const persona = demoPersonaFilter?.value || '';
            const sprintCards = activeSprint
                ? demoCards.filter(c => c.sprintId === activeSprint.id)
                : demoCards;
            const visibleCards = (sprintCards.length > 0 ? sprintCards : demoCards.slice(0, 18))
                .filter(c => !persona || (c.assignee || '').toLowerCase() === persona.toLowerCase());

            const displayCols = demoColumns.slice(0, 4);
            demoGrid.innerHTML = displayCols.map(col => {
                const colCards = visibleCards.filter(c => c.col === col.id).slice(0, 6);
                const cardsHtml = colCards.map(c => {
                    const priBadge = c.priority === 'high'
                        ? '<span class="mock-pri-high">🔴 Yüksek</span>'
                        : c.priority === 'low'
                            ? '<span class="mock-pri-med" style="color:#34d399;">🟢 Düşük</span>'
                            : '<span class="mock-pri-med">🟠 Orta</span>';
                    return `<div class="mock-card" draggable="true" data-card-id="${escHtml(c.id)}" style="cursor:grab;">
                        <div class="mock-card-top">
                            <span class="mock-key">${escHtml(c.key)}</span>
                            ${priBadge}
                        </div>
                        <div class="mock-card-title">${escHtml(c.title)}</div>
                        <div class="mock-card-footer">
                            <div class="mock-assignee">
                                <div class="mock-avatar" style="background:#4f46e5;">${escHtml(getInitials(c.assignee))}</div>
                                <span class="mock-user-name">${escHtml(c.assignee || 'Atanmamış')}</span>
                            </div>
                            ${c.storyPoints ? `<span class="mock-sp-badge">${escHtml(c.storyPoints)} SP</span>` : ''}
                        </div>
                    </div>`;
                }).join('');

                return `<div class="mock-col" data-col-id="${escHtml(col.id)}">
                    <div class="mock-col-header">
                        <span class="mock-col-title">${escHtml(col.name)}</span>
                        <span class="mock-count-badge">${colCards.length}</span>
                    </div>
                    ${cardsHtml || '<div style="font-size:12px;color:#64748b;padding:12px 4px;">Bu kolonda kart yok</div>'}
                </div>`;
            }).join('');

            // Bind drag & drop
            demoGrid.querySelectorAll('.mock-card[draggable="true"]').forEach(cardEl => {
                cardEl.addEventListener('dragstart', (e) => {
                    draggedCardId = cardEl.getAttribute('data-card-id');
                    cardEl.style.opacity = '0.5';
                    if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
                });
                cardEl.addEventListener('dragend', () => {
                    cardEl.style.opacity = '1';
                });
            });

            demoGrid.querySelectorAll('.mock-col[data-col-id]').forEach(colEl => {
                colEl.addEventListener('dragover', (e) => {
                    e.preventDefault();
                    colEl.style.outline = '1px dashed rgba(99,102,241,0.7)';
                });
                colEl.addEventListener('dragleave', () => {
                    colEl.style.outline = 'none';
                });
                colEl.addEventListener('drop', async (e) => {
                    e.preventDefault();
                    colEl.style.outline = 'none';
                    const targetCol = colEl.getAttribute('data-col-id');
                    if (!draggedCardId || !targetCol) return;
                    const card = demoCards.find(c => c.id === draggedCardId);
                    if (!card || card.col === targetCol) return;
                    const prevCol = card.col;
                    card.col = targetCol;
                    renderLiveDemoBoard();
                    setDemoStatus(`${card.key} taşınıyor...`);
                    try {
                        const res = await fetch(`/api/cards/${encodeURIComponent(card.id)}`, {
                            method: 'PUT',
                            headers: { ...DEMO_HEADERS, 'Content-Type': 'application/json' },
                            body: JSON.stringify({ col: targetCol })
                        });
                        if (!res.ok) throw new Error('Taşıma başarısız');
                        setDemoStatus(`✓ ${card.key} güncellendi`);
                    } catch {
                        card.col = prevCol;
                        renderLiveDemoBoard();
                        setDemoStatus('Taşıma kaydedilemedi');
                    }
                });
            });
        }

        if (demoPersonaFilter) {
            demoPersonaFilter.addEventListener('change', renderLiveDemoBoard);
        }

        if (demoQuickForm) {
            demoQuickForm.addEventListener('submit', async (e) => {
                e.preventDefault();
                const titleInput = document.getElementById('liveDemoQuickTitle');
                const priSelect = document.getElementById('liveDemoQuickPriority');
                const title = titleInput?.value.trim();
                if (!title) return;

                const activeSprint = demoSprints.find(s => s.active) || demoSprints[0];
                const firstCol = demoColumns[0]?.id || 'todo';
                const persona = demoPersonaFilter?.value || 'Ali Yılmaz';

                setDemoStatus('Demo kartı oluşturuluyor...');
                try {
                    const res = await fetch('/api/cards', {
                        method: 'POST',
                        headers: { ...DEMO_HEADERS, 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                            title,
                            priority: priSelect?.value || 'medium',
                            col: firstCol,
                            assignee: persona,
                            sprintId: activeSprint?.id || null,
                            storyPoints: 3
                        })
                    });
                    if (!res.ok) throw new Error('Kart oluşturulamadı');
                    const created = await res.json();
                    demoCards.unshift(created);
                    if (titleInput) titleInput.value = '';
                    renderLiveDemoBoard();
                    setDemoStatus(`✓ ${created.key} eklendi!`);
                } catch {
                    setDemoStatus('Kart eklenemedi');
                }
            });
        }

        // Connect to WorkspaceAgent WebSocket for live demo sync
        try {
            const wsProto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
            const ws = new WebSocket(`${wsProto}//${window.location.host}/agents/workspace-agent/demo`);
            ws.addEventListener('open', () => {
                if (demoAgentBadge) demoAgentBadge.textContent = '● Agent Canlı Bağlı';
            });
            ws.addEventListener('message', (evt) => {
                try {
                    const msg = JSON.parse(evt.data);
                    if (msg.type === 'board_updated') {
                        loadLiveDemoBoard();
                    }
                } catch {}
            });
        } catch {}

        loadLiveDemoBoard();
    }
});
