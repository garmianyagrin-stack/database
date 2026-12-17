import type { Timestamp } from 'firebase/firestore';
import { translate, type AppLanguage } from '../i18n';
import { APP_BUILD_ID } from './appUpdater';
import {
  buildSubmissionRenderInput,
  renderWhatsAppOrderMessage,
} from './whatsappTemplate';
export {
  groupSubmissionItemsByBrand,
  sortSubmissionItemsByBrand,
  type GroupSubmissionItemsOptions,
  type SubmissionBrandGroup,
} from './submissionGrouping';
import type {
  Brand,
  GlobalSettings,
  NotificationSoundId,
  Product,
  RepStatus,
  Submission,
  SubmissionItem,
  SubmissionStatus,
} from '../types/domain';

export function formatLocalDateISO(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function getTodayDateStr(): string {
  return formatLocalDateISO(new Date());
}

export function getTomorrowDateStr(): string {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  return formatLocalDateISO(d);
}

export function getYesterdayDateStr(): string {
  const d = new Date();
  d.setDate(d.getDate() - 1);
  return formatLocalDateISO(d);
}

export function formatDateTimeDisplay(ts?: Timestamp | null): string {
  if (!ts || typeof ts.toDate !== 'function') return '—';
  const d = ts.toDate();
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd} · ${hh}:${min}`;
}

export function normalizeCatalogText(input: string): string {
  return input
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

export function usernameToEmail(username: string): string {
  return `${username.trim().toLowerCase()}@reps.shahriyar-storage.app`;
}

export function assistantUsernameToEmail(username: string): string {
  return `${username.trim().toLowerCase()}@assistants.shahriyar-storage.app`;
}

export function makeLoginAliasId(role: 'rep' | 'assistant', username: string): string {
  const prefix = role === 'assistant' ? 'asst' : 'rep';
  return `${prefix}__${username.trim().toLowerCase()}`;
}

export function createUniqueSyntheticEmail(role: 'rep' | 'assistant'): string {
  const rand = new Uint32Array(2);
  crypto.getRandomValues(rand);
  const suffix = `${Date.now().toString(36)}.${rand[0].toString(36)}${rand[1].toString(36)}`;
  const domain =
    role === 'assistant' ? 'assistants.shahriyar-storage.app' : 'reps.shahriyar-storage.app';
  return `u.${suffix}@${domain}`;
}

export function generateSecurePassword(length = 12): string {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghijkmnopqrstuvwxyz';
  const digits = '23456789';
  const symbols = '!@#$%&*';
  const all = upper + lower + digits + symbols;
  const array = new Uint32Array(length);
  crypto.getRandomValues(array);

  const chars = [
    upper[array[0] % upper.length],
    lower[array[1] % lower.length],
    digits[array[2] % digits.length],
    symbols[array[3] % symbols.length],
  ];
  for (let i = 4; i < length; i++) {
    chars.push(all[array[i] % all.length]);
  }
  // Fisher-Yates shuffle with crypto random
  const shuffleBuf = new Uint32Array(chars.length);
  crypto.getRandomValues(shuffleBuf);
  for (let i = chars.length - 1; i > 0; i--) {
    const j = shuffleBuf[i] % (i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}

export function normalizeWhatsappDigits(raw: string): string {
  return raw.replace(/[^0-9]/g, '');
}

export function normalizeWhatsAppGroupLink(raw?: string | null): string | null {
  if (!raw) return null;
  let trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^(chat\.whatsapp\.com|wa\.me|api\.whatsapp\.com)\//i.test(trimmed)) {
    trimmed = `https://${trimmed}`;
  }
  if (!/^https:\/\/[^\s]+$/i.test(trimmed)) {
    return null;
  }
  return trimmed.slice(0, 300);
}

export function getLocalizedProductName(
  product: Pick<Product, 'name' | 'name_ar' | 'name_bad'> | null | undefined,
  lang: AppLanguage = 'ckb',
  fallbackName = ''
): string {
  if (!product) return fallbackName;
  if (lang === 'ar') {
    return product.name_ar?.trim() || product.name || fallbackName;
  }
  if (lang === 'kmr') {
    return product.name_bad?.trim() || product.name || fallbackName;
  }
  return product.name || fallbackName;
}

export function createProductsByIdMap(products: Product[]): Map<string, Product> {
  return new Map(products.map((p) => [p.id, p]));
}

export function resolveSubmissionItemProductName(
  item: Pick<SubmissionItem, 'productId' | 'productName'>,
  productsById?: Map<string, Product> | null,
  lang: AppLanguage = 'ckb'
): string {
  const catalogProd = productsById?.get(item.productId);
  return getLocalizedProductName(catalogProd, lang, item.productName);
}

export function matchesProductSearch(
  product: Pick<Product, 'name' | 'name_ar' | 'name_bad' | 'brandName' | 'productType'> | null | undefined,
  rawQuery: string,
  fallbackProductName = '',
  fallbackBrandName = '',
  extraTypeCandidates: string[] = []
): boolean {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return true;
  const candidates = [
    product?.name,
    product?.name_ar,
    product?.name_bad,
    product?.brandName,
    product?.productType,
    fallbackProductName,
    fallbackBrandName,
    ...extraTypeCandidates,
  ];
  return candidates.some((val) => Boolean(val && val.toLowerCase().includes(q)));
}

export function buildWhatsAppGroupMessage(
  submission: Pick<Submission, 'workingDate' | 'cityName' | 'items' | 'note'> &
    Partial<Pick<Submission, 'repName' | 'repUsername' | 'status'>>,
  lang: AppLanguage = 'ckb',
  productsById?: Map<string, Product>,
  settings?: Partial<GlobalSettings> | null,
  companyName?: string,
  brands?: Brand[]
): string {
  return renderWhatsAppOrderMessage(buildSubmissionRenderInput(submission, companyName), {
    settings,
    lang,
    brands,
    productsById,
  });
}

export function buildWhatsAppShareData(
  submission: Submission,
  adminWhatsappNumber: string,
  companyName = 'شەهریار ستۆریج',
  repWhatsappGroupLink?: string,
  lang: AppLanguage = 'ckb',
  productsById?: Map<string, Product>,
  settings?: Partial<GlobalSettings> | null,
  brands?: Brand[]
): {
  url: string | null;
  groupUrl: string | null;
  prefilledTextUrl: string;
  directUrl: string | null;
  message: string;
  cleanDigits: string;
} {
  const cleanDigits = normalizeWhatsappDigits(adminWhatsappNumber);
  const message = buildWhatsAppGroupMessage(
    submission,
    lang,
    productsById,
    settings,
    companyName,
    brands
  );
  const groupUrl =
    normalizeWhatsAppGroupLink(repWhatsappGroupLink) ??
    normalizeWhatsAppGroupLink(settings?.whatsappDefaultGroupLink);
  const prefilledTextUrl = `https://wa.me/?text=${encodeURIComponent(message)}`;
  const directUrl =
    cleanDigits.length >= 7
      ? `https://wa.me/${cleanDigits}?text=${encodeURIComponent(message)}`
      : null;

  return {
    url: groupUrl ?? directUrl,
    groupUrl,
    prefilledTextUrl,
    directUrl,
    message,
    cleanDigits,
  };
}

export interface ProductDemandBreakdown {
  submissionId: string;
  repId: string;
  repName: string;
  repUsername: string;
  cityName?: string;
  quantity: number;
  status: SubmissionStatus;
}

export interface AggregatedProductDemand {
  productId: string;
  productName: string;
  brandId: string;
  brandName: string;
  unit: string;
  totalQuantity: number;
  repCount: number;
  breakdowns: ProductDemandBreakdown[];
}

export interface AggregatedBrandSummary {
  brandId: string;
  brandName: string;
  productCount: number;
  totalQuantity: number;
  products: AggregatedProductDemand[];
}

export interface AggregatedRepSummary {
  submissionId: string;
  repId: string;
  repName: string;
  repUsername: string;
  cityName?: string;
  status: SubmissionStatus;
  itemCount: number;
  totalQuantity: number;
  submission: Submission;
}

export function aggregateDailyDemand(
  submissions: Submission[],
  brands: Brand[],
  products: Product[],
  locale = 'ckb',
  lang: AppLanguage = locale.startsWith('ar')
    ? 'ar'
    : locale.startsWith('kmr')
      ? 'kmr'
      : 'ckb'
): {
  productTotals: AggregatedProductDemand[];
  brandSummaries: AggregatedBrandSummary[];
  repSummaries: AggregatedRepSummary[];
  grandTotalUnits: number;
  uniqueProductCount: number;
} {
  const brandOrder = new Map<string, number>();
  brands.forEach((b, idx) => brandOrder.set(b.id, b.sortOrder ?? idx));
  const catalogById = createProductsByIdMap(products);

  const productMap = new Map<string, AggregatedProductDemand>();
  const productRepSets = new Map<string, Set<string>>();
  const repSummaries: AggregatedRepSummary[] = [];
  let grandTotalUnits = 0;

  for (const sub of submissions) {
    repSummaries.push({
      submissionId: sub.id,
      repId: sub.repId,
      repName: sub.repName,
      repUsername: sub.repUsername,
      cityName: sub.cityName,
      status: sub.status,
      itemCount: sub.itemCount,
      totalQuantity: sub.totalQuantity,
      submission: sub,
    });

    for (const item of sub.items) {
      grandTotalUnits += item.quantity;
      const existing = productMap.get(item.productId);
      let repSet = productRepSets.get(item.productId);
      if (!repSet) {
        repSet = new Set<string>();
        productRepSets.set(item.productId, repSet);
      }
      repSet.add(sub.repId);

      const breakdown: ProductDemandBreakdown = {
        submissionId: sub.id,
        repId: sub.repId,
        repName: sub.repName,
        repUsername: sub.repUsername,
        cityName: sub.cityName,
        quantity: item.quantity,
        status: sub.status,
      };

      if (!existing) {
        productMap.set(item.productId, {
          productId: item.productId,
          productName: resolveSubmissionItemProductName(item, catalogById, lang),
          brandId: item.brandId,
          brandName: item.brandName,
          unit: item.unit,
          totalQuantity: item.quantity,
          repCount: repSet.size,
          breakdowns: [breakdown],
        });
      } else {
        existing.totalQuantity += item.quantity;
        existing.repCount = repSet.size;
        existing.breakdowns.push(breakdown);
      }
    }
  }

  const productTotals = Array.from(productMap.values()).sort((a, b) => {
    const orderA = brandOrder.get(a.brandId) ?? 9999;
    const orderB = brandOrder.get(b.brandId) ?? 9999;
    if (orderA !== orderB) return orderA - orderB;
    const brandCmp = a.brandName.localeCompare(b.brandName, locale);
    if (brandCmp !== 0) return brandCmp;
    return a.productName.localeCompare(b.productName, locale);
  });

  const brandMap = new Map<string, AggregatedBrandSummary>();
  for (const prod of productTotals) {
    const existingBrand = brandMap.get(prod.brandId);
    if (!existingBrand) {
      brandMap.set(prod.brandId, {
        brandId: prod.brandId,
        brandName: prod.brandName,
        productCount: 1,
        totalQuantity: prod.totalQuantity,
        products: [prod],
      });
    } else {
      existingBrand.productCount += 1;
      existingBrand.totalQuantity += prod.totalQuantity;
      existingBrand.products.push(prod);
    }
  }

  const brandSummaries = Array.from(brandMap.values());

  return {
    productTotals,
    brandSummaries,
    repSummaries,
    grandTotalUnits,
    uniqueProductCount: productTotals.length,
  };
}

export function getSubmissionStatusLabel(
  status: SubmissionStatus,
  lang: AppLanguage = 'ckb'
): string {
  switch (status) {
    case 'submitted':
      return translate(lang, 'status.submission.submitted');
    case 'updated':
      return translate(lang, 'status.submission.updated');
    case 'approved':
      return translate(lang, 'status.submission.approved');
    case 'locked':
      return translate(lang, 'status.submission.locked');
  }
}

export function getSubmissionStatusClass(status: SubmissionStatus): string {
  switch (status) {
    case 'submitted':
      return 'text-teal-700 bg-teal-50 border-teal-200';
    case 'updated':
      return 'text-amber-700 bg-amber-50 border-amber-200';
    case 'approved':
      return 'text-emerald-700 bg-emerald-50 border-emerald-200';
    case 'locked':
      return 'text-slate-700 bg-slate-100 border-slate-300';
  }
}

export function getRepStatusLabel(status: RepStatus, lang: AppLanguage = 'ckb'): string {
  switch (status) {
    case 'active':
      return translate(lang, 'app.active');
    case 'suspended':
      return translate(lang, 'app.suspended');
    case 'inactive':
      return translate(lang, 'app.inactive');
  }
}

export function getRepStatusColor(status: RepStatus): string {
  switch (status) {
    case 'active':
      return 'text-emerald-700';
    case 'suspended':
      return 'text-amber-700';
    case 'inactive':
      return 'text-rose-700';
  }
}

export interface NotificationSoundOption {
  id: NotificationSoundId;
  label: string;
  description: string;
}

export function getNotificationSoundOptions(lang: AppLanguage = 'ckb'): NotificationSoundOption[] {
  return [
    {
      id: 'chime',
      label: translate(lang, 'sound.chime.label'),
      description: translate(lang, 'sound.chime.desc'),
    },
    {
      id: 'bell',
      label: translate(lang, 'sound.bell.label'),
      description: translate(lang, 'sound.bell.desc'),
    },
    {
      id: 'alert',
      label: translate(lang, 'sound.alert.label'),
      description: translate(lang, 'sound.alert.desc'),
    },
    {
      id: 'pulse',
      label: translate(lang, 'sound.pulse.label'),
      description: translate(lang, 'sound.pulse.desc'),
    },
    {
      id: 'melody',
      label: translate(lang, 'sound.melody.label'),
      description: translate(lang, 'sound.melody.desc'),
    },
    {
      id: 'silent',
      label: translate(lang, 'sound.silent.label'),
      description: translate(lang, 'sound.silent.desc'),
    },
  ];
}

export const NOTIFICATION_SOUND_OPTIONS: NotificationSoundOption[] = getNotificationSoundOptions('ckb');

let sharedAudioCtx: AudioContext | null = null;
let sharedCompressor: DynamicsCompressorNode | null = null;
let audioUnlockBound = false;

function getAudioContextConstructor(): typeof AudioContext | null {
  if (typeof window === 'undefined') return null;
  return (
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext ||
    null
  );
}

function getOrCreateSharedAudioEngine(): {
  ctx: AudioContext;
  output: AudioNode;
} | null {
  const AudioCtx = getAudioContextConstructor();
  if (!AudioCtx) return null;

  if (!sharedAudioCtx || sharedAudioCtx.state === 'closed') {
    sharedAudioCtx = new AudioCtx();
    const compressor = sharedAudioCtx.createDynamicsCompressor();
    compressor.threshold.setValueAtTime(-6, sharedAudioCtx.currentTime);
    compressor.knee.setValueAtTime(8, sharedAudioCtx.currentTime);
    compressor.ratio.setValueAtTime(6, sharedAudioCtx.currentTime);
    compressor.attack.setValueAtTime(0.002, sharedAudioCtx.currentTime);
    compressor.release.setValueAtTime(0.12, sharedAudioCtx.currentTime);
    compressor.connect(sharedAudioCtx.destination);
    sharedCompressor = compressor;
  }

  return {
    ctx: sharedAudioCtx,
    output: sharedCompressor ?? sharedAudioCtx.destination,
  };
}

export function warmUpNotificationAudio(): void {
  const engine = getOrCreateSharedAudioEngine();
  if (!engine) return;
  if (engine.ctx.state === 'suspended') {
    void engine.ctx.resume().catch(() => {});
  }
}

if (typeof window !== 'undefined' && !audioUnlockBound) {
  audioUnlockBound = true;
  const unlockOnce = () => {
    warmUpNotificationAudio();
  };
  window.addEventListener('pointerdown', unlockOnce, { passive: true });
  window.addEventListener('touchstart', unlockOnce, { passive: true });
  window.addEventListener('keydown', unlockOnce, { passive: true });
}

export function playNotificationSound(
  soundId: NotificationSoundId = 'chime',
  volume = 100
): void {
  if (soundId === 'silent' || volume <= 0) return;

  const clampedVol = Math.max(0, Math.min(100, volume)) / 100;
  // Boosted perceived loudness curve routed safely through shared DynamicsCompressor
  const masterPeak = 0.96 * Math.pow(clampedVol, 0.85);

  try {
    const engine = getOrCreateSharedAudioEngine();
    if (!engine) return;
    const { ctx, output } = engine;

    const scheduleNotes = () => {
      const now = ctx.currentTime + 0.004;

      const playTone = (
        freq: number,
        startOffset: number,
        duration: number,
        type: OscillatorType = 'triangle',
        gainScale = 1,
        addHarmonic = true
      ) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        const peak = Math.max(0.005, masterPeak * gainScale);
        osc.type = type;
        osc.frequency.setValueAtTime(freq, now + startOffset);
        gain.gain.setValueAtTime(0.001, now + startOffset);
        gain.gain.linearRampToValueAtTime(peak, now + startOffset + 0.006);
        gain.gain.exponentialRampToValueAtTime(0.001, now + startOffset + duration);
        osc.connect(gain);
        gain.connect(output);
        osc.start(now + startOffset);
        osc.stop(now + startOffset + duration + 0.01);

        // Bright octave/presence harmonic for stronger cut-through on mobile speakers
        if (addHarmonic && freq <= 1800) {
          const overtone = ctx.createOscillator();
          const overtoneGain = ctx.createGain();
          overtone.type = 'sine';
          overtone.frequency.setValueAtTime(freq * 2, now + startOffset);
          overtoneGain.gain.setValueAtTime(0.001, now + startOffset);
          overtoneGain.gain.linearRampToValueAtTime(peak * 0.42, now + startOffset + 0.005);
          overtoneGain.gain.exponentialRampToValueAtTime(
            0.001,
            now + startOffset + Math.max(0.06, duration * 0.72)
          );
          overtone.connect(overtoneGain);
          overtoneGain.connect(output);
          overtone.start(now + startOffset);
          overtone.stop(now + startOffset + duration + 0.01);
        }
      };

      switch (soundId) {
        case 'chime':
          playTone(659.25, 0, 0.14, 'triangle', 0.95);
          playTone(987.77, 0.09, 0.24, 'triangle', 1.05);
          break;
        case 'bell':
          playTone(1174.66, 0, 0.38, 'triangle', 1.05);
          playTone(1760, 0.015, 0.28, 'sine', 0.65, false);
          playTone(1174.66, 0.16, 0.34, 'triangle', 0.9, false);
          break;
        case 'alert':
          playTone(1046.5, 0, 0.095, 'sawtooth', 0.72, false);
          playTone(1396.91, 0.1, 0.095, 'triangle', 1.05);
          playTone(1760, 0.2, 0.19, 'triangle', 1.1);
          break;
        case 'pulse':
          playTone(880, 0, 0.085, 'square', 0.58, false);
          playTone(1318.51, 0.095, 0.15, 'triangle', 1.05);
          break;
        case 'melody':
          playTone(587.33, 0, 0.1, 'triangle', 0.9);
          playTone(783.99, 0.085, 0.1, 'triangle', 0.95);
          playTone(987.77, 0.17, 0.1, 'triangle', 1);
          playTone(1174.66, 0.255, 0.22, 'triangle', 1.08);
          break;
      }
    };

    if (ctx.state === 'suspended') {
      void ctx
        .resume()
        .then(scheduleNotes)
        .catch(() => {});
    } else {
      scheduleNotes();
    }
  } catch {
    // Audio playback may be blocked prior to user interaction
  }
}

export async function requestSystemNotificationPermission(): Promise<NotificationPermission | 'unsupported'> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  if (Notification.permission === 'granted' || Notification.permission === 'denied') {
    return Notification.permission;
  }
  try {
    return await Notification.requestPermission();
  } catch {
    return Notification.permission;
  }
}

interface MobileNotificationOptions extends NotificationOptions {
  vibrate?: number[];
  renotify?: boolean;
}

let cachedSwRegistration: ServiceWorkerRegistration | null = null;

async function resolveCachedSwRegistration(): Promise<ServiceWorkerRegistration | null> {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return null;
  if (cachedSwRegistration && (cachedSwRegistration.active || cachedSwRegistration.waiting)) {
    return cachedSwRegistration;
  }
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    if (reg) {
      cachedSwRegistration = reg;
      return reg;
    }
  } catch {
    // ignore
  }
  return null;
}

if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
  void resolveCachedSwRegistration();
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    cachedSwRegistration = null;
    void resolveCachedSwRegistration();
  });
}

export async function showSystemNotification(
  title: string,
  body: string,
  tag?: string,
  extra?: { silent?: boolean; url?: string; lang?: AppLanguage }
): Promise<boolean> {
  if (typeof window === 'undefined' || !('Notification' in window)) return false;
  if (Notification.permission !== 'granted') return false;

  const targetUrl = extra?.url || `${window.location.origin}/`;
  const versionedIcon = `/pwa-192x192.png?v=${APP_BUILD_ID}`;
  const options: MobileNotificationOptions = {
    body,
    icon: versionedIcon,
    badge: versionedIcon,
    tag,
    renotify: Boolean(tag),
    vibrate: extra?.silent ? undefined : [130, 45, 150],
    silent: Boolean(extra?.silent),
    dir: 'rtl',
    lang: extra?.lang ?? 'ckb',
    data: { url: targetUrl },
  };

  try {
    if ('serviceWorker' in navigator) {
      let reg = cachedSwRegistration;
      if (!reg) {
        reg = await Promise.race<ServiceWorkerRegistration | null>([
          resolveCachedSwRegistration(),
          new Promise<null>((resolve) => setTimeout(() => resolve(null), 120)),
        ]);
      }
      if (reg && typeof reg.showNotification === 'function') {
        await reg.showNotification(title, options);
        return true;
      }
    }
    new Notification(title, options);
    return true;
  } catch {
    return false;
  }
}

const DEFAULT_APP_TITLE = 'شەهریار ستۆریج | سیستەمی بەڕێوەبردنی داواکاری بەرهەمەکان';
const cachedBadgeFavicons = new Map<string, string>();
let loadedLogoImagePromise: Promise<HTMLImageElement | null> | null = null;

function loadMainLogoForFavicon(): Promise<HTMLImageElement | null> {
  if (typeof window === 'undefined') return Promise.resolve(null);
  if (loadedLogoImagePromise) return loadedLogoImagePromise;

  loadedLogoImagePromise = new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = `/app-logo.png?v=${APP_BUILD_ID}`;
  });
  return loadedLogoImagePromise;
}

async function buildBadgedFaviconDataUrl(count: number): Promise<string | null> {
  const label = count > 99 ? '99+' : String(count);
  const existing = cachedBadgeFavicons.get(label);
  if (existing) return existing;
  if (typeof document === 'undefined') return null;

  try {
    const canvas = document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 64;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    const logoImg = await loadMainLogoForFavicon();
    if (logoImg) {
      ctx.save();
      ctx.beginPath();
      ctx.roundRect(2, 6, 52, 52, 12);
      ctx.clip();
      ctx.drawImage(logoImg, 2, 6, 52, 52);
      ctx.restore();
    } else {
      ctx.fillStyle = '#C81018';
      ctx.beginPath();
      ctx.roundRect(2, 6, 52, 52, 12);
      ctx.fill();
      ctx.fillStyle = '#FFFFFF';
      ctx.font = 'bold 24px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('SH', 28, 33);
    }

    // Numbered red badge (like Facebook / Instagram home screen badges)
    const isWide = label.length >= 3;
    const badgeW = isWide ? 34 : label.length === 2 ? 28 : 24;
    const badgeH = 24;
    const badgeX = 64 - badgeW;
    const badgeY = 0;

    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath();
    ctx.roundRect(badgeX - 2, badgeY, badgeW + 2, badgeH + 2, 13);
    ctx.fill();

    ctx.fillStyle = '#E11D48';
    ctx.beginPath();
    ctx.roundRect(badgeX, badgeY + 1, badgeW - 1, badgeH - 1, 12);
    ctx.fill();

    ctx.fillStyle = '#FFFFFF';
    ctx.font = `bold ${isWide ? 13 : 15}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, badgeX + (badgeW - 1) / 2, badgeY + badgeH / 2 + 0.5);

    const dataUrl = canvas.toDataURL('image/png');
    cachedBadgeFavicons.set(label, dataUrl);
    return dataUrl;
  } catch {
    return null;
  }
}

export async function syncAppNotificationBadge(
  unreadCount: number,
  localizedTitle?: string
): Promise<void> {
  if (typeof document === 'undefined' || typeof window === 'undefined') return;

  const count = Math.max(0, Math.floor(unreadCount));
  const titleBadge = count > 99 ? '99+' : String(count);
  const baseTitle = localizedTitle || DEFAULT_APP_TITLE;

  // 1. Browser tab title prefix
  document.title = count > 0 ? `(${titleBadge}) ${baseTitle}` : baseTitle;

  // 2. Dynamic numbered red-badge favicon over the main logo
  try {
    let iconLink = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
    if (!iconLink) {
      iconLink = document.createElement('link');
      iconLink.rel = 'icon';
      document.head.appendChild(iconLink);
    }
    if (count > 0) {
      const badgedUrl = await buildBadgedFaviconDataUrl(count);
      if (badgedUrl) {
        iconLink.type = 'image/png';
        iconLink.href = badgedUrl;
      }
    } else {
      iconLink.type = 'image/png';
      iconLink.href = `/app-logo.png?v=${APP_BUILD_ID}`;
    }
  } catch {
    // ignore favicon update restrictions
  }

  // 3. Native PWA Home-Screen App Icon Red Badge (Badging API + Service Worker sync)
  try {
    const navWithBadge = navigator as Navigator & {
      setAppBadge?: (contents?: number) => Promise<void>;
      clearAppBadge?: () => Promise<void>;
    };

    if (count > 0) {
      if (typeof navWithBadge.setAppBadge === 'function') {
        await navWithBadge.setAppBadge(count);
      }
    } else {
      if (typeof navWithBadge.clearAppBadge === 'function') {
        await navWithBadge.clearAppBadge();
      }
    }

    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg) {
        reg.active?.postMessage({ type: 'SYNC_APP_BADGE', count });
        const regBadge = reg as ServiceWorkerRegistration & {
          setAppBadge?: (contents?: number) => Promise<void>;
          clearAppBadge?: () => Promise<void>;
        };
        if (count > 0 && typeof regBadge.setAppBadge === 'function') {
          await regBadge.setAppBadge(count);
        } else if (count === 0 && typeof regBadge.clearAppBadge === 'function') {
          await regBadge.clearAppBadge();
        }
        if (count === 0 && typeof reg.getNotifications === 'function') {
          const activeNotifs = await reg.getNotifications();
          activeNotifs.forEach((n) => n.close());
        }
      }
    }
  } catch {
    // Badging API may not be supported in all browsers
  }
}
