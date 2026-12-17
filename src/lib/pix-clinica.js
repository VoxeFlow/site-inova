import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { revalidatePath } from 'next/cache';
import { buildPixBrCode, generatePixQrDataUrl } from '@/lib/pix-brcode';

const STATE_KEY = 'inova:pix:clinica:state';
const AUDIT_KEY = 'inova:pix:clinica:audit';
const IDEMPOTENCY_PREFIX = 'inova:pix:clinica:idem:';
const IDEMPOTENCY_TTL_SECONDS = 60 * 60 * 24 * 30; // 30 days
const MAX_AUDIT_ENTRIES = 100;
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

function getKvConfig() {
    const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
    const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
    if (!url || !token) {
        return null;
    }
    return {
        url: url.replace(/\/+$/, ''),
        token,
    };
}

async function kvCommand(commandArgs) {
    const kv = getKvConfig();
    if (!kv) {
        throw new Error('Vercel KV / Upstash Redis não configurado.');
    }

    const res = await fetch(kv.url, {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${kv.token}`,
            'Content-Type': 'application/json',
        },
        body: JSON.stringify(commandArgs),
        cache: 'no-store',
    });

    if (!res.ok) {
        const text = await res.text().catch(() => '');
        throw new Error(`Erro HTTP ${res.status} no KV/Redis${text ? `: ${text.slice(0, 120)}` : ''}`);
    }

    const data = await res.json();
    if (data?.error) {
        throw new Error(`Erro Redis: ${data.error}`);
    }
    return data?.result;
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
    if (getKvConfig()) {
        try {
            const raw = await kvCommand(['GET', STATE_KEY]);
            if (!raw) {
                return { state: defaultState(), fallback: false };
            }

            const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
            if (!parsed || parsed.active_target !== 'pj') {
                return {
                    state: {
                        ...defaultState(),
                        reason: 'Regra 2027: PIX da Clínica travado em PJ',
                    },
                    fallback: false,
                };
            }

            return { state: parsed, fallback: false };
        } catch (err) {
            console.error('Failed to read pix_clinica_state from KV/Redis:', err?.message || err);
            return { state: defaultState(), fallback: true };
        }
    }

    if (isLocalDevFallbackAllowed()) {
        const store = await readLocalDevStore();
        if (store.state?.active_target !== 'pj') {
            return {
                state: {
                    ...defaultState(),
                    reason: 'Regra 2027: PIX da Clínica travado em PJ',
                },
                fallback: false,
            };
        }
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
    if (getKvConfig()) {
        try {
            const safeLimit = Math.max(1, Math.min(Number(limit) || 20, MAX_AUDIT_ENTRIES));
            const rawItems = await kvCommand(['LRANGE', AUDIT_KEY, '0', String(safeLimit - 1)]);
            if (!Array.isArray(rawItems)) {
                return [];
            }

            return rawItems
                .map((item) => {
                    try {
                        const row = typeof item === 'string' ? JSON.parse(item) : item;
                        return {
                            ...row,
                            created_at_brasilia: formatSaoPauloTimestamp(row.created_at),
                        };
                    } catch {
                        return null;
                    }
                })
                .filter(Boolean);
        } catch (err) {
            console.error('Failed to read pix_clinica_audit_log from KV/Redis:', err?.message || err);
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

    if (target === 'pf') {
        const err = new Error(
            'Regra 2027 ativa: o PIX da Clínica (/pix/clinica) está travado em PJ (pixclinicainova@gmail.com). Para pagamentos do Dr. Jefferson, utilize /pix/jefferson.'
        );
        err.statusCode = 403;
        throw err;
    }

    const cleanReason = String(reason || '').trim();
    if (cleanReason.length < 3 || cleanReason.length > 300) {
        const err = new Error('Informe um motivo válido (entre 3 e 300 caracteres).');
        err.statusCode = 400;
        throw err;
    }

    const cleanIdempotencyKey = idempotencyKey ? String(idempotencyKey).trim().slice(0, 128) : null;

    if (getKvConfig()) {
        const idemRedisKey = cleanIdempotencyKey
            ? `${IDEMPOTENCY_PREFIX}${crypto.createHash('sha256').update(cleanIdempotencyKey).digest('hex')}`
            : null;

        if (idemRedisKey) {
            const existing = await kvCommand(['GET', idemRedisKey]);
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

        const current = await getClinicaPixState();
        if (current.destino === target) {
            return {
                ...current,
                changed: false,
                idempotentReplay: false,
                unchanged: true,
            };
        }

        if (idemRedisKey) {
            const lockResult = await kvCommand([
                'SET',
                idemRedisKey,
                '1',
                'EX',
                String(IDEMPOTENCY_TTL_SECONDS),
                'NX',
            ]);
            if (lockResult !== 'OK') {
                const state = await getClinicaPixState();
                return {
                    ...state,
                    changed: false,
                    idempotentReplay: true,
                    unchanged: false,
                };
            }
        }

        const now = new Date().toISOString();
        const nextState = {
            active_target: target,
            updated_at: now,
            updated_by: actor,
            reason: cleanReason,
            last_source: source,
        };

        await kvCommand(['SET', STATE_KEY, JSON.stringify(nextState)]);

        const auditEntry = {
            id: crypto.randomUUID(),
            created_at: now,
            previous_target: current.destino,
            new_target: target,
            reason: cleanReason,
            source,
            actor,
            idempotency_key: cleanIdempotencyKey,
        };

        await kvCommand(['LPUSH', AUDIT_KEY, JSON.stringify(auditEntry)]);
        await kvCommand(['LTRIM', AUDIT_KEY, '0', String(MAX_AUDIT_ENTRIES - 1)]);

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
        const err = new Error(
            'Armazenamento Vercel KV / Upstash Redis não configurado no servidor (KV_REST_API_URL / KV_REST_API_TOKEN ausentes).'
        );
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
