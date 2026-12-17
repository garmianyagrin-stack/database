import { useState } from 'react';
import { ShieldCheck, UserCheck, MessageCircle, Copy, Check, ExternalLink } from 'lucide-react';
import { useLanguage } from '../../context/LanguageContext';
import { LanguageSettingsCard } from '../LanguageSettingsCard';
import { BrandLogoThumb } from '../CatalogMedia';
import {
  formatDateTimeDisplay,
  getRepStatusColor,
  getRepStatusLabel,
  normalizeWhatsAppGroupLink,
} from '../../lib/utils';
import type { Brand, City, Representative } from '../../types/domain';

interface RepProfileViewProps {
  repProfile: Representative;
  cities?: City[];
  brands?: Brand[];
}

export function RepProfileView({ repProfile, cities = [], brands = [] }: RepProfileViewProps) {
  const { t, language } = useLanguage();
  const assignedCityNames = (repProfile.assignedCities ?? [])
    .map((id) => cities.find((c) => c.id === id)?.name)
    .filter((n): n is string => Boolean(n));
  const assignedBrandList = (repProfile.assignedBrands ?? [])
    .map((id) => brands.find((b) => b.id === id))
    .filter((b): b is Brand => Boolean(b));
  const repGroupUrl = normalizeWhatsAppGroupLink(repProfile.whatsappGroupLink);
  const [copiedGroupLink, setCopiedGroupLink] = useState(false);

  const handleCopyGroupLink = async () => {
    if (!repGroupUrl) return;
    try {
      await navigator.clipboard.writeText(repGroupUrl);
      setCopiedGroupLink(true);
      setTimeout(() => setCopiedGroupLink(false), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <div className="w-full grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      <div className="lg:col-span-7 rounded-xl border border-slate-200 bg-white p-6">
        <div className="flex items-center gap-3 mb-5">
          <div className="rounded-lg bg-slate-100 p-2.5 text-slate-700">
            <UserCheck className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-base font-bold text-slate-900">{t('repProfile.title')}</h2>
            <p className="text-xs text-slate-500">{t('repProfile.subtitle')}</p>
          </div>
        </div>

        <dl className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
          <div className="rounded-lg border border-slate-100 bg-slate-50 p-3.5">
            <dt className="text-xs text-slate-500">{t('repProfile.fullName')}</dt>
            <dd className="mt-1 font-semibold text-slate-900">{repProfile.fullName}</dd>
          </div>
          <div className="rounded-lg border border-slate-100 bg-slate-50 p-3.5">
            <dt className="text-xs text-slate-500">{t('repProfile.username')}</dt>
            <dd className="mt-1 font-mono-num font-semibold text-slate-900" dir="ltr">
              {repProfile.username}
            </dd>
          </div>
          <div className="rounded-lg border border-slate-100 bg-slate-50 p-3.5">
            <dt className="text-xs text-slate-500">{t('repProfile.phone')}</dt>
            <dd className="mt-1 font-mono-num text-slate-900" dir="ltr">
              {repProfile.phone || '—'}
            </dd>
          </div>
          <div className="rounded-lg border border-slate-100 bg-slate-50 p-3.5">
            <dt className="text-xs text-slate-500">{t('repProfile.citiesOrRegion')}</dt>
            <dd className="mt-1 text-slate-900 font-medium">
              {assignedCityNames.length > 0
                ? assignedCityNames.join('، ')
                : repProfile.region || '—'}
            </dd>
          </div>
          <div className="rounded-lg border border-slate-100 bg-slate-50 p-3.5 sm:col-span-2">
            <dt className="text-xs text-slate-500">{t('repProfile.assignedBrands')}</dt>
            <dd className="mt-1 text-slate-900 font-medium">
              {assignedBrandList.length > 0 ? (
                <div className="flex flex-wrap gap-2 mt-1">
                  {assignedBrandList.map((brand) => (
                    <span
                      key={brand.id}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-teal-200 bg-teal-50/80 px-2.5 py-1 text-xs font-semibold text-teal-800"
                    >
                      <BrandLogoThumb src={brand.logoUrl} name={brand.name} size="xs" />
                      <span>{brand.name}</span>
                    </span>
                  ))}
                </div>
              ) : (
                <span className="text-amber-700 text-xs font-semibold">
                  {t('repProfile.noBrands')}
                </span>
              )}
            </dd>
          </div>
          <div className="rounded-lg border border-slate-100 bg-slate-50 p-3.5 sm:col-span-2">
            <dt className="text-xs text-slate-500 flex items-center gap-1.5">
              <MessageCircle className="h-3.5 w-3.5 text-emerald-600" />
              <span>{t('repProfile.waGroupLink')}</span>
            </dt>
            <dd className="mt-1.5">
              {repGroupUrl ? (
                <div className="flex flex-wrap items-center justify-between gap-2.5">
                  <span
                    className="font-mono-num text-xs font-semibold text-slate-800 break-all"
                    dir="ltr"
                  >
                    {repGroupUrl}
                  </span>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => void handleCopyGroupLink()}
                      className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
                    >
                      {copiedGroupLink ? (
                        <Check className="h-3.5 w-3.5 text-emerald-600" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                      <span>{copiedGroupLink ? t('app.copied') : t('app.copy')}</span>
                    </button>
                    <a
                      href={repGroupUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-emerald-700"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      <span>{t('repProfile.openGroup')}</span>
                    </a>
                  </div>
                </div>
              ) : (
                <span className="text-xs font-medium text-amber-700">
                  {t('repProfile.noWaLinkYet')}
                </span>
              )}
              <p className="mt-2 text-[11px] text-slate-500">
                {t('repProfile.waLinkAdminOnlyNote')}
              </p>
            </dd>
          </div>
          <div className="rounded-lg border border-slate-100 bg-slate-50 p-3.5">
            <dt className="text-xs text-slate-500">{t('repProfile.accountStatus')}</dt>
            <dd className={`mt-1 font-bold ${getRepStatusColor(repProfile.status)}`}>
              {getRepStatusLabel(repProfile.status, language)}
            </dd>
          </div>
          <div className="rounded-lg border border-slate-100 bg-slate-50 p-3.5">
            <dt className="text-xs text-slate-500">{t('repProfile.createdAt')}</dt>
            <dd className="mt-1 font-mono-num text-xs text-slate-700">
              {formatDateTimeDisplay(repProfile.createdAt)}
            </dd>
          </div>
        </dl>
      </div>

      <div className="lg:col-span-5 space-y-6">
        <LanguageSettingsCard />

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-start gap-3">
            <div className="rounded-lg bg-slate-100 p-2 text-slate-700 shrink-0">
              <ShieldCheck className="h-4 w-4" />
            </div>
            <div className="space-y-1">
              <h3 className="text-sm font-bold text-slate-900">
                {t('creds.repLockedTitle')}
              </h3>
              <p className="text-xs text-slate-600 leading-relaxed">
                {t('creds.repLockedDesc')}
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
