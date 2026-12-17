import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type Request, type Response } from 'express';
import * as webpush from 'web-push';

type AppLanguage = 'ckb' | 'ar' | 'kmr';
type VerifiedRole = 'super_admin' | 'assistant' | 'rep';
type OrderScheduleMilestone =
  | 'pre_open_30'
  | 'open_now'
  | 'pre_close_90'
  | 'pre_close_15'
  | 'closed_now';

interface StoredPushSubscription {
  id: string;
  uid: string;
  role: VerifiedRole;
  language: AppLanguage;
  silent: boolean;
  endpoint: string;
  keys: {
    p256dh: string;
    auth: string;
  };
  updatedAt: number;
}

interface ServerOrderSchedule {
  enabled: boolean;
  openTime: string;
  closeTime: string;
  timezone: string;
  updatedAt: number;
}

interface SchedulerState {
  schedule: ServerOrderSchedule;
  subscriptions: StoredPushSubscription[];
  firedMilestones: Record<string, number>;
}

interface VerifiedAuthUser {
  uid: string;
  email: string;
  emailVerified: boolean;
  role: VerifiedRole;
}

interface FirebaseAppletConfig {
  projectId: string;
  apiKey: string;
  firestoreDatabaseId: string;
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const IS_PROD = process.env.NODE_ENV === 'production';
// Dev server always binds to port 3000 for AI Studio preview; production honors host PORT.
const PORT = IS_PROD ? Number(process.env.PORT) || 3000 : 3000;
const SUPER_ADMIN_EMAIL = 'garmianyagrin@gmail.com';
const DEFAULT_TIMEZONE = 'Asia/Baghdad';
const DEFAULT_VAPID_SUBJECT = 'mailto:notifications@shahriyar-storage.app';
const TIME_HHMM_REGEX = /^([01]\d|2[0-3]):([0-5]\d)$/;
const BASE64URL_KEY_REGEX = /^[A-Za-z0-9\-_+=]{16,256}$/;
const MAX_SUBSCRIPTIONS = 500;
const SCHEDULER_INTERVAL_MS = 15_000;
const MILESTONE_RETENTION_MS = 48 * 60 * 60 * 1000;

function loadFirebaseConfig(): FirebaseAppletConfig {
  const cfgPath = path.resolve(__dirname, 'firebase-applet-config.json');
  const raw = fs.readFileSync(cfgPath, 'utf-8');
  const parsed = JSON.parse(raw) as Partial<FirebaseAppletConfig>;
  return {
    projectId: String(parsed.projectId || ''),
    apiKey: String(parsed.apiKey || ''),
    firestoreDatabaseId: String(parsed.firestoreDatabaseId || '(default)'),
  };
}

const firebaseConfig = loadFirebaseConfig();

function resolveVapidSubject(rawSubject: string): string {
  const trimmed = rawSubject.trim();
  if (trimmed.startsWith('mailto:') || trimmed.startsWith('https://')) {
    return trimmed;
  }
  return DEFAULT_VAPID_SUBJECT;
}

function initializeVapid(): {
  publicKey: string;
  privateKey: string;
  subject: string;
  persistent: boolean;
} {
  const envPublic = (process.env.VAPID_PUBLIC_KEY || '').trim();
  const envPrivate = (process.env.VAPID_PRIVATE_KEY || '').trim();
  const subject = resolveVapidSubject(process.env.VAPID_SUBJECT || '');

  if (envPublic && envPrivate) {
    try {
      webpush.setVapidDetails(subject, envPublic, envPrivate);
      return {
        publicKey: envPublic,
        privateKey: envPrivate,
        subject,
        persistent: true,
      };
    } catch {
      console.warn(
        'VAPID env keys appear invalid or incomplete; falling back to in-memory keys until valid secrets are configured.'
      );
    }
  }

  const generated = webpush.generateVAPIDKeys();
  webpush.setVapidDetails(subject, generated.publicKey, generated.privateKey);
  return {
    publicKey: generated.publicKey,
    privateKey: generated.privateKey,
    subject,
    persistent: false,
  };
}

const vapidConfig = initializeVapid();
const vapidPublicKey = vapidConfig.publicKey;
const vapidPersistent = vapidConfig.persistent;

function buildAllowedCorsOrigins(): Set<string> {
  const allowed = new Set<string>([
    'capacitor://localhost',
    'ionic://localhost',
    'https://localhost',
    'http://localhost',
    'http://localhost:3000',
  ]);
  const rawSources = [process.env.APP_URL || '', process.env.ALLOWED_ORIGINS || ''];
  for (const source of rawSources) {
    for (const part of source.split(',')) {
      const candidate = part.trim();
      if (!candidate) continue;
      try {
        const parsed = new URL(candidate);
        if (
          parsed.protocol === 'https:' ||
          parsed.protocol === 'capacitor:' ||
          parsed.protocol === 'ionic:'
        ) {
          allowed.add(parsed.origin);
        }
      } catch {
        // Ignore malformed or placeholder env values like MY_APP_URL
      }
    }
  }
  return allowed;
}

const allowedCorsOrigins = buildAllowedCorsOrigins();

const STATE_DIR = path.resolve(__dirname, '.push-state');
const STATE_FILE = path.resolve(STATE_DIR, 'scheduler-state.json');

function createDefaultState(): SchedulerState {
  return {
    schedule: {
      enabled: true,
      openTime: '14:00',
      closeTime: '22:30',
      timezone: DEFAULT_TIMEZONE,
      updatedAt: Date.now(),
    },
    subscriptions: [],
    firedMilestones: {},
  };
}

function isValidTimeZone(tz: string): boolean {
  if (!tz || tz.length > 64) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz }).format(new Date());
    return true;
  } catch {
    return false;
  }
}

function normalizeLanguage(lang: unknown): AppLanguage {
  if (lang === 'ar' || lang === 'kmr' || lang === 'ckb') return lang;
  return 'ckb';
}

function loadState(): SchedulerState {
  try {
    if (!fs.existsSync(STATE_FILE)) return createDefaultState();
    const raw = fs.readFileSync(STATE_FILE, 'utf-8');
    const parsed = JSON.parse(raw) as Partial<SchedulerState>;
    const fallback = createDefaultState();
    const sched = parsed.schedule;
    const schedule: ServerOrderSchedule = {
      enabled: typeof sched?.enabled === 'boolean' ? sched.enabled : fallback.schedule.enabled,
      openTime:
        typeof sched?.openTime === 'string' && TIME_HHMM_REGEX.test(sched.openTime)
          ? sched.openTime
          : fallback.schedule.openTime,
      closeTime:
        typeof sched?.closeTime === 'string' && TIME_HHMM_REGEX.test(sched.closeTime)
          ? sched.closeTime
          : fallback.schedule.closeTime,
      timezone:
        typeof sched?.timezone === 'string' && isValidTimeZone(sched.timezone)
          ? sched.timezone
          : DEFAULT_TIMEZONE,
      updatedAt: typeof sched?.updatedAt === 'number' ? sched.updatedAt : Date.now(),
    };
    const subscriptions = Array.isArray(parsed.subscriptions)
      ? parsed.subscriptions.filter(
          (s): s is StoredPushSubscription =>
            Boolean(
              s &&
                typeof s.id === 'string' &&
                typeof s.uid === 'string' &&
                typeof s.endpoint === 'string' &&
                s.keys &&
                typeof s.keys.p256dh === 'string' &&
                typeof s.keys.auth === 'string'
            )
        )
      : [];
    const firedMilestones =
      parsed.firedMilestones && typeof parsed.firedMilestones === 'object'
        ? parsed.firedMilestones
        : {};
    return { schedule, subscriptions, firedMilestones };
  } catch {
    return createDefaultState();
  }
}

const state: SchedulerState = loadState();

function persistState(): void {
  try {
    if (!fs.existsSync(STATE_DIR)) {
      fs.mkdirSync(STATE_DIR, { recursive: true, mode: 0o700 });
    }
    const tmpFile = `${STATE_FILE}.tmp`;
    fs.writeFileSync(tmpFile, JSON.stringify(state, null, 2), { mode: 0o600 });
    fs.renameSync(tmpFile, STATE_FILE);
  } catch {
    // Non-fatal in read-only or ephemeral filesystem environments
  }
}

function hashEndpoint(endpoint: string): string {
  return crypto.createHash('sha256').update(endpoint).digest('hex').slice(0, 32);
}

// Strict SSRF protection: only permit official HTTPS browser push service endpoints.
const ALLOWED_PUSH_HOST_SUFFIXES = [
  'fcm.googleapis.com',
  'android.googleapis.com',
  'push.services.mozilla.com',
  'push.apple.com',
  'notify.windows.com',
  'webpush.opera.com',
  'push.samsungosp.com',
  'push.mi.com',
];

function isAllowedPushEndpoint(rawUrl: string): boolean {
  if (!rawUrl || rawUrl.length > 1000) return false;
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:') return false;
  if (parsed.username || parsed.password) return false;
  if (parsed.port && parsed.port !== '443') return false;
  const host = parsed.hostname.toLowerCase();
  if (!host || host === 'localhost' || /^\d+\.\d+\.\d+\.\d+$/.test(host) || host.includes(':')) {
    return false;
  }
  return ALLOWED_PUSH_HOST_SUFFIXES.some(
    (suffix) => host === suffix || host.endsWith(`.${suffix}`)
  );
}

function extractBearerToken(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (!authHeader || typeof authHeader !== 'string') return null;
  if (!authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice(7).trim();
  return token.length >= 20 && token.length <= 4096 ? token : null;
}

async function fetchFirestoreDoc(
  collectionPath: string,
  docId: string,
  idToken: string
): Promise<Record<string, { stringValue?: string; booleanValue?: boolean }> | null> {
  if (!firebaseConfig.projectId) return null;
  const safeDocId = encodeURIComponent(docId);
  const dbId = encodeURIComponent(firebaseConfig.firestoreDatabaseId || '(default)');
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    firebaseConfig.projectId
  )}/databases/${dbId}/documents/${collectionPath}/${safeDocId}`;

  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${idToken}` },
  });
  if (!res.ok) return null;
  const json = (await res.json()) as {
    fields?: Record<string, { stringValue?: string; booleanValue?: boolean }>;
  };
  return json.fields ?? null;
}

async function verifyFirebaseUser(req: Request): Promise<VerifiedAuthUser | null> {
  const idToken = extractBearerToken(req);
  if (!idToken || !firebaseConfig.apiKey) return null;

  try {
    const lookupRes = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(
        firebaseConfig.apiKey
      )}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
      }
    );
    if (!lookupRes.ok) return null;
    const lookupJson = (await lookupRes.json()) as {
      users?: Array<{
        localId?: string;
        email?: string;
        emailVerified?: boolean;
      }>;
    };
    const user = lookupJson.users?.[0];
    if (!user?.localId) return null;

    const uid = user.localId;
    const email = (user.email || '').toLowerCase();
    const emailVerified = Boolean(user.emailVerified);

    if (emailVerified && email === SUPER_ADMIN_EMAIL) {
      return { uid, email, emailVerified, role: 'super_admin' };
    }

    const adminFields = await fetchFirestoreDoc('admins', uid, idToken);
    if (adminFields && adminFields.status?.stringValue === 'active') {
      const roleVal = adminFields.role?.stringValue;
      if (roleVal === 'super_admin' || roleVal === 'assistant') {
        return { uid, email, emailVerified, role: roleVal };
      }
    }

    const repFields = await fetchFirestoreDoc('representatives', uid, idToken);
    if (repFields && repFields.status?.stringValue === 'active') {
      return { uid, email, emailVerified, role: 'rep' };
    }

    return null;
  } catch {
    return null;
  }
}

function formatScheduleCopy(
  milestone: OrderScheduleMilestone,
  openTime: string,
  closeTime: string,
  lang: AppLanguage
): { title: string; body: string; urgent: boolean } {
  const dict: Record<
    AppLanguage,
    Record<OrderScheduleMilestone, { title: string; body: string; urgent: boolean }>
  > = {
    ckb: {
      pre_open_30: {
        title: `٣٠ خولەک ماوە بۆ کردنەوەی داواکاری (${openTime})`,
        body: `دوای ٣٠ خولەکی تر لە کاتژمێر ${openTime} تۆمارکردنی داواکاری دەکرێتەوە (تا ${closeTime}).`,
        urgent: false,
      },
      open_now: {
        title: `کاتی تۆمارکردنی داواکاری کرایەوە (${openTime})`,
        body: `ئێستا دەتوانیت داواکارییەکانت تۆمار بکەیت تا کاتژمێر ${closeTime}.`,
        urgent: false,
      },
      pre_close_90: {
        title: `١ کاتژمێر و نیو ماوە بۆ داخستن (${closeTime})`,
        body: `تەنها ١ کاتژمێر و نیو ماوە بۆ کۆتاییهاتنی کاتی تۆمارکردنی داواکاری لە کاتژمێر ${closeTime}.`,
        urgent: false,
      },
      pre_close_15: {
        title: 'ئاگاداری کۆتایی: ١٥ خولەک ماوە بۆ داخستن!',
        body: `تەنها ١٥ خولەک ماوە بۆ داخستنی تۆمارکردنی داواکاری لە کاتژمێر ${closeTime}، تکایە داواکارییەکانت تەواو بکە.`,
        urgent: true,
      },
      closed_now: {
        title: `کاتی تۆمارکردنی داواکاری داخرا (${closeTime})`,
        body: `کاتی تۆمارکردنی داواکاری لە کاتژمێر ${closeTime} کۆتایی هات. کردنەوەی داهاتوو لە ${openTime}.`,
        urgent: true,
      },
    },
    ar: {
      pre_open_30: {
        title: `متبقي ٣٠ دقيقة على فتح الطلبات (${openTime})`,
        body: `بعد ٣٠ دقيقة في الساعة ${openTime} سيفتح تسجيل الطلبات (حتى ${closeTime}).`,
        urgent: false,
      },
      open_now: {
        title: `تم فتح وقت تسجيل الطلبات (${openTime})`,
        body: `يمكنك الآن تسجيل طلباتك حتى الساعة ${closeTime}.`,
        urgent: false,
      },
      pre_close_90: {
        title: `متبقي ساعة ونصف على الإغلاق (${closeTime})`,
        body: `تبقى ساعة ونصف فقط على انتهاء وقت تسجيل الطلبات في الساعة ${closeTime}.`,
        urgent: false,
      },
      pre_close_15: {
        title: 'تنبيه أخير: متبقي ١٥ دقيقة على الإغلاق!',
        body: `تبقى ١٥ دقيقة فقط على إغلاق تسجيل الطلبات في الساعة ${closeTime}، يرجى إكمال طلباتك.`,
        urgent: true,
      },
      closed_now: {
        title: `تم إغلاق وقت تسجيل الطلبات (${closeTime})`,
        body: `انتهى وقت تسجيل الطلبات في الساعة ${closeTime}. الفتح القادم في ${openTime}.`,
        urgent: true,
      },
    },
    kmr: {
      pre_open_30: {
        title: `٣٠ خولەک مایە بۆ ڤەکرنا داخوازان (${openTime})`,
        body: `پشتی ٣٠ خولەکێن دی ل دەمژمێر ${openTime} تۆمارکرنا داخوازان دێ ڤەبیت (هەتا ${closeTime}).`,
        urgent: false,
      },
      open_now: {
        title: `دەمێ تۆمارکرنا داخوازان ڤەبوو (${openTime})`,
        body: `نوکە دشێی داخوازێن خۆ تۆمار بکەی هەتا دەمژمێر ${closeTime}.`,
        urgent: false,
      },
      pre_close_90: {
        title: `١ دەمژمێر و نیڤ مایە بۆ گرتنێ (${closeTime})`,
        body: `بتنێ ١ دەمژمێر و نیڤ مایە بۆ ب دووماهیکهاتنا دەمێ تۆمارکرنا داخوازان ل دەمژمێر ${closeTime}.`,
        urgent: false,
      },
      pre_close_15: {
        title: 'ئاگەهدارییا دووماهیکێ: ١٥ خولەک مایە بۆ گرتنێ!',
        body: `بتنێ ١٥ خولەک مایە بۆ گرتنا تۆمارکرنا داخوازان ل دەمژمێر ${closeTime}، هیڤییە داخوازێن خۆ تەمام بکە.`,
        urgent: true,
      },
      closed_now: {
        title: `دەمێ تۆمارکرنا داخوازان هاتە گرتن (${closeTime})`,
        body: `دەمێ تۆمارکرنا داخوازان ل دەمژمێر ${closeTime} ب دووماهیک هات. ڤەکرنا داهاتی ل ${openTime}.`,
        urgent: true,
      },
    },
  };
  return dict[lang][milestone];
}

function formatOrderPushCopy(
  eventType: 'new_submission' | 'updated_submission',
  repName: string,
  cityName: string,
  itemCount: number,
  totalQuantity: number,
  lang: AppLanguage
): { title: string; body: string } {
  if (lang === 'ar') {
    return {
      title: eventType === 'updated_submission' ? 'تعديل طلب مندوب' : 'طلب جديد من مندوب',
      body: `${repName} (${cityName}) — ${itemCount} أصناف · إجمالي ${totalQuantity}`,
    };
  }
  if (lang === 'kmr') {
    return {
      title: eventType === 'updated_submission' ? 'داخوازا مەندووبی هاتە نووکرن' : 'داخوازەکا نوو ژ مەندووبی',
      body: `${repName} (${cityName}) — ${itemCount} جۆر · کۆی گشتی ${totalQuantity}`,
    };
  }
  return {
    title: eventType === 'updated_submission' ? 'نوێکردنەوەی داواکاری مەندووب' : 'داواکاری نوێی مەندووب',
    body: `${repName} (${cityName}) — ${itemCount} جۆر · کۆی گشتی ${totalQuantity}`,
  };
}

function formatTestPushCopy(lang: AppLanguage): { title: string; body: string } {
  if (lang === 'ar') {
    return {
      title: 'نجح إشعار الخلفية التلقائي',
      body: 'ستصلك تنبيهات أوقات الطلبات والطلبات الجديدة حتى عندما يكون التطبيق مغلقاً تماماً.',
    };
  }
  if (lang === 'kmr') {
    return {
      title: 'نۆتیفیکەیشنا پاشبنەمای ب سەرکەفتی کار دکەت',
      body: 'ئاگەهداریێن دەمێ داخوازان و داخوازێن نوو دێ گەهنە تە خۆ ئەگەر ئەپ ب تەمامی گرتی بیت ژی.',
    };
  }
  return {
    title: 'نۆتیفیکەیشنی پاشبنەما بە سەرکەوتوویی کار دەکات',
    body: 'ئاگاداری کاتەکانی داواکاری و داواکارییە نوێیەکان پێت دەگەن تەنانەت کاتێک ئەپەکە بە تەواوی داخراویش بێت.',
  };
}

function parseHHMMToMinutes(timeStr: string): number {
  const [hh, mm] = timeStr.split(':').map(Number);
  return hh * 60 + mm;
}

function getZonedDateParts(
  now: Date,
  timeZone: string
): { dateISO: string; hour: number; minute: number; yesterdayISO: string } {
  const tz = isValidTimeZone(timeZone) ? timeZone : DEFAULT_TIMEZONE;
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });

  const extractParts = (d: Date) => {
    const parts = formatter.formatToParts(d);
    const get = (type: string) => parts.find((p) => p.type === type)?.value || '00';
    const year = get('year');
    const month = get('month');
    const day = get('day');
    const hourNum = Number(get('hour')) % 24;
    const minNum = Number(get('minute'));
    return {
      dateISO: `${year}-${month}-${day}`,
      hour: hourNum,
      minute: minNum,
    };
  };

  const today = extractParts(now);
  const yesterday = extractParts(new Date(now.getTime() - 24 * 60 * 60 * 1000));
  return {
    dateISO: today.dateISO,
    hour: today.hour,
    minute: today.minute,
    yesterdayISO: yesterday.dateISO,
  };
}

function detectDueScheduleMilestone(
  now: Date,
  schedule: ServerOrderSchedule
): { milestone: OrderScheduleMilestone; fireKey: string } | null {
  if (!schedule.enabled) return null;
  if (!TIME_HHMM_REGEX.test(schedule.openTime) || !TIME_HHMM_REGEX.test(schedule.closeTime)) {
    return null;
  }

  const openMins = parseHHMMToMinutes(schedule.openTime);
  const closeMins = parseHHMMToMinutes(schedule.closeTime);
  if (openMins === closeMins) return null;

  const durationMins = ((closeMins - openMins) % 1440 + 1440) % 1440;
  const zoned = getZonedDateParts(now, schedule.timezone);
  const nowMins = zoned.hour * 60 + zoned.minute;

  const sinceOpen = ((nowMins - openMins) % 1440 + 1440) % 1440;
  const isOpenNow = sinceOpen < durationMins;
  const sinceClose = ((nowMins - closeMins) % 1440 + 1440) % 1440;
  const untilOpen = ((openMins - nowMins) % 1440 + 1440) % 1440;

  const crossesMidnight = closeMins < openMins;
  const cycleDate =
    crossesMidnight && nowMins < openMins && (isOpenNow || sinceClose <= 120)
      ? zoned.yesterdayISO
      : zoned.dateISO;
  const cycleKey = `${cycleDate}_${schedule.openTime}_${schedule.closeTime}`;

  // Use a tight 2-minute trigger window right when each scheduled milestone arrives
  // so editing settings mid-day never fires stale alerts hours late.
  let milestone: OrderScheduleMilestone | null = null;
  if (!isOpenNow && untilOpen >= 28 && untilOpen <= 30) {
    milestone = 'pre_open_30';
  } else if (isOpenNow && sinceOpen >= 0 && sinceOpen <= 2) {
    milestone = 'open_now';
  } else if (isOpenNow && durationMins > 90) {
    const minutesUntilClose = durationMins - sinceOpen;
    if (minutesUntilClose >= 88 && minutesUntilClose <= 90) {
      milestone = 'pre_close_90';
    } else if (durationMins > 15 && minutesUntilClose >= 13 && minutesUntilClose <= 15) {
      milestone = 'pre_close_15';
    }
  } else if (isOpenNow && durationMins > 15) {
    const minutesUntilClose = durationMins - sinceOpen;
    if (minutesUntilClose >= 13 && minutesUntilClose <= 15) {
      milestone = 'pre_close_15';
    }
  } else if (!isOpenNow && sinceClose >= 0 && sinceClose <= 2) {
    milestone = 'closed_now';
  }

  if (!milestone) return null;
  return { milestone, fireKey: `${cycleKey}_${milestone}` };
}

async function sendPushToSubscriptions(
  targets: StoredPushSubscription[],
  buildPayload: (sub: StoredPushSubscription) => {
    title: string;
    body: string;
    tag: string;
    url: string;
    lang: AppLanguage;
    silent: boolean;
    urgent: boolean;
    badgeCount?: number;
  }
): Promise<{ sent: number; failed: number; pruned: number }> {
  if (targets.length === 0) return { sent: 0, failed: 0, pruned: 0 };

  let sent = 0;
  let failed = 0;
  const expiredIds = new Set<string>();

  await Promise.all(
    targets.map(async (sub) => {
      const payload = buildPayload(sub);
      try {
        await webpush.sendNotification(
          {
            endpoint: sub.endpoint,
            keys: sub.keys,
          },
          JSON.stringify(payload),
          {
            TTL: 900,
            urgency: payload.urgent ? 'high' : 'normal',
          }
        );
        sent += 1;
      } catch (err) {
        failed += 1;
        const statusCode =
          typeof err === 'object' && err !== null && 'statusCode' in err
            ? Number((err as { statusCode?: number }).statusCode)
            : 0;
        if (statusCode === 404 || statusCode === 410) {
          expiredIds.add(sub.id);
        }
      }
    })
  );

  if (expiredIds.size > 0) {
    state.subscriptions = state.subscriptions.filter((s) => !expiredIds.has(s.id));
    persistState();
  }

  return { sent, failed, pruned: expiredIds.size };
}

function pruneOldFiredMilestones(nowMs: number): void {
  let changed = false;
  for (const [key, ts] of Object.entries(state.firedMilestones)) {
    if (nowMs - ts > MILESTONE_RETENTION_MS) {
      delete state.firedMilestones[key];
      changed = true;
    }
  }
  if (changed) persistState();
}

let schedulerRunning = false;

async function evaluateAndDispatchScheduledPush(): Promise<{
  triggered: boolean;
  milestone?: OrderScheduleMilestone;
  sent?: number;
}> {
  if (schedulerRunning) return { triggered: false };
  schedulerRunning = true;
  try {
    const now = new Date();
    pruneOldFiredMilestones(now.getTime());

    const due = detectDueScheduleMilestone(now, state.schedule);
    if (!due) return { triggered: false };
    if (state.firedMilestones[due.fireKey]) return { triggered: false };

    // Mark fired before sending so overlapping ticks never send duplicates
    state.firedMilestones[due.fireKey] = now.getTime();
    persistState();

    const result = await sendPushToSubscriptions(state.subscriptions, (sub) => {
      const copy = formatScheduleCopy(
        due.milestone,
        state.schedule.openTime,
        state.schedule.closeTime,
        sub.language
      );
      return {
        title: copy.title,
        body: copy.body,
        tag: due.fireKey,
        url: '/',
        lang: sub.language,
        silent: sub.silent,
        urgent: copy.urgent,
        badgeCount: 1,
      };
    });

    return { triggered: true, milestone: due.milestone, sent: result.sent };
  } finally {
    schedulerRunning = false;
  }
}

function safeCompareSecret(provided: string, expected: string): boolean {
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

async function startServer(): Promise<void> {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '64kb' }));

  // Explicit-allowlist CORS for Capacitor Android/iOS native shells and configured HTTPS origins
  app.use('/api', (req: Request, res: Response, next) => {
    const origin = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
    if (origin && allowedCorsOrigins.has(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-Cron-Secret');
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  // Ensure Web App Manifest is served with proper MIME type in both dev and production
  app.get('/manifest.json', (_req: Request, res: Response) => {
    const prodFile = path.resolve(__dirname, 'dist', 'manifest.json');
    const pubFile = path.resolve(__dirname, 'public', 'manifest.json');
    const target = IS_PROD && fs.existsSync(prodFile) ? prodFile : pubFile;
    res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(target);
  });

  // Ensure service worker script is never stale across platforms
  app.get('/sw-notifications.js', (_req: Request, res: Response) => {
    const prodFile = path.resolve(__dirname, 'dist', 'sw-notifications.js');
    const pubFile = path.resolve(__dirname, 'public', 'sw-notifications.js');
    const target = IS_PROD && fs.existsSync(prodFile) ? prodFile : pubFile;
    res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.setHeader('Service-Worker-Allowed', '/');
    res.sendFile(target);
  });

  // 0. Health check endpoint for HTTPS hosting & mobile connectivity diagnostics
  app.get('/api/health', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      pushReady: Boolean(vapidPublicKey),
      vapidConfigured: vapidPersistent,
      cronConfigured: Boolean((process.env.PUSH_CRON_SECRET || '').trim()),
    });
  });

  // 1. Public VAPID key (safe public key only; private key never leaves server)
  app.get('/api/push/vapid-public-key', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      publicKey: vapidPublicKey,
      vapidPersistent,
    });
  });

  // 2. Authenticated status for current signed-in user
  app.get('/api/push/status', async (req: Request, res: Response) => {
    const authUser = await verifyFirebaseUser(req);
    if (!authUser) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }

    const userDevices = state.subscriptions.filter((s) => s.uid === authUser.uid).length;
    const isAdmin = authUser.role === 'super_admin' || authUser.role === 'assistant';
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      subscribedDevices: userDevices,
      totalActiveDevices: isAdmin ? state.subscriptions.length : undefined,
      schedule: state.schedule,
      vapidPersistent,
    });
  });

  // 3. Subscribe / refresh a browser or installed PWA device for background push
  app.post('/api/push/subscribe', async (req: Request, res: Response) => {
    const authUser = await verifyFirebaseUser(req);
    if (!authUser) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }

    const body = req.body as {
      subscription?: {
        endpoint?: unknown;
        keys?: { p256dh?: unknown; auth?: unknown };
      };
      language?: unknown;
      silent?: unknown;
    };

    const endpoint =
      typeof body?.subscription?.endpoint === 'string'
        ? body.subscription.endpoint.trim()
        : '';
    const p256dh =
      typeof body?.subscription?.keys?.p256dh === 'string'
        ? body.subscription.keys.p256dh.trim()
        : '';
    const auth =
      typeof body?.subscription?.keys?.auth === 'string'
        ? body.subscription.keys.auth.trim()
        : '';

    if (
      !isAllowedPushEndpoint(endpoint) ||
      !BASE64URL_KEY_REGEX.test(p256dh) ||
      !BASE64URL_KEY_REGEX.test(auth)
    ) {
      res.status(400).json({ error: 'Invalid push subscription payload' });
      return;
    }

    const id = hashEndpoint(endpoint);
    const record: StoredPushSubscription = {
      id,
      uid: authUser.uid,
      role: authUser.role,
      language: normalizeLanguage(body.language),
      silent: Boolean(body.silent),
      endpoint,
      keys: { p256dh, auth },
      updatedAt: Date.now(),
    };

    const existingIdx = state.subscriptions.findIndex((s) => s.id === id);
    if (existingIdx >= 0) {
      state.subscriptions[existingIdx] = record;
    } else {
      state.subscriptions.push(record);
      if (state.subscriptions.length > MAX_SUBSCRIPTIONS) {
        state.subscriptions.sort((a, b) => b.updatedAt - a.updatedAt);
        state.subscriptions = state.subscriptions.slice(0, MAX_SUBSCRIPTIONS);
      }
    }
    persistState();

    res.json({
      ok: true,
      subscribedDevices: state.subscriptions.filter((s) => s.uid === authUser.uid).length,
      vapidPersistent,
    });
  });

  // 4. Unsubscribe a specific device owned by the authenticated user
  app.post('/api/push/unsubscribe', async (req: Request, res: Response) => {
    const authUser = await verifyFirebaseUser(req);
    if (!authUser) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }

    const body = req.body as { endpoint?: unknown };
    const endpoint = typeof body?.endpoint === 'string' ? body.endpoint.trim() : '';
    if (!endpoint) {
      res.status(400).json({ error: 'Missing endpoint' });
      return;
    }

    const id = hashEndpoint(endpoint);
    state.subscriptions = state.subscriptions.filter(
      (s) => !(s.id === id && s.uid === authUser.uid)
    );
    persistState();
    res.json({ ok: true });
  });

  // 5. Sync order schedule to the background scheduler (admins & assistants only)
  app.post('/api/push/sync-schedule', async (req: Request, res: Response) => {
    const authUser = await verifyFirebaseUser(req);
    if (!authUser || (authUser.role !== 'super_admin' && authUser.role !== 'assistant')) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }

    const body = req.body as {
      enabled?: unknown;
      openTime?: unknown;
      closeTime?: unknown;
      timezone?: unknown;
    };

    const enabled = Boolean(body.enabled);
    const openTime = typeof body.openTime === 'string' ? body.openTime.trim() : '';
    const closeTime = typeof body.closeTime === 'string' ? body.closeTime.trim() : '';
    const timezone =
      typeof body.timezone === 'string' && isValidTimeZone(body.timezone.trim())
        ? body.timezone.trim()
        : state.schedule.timezone || DEFAULT_TIMEZONE;

    if (!TIME_HHMM_REGEX.test(openTime) || !TIME_HHMM_REGEX.test(closeTime) || openTime === closeTime) {
      res.status(400).json({ error: 'Invalid schedule times' });
      return;
    }

    state.schedule = {
      enabled,
      openTime,
      closeTime,
      timezone,
      updatedAt: Date.now(),
    };
    persistState();

    // Check immediately in case a milestone window is active right now
    void evaluateAndDispatchScheduledPush();
    res.json({ ok: true, schedule: state.schedule });
  });

  // 6. Instant closed-app push to admins & assistants when a rep creates/updates an order
  app.post('/api/push/notify-order', async (req: Request, res: Response) => {
    const authUser = await verifyFirebaseUser(req);
    if (!authUser) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }

    const body = req.body as {
      eventType?: unknown;
      cityName?: unknown;
      repName?: unknown;
      itemCount?: unknown;
      totalQuantity?: unknown;
      submissionId?: unknown;
    };

    const eventType =
      body.eventType === 'updated_submission' ? 'updated_submission' : 'new_submission';
    const cityName =
      typeof body.cityName === 'string' ? body.cityName.trim().slice(0, 80) : '—';
    const repName =
      typeof body.repName === 'string' ? body.repName.trim().slice(0, 80) : '—';
    const itemCount = Math.max(0, Math.min(1000, Math.floor(Number(body.itemCount) || 0)));
    const totalQuantity = Math.max(0, Math.min(100000000, Number(body.totalQuantity) || 0));
    const submissionId =
      typeof body.submissionId === 'string'
        ? body.submissionId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64)
        : String(Date.now());

    const adminTargets = state.subscriptions.filter(
      (s) => s.role === 'super_admin' || s.role === 'assistant'
    );

    const result = await sendPushToSubscriptions(adminTargets, (sub) => {
      const copy = formatOrderPushCopy(
        eventType,
        repName,
        cityName,
        itemCount,
        totalQuantity,
        sub.language
      );
      return {
        title: copy.title,
        body: copy.body,
        tag: `order-${submissionId}`,
        url: '/',
        lang: sub.language,
        silent: sub.silent,
        urgent: true,
        badgeCount: 1,
      };
    });

    res.json({ ok: true, sent: result.sent });
  });

  // 7. Send a genuine server -> Push Service -> Service Worker test notification to caller's device(s)
  app.post('/api/push/test', async (req: Request, res: Response) => {
    const authUser = await verifyFirebaseUser(req);
    if (!authUser) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }

    const body = req.body as { language?: unknown; silent?: unknown };
    const targets = state.subscriptions.filter((s) => s.uid === authUser.uid);
    if (targets.length === 0) {
      res.status(404).json({ error: 'No subscribed devices found for this account' });
      return;
    }

    const preferredLang = body?.language ? normalizeLanguage(body.language) : null;
    const result = await sendPushToSubscriptions(targets, (sub) => {
      const lang = preferredLang ?? sub.language;
      const copy = formatTestPushCopy(lang);
      return {
        title: copy.title,
        body: copy.body,
        tag: `push-test-${Date.now()}`,
        url: '/',
        lang,
        silent: typeof body?.silent === 'boolean' ? body.silent : sub.silent,
        urgent: false,
      };
    });

    res.json({ ok: result.sent > 0, sent: result.sent, failed: result.failed });
  });

  // 8. Optional external cron trigger endpoint (for scale-to-zero Cloud Run deployments)
  app.post('/api/push/cron', async (req: Request, res: Response) => {
    const expectedSecret = (process.env.PUSH_CRON_SECRET || '').trim();
    if (!expectedSecret) {
      res.status(503).json({ error: 'Cron secret not configured' });
      return;
    }

    const providedHeader =
      extractBearerToken(req) ||
      (typeof req.headers['x-cron-secret'] === 'string' ? req.headers['x-cron-secret'].trim() : '');
    if (!providedHeader || !safeCompareSecret(providedHeader, expectedSecret)) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }

    const result = await evaluateAndDispatchScheduledPush();
    res.json({ ok: true, ...result });
  });

  // Frontend serving: Vite middleware in dev, static dist in production
  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR === 'true' ? false : undefined,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(
      express.static(distDir, {
        setHeaders(res, filePath) {
          if (
            filePath.endsWith('sw.js') ||
            filePath.endsWith('sw-notifications.js') ||
            filePath.endsWith('version.json') ||
            filePath.endsWith('index.html')
          ) {
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
          }
        },
      })
    );
    app.use((req: Request, res: Response, next) => {
      if (req.method !== 'GET' || req.path.startsWith('/api/')) {
        next();
        return;
      }
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  }

  // Start background scheduled notification engine (fires even when zero browsers/apps are open)
  void evaluateAndDispatchScheduledPush();
  setInterval(() => {
    void evaluateAndDispatchScheduledPush();
  }, SCHEDULER_INTERVAL_MS);

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
