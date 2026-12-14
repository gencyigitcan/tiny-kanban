// ============================================================
//  AI Agile Copilot Service (Workers AI + Smart Heuristic Fallback)
// ============================================================
import { dbContext } from '../lib/db.js';
import type { BoardColumn, Card, Sprint } from '../types/index.js';

export interface CardEstimationResult {
    storyPoints: number;
    estimatedEffort: number;
    suggestedSubtasks: string[];
    rationale: string;
    source: 'workers-ai' | 'heuristic';
}

export interface SprintRiskReport {
    sprintId: string;
    sprintName: string;
    riskLevel: 'low' | 'medium' | 'high';
    riskScore: number; // 0-100
    completionPct: number;
    daysRemaining: number | null;
    blockedCount: number;
    unassignedCount: number;
    overdueCount: number;
    recommendations: string[];
}

function getAiBinding(): any {
    return dbContext.getStore()?.envBindings?.AI;
}

export async function estimateCardAndSubtasks(params: {
    title: string;
    desc?: string;
    issueType?: string;
    priority?: string;
}, aiBinding?: any): Promise<CardEstimationResult> {
    const ai = aiBinding || getAiBinding();
    const title = String(params.title || '').trim();
    const desc = String(params.desc || '').trim();
    const combined = `${title} ${desc}`.toLowerCase();

    if (ai && typeof ai.run === 'function') {
        try {
            const prompt = `Sen kıdemli bir Agile/Scrum mühendislik liderisin. Aşağıdaki görev için JSON formatında yanıt ver:
Başlık: ${title}
Açıklama: ${desc || 'Yok'}
Tür: ${params.issueType || 'task'}
Öncelik: ${params.priority || 'medium'}

Sadece geçerli JSON döndür:
{"storyPoints": <Fibonacci 1,2,3,5,8,13>, "estimatedEffort": <saat cinsinden sayı>, "suggestedSubtasks": ["alt görev 1", "alt görev 2", "alt görev 3"], "rationale": "<kısa Türkçe gerekçe>"}`;

            const response = await ai.run('@cf/meta/llama-3.1-8b-instruct', {
                messages: [{ role: 'user', content: prompt }],
                max_tokens: 350
            });

            const rawText = typeof response?.response === 'string' ? response.response : '';
            const jsonMatch = rawText.match(/\{[\s\S]*\}/);
            if (jsonMatch) {
                const parsed = JSON.parse(jsonMatch[0]);
                const sp = [1, 2, 3, 5, 8, 13].includes(Number(parsed.storyPoints)) ? Number(parsed.storyPoints) : 3;
                const effort = Math.max(1, Math.min(80, Number(parsed.estimatedEffort) || sp * 3));
                const subtasks = Array.isArray(parsed.suggestedSubtasks)
                    ? parsed.suggestedSubtasks.slice(0, 5).map((s: unknown) => String(s).trim()).filter(Boolean)
                    : [];
                if (subtasks.length > 0) {
                    return {
                        storyPoints: sp,
                        estimatedEffort: effort,
                        suggestedSubtasks: subtasks,
                        rationale: String(parsed.rationale || 'Workers AI tarafından analiz edildi.'),
                        source: 'workers-ai'
                    };
                }
            }
        } catch {
            // Fall through to deterministic heuristic
        }
    }

    // Smart deterministic heuristic fallback
    let storyPoints = 3;
    if (/entegrasyon|migration|mimari|oauth|sso|ödeme|payment|güvenlik|refactor|agents|durable/i.test(combined)) {
        storyPoints = 8;
    } else if (/api|endpoint|rapor|dashboard|grafik|filtre|mail|resend|otomasyon/i.test(combined)) {
        storyPoints = 5;
    } else if (/hata|bug|fix|düzelt|buton|metin|renk|css/i.test(combined)) {
        storyPoints = 2;
    }

    if (params.issueType === 'incident') storyPoints = Math.max(storyPoints, 5);
    const estimatedEffort = storyPoints * 2.5;

    const suggestedSubtasks = [
        `${title.slice(0, 45)} — teknik analiz ve kapsam netleştirme`,
        params.issueType === 'bug' ? 'Kök neden tespiti ve yeniden üretilebilir test senaryosu' : 'Çekirdek geliştirme ve birim doğrulama',
        'Kod incelemesi (PR), QA testi ve canlıya alım kontrolü'
    ];

    return {
        storyPoints,
        estimatedEffort,
        suggestedSubtasks,
        rationale: `Görev türü (${params.issueType || 'task'}) ve teknik anahtar kelimelere göre ${storyPoints} SP (~${estimatedEffort} saat) önerildi.`,
        source: 'heuristic'
    };
}

export function analyzeSprintRisk(sprint: Sprint, cards: Card[], columns?: BoardColumn[]): SprintRiskReport {
    const doneIds = new Set<string>(['done']);
    for (const col of columns || []) {
        if (col.isDone) doneIds.add(col.id);
    }

    const sprintCards = cards.filter(c => c.sprintId === sprint.id);
    const total = sprintCards.length;
    const completed = sprintCards.filter(c => doneIds.has(c.col)).length;
    const completionPct = total > 0 ? Math.round((completed / total) * 100) : 0;

    const now = Date.now();
    const todayStr = new Date().toISOString().slice(0, 10);
    let daysRemaining: number | null = null;
    if (sprint.endDate) {
        const endMs = new Date(`${sprint.endDate}T23:59:59Z`).getTime();
        if (!isNaN(endMs)) {
            daysRemaining = Math.ceil((endMs - now) / (1000 * 3600 * 24));
        }
    }

    const openCards = sprintCards.filter(c => !doneIds.has(c.col));
    const blockedCount = openCards.filter(c => Array.isArray(c.blockedBy) && c.blockedBy.length > 0).length;
    const unassignedCount = openCards.filter(c => !c.assignee || !c.assignee.trim()).length;
    const overdueCount = openCards.filter(c => c.dueDate && c.dueDate < todayStr).length;

    let riskScore = 10;
    if (daysRemaining !== null && daysRemaining <= 3 && completionPct < 70) riskScore += 40;
    else if (daysRemaining !== null && daysRemaining <= 5 && completionPct < 50) riskScore += 25;
    riskScore += Math.min(25, blockedCount * 10);
    riskScore += Math.min(15, unassignedCount * 5);
    riskScore += Math.min(20, overdueCount * 7);
    riskScore = Math.min(100, riskScore);

    const riskLevel: 'low' | 'medium' | 'high' =
        riskScore >= 60 ? 'high' : riskScore >= 30 ? 'medium' : 'low';

    const recommendations: string[] = [];
    if (blockedCount > 0) recommendations.push(`${blockedCount} engellenmiş (blocked) bilet var; öncelikli olarak engelleyicileri çözün.`);
    if (unassignedCount > 0) recommendations.push(`${unassignedCount} açık bilet henüz kimseye atanmamış; ekip içi dağıtım yapın.`);
    if (overdueCount > 0) recommendations.push(`${overdueCount} biletin bitiş tarihi geçmiş; kapsam daraltma veya tarih güncellemesi değerlendirin.`);
    if (daysRemaining !== null && daysRemaining <= 2 && openCards.length > 0) {
        recommendations.push(`Sprint bitimine ${Math.max(0, daysRemaining)} gün kaldı; kritik olmayan işleri sonraki sprinte devretmeye hazırlanın.`);
    }
    if (recommendations.length === 0) {
        recommendations.push('Sprint akışı sağlıklı görünüyor. Mevcut hız korunursa hedefler zamanında tamamlanacaktır.');
    }

    return {
        sprintId: sprint.id,
        sprintName: sprint.name,
        riskLevel,
        riskScore,
        completionPct,
        daysRemaining,
        blockedCount,
        unassignedCount,
        overdueCount,
        recommendations
    };
}
