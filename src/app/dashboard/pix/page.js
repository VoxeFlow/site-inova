'use client';

import { useCallback, useEffect, useState } from 'react';
import { QrCode, RefreshCw, ShieldAlert, CheckCircle2, History } from 'lucide-react';

export default function DashboardPixPage() {
    const [adminPass, setAdminPass] = useState('');
    const [needsPixAuth, setNeedsPixAuth] = useState(false);
    const [pixPassInput, setPixPassInput] = useState('');
    const [state, setState] = useState(null);
    const [audit, setAudit] = useState([]);
    const [reason, setReason] = useState('');
    const [loading, setLoading] = useState(true);
    const [submitting, setSubmitting] = useState(false);
    const [feedback, setFeedback] = useState(null);

    const loadState = useCallback(async (passwordToUse) => {
        setLoading(true);
        setFeedback(null);
        try {
            const res = await fetch('/api/admin/pix-clinica', {
                headers: {
                    'x-admin-password': passwordToUse,
                },
                cache: 'no-store',
            });
            const data = await res.json();
            if (res.status === 401) {
                setNeedsPixAuth(true);
                throw new Error('Informe a senha administrativa do Pix (ADMIN_DASHBOARD_PASSWORD).');
            }
            if (!res.ok) {
                throw new Error(data.error || 'Falha ao carregar estado do Pix');
            }
            setNeedsPixAuth(false);
            setState(data.state);
            setAudit(data.audit || []);
        } catch (err) {
            setFeedback({ type: 'error', text: err.message });
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        const saved =
            typeof window !== 'undefined'
                ? window.sessionStorage.getItem('inova_pix_admin_pass') ||
                  window.sessionStorage.getItem('inova_admin_pass') ||
                  ''
                : '';
        setAdminPass(saved);
        if (saved) {
            loadState(saved);
        } else {
            setNeedsPixAuth(true);
            setLoading(false);
        }
    }, [loadState]);

    const handlePixAuthSubmit = async (e) => {
        e.preventDefault();
        const trimmed = pixPassInput.trim();
        if (!trimmed) return;
        if (typeof window !== 'undefined') {
            window.sessionStorage.setItem('inova_pix_admin_pass', trimmed);
        }
        setAdminPass(trimmed);
        await loadState(trimmed);
    };

    const handleSwitch = async (destino) => {
        const cleanReason = reason.trim() || `Troca manual para ${destino.toUpperCase()} pelo painel`;
        setSubmitting(true);
        setFeedback(null);
        try {
            const res = await fetch('/api/admin/pix-clinica', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'x-admin-password': adminPass,
                },
                body: JSON.stringify({
                    destino,
                    motivo: cleanReason,
                }),
            });
            const data = await res.json();
            if (!res.ok) {
                throw new Error(data.error || 'Falha ao alternar destino Pix');
            }
            setState(data.state);
            setAudit(data.audit || []);
            setReason('');
            setFeedback({
                type: 'success',
                text: `Destino atualizado para ${data.state.label} (${data.state.chaveAtiva}).`,
            });
        } catch (err) {
            setFeedback({ type: 'error', text: err.message });
        } finally {
            setSubmitting(false);
        }
    };

    return (
        <div className="max-w-4xl space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                    <h1 className="text-2xl font-black text-gray-900 flex items-center gap-2">
                        <QrCode className="text-brand-gold" />
                        Controle do Pix da Clínica
                    </h1>
                    <p className="text-sm text-gray-600 mt-1">
                        Alterna imediatamente o QR Code e a chave exibidos em <code>/pix/clinica</code> entre PJ e PF.
                    </p>
                </div>
                <button
                    onClick={() => loadState(adminPass)}
                    disabled={loading}
                    className="inline-flex items-center gap-2 rounded-lg border border-gray-200 bg-white px-4 py-2 text-sm font-bold text-gray-700 hover:bg-gray-50 disabled:opacity-50"
                >
                    <RefreshCw size={16} className={loading ? 'animate-spin' : ''} />
                    Atualizar
                </button>
            </div>

            {feedback && (
                <div
                    className={`rounded-xl border p-4 text-sm font-medium flex items-center gap-2 ${
                        feedback.type === 'error'
                            ? 'border-red-200 bg-red-50 text-red-800'
                            : 'border-emerald-200 bg-emerald-50 text-emerald-800'
                    }`}
                >
                    {feedback.type === 'error' ? <ShieldAlert size={18} /> : <CheckCircle2 size={18} />}
                    <span>{feedback.text}</span>
                </div>
            )}

            {needsPixAuth && (
                <form
                    onSubmit={handlePixAuthSubmit}
                    className="rounded-2xl border border-gray-200 bg-white p-6 shadow-sm space-y-3 max-w-md"
                >
                    <p className="text-sm font-bold text-gray-900">Autenticação do Controle Pix</p>
                    <p className="text-xs text-gray-600">
                        Digite a senha configurada em <code>ADMIN_DASHBOARD_PASSWORD</code> na Vercel.
                    </p>
                    <div className="flex gap-2">
                        <input
                            type="password"
                            value={pixPassInput}
                            onChange={(e) => setPixPassInput(e.target.value)}
                            placeholder="Senha administrativa do Pix"
                            className="flex-1 rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-sm text-gray-900 outline-none focus:border-brand-gold"
                        />
                        <button
                            type="submit"
                            className="rounded-lg bg-brand-gold px-4 py-2 text-sm font-bold text-white hover:bg-brand-gold-dark"
                        >
                            Desbloquear
                        </button>
                    </div>
                </form>
            )}

            {state && (
                <div className="grid gap-6 md:grid-cols-2">
                    <div className="rounded-2xl border border-gray-200 bg-white p-6 shadow-sm space-y-3">
                        <p className="text-xs font-bold uppercase tracking-wider text-gray-400">Destino Ativo Agora</p>
                        <div className="flex items-center gap-3">
                            <span
                                className={`inline-flex items-center rounded-full px-3 py-1 text-xs font-black uppercase ${
                                    state.destino === 'pj'
                                        ? 'bg-emerald-100 text-emerald-800'
                                        : 'bg-amber-100 text-amber-800'
                                }`}
                            >
                                {state.destino}
                            </span>
                            <span className="text-lg font-black text-gray-900">{state.label}</span>
                        </div>
                        <div className="text-sm text-gray-700 space-y-1 pt-2 border-t border-gray-100">
                            <p><strong>Chave ativa:</strong> {state.chaveAtiva}</p>
                            <p><strong>Recebedor (banco):</strong> {state.recebedor}</p>
                            <p><strong>Cidade:</strong> {state.cidade}</p>
                            <p><strong>Desde (Brasília):</strong> {state.desdeBrasilia}</p>
                            <p><strong>Última origem:</strong> {state.ultimaTroca?.origem} ({state.ultimaTroca?.por})</p>
                            <p><strong>Motivo:</strong> {state.ultimaTroca?.motivo}</p>
                        </div>
                    </div>

                    <div className="rounded-2xl border border-gray-200 bg-white p-6 shadow-sm space-y-4">
                        <p className="text-xs font-bold uppercase tracking-wider text-gray-400">Troca Manual</p>
                        <div>
                            <label className="block text-xs font-bold text-gray-700 mb-1">
                                Motivo da alteração (registrado na auditoria)
                            </label>
                            <input
                                type="text"
                                value={reason}
                                onChange={(e) => setReason(e.target.value)}
                                placeholder="Ex.: Balanceamento mensal / Retorno para PJ"
                                className="w-full rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-sm text-gray-900 outline-none focus:border-brand-gold"
                            />
                        </div>

                        <div className="grid grid-cols-2 gap-3 pt-2">
                            <button
                                onClick={() => handleSwitch('pj')}
                                disabled={submitting || state.destino === 'pj'}
                                className="rounded-xl bg-emerald-600 px-4 py-3 text-sm font-black text-white hover:bg-emerald-700 disabled:opacity-40"
                            >
                                Ativar PJ (Clínica)
                            </button>
                            <button
                                onClick={() => handleSwitch('pf')}
                                disabled
                                title="Regra 2027: /pix/clinica travado em PJ; use /pix/jefferson"
                                className="rounded-xl bg-amber-600 px-4 py-3 text-sm font-black text-white opacity-40 cursor-not-allowed"
                            >
                                Ativar PF (Desligado — use /pix/jefferson)
                            </button>
                        </div>
                        <p className="text-xs text-gray-500">
                            Regra 2027 ativa: <code>/pix/clinica</code> permanece fixo em PJ (<code>pixclinicainova@gmail.com</code>). Pagamentos do Dr. Jefferson usam a página fixa <code>/pix/jefferson</code>.
                        </p>
                    </div>
                </div>
            )}

            <div className="rounded-2xl border border-gray-200 bg-white p-6 shadow-sm">
                <h2 className="text-base font-black text-gray-900 flex items-center gap-2 mb-4">
                    <History size={18} className="text-gray-500" />
                    Histórico de Auditoria (últimas 20 trocas)
                </h2>
                {audit.length === 0 ? (
                    <p className="text-sm text-gray-500">Nenhuma troca registrada até o momento.</p>
                ) : (
                    <div className="overflow-x-auto">
                        <table className="w-full text-left text-sm">
                            <thead>
                                <tr className="border-b border-gray-200 text-xs uppercase text-gray-500">
                                    <th className="py-2 pr-4">Data/Hora (SP)</th>
                                    <th className="py-2 pr-4">Troca</th>
                                    <th className="py-2 pr-4">Origem</th>
                                    <th className="py-2">Motivo</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-gray-100">
                                {audit.map((item) => (
                                    <tr key={item.id}>
                                        <td className="py-2.5 pr-4 whitespace-nowrap text-gray-700">
                                            {item.created_at_brasilia}
                                        </td>
                                        <td className="py-2.5 pr-4 font-bold whitespace-nowrap">
                                            {item.previous_target.toUpperCase()} → {item.new_target.toUpperCase()}
                                        </td>
                                        <td className="py-2.5 pr-4 whitespace-nowrap text-gray-600">
                                            {item.source} ({item.actor})
                                        </td>
                                        <td className="py-2.5 text-gray-700">{item.reason}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                )}
            </div>
        </div>
    );
}
