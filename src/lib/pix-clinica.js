import fs from 'node:fs/promises';
import path from 'node:path';
import { revalidatePath } from 'next/cache';
import { getSupabaseAdmin } from '@/lib/supabase-admin';
import { buildPixBrCode, generatePixQrDataUrl } from '@/lib/pix-brcode';

const STATE_ID = 'clinica';
const LOCAL_DEV_STORE_PATH = path.join('/tmp', 'inova-pix-clinica-dev.json');

export const VALID_TARGETS = ['pj', 'pf'];

export function getDestinationConfig(target) {
    const normalized = target === 'pf' ? 'pf' : 'pj';

    if (normalized === 'pf') {
        return {
            target: 'pf',
            label: 'Jefferson PF',
            key: process.env.PIX_CLINICA_PF_KEY || 'drjeffersonreis@gmail.com',
            merchantName: process.env.PIX_CLINICA_PF_NAME || 'Jefferson Souza Reis',
            merchantCity: process.env.PIX_CLINICA_PF_CITY || 'Betim',
        };
    }

    return {
        target: 'pj',
        label: 'Clínica Inova PJ',
        key: process.env.PIX_CLINICA_PJ_KEY || 'pixclinicainova@gmail.com',
        merchantName: process.env.PIX_CLINICA_PJ_NAME || 'Inova Odontologia Ltda',
        merchantCity: process.env.PIX_CLINICA_PJ_CITY || 'Betim',
    };
}

export function formatSaoPauloTimestamp(isoString) {
    if (!isoString) return null;
    try {
        return new Intl.DateTimeFormat('pt-BR', {
            timeZone: 'America/Sao_Paulo',
            dateStyle: 'short',
            timeStyle: 'medium',
        }).format(new Date(isoString));
    } catch {
        return isoString;
    }
}

function hasSupabaseAdminEnv() {
    return Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY);
}

function isLocalDevFallbackAllowed() {
    return process.env.VERCEL !== '1' && process.env.NODE_ENV !== 'production';
}

function defaultState() {
    return {
        active_target: 'pj',
        updated_at: new Date().toISOString(),
        updated_by: 'system',
        reason: 'Padrão inicial (PJ)',
        last_source: 'system',
    };
}

async function readLocalDevStore() {
    try {
        const raw = await fs.readFile(LOCAL_DEV_STORE_PATH, 'utf8');
        const parsed = JSON.parse(raw);
        if (parsed?.state?.active_target === 'pj' || parsed?.state?.active_target === 'pf') {
            return {
                state: parsed.state,
                audit: Array.isArray(parsed.audit) ? parsed.audit : [],
            };
        }
    } catch {
        // Ignore missing/corrupt local file and fall back to PJ default
    }
    return { state: defaultState(), audit: [] };
}

async function writeLocalDevStore(store) {
    await fs.writeFile(LOCAL_DEV_STORE_PATH, JSON.stringify(store, null, 2), 'utf8');
}

async function readPersistedState() {
    if (hasSupabaseAdminEnv()) {
        try {
            const supabaseAdmin = getSupabaseAdmin();
            const { data, error } = await supabaseAdmin
                .from('pix_clinica_state')
                .select('active_target, updated_at, updated_by, reason, last_source')
                .eq('id', STATE_ID)
                .maybeSingle();

            if (error) {
                console.error('Failed to read pix_clinica_state from Supabase:', error.message);
                return { state: defaultState(), fallback: true };
            }

            if (!data || !VALID_TARGETS.includes(data.active_target)) {
                return { state: defaultState(), fallback: true };
            }

            return { state: data, fallback: false };
        } catch (err) {
            console.error('Unexpected error reading pix_clinica_state:', err?.message || err);
            return { state: defaultState(), fallback: true };
        }
    }

    if (isLocalDevFallbackAllowed()) {
        const store = await readLocalDevStore();
        return { state: store.state, fallback: false };
    }

    return { state: defaultState(), fallback: true };
}

export async function getClinicaPixState({ includeQr = false } = {}) {
    const { state, fallback } = await readPersistedState();
    const target = state.active_target === 'pf' ? 'pf' : 'pj';
    const dest = getDestinationConfig(target);

    const brCode = buildPixBrCode({
        key: dest.key,
        merchantName: dest.merchantName,
        merchantCity: dest.merchantCity,
    });

    const result = {
        destino: target,
        label: dest.label,
        desde: state.updated_at,
        desdeBrasilia: formatSaoPauloTimestamp(state.updated_at),
        ultimaTroca: {
            por: state.updated_by,
            motivo: state.reason,
            origem: state.last_source,
            dataHoraBrasilia: formatSaoPauloTimestamp(state.updated_at),
        },
        chaveAtiva: dest.key,
        recebedor: dest.merchantName,
        cidade: dest.merchantCity,
        brCode,
        fallbackPJ: fallback,
    };

    if (includeQr) {
        result.qrDataUrl = await generatePixQrDataUrl(brCode);
    }

    return result;
}

export async function getClinicaPixAuditLog(limit = 20) {
    if (hasSupabaseAdminEnv()) {
        try {
            const supabaseAdmin = getSupabaseAdmin();
            const { data, error } = await supabaseAdmin
                .from('pix_clinica_audit_log')
                .select('id, created_at, previous_target, new_target, reason, source, actor, idempotency_key')
                .order('created_at', { ascending: false })
                .limit(limit);

            if (error) {
                console.error('Failed to read pix_clinica_audit_log:', error.message);
                return [];
            }

            return (data || []).map((row) => ({
                ...row,
                created_at_brasilia: formatSaoPauloTimestamp(row.created_at),
            }));
        } catch (err) {
            console.error('Unexpected error reading pix_clinica_audit_log:', err?.message || err);
            return [];
        }
    }

    if (isLocalDevFallbackAllowed()) {
        const store = await readLocalDevStore();
        return store.audit.slice(0, limit).map((row) => ({
            ...row,
            created_at_brasilia: formatSaoPauloTimestamp(row.created_at),
        }));
    }

    return [];
}

function revalidatePixPages() {
    try {
        revalidatePath('/pix/clinica');
        revalidatePath('/pix');
        revalidatePath('/copia-pix');
    } catch {
        // Safe no-op outside Next.js request context
    }
}

export async function switchClinicaPixTarget({
    target,
    reason,
    source,
    actor,
    idempotencyKey = null,
}) {
    if (!VALID_TARGETS.includes(target)) {
        const err = new Error('Destino inválido. Use apenas "pj" ou "pf".');
        err.statusCode = 400;
        throw err;
    }

    const cleanReason = String(reason || '').trim();
    if (cleanReason.length < 3 || cleanReason.length > 300) {
        const err = new Error('Informe um motivo válido (entre 3 e 300 caracteres).');
        err.statusCode = 400;
        throw err;
    }

    const cleanIdempotencyKey = idempotencyKey ? String(idempotencyKey).trim().slice(0, 128) : null;

    if (hasSupabaseAdminEnv()) {
        const supabaseAdmin = getSupabaseAdmin();

        if (cleanIdempotencyKey) {
            const { data: existingLog, error: lookupError } = await supabaseAdmin
                .from('pix_clinica_audit_log')
                .select('id, created_at, previous_target, new_target, reason, source, actor')
                .eq('idempotency_key', cleanIdempotencyKey)
                .maybeSingle();

            if (lookupError) {
                throw new Error(`Erro ao verificar idempotência: ${lookupError.message}`);
            }

            if (existingLog) {
                const state = await getClinicaPixState();
                return {
                    ...state,
                    changed: false,
                    idempotentReplay: true,
                    unchanged: false,
                };
            }
        }

        const current = await getClinicaPixState();
        if (current.destino === target) {
            return {
                ...current,
                changed: false,
                idempotentReplay: false,
                unchanged: true,
            };
        }

        const now = new Date().toISOString();
        const { error: upsertError } = await supabaseAdmin
            .from('pix_clinica_state')
            .upsert(
                {
                    id: STATE_ID,
                    active_target: target,
                    updated_at: now,
                    updated_by: actor,
                    reason: cleanReason,
                    last_source: source,
                },
                { onConflict: 'id' }
            );

        if (upsertError) {
            throw new Error(`Erro ao atualizar destino Pix: ${upsertError.message}`);
        }

        const { error: auditError } = await supabaseAdmin
            .from('pix_clinica_audit_log')
            .insert({
                previous_target: current.destino,
                new_target: target,
                reason: cleanReason,
                source,
                actor,
                idempotency_key: cleanIdempotencyKey,
            });

        if (auditError) {
            // Handle concurrent idempotent request race gracefully
            if (auditError.code === '23505' && cleanIdempotencyKey) {
                const state = await getClinicaPixState();
                return {
                    ...state,
                    changed: false,
                    idempotentReplay: true,
                    unchanged: false,
                };
            }
            throw new Error(`Erro ao registrar auditoria: ${auditError.message}`);
        }

        revalidatePixPages();
        const updated = await getClinicaPixState();
        return {
            ...updated,
            changed: true,
            idempotentReplay: false,
            unchanged: false,
        };
    }

    if (!isLocalDevFallbackAllowed()) {
        const err = new Error('Persistência Supabase não configurada no servidor (SUPABASE_SERVICE_ROLE_KEY ausente).');
        err.statusCode = 503;
        throw err;
    }

    const store = await readLocalDevStore();

    if (cleanIdempotencyKey) {
        const existing = store.audit.find((entry) => entry.idempotency_key === cleanIdempotencyKey);
        if (existing) {
            const state = await getClinicaPixState();
            return {
                ...state,
                changed: false,
                idempotentReplay: true,
                unchanged: false,
            };
        }
    }

    const currentTarget = store.state.active_target === 'pf' ? 'pf' : 'pj';
    if (currentTarget === target) {
        const state = await getClinicaPixState();
        return {
            ...state,
            changed: false,
            idempotentReplay: false,
            unchanged: true,
        };
    }

    const now = new Date().toISOString();
    store.state = {
        active_target: target,
        updated_at: now,
        updated_by: actor,
        reason: cleanReason,
        last_source: source,
    };

    store.audit.unshift({
        id: store.audit.length + 1,
        created_at: now,
        previous_target: currentTarget,
        new_target: target,
        reason: cleanReason,
        source,
        actor,
        idempotency_key: cleanIdempotencyKey,
    });

    await writeLocalDevStore(store);
    revalidatePixPages();

    const updated = await getClinicaPixState();
    return {
        ...updated,
        changed: true,
        idempotentReplay: false,
        unchanged: false,
    };
}
