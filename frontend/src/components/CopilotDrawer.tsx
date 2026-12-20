import React, { useState } from 'react';
import { X, Sparkles, Send, CheckCircle2, ShieldCheck } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { useToast } from './ToastContext';

interface CopilotDrawerProps {
  open: boolean;
  onClose: () => void;
  userRole: string;
}

interface CopilotMessage {
  role: 'user' | 'assistant';
  text: string;
  status?: string;
  draftAction?: {
    type: string;
    endpoint: string;
    method: 'POST';
    requires_confirmation: boolean;
    payload: Record<string, unknown>;
  } | null;
  confirmed?: boolean;
}

export function CopilotDrawer({ open, onClose, userRole }: CopilotDrawerProps) {
  const { pushToast } = useToast();
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [messages, setMessages] = useState<CopilotMessage[]>([
    {
      role: 'assistant',
      text: `Hello! I'm your RBAC-aware ERP Copilot (scoped to ${userRole}). Ask me about your leaves, tickets, overdue invoices, or ask me to draft an IT ticket or expense claim.`,
    },
  ]);

  if (!open) return null;

  const sendQuery = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!query.trim() || loading) return;
    const text = query.trim();
    setQuery('');
    setMessages((prev) => [...prev, { role: 'user', text }]);
    setLoading(true);
    try {
      const res = await apiFetch('/api/ai/copilot', {
        method: 'POST',
        body: JSON.stringify({ query: text }),
      });
      setMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          text: res.answer,
          status: res.status,
          draftAction: res.draft_action || null,
        },
      ]);
    } catch (err: any) {
      pushToast(err.message, 'error');
    } finally {
      setLoading(false);
    }
  };

  const confirmDraft = async (idx: number, draft: NonNullable<CopilotMessage['draftAction']>) => {
    try {
      await apiFetch(draft.endpoint, {
        method: draft.method,
        body: JSON.stringify(draft.payload),
      });
      setMessages((prev) => prev.map((m, i) => (i === idx ? { ...m, confirmed: true } : m)));
      pushToast(`${draft.type} submitted after human confirmation!`, 'success');
    } catch (err: any) {
      pushToast(err.message, 'error');
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/40 backdrop-blur-xs" onClick={onClose}>
      <div
        className="w-full max-w-md bg-white dark:bg-slate-900 h-full shadow-2xl border-l border-slate-200 dark:border-slate-800 flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="p-2 rounded-xl bg-brand-50 dark:bg-brand-950 text-brand-600">
              <Sparkles className="w-4 h-4" />
            </div>
            <div>
              <h3 className="font-semibold text-sm">Enterprise AI Copilot</h3>
              <p className="text-[11px] text-slate-500 flex items-center gap-1">
                <ShieldCheck className="w-3 h-3 text-emerald-500" />
                RBAC Scoped ({userRole}) • Human-in-the-loop
              </p>
            </div>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-3">
          {messages.map((m, idx) => (
            <div key={idx} className={`flex flex-col ${m.role === 'user' ? 'items-end' : 'items-start'}`}>
              <div
                className={`max-w-[85%] rounded-2xl px-3.5 py-2.5 text-sm ${
                  m.role === 'user'
                    ? 'bg-brand-600 text-white'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-100'
                }`}
              >
                <p className="whitespace-pre-wrap">{m.text}</p>
                {m.status === 'fallback' && (
                  <span className="inline-block mt-1 text-[10px] px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300">
                    Deterministic Fallback
                  </span>
                )}
              </div>

              {m.draftAction && (
                <div className="mt-2 w-[85%] p-3 rounded-xl border border-brand-200 dark:border-brand-800 bg-brand-50/50 dark:bg-brand-950/30 text-xs space-y-2">
                  <div className="font-semibold text-brand-700 dark:text-brand-300">
                    Draft Action: {m.draftAction.type}
                  </div>
                  <pre className="text-[11px] bg-white dark:bg-slate-900 p-2 rounded-lg overflow-x-auto border border-slate-200 dark:border-slate-800">
                    {JSON.stringify(m.draftAction.payload, null, 2)}
                  </pre>
                  {m.confirmed ? (
                    <div className="flex items-center gap-1 text-emerald-600 font-medium">
                      <CheckCircle2 className="w-3.5 h-3.5" /> Confirmed & Submitted
                    </div>
                  ) : (
                    <button
                      onClick={() => confirmDraft(idx, m.draftAction!)}
                      className="w-full py-1.5 rounded-lg bg-brand-600 hover:bg-brand-700 text-white font-semibold"
                    >
                      Confirm & Submit {m.draftAction.type}
                    </button>
                  )}
                </div>
              )}
            </div>
          ))}
          {loading && <div className="text-xs text-slate-400 animate-pulse">Copilot is thinking...</div>}
        </div>

        <form onSubmit={sendQuery} className="p-3 border-t border-slate-200 dark:border-slate-800 flex gap-2">
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="e.g. Draft an IT ticket for VPN access..."
            className="flex-1 px-3 py-2 text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 focus:outline-none focus:ring-2 focus:ring-brand-500"
          />
          <button
            type="submit"
            disabled={loading}
            className="px-3.5 py-2 rounded-xl bg-brand-600 hover:bg-brand-700 text-white disabled:opacity-50"
          >
            <Send className="w-4 h-4" />
          </button>
        </form>
      </div>
    </div>
  );
}
