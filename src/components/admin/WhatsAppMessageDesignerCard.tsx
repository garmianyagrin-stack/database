import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import {
  Check,
  CheckCheck,
  Copy,
  MessageSquareText,
  RotateCcw,
  Save,
  Send,
  Sparkles,
} from 'lucide-react';
import {
  copyTextToClipboard,
  getDefaultWhatsAppItemTemplate,
  getDefaultWhatsAppMessageTemplate,
  getWhatsAppTemplatePresets,
  renderWhatsAppOrderMessage,
  resolveWhatsAppDesignConfig,
  type WhatsAppTemplatePresetId,
} from '../../lib/whatsappTemplate';
import { resolveProductTypes } from '../../lib/productTypes';
import { createProductsByIdMap, getTodayDateStr } from '../../lib/utils';
import { useLanguage } from '../../context/LanguageContext';
import { useToast } from '../../context/ToastContext';
import type { TranslationKey } from '../../i18n';
import {
  BLUEPRINT_LIMITS,
  type Brand,
  type City,
  type GlobalSettings,
  type Product,
  type SubmissionItem,
  type WhatsAppAutoSendMode,
} from '../../types/domain';

interface WhatsAppMessageDesignerCardProps {
  settings: GlobalSettings | null;
  brands?: Brand[];
  products: Product[];
  cities: City[];
  companyName: string;
  saving: boolean;
  onSaveDesign: (payload: {
    whatsappMessageTemplate: string;
    whatsappItemTemplate: string;
    whatsappAutoSendMode: WhatsAppAutoSendMode;
  }) => Promise<void>;
}

const MESSAGE_VAR_BUTTONS: { token: string; labelKey: TranslationKey }[] = [
  { token: '{company}', labelKey: 'waDesigner.varCompany' },
  { token: '{city}', labelKey: 'waDesigner.varCity' },
  { token: '{date}', labelKey: 'waDesigner.varDate' },
  { token: '{time}', labelKey: 'waDesigner.varTime' },
  { token: '{rep_name}', labelKey: 'waDesigner.varRepName' },
  { token: '{rep_username}', labelKey: 'waDesigner.varRepUser' },
  { token: '{status}', labelKey: 'waDesigner.varStatus' },
  { token: '{items}', labelKey: 'waDesigner.varItems' },
  { token: '{item_count}', labelKey: 'waDesigner.varItemCount' },
  { token: '{total_qty}', labelKey: 'waDesigner.varTotalQty' },
  { token: '{note}', labelKey: 'waDesigner.varNote' },
];

const ITEM_VAR_BUTTONS: { token: string; labelKey: TranslationKey }[] = [
  { token: '{index}', labelKey: 'waDesigner.varIndex' },
  { token: '{product}', labelKey: 'waDesigner.varProduct' },
  { token: '{brand}', labelKey: 'waDesigner.varBrand' },
  { token: '{type}', labelKey: 'waDesigner.varType' },
  { token: '{qty}', labelKey: 'waDesigner.varQty' },
  { token: '{unit}', labelKey: 'waDesigner.varUnit' },
];

const AUTO_MODE_OPTIONS: {
  id: WhatsAppAutoSendMode;
  titleKey: TranslationKey;
  descKey: TranslationKey;
}[] = [
  {
    id: 'auto_group',
    titleKey: 'waDesigner.modeAutoGroupTitle',
    descKey: 'waDesigner.modeAutoGroupDesc',
  },
  {
    id: 'auto_prefilled',
    titleKey: 'waDesigner.modeAutoPrefilledTitle',
    descKey: 'waDesigner.modeAutoPrefilledDesc',
  },
  {
    id: 'copy_only',
    titleKey: 'waDesigner.modeCopyOnlyTitle',
    descKey: 'waDesigner.modeCopyOnlyDesc',
  },
  {
    id: 'off',
    titleKey: 'waDesigner.modeOffTitle',
    descKey: 'waDesigner.modeOffDesc',
  },
  {
    id: 'auto_group_paste',
    titleKey: 'waDesigner.modeAutoGroupPasteTitle',
    descKey: 'waDesigner.modeAutoGroupPasteDesc',
  },
];

/**
 * Safely renders WhatsApp-style inline *bold* and _italic_ markers into React nodes.
 */
function renderWhatsAppFormattedLine(line: string, lineIdx: number): ReactNode {
  if (!line) return <br key={`br-${lineIdx}`} />;
  const tokens = line.split(/(\*[^*\n]+\*|_[^_\n]+_)/g);
  return (
    <span key={`line-${lineIdx}`} className="block min-h-[1.25rem]">
      {tokens.map((part, idx) => {
        if (part.length > 2 && part.startsWith('*') && part.endsWith('*')) {
          return (
            <strong key={idx} className="font-bold text-slate-950">
              {part.slice(1, -1)}
            </strong>
          );
        }
        if (part.length > 2 && part.startsWith('_') && part.endsWith('_')) {
          return (
            <em key={idx} className="italic">
              {part.slice(1, -1)}
            </em>
          );
        }
        return <span key={idx}>{part}</span>;
      })}
    </span>
  );
}

export function WhatsAppMessageDesignerCard({
  settings,
  brands = [],
  products,
  cities,
  companyName,
  saving,
  onSaveDesign,
}: WhatsAppMessageDesignerCardProps) {
  const { language, t } = useLanguage();
  const { showToast } = useToast();

  const resolvedConfig = useMemo(
    () => resolveWhatsAppDesignConfig(settings, language),
    [settings, language]
  );

  const [messageTemplate, setMessageTemplate] = useState(resolvedConfig.messageTemplate);
  const [itemTemplate, setItemTemplate] = useState(resolvedConfig.itemTemplate);
  const [autoSendMode, setAutoSendMode] = useState<WhatsAppAutoSendMode>(
    resolvedConfig.autoSendMode
  );
  const [copiedSample, setCopiedSample] = useState(false);

  const messageTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const itemInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setMessageTemplate(resolvedConfig.messageTemplate);
    setItemTemplate(resolvedConfig.itemTemplate);
    setAutoSendMode(resolvedConfig.autoSendMode);
  }, [resolvedConfig]);

  const presets = useMemo(() => getWhatsAppTemplatePresets(language), [language]);
  const productsById = useMemo(() => createProductsByIdMap(products), [products]);
  const productTypes = useMemo(() => resolveProductTypes(settings), [settings]);

  const sampleItems = useMemo<SubmissionItem[]>(() => {
    const activeProducts = products.filter((p) => p.isActive);
    if (activeProducts.length > 0) {
      // Pick products across at least 2 different brands when available to preview brand separation
      const picked: Product[] = [];
      const firstBrandId = activeProducts[0].brandId;
      picked.push(activeProducts[0]);
      const secondSameBrand = activeProducts.find(
        (p) => p.id !== activeProducts[0].id && p.brandId === firstBrandId
      );
      if (secondSameBrand) picked.push(secondSameBrand);
      const otherBrandProduct = activeProducts.find((p) => p.brandId !== firstBrandId);
      if (otherBrandProduct) {
        picked.push(otherBrandProduct);
      } else {
        for (const p of activeProducts) {
          if (picked.length >= 3) break;
          if (!picked.some((x) => x.id === p.id)) picked.push(p);
        }
      }
      const sampleQtys = [12, 8, 5];
      return picked.map((p, idx) => ({
        productId: p.id,
        productName: p.name,
        brandId: p.brandId,
        brandName: p.brandName,
        unit: p.unit,
        quantity: sampleQtys[idx] ?? 5,
      }));
    }
    const sampleUnit = language === 'ar' ? 'كرتون' : 'کارتۆن';
    return [
      {
        productId: 'sample-1',
        productName: 'کێکی شۆکۆلاتە',
        brandId: 'b1',
        brandName: 'شەهریار',
        unit: sampleUnit,
        quantity: 12,
      },
      {
        productId: 'sample-2',
        productName: 'بیسکویتی ڤانێلا',
        brandId: 'b1',
        brandName: 'شەهریار',
        unit: sampleUnit,
        quantity: 8,
      },
      {
        productId: 'sample-3',
        productName: 'شەربەتی پرتەقاڵ',
        brandId: 'b2',
        brandName: 'ئالتون',
        unit: sampleUnit,
        quantity: 5,
      },
    ];
  }, [products, language]);

  const sampleCity = useMemo(() => {
    const firstActive = cities.find((c) => c.isActive);
    return firstActive?.name || 'هەولێر';
  }, [cities]);

  const livePreviewText = useMemo(() => {
    return renderWhatsAppOrderMessage(
      {
        companyName: companyName.trim() || settings?.companyName || t('app.name'),
        workingDate: getTodayDateStr(),
        cityName: sampleCity,
        repName: t('waDesigner.sampleRepName'),
        repUsername: 'ahmad.rep',
        status: 'submitted',
        items: sampleItems,
        note: t('waDesigner.sampleNote'),
        timeText: '14:30',
      },
      {
        settings,
        messageTemplate,
        itemTemplate,
        lang: language,
        brands,
        productsById,
        productTypes,
      }
    );
  }, [
    companyName,
    settings,
    t,
    sampleCity,
    sampleItems,
    messageTemplate,
    itemTemplate,
    language,
    brands,
    productsById,
    productTypes,
  ]);

  const insertIntoMessageTemplate = (token: string) => {
    const el = messageTextareaRef.current;
    if (!el) {
      setMessageTemplate((prev) =>
        `${prev}${token}`.slice(0, BLUEPRINT_LIMITS.WHATSAPP_TEMPLATE_MAX)
      );
      return;
    }
    const start = el.selectionStart ?? messageTemplate.length;
    const end = el.selectionEnd ?? messageTemplate.length;
    const next = (messageTemplate.slice(0, start) + token + messageTemplate.slice(end)).slice(
      0,
      BLUEPRINT_LIMITS.WHATSAPP_TEMPLATE_MAX
    );
    setMessageTemplate(next);
    requestAnimationFrame(() => {
      el.focus();
      const cursor = Math.min(start + token.length, next.length);
      el.setSelectionRange(cursor, cursor);
    });
  };

  const insertIntoItemTemplate = (token: string) => {
    const el = itemInputRef.current;
    if (!el) {
      setItemTemplate((prev) =>
        `${prev} ${token}`.trim().slice(0, BLUEPRINT_LIMITS.WHATSAPP_ITEM_TEMPLATE_MAX)
      );
      return;
    }
    const start = el.selectionStart ?? itemTemplate.length;
    const end = el.selectionEnd ?? itemTemplate.length;
    const next = (itemTemplate.slice(0, start) + token + itemTemplate.slice(end)).slice(
      0,
      BLUEPRINT_LIMITS.WHATSAPP_ITEM_TEMPLATE_MAX
    );
    setItemTemplate(next);
    requestAnimationFrame(() => {
      el.focus();
      const cursor = Math.min(start + token.length, next.length);
      el.setSelectionRange(cursor, cursor);
    });
  };

  const handleApplyPreset = (presetId: WhatsAppTemplatePresetId) => {
    const preset = presets.find((p) => p.id === presetId);
    if (!preset) return;
    setMessageTemplate(preset.messageTemplate);
    setItemTemplate(preset.itemTemplate);
  };

  const handleResetDefault = () => {
    setMessageTemplate(getDefaultWhatsAppMessageTemplate(language));
    setItemTemplate(getDefaultWhatsAppItemTemplate());
    setAutoSendMode('auto_group');
  };

  const handleCopySample = async () => {
    const ok = await copyTextToClipboard(livePreviewText);
    if (ok) {
      setCopiedSample(true);
      showToast({ type: 'success', title: t('waDesigner.sampleCopiedToast') });
      setTimeout(() => setCopiedSample(false), 2000);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    await onSaveDesign({
      whatsappMessageTemplate: messageTemplate.trim().slice(0, BLUEPRINT_LIMITS.WHATSAPP_TEMPLATE_MAX),
      whatsappItemTemplate: itemTemplate.trim().slice(0, BLUEPRINT_LIMITS.WHATSAPP_ITEM_TEMPLATE_MAX),
      whatsappAutoSendMode: autoSendMode,
    });
  };

  return (
    <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
      <div className="p-6 border-b border-slate-200 flex flex-col md:flex-row md:items-start justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="rounded-lg bg-emerald-50 p-2.5 text-emerald-700 border border-emerald-200 shrink-0">
            <MessageSquareText className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-base font-bold text-slate-900">{t('waDesigner.title')}</h2>
            <p className="mt-1 text-xs text-slate-600 leading-relaxed max-w-3xl">
              {t('waDesigner.desc')}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
          <span className="text-xs font-semibold text-slate-500 ml-1">
            {t('waDesigner.presetsLabel')}
          </span>
          {(
            [
              { id: 'classic', label: t('waDesigner.presetClassic') },
              { id: 'detailed', label: t('waDesigner.presetDetailed') },
              { id: 'compact', label: t('waDesigner.presetCompact') },
            ] as const
          ).map((preset) => (
            <button
              key={preset.id}
              type="button"
              onClick={() => handleApplyPreset(preset.id)}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:border-emerald-300 hover:bg-emerald-50 hover:text-emerald-800 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Sparkles className="h-3 w-3 text-emerald-600" />
              <span>{preset.label}</span>
            </button>
          ))}
        </div>
      </div>

      <form onSubmit={handleSubmit} className="p-6 space-y-6">
        {/* Auto-Dispatch Mode Selector */}
        <div className="space-y-2.5">
          <div className="flex items-center gap-2">
            <Send className="h-4 w-4 text-emerald-700" />
            <h3 className="text-xs sm:text-sm font-bold text-slate-900">
              {t('waDesigner.autoModeTitle')}
            </h3>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2.5">
            {AUTO_MODE_OPTIONS.map((opt) => {
              const selected = autoSendMode === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setAutoSendMode(opt.id)}
                  className={`text-right rounded-lg border p-3.5 transition-colors cursor-pointer ${
                    selected
                      ? 'border-emerald-600 bg-emerald-50/70 ring-1 ring-emerald-600/20'
                      : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50/60'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <span
                      className={`text-xs font-bold leading-snug ${
                        selected ? 'text-emerald-900' : 'text-slate-900'
                      }`}
                    >
                      {t(opt.titleKey)}
                    </span>
                    <span
                      className={`mt-0.5 h-4 w-4 rounded-full border flex items-center justify-center shrink-0 ${
                        selected
                          ? 'border-emerald-600 bg-emerald-600 text-white'
                          : 'border-slate-300 bg-white'
                      }`}
                    >
                      {selected && <Check className="h-2.5 w-2.5" />}
                    </span>
                  </div>
                  <p className="mt-1.5 text-[11px] text-slate-600 leading-relaxed">
                    {t(opt.descKey)}
                  </p>
                </button>
              );
            })}
          </div>
        </div>

        {/* Designer Editor + Live WhatsApp Preview Split */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Template Editor */}
          <div className="lg:col-span-7 space-y-5">
            {/* Main Message Template */}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="wa-message-template"
                  className="text-xs font-bold text-slate-800"
                >
                  {t('waDesigner.msgTemplateLabel')}
                </label>
                <span className="text-[11px] font-mono-num text-slate-500">
                  {t('waDesigner.charsCount', {
                    count: messageTemplate.length,
                    max: BLUEPRINT_LIMITS.WHATSAPP_TEMPLATE_MAX,
                  })}
                </span>
              </div>
              <p className="text-[11px] text-slate-500">{t('waDesigner.msgTemplateHint')}</p>

              <div className="flex flex-wrap gap-1.5">
                {MESSAGE_VAR_BUTTONS.map((item) => (
                  <button
                    key={item.token}
                    type="button"
                    onClick={() => insertIntoMessageTemplate(item.token)}
                    className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-semibold text-slate-700 hover:border-teal-400 hover:bg-teal-50 hover:text-teal-900 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <span>{t(item.labelKey)}</span>
                    <span className="font-mono-num text-[10px] text-slate-400" dir="ltr">
                      {item.token}
                    </span>
                  </button>
                ))}
              </div>

              <textarea
                id="wa-message-template"
                ref={messageTextareaRef}
                rows={8}
                value={messageTemplate}
                onChange={(e) => setMessageTemplate(e.target.value)}
                maxLength={BLUEPRINT_LIMITS.WHATSAPP_TEMPLATE_MAX}
                className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm leading-relaxed text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15"
              />
            </div>

            {/* Item Line Template */}
            <div className="space-y-2 pt-3 border-t border-slate-100">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="wa-item-template" className="text-xs font-bold text-slate-800">
                  {t('waDesigner.itemTemplateLabel')}
                </label>
                <span className="text-[11px] font-mono-num text-slate-500">
                  {t('waDesigner.charsCount', {
                    count: itemTemplate.length,
                    max: BLUEPRINT_LIMITS.WHATSAPP_ITEM_TEMPLATE_MAX,
                  })}
                </span>
              </div>
              <p className="text-[11px] text-slate-500">{t('waDesigner.itemTemplateHint')}</p>

              <div className="flex flex-wrap gap-1.5">
                {ITEM_VAR_BUTTONS.map((item) => (
                  <button
                    key={item.token}
                    type="button"
                    onClick={() => insertIntoItemTemplate(item.token)}
                    className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-semibold text-slate-700 hover:border-emerald-400 hover:bg-emerald-50 hover:text-emerald-900 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <span>{t(item.labelKey)}</span>
                    <span className="font-mono-num text-[10px] text-slate-400" dir="ltr">
                      {item.token}
                    </span>
                  </button>
                ))}
              </div>

              <input
                id="wa-item-template"
                ref={itemInputRef}
                type="text"
                value={itemTemplate}
                onChange={(e) => setItemTemplate(e.target.value)}
                maxLength={BLUEPRINT_LIMITS.WHATSAPP_ITEM_TEMPLATE_MAX}
                className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15"
              />
            </div>
          </div>

          {/* Live WhatsApp Bubble Preview */}
          <div className="lg:col-span-5">
            <div className="rounded-xl border border-slate-200 overflow-hidden bg-[#EFEAE2]">
              <div className="bg-[#075E54] text-white px-4 py-3 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-xs font-bold truncate">
                    {companyName.trim() || settings?.companyName || t('app.name')}
                  </p>
                  <p className="text-[11px] text-emerald-100/90 truncate">
                    {t('waDesigner.previewSubtitle')}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void handleCopySample()}
                  className="inline-flex items-center gap-1 rounded-md bg-white/15 hover:bg-white/25 px-2.5 py-1 text-[11px] font-semibold text-white transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  {copiedSample ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  <span>{t('waDesigner.copySampleBtn')}</span>
                </button>
              </div>

              <div className="p-4 min-h-[290px] flex flex-col justify-between gap-3">
                <div className="text-[11px] text-center text-slate-600 font-medium">
                  {t('waDesigner.previewTitle')}
                </div>

                <div className="rounded-xl rounded-tr-xs bg-[#D9FDD3] border border-emerald-200/70 px-3.5 py-3 shadow-xs text-[13px] text-slate-900 leading-relaxed break-words">
                  <div className="space-y-0.5">
                    {livePreviewText
                      .split('\n')
                      .map((line, idx) => renderWhatsAppFormattedLine(line, idx))}
                  </div>
                  <div className="mt-2 flex items-center justify-end gap-1 text-[10px] text-slate-500 font-mono-num" dir="ltr">
                    <span>14:30</span>
                    <CheckCheck className="h-3.5 w-3.5 text-sky-600" />
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Save & Reset Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-slate-200">
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-60 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Save className="h-4 w-4" />
            <span>{saving ? t('soundCard.savingBtn') : t('waDesigner.saveBtn')}</span>
          </button>

          <button
            type="button"
            onClick={handleResetDefault}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs sm:text-sm font-semibold text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap"
          >
            <RotateCcw className="h-4 w-4" />
            <span>{t('waDesigner.resetBtn')}</span>
          </button>
        </div>
      </form>
    </div>
  );
}
