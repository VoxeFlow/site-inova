-- ============================================
-- CONTROLE DE DESTINO PIX DA CLÍNICA (PJ / PF)
-- ============================================

CREATE TABLE IF NOT EXISTS pix_clinica_state (
    id TEXT PRIMARY KEY CHECK (id = 'clinica'),
    active_target TEXT NOT NULL DEFAULT 'pj' CHECK (active_target IN ('pj', 'pf')),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_by TEXT NOT NULL DEFAULT 'system',
    reason TEXT NOT NULL DEFAULT 'Configuração inicial (PJ padrão)',
    last_source TEXT NOT NULL DEFAULT 'system' CHECK (last_source IN ('james_api', 'manual_admin', 'emergency_reset', 'system'))
);

INSERT INTO pix_clinica_state (id, active_target, updated_by, reason, last_source)
VALUES ('clinica', 'pj', 'system', 'Configuração inicial (PJ padrão)', 'system')
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS pix_clinica_audit_log (
    id BIGSERIAL PRIMARY KEY,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    previous_target TEXT NOT NULL CHECK (previous_target IN ('pj', 'pf')),
    new_target TEXT NOT NULL CHECK (new_target IN ('pj', 'pf')),
    reason TEXT NOT NULL,
    source TEXT NOT NULL CHECK (source IN ('james_api', 'manual_admin', 'emergency_reset', 'system')),
    actor TEXT NOT NULL,
    idempotency_key TEXT UNIQUE
);

CREATE INDEX IF NOT EXISTS idx_pix_clinica_audit_created_at
ON pix_clinica_audit_log(created_at DESC);

ALTER TABLE pix_clinica_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE pix_clinica_audit_log ENABLE ROW LEVEL SECURITY;
