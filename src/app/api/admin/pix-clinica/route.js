import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import {
    getClinicaPixAuditLog,
    getClinicaPixState,
    switchClinicaPixTarget,
    VALID_TARGETS,
} from '@/lib/pix-clinica';

export const dynamic = 'force-dynamic';

function noStoreJson(body, status = 200) {
    return NextResponse.json(body, {
        status,
        headers: {
            'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
        },
    });
}

function verifyAdminPassword(req) {
    const expectedPassword = process.env.ADMIN_DASHBOARD_PASSWORD;
    if (!expectedPassword) {
        return { ok: false, status: 503, error: 'ADMIN_DASHBOARD_PASSWORD não configurada no servidor.' };
    }

    const providedPassword = req.headers.get('x-admin-password') || '';
    if (!providedPassword) {
        return { ok: false, status: 401, error: 'Unauthorized' };
    }

    const expectedHash = crypto.createHash('sha256').update(expectedPassword).digest();
    const providedHash = crypto.createHash('sha256').update(providedPassword).digest();
    if (!crypto.timingSafeEqual(expectedHash, providedHash)) {
        return { ok: false, status: 401, error: 'Unauthorized' };
    }

    return { ok: true };
}

export async function GET(req) {
    const auth = verifyAdminPassword(req);
    if (!auth.ok) {
        return noStoreJson({ error: auth.error }, auth.status);
    }

    try {
        const [state, audit] = await Promise.all([
            getClinicaPixState(),
            getClinicaPixAuditLog(20),
        ]);
        return noStoreJson({ state, audit }, 200);
    } catch (error) {
        console.error('GET /api/admin/pix-clinica error:', error?.message || error);
        return noStoreJson({ error: 'Erro ao carregar estado do Pix.' }, 500);
    }
}

export async function POST(req) {
    const auth = verifyAdminPassword(req);
    if (!auth.ok) {
        return noStoreJson({ error: auth.error }, auth.status);
    }

    let body;
    try {
        body = await req.json();
    } catch {
        return noStoreJson({ error: 'JSON inválido.' }, 400);
    }

    const { destino, motivo } = body || {};
    if (!VALID_TARGETS.includes(destino)) {
        return noStoreJson({ error: 'Destino inválido. Use "pj" ou "pf".' }, 400);
    }

    try {
        const result = await switchClinicaPixTarget({
            target: destino,
            reason: motivo || 'Troca manual pelo painel administrativo',
            source: 'manual_admin',
            actor: 'Jefferson (Painel)',
        });
        const audit = await getClinicaPixAuditLog(20);
        return noStoreJson({ ok: true, state: result, audit }, 200);
    } catch (error) {
        const status = error?.statusCode || 500;
        console.error('POST /api/admin/pix-clinica error:', error?.message || error);
        return noStoreJson(
            { error: status < 500 ? error.message : 'Erro ao trocar destino Pix.' },
            status
        );
    }
}
