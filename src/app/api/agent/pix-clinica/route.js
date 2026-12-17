import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import { getClinicaPixState, switchClinicaPixTarget, VALID_TARGETS } from '@/lib/pix-clinica';

export const dynamic = 'force-dynamic';

const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX_REQUESTS = 30;
const rateLimitStore = new Map();

function noStoreJson(body, status = 200) {
    return NextResponse.json(body, {
        status,
        headers: {
            'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
        },
    });
}

function getClientIp(req) {
    const forwarded = req.headers.get('x-forwarded-for');
    if (forwarded) {
        return forwarded.split(',')[0].trim();
    }
    return req.headers.get('x-real-ip') || 'unknown';
}

function isRateLimited(ip) {
    const now = Date.now();
    const entry = rateLimitStore.get(ip);

    if (!entry || now - entry.windowStart > RATE_LIMIT_WINDOW_MS) {
        rateLimitStore.set(ip, { windowStart: now, count: 1 });
        return false;
    }

    if (entry.count >= RATE_LIMIT_MAX_REQUESTS) {
        return true;
    }

    entry.count += 1;
    return false;
}

function verifyBearerToken(req) {
    const expectedToken = process.env.JAMES_PIX_API_TOKEN;
    if (!expectedToken) {
        return false;
    }

    const authHeader = req.headers.get('authorization') || '';
    if (!authHeader.startsWith('Bearer ')) {
        return false;
    }

    const providedToken = authHeader.slice('Bearer '.length).trim();
    if (!providedToken) {
        return false;
    }

    const expectedHash = crypto.createHash('sha256').update(expectedToken).digest();
    const providedHash = crypto.createHash('sha256').update(providedToken).digest();
    return crypto.timingSafeEqual(expectedHash, providedHash);
}

function formatAgentState(state) {
    return {
        destino: state.destino,
        label: state.label,
        desde: state.desde,
        desdeBrasilia: state.desdeBrasilia,
        ultimaTroca: state.ultimaTroca,
        chaveAtiva: state.chaveAtiva,
        recebedor: state.recebedor,
        cidade: state.cidade,
    };
}

export async function GET(req) {
    if (!verifyBearerToken(req)) {
        return noStoreJson({ error: 'Unauthorized' }, 401);
    }

    if (isRateLimited(getClientIp(req))) {
        return noStoreJson({ error: 'Too Many Requests' }, 429);
    }

    try {
        const state = await getClinicaPixState();
        return noStoreJson(formatAgentState(state), 200);
    } catch (error) {
        console.error('GET /api/agent/pix-clinica error:', error?.message || error);
        return noStoreJson({ error: 'Erro interno ao consultar estado do Pix.' }, 500);
    }
}

export async function POST(req) {
    if (!verifyBearerToken(req)) {
        return noStoreJson({ error: 'Unauthorized' }, 401);
    }

    if (isRateLimited(getClientIp(req))) {
        return noStoreJson({ error: 'Too Many Requests' }, 429);
    }

    let body;
    try {
        body = await req.json();
    } catch {
        return noStoreJson({ error: 'JSON inválido.' }, 400);
    }

    if (!body || typeof body !== 'object' || Array.isArray(body)) {
        return noStoreJson({ error: 'Corpo da requisição deve ser um objeto JSON.' }, 400);
    }

    const allowedKeys = new Set(['destino', 'motivo', 'idempotencyKey']);
    const unknownKeys = Object.keys(body).filter((key) => !allowedKeys.has(key));
    if (unknownKeys.length > 0) {
        return noStoreJson(
            {
                error: 'Parâmetros não permitidos. Apenas destino, motivo e idempotencyKey são aceitos.',
            },
            400
        );
    }

    const { destino, motivo, idempotencyKey } = body;
    if (!VALID_TARGETS.includes(destino)) {
        return noStoreJson(
            { error: 'Destino inválido. Escolha apenas "pj" ou "pf".' },
            400
        );
    }

    try {
        const result = await switchClinicaPixTarget({
            target: destino,
            reason: motivo,
            source: 'james_api',
            actor: 'James (API)',
            idempotencyKey: idempotencyKey || null,
        });

        return noStoreJson(
            {
                ok: true,
                changed: result.changed,
                unchanged: result.unchanged,
                idempotentReplay: result.idempotentReplay,
                ...formatAgentState(result),
            },
            200
        );
    } catch (error) {
        const status = error?.statusCode || 500;
        console.error('POST /api/agent/pix-clinica error:', error?.message || error);
        return noStoreJson(
            { error: status < 500 ? error.message : 'Erro interno ao atualizar destino Pix.' },
            status
        );
    }
}
