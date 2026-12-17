import { translate, type AppLanguage } from '../i18n';
import { getLocalizedProductTypeName, resolveProductTypes } from './productTypes';
import { groupSubmissionItemsByBrand } from './submissionGrouping';
import type {
  Brand,
  GlobalSettings,
  Product,
  ProductTypeDefinition,
  Submission,
  SubmissionItem,
  SubmissionStatus,
  WhatsAppAutoSendMode,
} from '../types/domain';

export const DEFAULT_WHATSAPP_AUTO_SEND_MODE: WhatsAppAutoSendMode = 'auto_group';

export const WHATSAPP_AUTO_SEND_MODES: readonly WhatsAppAutoSendMode[] = [
  'auto_group',
  'auto_prefilled',
  'copy_only',
  'off',
  'auto_group_paste',
] as const;

export const WHATSAPP_MESSAGE_PLACEHOLDERS = [
  '{company}',
  '{city}',
  '{date}',
  '{time}',
  '{rep_name}',
  '{rep_username}',
  '{status}',
  '{items}',
  '{item_count}',
  '{total_qty}',
  '{note}',
] as const;

export const WHATSAPP_ITEM_PLACEHOLDERS = [
  '{index}',
  '{product}',
  '{brand}',
  '{type}',
  '{qty}',
  '{unit}',
] as const;

export type WhatsAppTemplatePresetId = 'classic' | 'detailed' | 'compact';

export interface WhatsAppTemplatePreset {
  id: WhatsAppTemplatePresetId;
  messageTemplate: string;
  itemTemplate: string;
}

export function getWhatsAppTemplatePresets(lang: AppLanguage = 'ckb'): WhatsAppTemplatePreset[] {
  const loc = translate(lang, 'waMsg.locationLabel');
  const dt = translate(lang, 'waMsg.dateLabel');
  const note = translate(lang, 'waMsg.noteLabel');
  const rep = translate(lang, 'waDesigner.sampleRepLabel');
  const total = translate(lang, 'waDesigner.sampleTotalLabel');
  const itemsHeader = translate(lang, 'waDesigner.sampleItemsLabel');

  return [
    {
      id: 'classic',
      messageTemplate: `*📦 {company}*\n${loc}: {city}\n${dt}: {date}\n${rep}: {rep_name}\n\n*${itemsHeader}:*\n{items}\n\n*${total}:* {total_qty} ({item_count})\n${note}: {note}`,
      itemTemplate: '{index}. {product} — *{qty}* {unit}',
    },
    {
      id: 'detailed',
      messageTemplate: `━━━━━━━━━━━━━━\n*🏢 {company}*\n━━━━━━━━━━━━━━\n📍 ${loc}: *{city}*\n📅 ${dt}: {date} | 🕒 {time}\n👤 ${rep}: {rep_name}\n\n*📋 ${itemsHeader} ({item_count}):*\n{items}\n\n━━━━━━━━━━━━━━\n🔢 *${total}:* {total_qty}\n📝 ${note}: {note}`,
      itemTemplate: '▫️ {index}) *{product}* | {type} ⟵ *{qty} {unit}*',
    },
    {
      id: 'compact',
      messageTemplate: `${loc} : {city}\n${dt} : {date}\n\n{items}\n\n${note} : {note}`,
      itemTemplate: '{product} : {qty} {unit}',
    },
  ];
}

export function getDefaultWhatsAppMessageTemplate(lang: AppLanguage = 'ckb'): string {
  return getWhatsAppTemplatePresets(lang)[0].messageTemplate;
}

export function getDefaultWhatsAppItemTemplate(): string {
  return '{index}. {product} — *{qty}* {unit}';
}

export interface ResolvedWhatsAppDesignConfig {
  messageTemplate: string;
  itemTemplate: string;
  autoSendMode: WhatsAppAutoSendMode;
  defaultGroupLink: string;
}

export function resolveWhatsAppDesignConfig(
  settings?: Partial<GlobalSettings> | null,
  lang: AppLanguage = 'ckb'
): ResolvedWhatsAppDesignConfig {
  const rawMode = settings?.whatsappAutoSendMode;
  const autoSendMode: WhatsAppAutoSendMode =
    rawMode && WHATSAPP_AUTO_SEND_MODES.includes(rawMode)
      ? rawMode
      : DEFAULT_WHATSAPP_AUTO_SEND_MODE;

  const customMsg = settings?.whatsappMessageTemplate?.trim();
  const customItem = settings?.whatsappItemTemplate?.trim();

  return {
    messageTemplate: customMsg || getDefaultWhatsAppMessageTemplate(lang),
    itemTemplate: customItem || getDefaultWhatsAppItemTemplate(),
    autoSendMode,
    defaultGroupLink: settings?.whatsappDefaultGroupLink?.trim() || '',
  };
}

export interface WhatsAppMessageRenderInput {
  companyName?: string;
  workingDate: string;
  cityName?: string;
  repName?: string;
  repUsername?: string;
  status?: SubmissionStatus;
  items: SubmissionItem[];
  note?: string;
  timeText?: string;
}

function getLocalizedProductNameSafe(
  product: Pick<Product, 'name' | 'name_ar' | 'name_bad'> | undefined,
  lang: AppLanguage,
  fallback: string
): string {
  if (!product) return fallback;
  if (lang === 'ar') return product.name_ar?.trim() || product.name || fallback;
  if (lang === 'kmr') return product.name_bad?.trim() || product.name || fallback;
  return product.name || fallback;
}

function getStatusLabelSafe(status: SubmissionStatus | undefined, lang: AppLanguage): string {
  switch (status) {
    case 'updated':
      return translate(lang, 'status.submission.updated');
    case 'approved':
      return translate(lang, 'status.submission.approved');
    case 'locked':
      return translate(lang, 'status.submission.locked');
    default:
      return translate(lang, 'status.submission.submitted');
  }
}

function formatCurrentTimeHHMM(): string {
  const now = new Date();
  return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
}

export function renderWhatsAppOrderMessage(
  input: WhatsAppMessageRenderInput,
  options?: {
    settings?: Partial<GlobalSettings> | null;
    messageTemplate?: string;
    itemTemplate?: string;
    lang?: AppLanguage;
    brands?: Brand[];
    productsById?: Map<string, Product>;
    productTypes?: ProductTypeDefinition[];
  }
): string {
  const lang = options?.lang ?? 'ckb';
  const resolved = resolveWhatsAppDesignConfig(options?.settings, lang);
  const messageTemplate = options?.messageTemplate?.trim() || resolved.messageTemplate;
  const itemTemplate = options?.itemTemplate?.trim() || resolved.itemTemplate;
  const typeDefs = options?.productTypes ?? resolveProductTypes(options?.settings);

  const brandGroups = groupSubmissionItemsByBrand(input.items, {
    brands: options?.brands,
    productsById: options?.productsById,
    lang,
  });

  const brandSections = brandGroups.map((group) => {
    const header = `*🏷️ ${group.brandName}*`;
    const lines = group.items.map((item, idx) => {
      const catalogProd = options?.productsById?.get(item.productId);
      const displayName = getLocalizedProductNameSafe(catalogProd, lang, item.productName);
      const localizedType = catalogProd?.productType
        ? getLocalizedProductTypeName(catalogProd.productType, lang, typeDefs)
        : '';

      let line = itemTemplate
        .replaceAll('{index}', String(idx + 1))
        .replaceAll('{product}', displayName)
        .replaceAll('{brand}', group.brandName || item.brandName || '')
        .replaceAll('{type}', localizedType)
        .replaceAll('{qty}', String(item.quantity))
        .replaceAll('{unit}', item.unit || '');

      // Clean up redundant empty brackets or double pipes if optional fields like {type} are empty
      line = line
        .replace(/\(\s*\)/g, '')
        .replace(/\[\s*\]/g, '')
        .replace(/\|\s*\|/g, '|')
        .replace(/\|\s*⟵/g, '⟵')
        .replace(/\s{2,}/g, ' ')
        .trim();

      return line;
    });
    return [header, ...lines].join('\n');
  });

  const totalQty = input.items.reduce((sum, item) => sum + item.quantity, 0);
  const locationName = input.cityName?.trim() || '—';
  const noteText = input.note?.trim() || translate(lang, 'app.none');
  const company = input.companyName?.trim() || options?.settings?.companyName?.trim() || translate(lang, 'app.name');
  const timeText = input.timeText || formatCurrentTimeHHMM();

  return messageTemplate
    .replaceAll('{company}', company)
    .replaceAll('{city}', locationName)
    .replaceAll('{date}', input.workingDate || '—')
    .replaceAll('{time}', timeText)
    .replaceAll('{rep_name}', input.repName?.trim() || '—')
    .replaceAll('{rep_username}', input.repUsername?.trim() || '—')
    .replaceAll('{status}', getStatusLabelSafe(input.status, lang))
    .replaceAll('{items}', brandSections.join('\n\n'))
    .replaceAll('{item_count}', String(input.items.length))
    .replaceAll('{total_qty}', String(totalQty))
    .replaceAll('{note}', noteText)
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function buildSubmissionRenderInput(
  submission: Pick<Submission, 'workingDate' | 'cityName' | 'items' | 'note'> &
    Partial<Pick<Submission, 'repName' | 'repUsername' | 'status'>>,
  companyName?: string
): WhatsAppMessageRenderInput {
  return {
    companyName,
    workingDate: submission.workingDate,
    cityName: submission.cityName,
    repName: submission.repName,
    repUsername: submission.repUsername,
    status: submission.status,
    items: submission.items,
    note: submission.note,
  };
}

/**
 * Reliable clipboard writer with fallback for mobile browsers, iOS Safari, and embedded iframes.
 */
export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (!text) return false;
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to execCommand fallback
  }

  try {
    if (typeof document === 'undefined') return false;
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.top = '-9999px';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    textarea.setSelectionRange(0, text.length);
    const copied = document.execCommand('copy');
    document.body.removeChild(textarea);
    return copied;
  } catch {
    return false;
  }
}

/**
 * Triggers opening a WhatsApp destination URL without using window.open.
 * Uses an anchor click in iframes/desktop and direct navigation on standalone PWA mobile.
 */
export function openWhatsAppDestination(url: string): void {
  if (!url || typeof window === 'undefined' || typeof document === 'undefined') return;
  try {
    const isStandalone =
      window.matchMedia?.('(display-mode: standalone)').matches ||
      (window.navigator as Navigator & { standalone?: boolean }).standalone === true;
    const isTopLevel = window.self === window.top;

    if (isStandalone && isTopLevel) {
      window.location.assign(url);
      return;
    }

    const link = document.createElement('a');
    link.href = url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  } catch {
    // Ignore browser navigation restrictions; user still has manual 1-tap button
  }
}

export interface DirectPasteWhatsAppTarget {
  url: string;
  kind: 'direct_chat_prefilled' | 'group_app_prefilled';
}

/**
 * Builds the fastest WhatsApp launch URL for the 5th auto-send mode ("Direct Paste / Send Only").
 * - If the configured destination is a direct wa.me/<number> or api.whatsapp.com/send chat link,
 *   attaches ?text= directly so WhatsApp opens inside that chat with the message already pasted
 *   (only tapping Send remains).
 * - If the destination is a chat.whatsapp.com group invite link (where WhatsApp blocks URL ?text=
 *   injection by design), opens api.whatsapp.com/send?text= so WhatsApp opens immediately with the
 *   message already pasted into the composer — zero manual paste needed, just tap the group and Send
 *   (while the message is also copied to clipboard as backup).
 */
export function buildDirectPasteWhatsAppTarget(
  groupLink: string | null | undefined,
  adminWhatsappNumber: string | null | undefined,
  message: string
): DirectPasteWhatsAppTarget {
  const encodedText = encodeURIComponent(message);
  const trimmedLink = groupLink?.trim() || '';

  if (trimmedLink) {
    try {
      const parsed = new URL(trimmedLink);
      const host = parsed.hostname.toLowerCase();

      if (host === 'wa.me' || host === 'www.wa.me') {
        const phoneDigits = parsed.pathname.replace(/[^0-9]/g, '');
        if (phoneDigits.length >= 7) {
          return {
            url: `https://api.whatsapp.com/send?phone=${phoneDigits}&text=${encodedText}`,
            kind: 'direct_chat_prefilled',
          };
        }
      }

      if (host === 'api.whatsapp.com' && parsed.pathname.toLowerCase().startsWith('/send')) {
        const phoneDigits = (parsed.searchParams.get('phone') || '').replace(/[^0-9]/g, '');
        if (phoneDigits.length >= 7) {
          return {
            url: `https://api.whatsapp.com/send?phone=${phoneDigits}&text=${encodedText}`,
            kind: 'direct_chat_prefilled',
          };
        }
      }
    } catch {
      // Fall through to generic pre-filled WhatsApp launch
    }

    return {
      url: `https://api.whatsapp.com/send?text=${encodedText}`,
      kind: 'group_app_prefilled',
    };
  }

  const adminDigits = (adminWhatsappNumber || '').replace(/[^0-9]/g, '');
  if (adminDigits.length >= 7) {
    return {
      url: `https://api.whatsapp.com/send?phone=${adminDigits}&text=${encodedText}`,
      kind: 'direct_chat_prefilled',
    };
  }

  return {
    url: `https://api.whatsapp.com/send?text=${encodedText}`,
    kind: 'group_app_prefilled',
  };
}

