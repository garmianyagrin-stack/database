import { useLanguage } from '../context/LanguageContext';

interface BrandMarkProps {
  className?: string;
  badgeCount?: number;
  showAlertDot?: boolean;
}

export function BrandMark({
  className = 'h-9 w-9',
  badgeCount = 0,
  showAlertDot = false,
}: BrandMarkProps) {
  const { t } = useLanguage();
  const hasAlert = badgeCount > 0 || showAlertDot;

  return (
    <span className={`relative inline-flex shrink-0 ${className}`}>
      <img
        src="/app-logo.png"
        alt={t('app.name')}
        className="h-full w-full rounded-xl object-cover ring-1 ring-slate-200/80 shadow-xs bg-white"
        draggable={false}
      />

      {hasAlert && (
        <span
          className="absolute -top-1 -right-1 flex items-center justify-center"
          aria-label={t('app.newAlertAria')}
        >
          <span className="absolute inline-flex h-full w-full rounded-full bg-rose-500 opacity-75 animate-ping" />
          {badgeCount > 0 ? (
            <span className="relative inline-flex min-w-[17px] h-[17px] items-center justify-center rounded-full border-2 border-white bg-rose-600 px-1 text-[9px] font-bold font-mono-num text-white shadow-sm leading-none">
              {badgeCount > 99 ? '99+' : badgeCount}
            </span>
          ) : (
            <span className="relative inline-flex h-3.5 w-3.5 rounded-full border-2 border-white bg-rose-600 shadow-sm" />
          )}
        </span>
      )}
    </span>
  );
}
