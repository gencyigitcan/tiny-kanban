// ============================================================
//  JWT (HS256) & HttpOnly Session Cookie Service
//  Zero external dependencies — Node.js & Cloudflare Workers compatible
// ============================================================
import crypto from 'crypto';
import { dbContext } from '../lib/db.js';

export const SESSION_COOKIE_NAME = 'kanban_session';

export interface JwtPayload {
    sub: string;      // userId
    username: string;
    role: string;
    tid: string;      // tenantId
    jti: string;      // unique token ID for revocation
    iat: number;
    exp: number;
}

function base64UrlEncode(input: Buffer | string): string {
    const buf = typeof input === 'string' ? Buffer.from(input, 'utf8') : input;
    return buf.toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

function base64UrlDecode(str: string): Buffer {
    const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4);
    return Buffer.from(padded, 'base64');
}

export function getJwtSecret(): string {
    const store = dbContext.getStore();
    const fromBinding = store?.envBindings?.JWT_SECRET;
    if (typeof fromBinding === 'string' && fromBinding.trim().length >= 16) {
        return fromBinding.trim();
    }
    if (typeof process !== 'undefined' && process.env?.JWT_SECRET && process.env.JWT_SECRET.trim().length >= 16) {
        return process.env.JWT_SECRET.trim();
    }
    const g = globalThis as any;
    if (!g.__kanbanJwtSecret) {
        g.__kanbanJwtSecret = crypto.randomBytes(32).toString('hex');
    }
    return g.__kanbanJwtSecret;
}

export function signJwt(
    claims: Omit<JwtPayload, 'iat' | 'exp' | 'jti'> & { jti?: string },
    ttlSeconds: number = 7 * 24 * 60 * 60,
    secretOverride?: string
): { jwt: string; jti: string; expiresAt: number } {
    const nowSec = Math.floor(Date.now() / 1000);
    const jti = claims.jti || crypto.randomBytes(16).toString('hex');
    const exp = nowSec + ttlSeconds;

    const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
    const payloadObj: JwtPayload = {
        ...claims,
        jti,
        iat: nowSec,
        exp
    };
    const payload = base64UrlEncode(JSON.stringify(payloadObj));
    const signingInput = `${header}.${payload}`;
    const sig = crypto.createHmac('sha256', secretOverride || getJwtSecret()).update(signingInput).digest();

    return {
        jwt: `${signingInput}.${base64UrlEncode(sig)}`,
        jti,
        expiresAt: exp * 1000
    };
}

export function verifyJwt(token: string, secretOverride?: string): JwtPayload | null {
    if (!token || typeof token !== 'string' || token.includes('\0')) return null;
    const parts = token.split('.');
    if (parts.length !== 3) return null;

    const [headerB64, payloadB64, sigB64] = parts;
    if (!headerB64 || !payloadB64 || !sigB64) return null;

    try {
        const header = JSON.parse(base64UrlDecode(headerB64).toString('utf8')) as { alg?: string; typ?: string };
        if (header.alg !== 'HS256') return null;

        const signingInput = `${headerB64}.${payloadB64}`;
        const expectedSig = crypto.createHmac('sha256', secretOverride || getJwtSecret()).update(signingInput).digest();
        const actualSig = base64UrlDecode(sigB64);

        if (expectedSig.length !== actualSig.length || !crypto.timingSafeEqual(expectedSig, actualSig)) {
            return null;
        }

        const payload = JSON.parse(base64UrlDecode(payloadB64).toString('utf8')) as JwtPayload;
        const nowSec = Math.floor(Date.now() / 1000);
        if (!payload.sub || !payload.jti || typeof payload.exp !== 'number' || payload.exp <= nowSec) {
            return null;
        }
        return payload;
    } catch {
        return null;
    }
}

export function parseCookies(cookieHeader?: string | null): Record<string, string> {
    const out: Record<string, string> = {};
    if (!cookieHeader || typeof cookieHeader !== 'string') return out;
    for (const pair of cookieHeader.split(';')) {
        const idx = pair.indexOf('=');
        if (idx <= 0) continue;
        const k = pair.slice(0, idx).trim();
        const v = pair.slice(idx + 1).trim();
        if (k) {
            try {
                out[k] = decodeURIComponent(v);
            } catch {
                out[k] = v;
            }
        }
    }
    return out;
}

export function buildSessionCookie(jwt: string, isSecure: boolean, maxAgeSeconds: number = 7 * 24 * 60 * 60): string {
    const parts = [
        `${SESSION_COOKIE_NAME}=${encodeURIComponent(jwt)}`,
        'HttpOnly',
        'SameSite=Lax',
        'Path=/',
        `Max-Age=${maxAgeSeconds}`
    ];
    if (isSecure) parts.push('Secure');
    return parts.join('; ');
}

export function clearSessionCookie(isSecure: boolean): string {
    const parts = [
        `${SESSION_COOKIE_NAME}=`,
        'HttpOnly',
        'SameSite=Lax',
        'Path=/',
        'Max-Age=0'
    ];
    if (isSecure) parts.push('Secure');
    return parts.join('; ');
}
