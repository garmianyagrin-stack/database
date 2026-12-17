import { Check, Globe } from 'lucide-react';
import { LANGUAGE_OPTIONS, useLanguage } from '../context/LanguageContext';
import { useToast } from '../context/ToastContext';
import type { AppLanguage } from '../i18n';

export function LanguageSettingsCard() {
  const { language, savingLanguage, setLanguage, t } = useLanguage();
  const { showToast } = useToast();

  const handleSelect = async (nextLang: AppLanguage, nativeName: string) => {
    if (nextLang === language || savingLanguage) return;
    await setLanguage(nextLang);
    showToast({
      type: 'success',
      title: t('lang.savedToastTitle'),
      description: t('lang.savedToastDesc', { language: nativeName }),
    });
  };

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-6">
      <div className="flex items-start gap-3 mb-4">
        <div className="rounded-lg bg-teal-50 p-2.5 text-teal-700 border border-teal-200">
          <Globe className="h-5 w-5" />
        </div>
        <div>
          <h2 className="text-base font-bold text-slate-900">{t('lang.cardTitle')}</h2>
          <p className="mt-1 text-xs text-slate-600 leading-relaxed">{t('lang.cardDesc')}</p>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        {LANGUAGE_OPTIONS.map((opt) => {
          const active = opt.code === language;
          return (
            <button
              key={opt.code}
              type="button"
              disabled={savingLanguage}
              onClick={() => void handleSelect(opt.code, opt.nativeName)}
              className={`rounded-xl border p-4 text-right transition-colors cursor-pointer flex items-center justify-between gap-3 ${
                active
                  ? 'border-teal-600 bg-teal-50/70'
                  : 'border-slate-200 bg-white hover:bg-slate-50'
              }`}
            >
              <div className="min-w-0">
                <span className="block text-sm font-bold text-slate-900">{opt.nativeName}</span>
                {active && (
                  <span className="inline-block mt-1 text-[11px] font-semibold text-teal-700">
                    {t('lang.activeBadge')}
                  </span>
                )}
              </div>
              {active && (
                <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-teal-700 text-white shrink-0">
                  <Check className="h-3.5 w-3.5" />
                </span>
              )}
            </button>
          );
        })}
      </div>

      <p className="mt-3 text-[11px] text-slate-500">{t('lang.localFallbackNote')}</p>
    </div>
  );
}
