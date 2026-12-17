export const APP_BUILD_ID: string =
  typeof __APP_BUILD_ID__ !== 'undefined' ? __APP_BUILD_ID__ : 'dev';

const RELOAD_GUARD_KEY = 'shahriyar_last_auto_reload_at';
const RELOAD_COOLDOWN_MS = 10_000;
const VERSION_POLL_INTERVAL_MS = 20_000;
const CHECK_THROTTLE_MS = 4_000;

interface VersionManifest {
  buildId?: string;
  builtAt?: string;
}

function isUserTypingInField(): boolean {
  if (typeof document === 'undefined') return false;
  const el = document.activeElement as HTMLElement | null;
  if (!el) return false;
  const tag = el.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  return Boolean(el.isContentEditable);
}

function canSafelyReloadNow(): boolean {
  try {
    const last = Number(sessionStorage.getItem(RELOAD_GUARD_KEY) || '0');
    if (Date.now() - last < RELOAD_COOLDOWN_MS) {
      return false;
    }
  } catch {
    // ignore storage restrictions
  }
  return true;
}

function markReloadTimestamp(): void {
  try {
    sessionStorage.setItem(RELOAD_GUARD_KEY, String(Date.now()));
  } catch {
    // ignore storage restrictions
  }
}

async function purgeStaleShellCaches(): Promise<void> {
  if (typeof window === 'undefined' || !('caches' in window)) return;
  try {
    const keys = await caches.keys();
    await Promise.all(
      keys
        .filter((k) => k.includes('html-shell') || k.includes('workbox-precache'))
        .map((k) => caches.delete(k))
    );
  } catch {
    // ignore cache deletion issues
  }
}

export function isCapacitorNativeApp(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.location.protocol === 'capacitor:' ||
    Boolean(
      (window as Window & { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor
        ?.isNativePlatform?.()
    )
  );
}

export function initFastAppUpdater(): void {
  if (typeof window === 'undefined') return;
  if (isCapacitorNativeApp()) return;

  if (import.meta.env.DEV) {
    // Keep dev preview free of stale Workbox caches while allowing /sw-notifications.js for Web Push
    if ('serviceWorker' in navigator) {
      void navigator.serviceWorker
        .getRegistrations()
        .then((regs) =>
          Promise.all(
            regs.map((reg) => {
              const url = reg.active?.scriptURL || reg.waiting?.scriptURL || reg.installing?.scriptURL || '';
              if (url.includes('dev-sw') || url.endsWith('/sw.js')) {
                return reg.unregister();
              }
              return Promise.resolve(false);
            })
          )
        )
        .then(() =>
          navigator.serviceWorker.register('/sw-notifications.js', {
            scope: '/',
            updateViaCache: 'none',
          })
        )
        .catch(() => {});
    }
    if ('caches' in window) {
      void caches.keys().then((keys) => {
        keys.forEach((key) => {
          if (key.includes('workbox') || key.includes('html-shell')) {
            void caches.delete(key);
          }
        });
      });
    }
    return;
  }

  let reloading = false;
  let pendingReloadAfterTyping = false;
  let swRegistration: ServiceWorkerRegistration | null = null;
  let lastCheckAt = 0;

  const triggerCleanReload = async (clearCaches: boolean): Promise<void> => {
    if (reloading || !canSafelyReloadNow()) return;

    if (isUserTypingInField()) {
      if (!pendingReloadAfterTyping) {
        pendingReloadAfterTyping = true;
        const onBlur = () => {
          setTimeout(() => {
            if (!isUserTypingInField()) {
              window.removeEventListener('focusout', onBlur, true);
              void triggerCleanReload(clearCaches);
            }
          }, 150);
        };
        window.addEventListener('focusout', onBlur, true);
      }
      return;
    }

    reloading = true;
    markReloadTimestamp();
    if (clearCaches) {
      await purgeStaleShellCaches();
    }
    window.location.reload();
  };

  // Recover immediately if a deploy replaced lazy-loaded JS/CSS chunks mid-session
  window.addEventListener('vite:preloadError', (event) => {
    event.preventDefault();
    void triggerCleanReload(true);
  });

  const activateWaitingWorker = (reg: ServiceWorkerRegistration | null) => {
    if (!reg) return;
    if (reg.waiting) {
      reg.waiting.postMessage({ type: 'SKIP_WAITING' });
    }
    if (reg.installing) {
      const installing = reg.installing;
      installing.addEventListener('statechange', () => {
        if (installing.state === 'installed' && navigator.serviceWorker.controller) {
          installing.postMessage({ type: 'SKIP_WAITING' });
        }
      });
    }
  };

  const checkLiveVersion = async (): Promise<void> => {
    if (!navigator.onLine) return;
    try {
      const res = await fetch(`/version.json?t=${Date.now()}`, {
        cache: 'no-store',
        headers: {
          'Cache-Control': 'no-cache, no-store, must-revalidate',
          Pragma: 'no-cache',
        },
      });
      if (!res.ok) return;
      const data = (await res.json()) as VersionManifest;
      if (data?.buildId && data.buildId !== APP_BUILD_ID) {
        if (swRegistration) {
          void swRegistration.update().catch(() => {});
          activateWaitingWorker(swRegistration);
        }
        await triggerCleanReload(true);
      }
    } catch {
      // Offline or transient network blip — skip silently
    }
  };

  const runUpdateCheck = (force = false) => {
    const now = Date.now();
    if (!force && now - lastCheckAt < CHECK_THROTTLE_MS) return;
    lastCheckAt = now;

    if (swRegistration) {
      void swRegistration
        .update()
        .then(() => activateWaitingWorker(swRegistration))
        .catch(() => {});
    }
    void checkLiveVersion();
  };

  // Register Service Worker with updateViaCache: 'none' so iOS/Android/Desktop never serve cached sw.js
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      void triggerCleanReload(false);
    });

    void navigator.serviceWorker
      .register('/sw.js', { scope: '/', updateViaCache: 'none' })
      .then((reg) => {
        swRegistration = reg;
        activateWaitingWorker(reg);

        reg.addEventListener('updatefound', () => {
          activateWaitingWorker(reg);
        });

        void reg.update().catch(() => {});
      })
      .catch(() => {
        // SW unsupported or blocked (e.g., private browsing / webview) — version.json polling still handles fast updates!
      });
  }

  // Fast initial check shortly after first paint
  setTimeout(() => runUpdateCheck(true), 1_500);

  // Periodic check while foregrounded
  setInterval(() => {
    if (document.visibilityState === 'visible') {
      runUpdateCheck(false);
    }
  }, VERSION_POLL_INTERVAL_MS);

  // Instant checks across all platforms: Desktop focus, Mobile visibility resume, iOS Safari pageshow/bfcache, and reconnect
  window.addEventListener('focus', () => runUpdateCheck(false));
  window.addEventListener('online', () => runUpdateCheck(true));
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) {
      runUpdateCheck(true);
    } else {
      runUpdateCheck(false);
    }
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      runUpdateCheck(false);
    }
  });
}

export async function checkForAppUpdateNow(): Promise<'updated' | 'up_to_date' | 'offline'> {
  if (typeof window === 'undefined') return 'up_to_date';
  if (!navigator.onLine) return 'offline';

  try {
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg) {
        await reg.update().catch(() => {});
        if (reg.waiting) {
          reg.waiting.postMessage({ type: 'SKIP_WAITING' });
          await purgeStaleShellCaches();
          window.location.reload();
          return 'updated';
        }
      }
    }

    if (!import.meta.env.DEV) {
      const res = await fetch(`/version.json?t=${Date.now()}`, {
        cache: 'no-store',
        headers: {
          'Cache-Control': 'no-cache, no-store, must-revalidate',
          Pragma: 'no-cache',
        },
      });
      if (res.ok) {
        const data = (await res.json()) as VersionManifest;
        if (data?.buildId && data.buildId !== APP_BUILD_ID) {
          await purgeStaleShellCaches();
          window.location.reload();
          return 'updated';
        }
      }
    }
  } catch {
    return 'offline';
  }

  return 'up_to_date';
}

