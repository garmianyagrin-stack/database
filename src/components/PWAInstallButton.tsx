import { useState } from 'react';
import { Download, Smartphone, Monitor, ExternalLink, X } from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';
import { usePWAInstall } from '../hooks/usePWAInstall';

export function PWAInstallButton({ compact = false }: { compact?: boolean }) {
  const { isInstallable, isInstalled, isIOS, isInIframe, install } = usePWAInstall();
  const { t } = useLanguage();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  const handleClick = async () => {
    if (isInstallable) {
      await install();
      return;
    }
    setShowGuide(true);
  };

  return (
    <>
      <button
        type="button"
        onClick={handleClick}
        className={`inline-flex items-center gap-1.5 rounded-lg border border-teal-700 bg-teal-700 text-white hover:bg-teal-800 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
          compact ? 'px-2.5 py-1.5 text-xs font-semibold' : 'px-3.5 py-2 text-xs font-semibold'
        }`}
      >
        <Download className="h-3.5 w-3.5 shrink-0" />
        <span>{t('pwa.installButton')}</span>
      </button>

      {showGuide && (
        <div className="no-print fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-lg rounded-xl border border-slate-200 bg-white p-6 shadow-xl space-y-4 text-right">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-base font-bold text-slate-900">{t('pwa.modalTitle')}</h3>
                <p className="text-xs text-slate-500 mt-0.5">{t('pwa.modalSubtitle')}</p>
              </div>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="rounded p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
                aria-label={t('app.close')}
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {isInIframe && (
              <div className="rounded-lg border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900 space-y-2">
                <p className="font-semibold">{t('pwa.iframeTitle')}</p>
                <p className="leading-relaxed">{t('pwa.iframeDesc')}</p>
                <a
                  href={typeof window !== 'undefined' ? window.location.href : '/'}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-md bg-amber-800 px-3 py-1.5 font-semibold text-white hover:bg-amber-900"
                >
                  <span>{t('pwa.openNewTab')}</span>
                  <ExternalLink className="h-3.5 w-3.5" />
                </a>
              </div>
            )}

            <div className="space-y-3 text-xs text-slate-700">
              {isIOS ? (
                <div className="rounded-lg border border-teal-200 bg-teal-50/60 p-4 space-y-1.5">
                  <div className="flex items-center gap-2 font-bold text-slate-900">
                    <Smartphone className="h-4 w-4 text-teal-700" />
                    <span>{t('pwa.iosTitle')}</span>
                  </div>
                  <p className="leading-relaxed">
                    {t('pwa.iosStep1Prefix')} <strong>Share</strong> {t('pwa.iosStep1Suffix')}
                  </p>
                  <p className="leading-relaxed">
                    {t('pwa.iosStep2Prefix')} <strong>Add to Home Screen</strong> {t('pwa.iosStep2Mid')}{' '}
                    <strong>Add</strong> {t('pwa.iosStep2Suffix')}
                  </p>
                </div>
              ) : (
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 space-y-1.5">
                  <div className="flex items-center gap-2 font-bold text-slate-900">
                    <Smartphone className="h-4 w-4 text-teal-700" />
                    <span>{t('pwa.iosTitle')}</span>
                  </div>
                  <p>
                    {t('pwa.iosCompactPrefix')} <strong>Share</strong> {t('pwa.iosCompactMid')}{' '}
                    <strong>Add to Home Screen</strong> {t('pwa.iosCompactSuffix')}
                  </p>
                </div>
              )}

              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 space-y-1.5">
                <div className="flex items-center gap-2 font-bold text-slate-900">
                  <Smartphone className="h-4 w-4 text-teal-700" />
                  <span>{t('pwa.androidTitle')}</span>
                </div>
                <p>
                  {t('pwa.androidPrefix')} <strong>Install app</strong> {t('pwa.androidMid')}{' '}
                  <strong>Add to Home screen</strong> {t('pwa.androidSuffix')}
                </p>
              </div>

              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 space-y-1.5">
                <div className="flex items-center gap-2 font-bold text-slate-900">
                  <Monitor className="h-4 w-4 text-teal-700" />
                  <span>{t('pwa.desktopTitle')}</span>
                </div>
                <p>{t('pwa.desktopDesc')}</p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="w-full rounded-lg bg-slate-900 py-2.5 text-xs font-semibold text-white hover:bg-slate-800 cursor-pointer"
            >
              {t('pwa.understood')}
            </button>
          </div>
        </div>
      )}
    </>
  );
}
