import type { User } from 'firebase/auth';
import type { AppLanguage } from '../i18n';
import { isCapacitorNativeApp } from './appUpdater';

export type BackgroundPushState =
  | 'active'
  | 'inactive'
  | 'denied'
  | 'ios_needs_install'
  | 'unsupported';

export interface BackgroundPushStatusInfo {
  state: BackgroundPushState;
  subscribedDevices: number;
  totalActiveDevices?: number;
  vapidPersistent: boolean;
  scheduleTimezone?: string;
}

function getApiBaseUrl(): string {
  const raw = (import.meta.env.VITE_API_BASE_URL || '').trim();
  if (!raw) return '';
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.origin;
    }
  } catch {
    // Ignore invalid base URL and fall back to same-origin relative path
  }
  return '';
}

function buildApiUrl(apiPath: string): string {
  const base = getApiBaseUrl();
  return base ? `${base}${apiPath}` : apiPath;
}

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

function keysEqual(a: ArrayBuffer | null, b: Uint8Array): boolean {
  if (!a || a.byteLength !== b.byteLength) return false;
  const viewA = new Uint8Array(a);
  for (let i = 0; i < viewA.length; i += 1) {
    if (viewA[i] !== b[i]) return false;
  }
  return true;
}

export function isIOSDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /iphone|ipad|ipod/i.test(navigator.userAgent);
}

export function isRunningStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    (window.navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

export function isIOSNonStandalone(): boolean {
  return isIOSDevice() && !isRunningStandalone();
}

export function isBackgroundPushSupported(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window &&
    window.isSecureContext
  );
}

export function getBrowserTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Baghdad';
  } catch {
    return 'Asia/Baghdad';
  }
}

export async function ensurePushServiceWorkerRegistration(): Promise<ServiceWorkerRegistration | null> {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator) || isCapacitorNativeApp()) {
    return null;
  }
  try {
    let reg = await navigator.serviceWorker.getRegistration();
    if (!reg) {
      const swUrl = import.meta.env.DEV ? '/sw-notifications.js' : '/sw.js';
      reg = await navigator.serviceWorker.register(swUrl, {
        scope: '/',
        updateViaCache: 'none',
      });
    }
    const ready = await Promise.race<ServiceWorkerRegistration | null>([
      navigator.serviceWorker.ready,
      new Promise<ServiceWorkerRegistration | null>((resolve) =>
        setTimeout(() => resolve(reg ?? null), 3500)
      ),
    ]);
    return ready ?? reg ?? null;
  } catch {
    return null;
  }
}

async function fetchVapidPublicKey(): Promise<{ publicKey: string; vapidPersistent: boolean } | null> {
  try {
    const res = await fetch(buildApiUrl('/api/push/vapid-public-key'), { cache: 'no-store' });
    if (!res.ok) return null;
    const data = (await res.json()) as { publicKey?: string; vapidPersistent?: boolean };
    if (!data.publicKey) return null;
    return {
      publicKey: data.publicKey,
      vapidPersistent: Boolean(data.vapidPersistent),
    };
  } catch {
    return null;
  }
}

async function authedPushFetch(
  user: User,
  path: string,
  method: 'GET' | 'POST',
  body?: Record<string, unknown>
): Promise<Response | null> {
  try {
    const idToken = await user.getIdToken();
    return await fetch(buildApiUrl(path), {
      method,
      headers: {
        Authorization: `Bearer ${idToken}`,
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      cache: 'no-store',
    });
  } catch {
    return null;
  }
}

export async function enableBackgroundPush(params: {
  user: User;
  language: AppLanguage;
  silent: boolean;
  requestPermission?: boolean;
}): Promise<{ ok: boolean; state: BackgroundPushState; vapidPersistent?: boolean }> {
  if (isIOSNonStandalone()) {
    return { ok: false, state: 'ios_needs_install' };
  }
  if (!isBackgroundPushSupported()) {
    return { ok: false, state: 'unsupported' };
  }

  let permission = Notification.permission;
  if (permission === 'default' && params.requestPermission !== false) {
    try {
      permission = await Notification.requestPermission();
    } catch {
      permission = Notification.permission;
    }
  }

  if (permission === 'denied') {
    return { ok: false, state: 'denied' };
  }
  if (permission !== 'granted') {
    return { ok: false, state: 'inactive' };
  }

  const reg = await ensurePushServiceWorkerRegistration();
  if (!reg || !reg.pushManager) {
    return { ok: false, state: 'unsupported' };
  }

  const vapid = await fetchVapidPublicKey();
  if (!vapid) {
    return { ok: false, state: 'inactive' };
  }

  try {
    const serverKeyBytes = urlBase64ToUint8Array(vapid.publicKey);
    let subscription = await reg.pushManager.getSubscription();

    // If the server rotated/changed VAPID keys (e.g. after setting Secrets), cleanly migrate
    if (
      subscription &&
      subscription.options?.applicationServerKey &&
      !keysEqual(subscription.options.applicationServerKey, serverKeyBytes)
    ) {
      await subscription.unsubscribe().catch(() => {});
      subscription = null;
    }

    if (!subscription) {
      subscription = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: serverKeyBytes,
      });
    }

    const subJson = subscription.toJSON();
    if (!subJson.endpoint || !subJson.keys?.p256dh || !subJson.keys?.auth) {
      return { ok: false, state: 'inactive' };
    }

    const res = await authedPushFetch(params.user, '/api/push/subscribe', 'POST', {
      subscription: {
        endpoint: subJson.endpoint,
        keys: {
          p256dh: subJson.keys.p256dh,
          auth: subJson.keys.auth,
        },
      },
      language: params.language,
      silent: params.silent,
    });

    if (!res || !res.ok) {
      return { ok: false, state: 'inactive' };
    }

    return { ok: true, state: 'active', vapidPersistent: vapid.vapidPersistent };
  } catch {
    return { ok: false, state: 'inactive' };
  }
}

export async function syncExistingBackgroundPush(params: {
  user: User;
  language: AppLanguage;
  silent: boolean;
}): Promise<{ ok: boolean; state: BackgroundPushState }> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return { ok: false, state: 'unsupported' };
  }
  if (Notification.permission !== 'granted') {
    return {
      ok: false,
      state: Notification.permission === 'denied' ? 'denied' : 'inactive',
    };
  }
  return enableBackgroundPush({
    ...params,
    requestPermission: false,
  });
}

export async function disableBackgroundPush(user: User): Promise<boolean> {
  if (!isBackgroundPushSupported()) return false;
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = await reg?.pushManager?.getSubscription();
    if (sub) {
      await authedPushFetch(user, '/api/push/unsubscribe', 'POST', {
        endpoint: sub.endpoint,
      });
      await sub.unsubscribe().catch(() => {});
    }
    return true;
  } catch {
    return false;
  }
}

export async function getBackgroundPushStatus(user: User): Promise<BackgroundPushStatusInfo> {
  if (isIOSNonStandalone()) {
    return { state: 'ios_needs_install', subscribedDevices: 0, vapidPersistent: false };
  }
  if (!isBackgroundPushSupported()) {
    return { state: 'unsupported', subscribedDevices: 0, vapidPersistent: false };
  }
  if (Notification.permission === 'denied') {
    return { state: 'denied', subscribedDevices: 0, vapidPersistent: false };
  }

  let hasLocalSub = false;
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = await reg?.pushManager?.getSubscription();
    hasLocalSub = Boolean(sub);
  } catch {
    hasLocalSub = false;
  }

  const res = await authedPushFetch(user, '/api/push/status', 'GET');
  if (!res || !res.ok) {
    return {
      state: hasLocalSub && Notification.permission === 'granted' ? 'active' : 'inactive',
      subscribedDevices: hasLocalSub ? 1 : 0,
      vapidPersistent: false,
    };
  }

  const data = (await res.json()) as {
    subscribedDevices?: number;
    totalActiveDevices?: number;
    vapidPersistent?: boolean;
    schedule?: { timezone?: string };
  };

  const subscribedDevices = Number(data.subscribedDevices || 0);
  const isActive = Notification.permission === 'granted' && hasLocalSub && subscribedDevices > 0;

  return {
    state: isActive ? 'active' : 'inactive',
    subscribedDevices,
    totalActiveDevices: data.totalActiveDevices,
    vapidPersistent: Boolean(data.vapidPersistent),
    scheduleTimezone: data.schedule?.timezone,
  };
}

export async function syncServerOrderSchedule(params: {
  user: User;
  enabled: boolean;
  openTime: string;
  closeTime: string;
}): Promise<boolean> {
  const res = await authedPushFetch(params.user, '/api/push/sync-schedule', 'POST', {
    enabled: params.enabled,
    openTime: params.openTime,
    closeTime: params.closeTime,
    timezone: getBrowserTimeZone(),
  });
  return Boolean(res && res.ok);
}

export async function triggerOrderPushNotification(params: {
  user: User;
  eventType: 'new_submission' | 'updated_submission';
  cityName: string;
  repName: string;
  itemCount: number;
  totalQuantity: number;
  submissionId: string;
}): Promise<boolean> {
  const res = await authedPushFetch(params.user, '/api/push/notify-order', 'POST', {
    eventType: params.eventType,
    cityName: params.cityName,
    repName: params.repName,
    itemCount: params.itemCount,
    totalQuantity: params.totalQuantity,
    submissionId: params.submissionId,
  });
  return Boolean(res && res.ok);
}

export async function sendTestBackgroundPush(params: {
  user: User;
  language: AppLanguage;
  silent: boolean;
}): Promise<boolean> {
  const res = await authedPushFetch(params.user, '/api/push/test', 'POST', {
    language: params.language,
    silent: params.silent,
  });
  if (!res || !res.ok) return false;
  const data = (await res.json().catch(() => null)) as { ok?: boolean } | null;
  return Boolean(data?.ok);
}
