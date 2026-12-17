import { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Globe } from 'lucide-react';
import { LANGUAGE_OPTIONS, useLanguage } from '../context/LanguageContext';
import { useToast } from '../context/ToastContext';
import type { AppLanguage } from '../i18n';

export function LanguageSwitcherButton({ compact = false }: { compact?: boolean }) {
  const { language, languageOption, setLanguage, t } = useLanguage();
  const { showToast } = useToast();
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
      }
    };

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  const handleSelect = async (nextLang: AppLanguage, nativeName: string) => {
    setOpen(false);
    if (nextLang === language) return;
    await setLanguage(nextLang);
    showToast({
      type: 'success',
      title: t('lang.savedToastTitle'),
      description: t('lang.savedToastDesc', { language: nativeName }),
    });
  };

  return (
    <div ref={containerRef} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-label={t('lang.switchAria')}
        aria-expanded={open}
        aria-haspopup="listbox"
        title={t('lang.switchAria')}
        className={`inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap ${
          compact ? 'px-2 py-1.5 text-xs font-semibold' : 'px-2.5 py-2 text-xs font-semibold'
        }`}
      >
        <Globe className="h-4 w-4 text-teal-700 shrink-0" />
        <span className="hidden sm:inline">{languageOption.shortLabel}</span>
        <ChevronDown className="h-3.5 w-3.5 text-slate-400 shrink-0" />
      </button>

      {open && (
        <div
          role="listbox"
          aria-label={t('lang.menuTitle')}
          className="absolute left-0 top-11 z-50 w-48 rounded-xl border border-slate-200 bg-white py-1.5 shadow-xl"
        >
          <div className="px-3 py-1.5 text-[11px] font-semibold text-slate-500 border-b border-slate-100">
            {t('lang.menuTitle')}
          </div>
          {LANGUAGE_OPTIONS.map((opt) => {
            const active = opt.code === language;
            return (
              <button
                key={opt.code}
                type="button"
                role="option"
                aria-selected={active}
                onClick={() => void handleSelect(opt.code, opt.nativeName)}
                className={`w-full flex items-center justify-between gap-2 px-3 py-2 text-xs transition-colors cursor-pointer text-right ${
                  active
                    ? 'bg-teal-50/70 font-bold text-teal-900'
                    : 'text-slate-700 hover:bg-slate-50'
                }`}
              >
                <span>{opt.nativeName}</span>
                {active && <Check className="h-3.5 w-3.5 text-teal-700 shrink-0" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
