import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { ImagePlus, Layers, Package, Trash2 } from 'lucide-react';
import {
  compressImageFileToDataUrl,
  getBackgroundRemovedSrc,
  getCachedTransparentSrc,
  type MediaPreset,
} from '../lib/imageUtils';
import { useLanguage } from '../context/LanguageContext';
import { useToast } from '../context/ToastContext';

function useTransparentImageSrc(rawSrc?: string | null, maxDim = 440): string {
  const cleanSrc = rawSrc?.trim() ?? '';
  const [resolvedSrc, setResolvedSrc] = useState<string>(() =>
    cleanSrc ? (getCachedTransparentSrc(cleanSrc) ?? cleanSrc) : ''
  );

  useEffect(() => {
    if (!cleanSrc) {
      setResolvedSrc('');
      return;
    }

    const cached = getCachedTransparentSrc(cleanSrc);
    if (cached) {
      setResolvedSrc(cached);
      return;
    }

    setResolvedSrc(cleanSrc);
    let cancelled = false;
    void getBackgroundRemovedSrc(cleanSrc, maxDim).then((nextSrc) => {
      if (!cancelled && nextSrc) {
        setResolvedSrc(nextSrc);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [cleanSrc, maxDim]);

  return resolvedSrc;
}

interface BrandLogoThumbProps {
  src?: string | null;
  name: string;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  className?: string;
}

const BRAND_SIZE_CLASSES: Record<NonNullable<BrandLogoThumbProps['size']>, string> = {
  xs: 'h-6 w-6',
  sm: 'h-9 w-9',
  md: 'h-11 w-11',
  lg: 'h-14 w-14',
};

export function BrandLogoThumb({
  src,
  name,
  size = 'sm',
  className = '',
}: BrandLogoThumbProps) {
  const [failed, setFailed] = useState(false);
  const displaySrc = useTransparentImageSrc(src, 192);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  const initial = name.trim().charAt(0).toUpperCase();
  const hasImage = Boolean(displaySrc) && !failed;

  if (hasImage) {
    return (
      <div
        className={`shrink-0 overflow-hidden bg-transparent flex items-center justify-center ${BRAND_SIZE_CLASSES[size]} ${className}`}
      >
        <img
          src={displaySrc}
          alt={name}
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
          className="max-h-full max-w-full h-full w-full object-contain"
        />
      </div>
    );
  }

  return (
    <div
      className={`shrink-0 overflow-hidden rounded-lg border border-slate-200 bg-teal-50/70 flex items-center justify-center ${BRAND_SIZE_CLASSES[size]} ${className}`}
    >
      {initial ? (
        <span className="text-xs font-extrabold text-teal-800 select-none">
          {initial}
        </span>
      ) : (
        <Layers className="h-4 w-4 text-slate-400" />
      )}
    </div>
  );
}

interface ProductImageDisplayProps {
  src?: string | null;
  alt: string;
  brandLogoUrl?: string | null;
  brandName?: string;
  variant?: 'thumb' | 'card';
  className?: string;
}

export function ProductImageDisplay({
  src,
  alt,
  brandLogoUrl,
  brandName,
  variant = 'card',
  className = '',
}: ProductImageDisplayProps) {
  const [failed, setFailed] = useState(false);
  const [brandLogoFailed, setBrandLogoFailed] = useState(false);

  const displaySrc = useTransparentImageSrc(src, variant === 'thumb' ? 160 : 440);
  const displayBrandLogo = useTransparentImageSrc(brandLogoUrl, 192);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  useEffect(() => {
    setBrandLogoFailed(false);
  }, [brandLogoUrl]);

  const hasProductImage = Boolean(displaySrc) && !failed;
  const hasBrandLogo = Boolean(displayBrandLogo) && !brandLogoFailed;

  if (variant === 'thumb') {
    return (
      <div
        className={`h-12 w-12 shrink-0 overflow-hidden flex items-center justify-center ${
          hasProductImage
            ? 'bg-transparent'
            : 'rounded-lg border border-slate-200 bg-slate-50/60'
        } ${className}`}
      >
        {hasProductImage ? (
          <img
            src={displaySrc}
            alt={alt}
            loading="lazy"
            referrerPolicy="no-referrer"
            onError={() => setFailed(true)}
            className="max-h-full max-w-full h-full w-full object-contain"
          />
        ) : (
          <Package className="h-4 w-4 text-slate-400" />
        )}
      </div>
    );
  }

  return (
    <div
      className={`relative aspect-square w-full overflow-hidden bg-transparent p-3 sm:p-4 lg:p-2 flex items-center justify-center ${className}`}
    >
      {hasProductImage ? (
        <img
          src={displaySrc}
          alt={alt}
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
          className="max-h-full max-w-full h-full w-full object-contain transition-transform duration-300 group-hover:scale-[1.04]"
        />
      ) : (
        <div className="flex flex-col items-center justify-center gap-1.5 p-3 lg:p-2 text-center select-none">
          {hasBrandLogo ? (
            <div className="h-16 w-16 lg:h-11 lg:w-11 flex items-center justify-center">
              <img
                src={displayBrandLogo}
                alt={brandName || alt}
                loading="lazy"
                referrerPolicy="no-referrer"
                onError={() => setBrandLogoFailed(true)}
                className="max-h-full max-w-full h-full w-full object-contain opacity-75"
              />
            </div>
          ) : (
            <Package className="h-9 w-9 text-slate-300" />
          )}
        </div>
      )}
    </div>
  );
}

interface MediaFieldPickerProps {
  value: string;
  onChange: (value: string) => void;
  preset: MediaPreset;
  label?: string;
  previewName: string;
  compact?: boolean;
}

export function MediaFieldPicker({
  value,
  onChange,
  preset,
  label,
  previewName,
  compact = false,
}: MediaFieldPickerProps) {
  const { t } = useLanguage();
  const { showToast } = useToast();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [processing, setProcessing] = useState(false);

  const isDataUrl = value.trim().startsWith('data:image/');
  const urlInputValue = isDataUrl ? '' : value;

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setProcessing(true);
    try {
      const dataUrl = await compressImageFileToDataUrl(file, preset);
      onChange(dataUrl);
    } catch {
      showToast({
        type: 'error',
        title: t('media.processFailedTitle'),
        description: t('media.processFailedDesc'),
      });
    } finally {
      setProcessing(false);
    }
  };

  return (
    <div className={compact ? 'space-y-2' : 'space-y-1.5'}>
      {label && (
        <span className="block text-xs font-semibold text-slate-700">{label}</span>
      )}
      <div className="flex flex-wrap items-center gap-2.5">
        {preset === 'brand' ? (
          <BrandLogoThumb src={value} name={previewName || 'B'} size={compact ? 'sm' : 'md'} />
        ) : (
          <ProductImageDisplay
            src={value}
            alt={previewName || t('app.product')}
            variant="thumb"
          />
        )}

        <input
          ref={fileInputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif"
          onChange={(e) => void handleFileChange(e)}
          className="hidden"
        />

        <button
          type="button"
          disabled={processing}
          onClick={() => fileInputRef.current?.click()}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 cursor-pointer whitespace-nowrap"
        >
          <ImagePlus className="h-3.5 w-3.5 text-teal-700" />
          <span>
            {processing
              ? t('media.processing')
              : value.trim()
                ? t('media.changeImageBtn')
                : t('media.uploadImageBtn')}
          </span>
        </button>

        {value.trim() && (
          <button
            type="button"
            onClick={() => onChange('')}
            className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-2 text-xs font-medium text-rose-700 hover:bg-rose-100 cursor-pointer whitespace-nowrap"
          >
            <Trash2 className="h-3.5 w-3.5" />
            <span>{t('media.removeImageBtn')}</span>
          </button>
        )}

        {!compact && (
          <input
            type="url"
            dir="ltr"
            value={urlInputValue}
            onChange={(e) => onChange(e.target.value)}
            placeholder={t('media.urlPlaceholder')}
            className="flex-1 min-w-[200px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
          />
        )}
      </div>

      {compact && (
        <input
          type="url"
          dir="ltr"
          value={urlInputValue}
          onChange={(e) => onChange(e.target.value)}
          placeholder={t('media.urlPlaceholder')}
          className="w-full min-w-[180px] rounded border border-slate-300 bg-white px-2.5 py-1 text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
        />
      )}
    </div>
  );
}
