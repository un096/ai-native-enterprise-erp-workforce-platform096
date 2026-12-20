import React, { useEffect, useState } from 'react';
import { Search, Sparkles, ArrowRight } from 'lucide-react';
import { ModuleKey, NavItem } from '../types';

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  items: NavItem[];
  onSelect: (key: ModuleKey) => void;
  onOpenCopilot: () => void;
}

export function CommandPalette({ open, onClose, items, onSelect, onOpenCopilot }: CommandPaletteProps) {
  const [query, setQuery] = useState('');

  useEffect(() => {
    if (!open) setQuery('');
  }, [open]);

  if (!open) return null;

  const filtered = items.filter(
    (i) =>
      i.label.toLowerCase().includes(query.toLowerCase()) ||
      i.group.toLowerCase().includes(query.toLowerCase())
  );

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-sm flex items-start justify-center pt-24 px-4" onClick={onClose}>
      <div
        className="w-full max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2.5 px-4 py-3 border-b border-slate-200 dark:border-slate-800">
          <Search className="w-4 h-4 text-slate-400" />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Jump to module or ask AI Copilot..."
            className="flex-1 bg-transparent text-sm focus:outline-none"
          />
          <kbd className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-500">ESC</kbd>
        </div>

        <div className="max-h-80 overflow-y-auto p-2 space-y-1">
          <button
            onClick={() => {
              onOpenCopilot();
              onClose();
            }}
            className="w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-sm bg-brand-50/70 dark:bg-brand-950/40 text-brand-700 dark:text-brand-300 hover:bg-brand-100 dark:hover:bg-brand-900/50"
          >
            <span className="flex items-center gap-2 font-medium">
              <Sparkles className="w-4 h-4" />
              Open RBAC AI Copilot
            </span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>

          {filtered.map((item) => (
            <button
              key={item.key}
              onClick={() => {
                onSelect(item.key);
                onClose();
              }}
              className="w-full flex items-center justify-between px-3 py-2 rounded-xl text-sm hover:bg-slate-100 dark:hover:bg-slate-800 text-left"
            >
              <span>{item.label}</span>
              <span className="text-xs text-slate-400">{item.group}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
