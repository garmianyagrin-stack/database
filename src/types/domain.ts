import type { Timestamp } from 'firebase/firestore';

// Synchronized verbatim with firebase-blueprint.json
export const BLUEPRINT_LIMITS = {
  UID_MAX: 128,
  UID_REGEX: /^[a-zA-Z0-9_-]+$/,
  USERNAME_MIN: 3,
  USERNAME_MAX: 30,
  USERNAME_REGEX: /^[a-zA-Z0-9._-]+$/,
  PASSWORD_MIN: 8,
  PASSWORD_MAX: 128,
  FULL_NAME_MIN: 2,
  FULL_NAME_MAX: 80,
  PHONE_MAX: 25,
  REGION_MAX: 60,
  NOTES_MAX: 300,
  BRAND_NAME_MAX: 80,
  PRODUCT_NAME_MAX: 120,
  PRODUCT_TYPE_MAX: 40,
  UNIT_MAX: 30,
  CITY_NAME_MAX: 80,
  WHATSAPP_MIN: 7,
  WHATSAPP_MAX: 20,
  WHATSAPP_REGEX: /^\+?[0-9]{7,18}$/,
  WHATSAPP_GROUP_LINK_MAX: 300,
  WHATSAPP_WEBHOOK_URL_MAX: 300,
  WHATSAPP_TEMPLATE_MAX: 1500,
  WHATSAPP_ITEM_TEMPLATE_MAX: 300,
  HTTPS_URL_REGEX: /^https:\/\/[^\s]+$/,
  DATE_REGEX: /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/,
  TIME_HHMM_REGEX: /^([01][0-9]|2[0-3]):[0-5][0-9]$/,
  PERIOD_NOTE_MAX: 200,
  IMAGE_HTTPS_MAX: 600,
  IMAGE_DATA_URL_MAX: 65000,
  MAX_SUBMISSION_ITEMS: 150,
  MAX_ITEM_QUANTITY: 1000000,
  MAX_ASSISTANTS: 5,
  MAX_PRODUCT_TYPES: 30,
} as const;

export type RepStatus = 'active' | 'suspended' | 'inactive';
export const PRODUCT_TYPE_OPTIONS = [
  '٢×٢٥٠',
  '٤٠ عەدەدی',
  '٥٠٠ دیناری',
  'عائیلی',
] as const;
export type ProductTypeOption = (typeof PRODUCT_TYPE_OPTIONS)[number];
export type AdminRole = 'super_admin' | 'assistant';
export type SubmissionStatus = 'submitted' | 'updated' | 'approved' | 'locked';
export type AuditAction = 'created' | 'updated' | 'status_changed';
export type UserRole = 'admin' | 'rep' | 'unauthorized';
export type NotificationType = 'new_submission' | 'updated_submission';
export type NotificationSoundId = 'chime' | 'bell' | 'alert' | 'pulse' | 'melody' | 'silent';
export type AppLanguage = 'ckb' | 'kmr' | 'ar';

export interface UserNotificationPreference {
  soundId: NotificationSoundId;
  volume: number;
  language?: AppLanguage;
  updatedAt?: Timestamp;
}

export interface AdminProfile {
  uid: string;
  email: string;
  authEmail?: string;
  username: string;
  fullName: string;
  role: AdminRole;
  status: RepStatus;
  createdBy: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface City {
  id: string;
  name: string;
  normalizedName: string;
  isActive: boolean;
  createdBy: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface Representative {
  id: string;
  uid: string;
  username: string;
  authEmail?: string;
  fullName: string;
  phone: string;
  region: string;
  assignedCities?: string[];
  assignedBrands?: string[];
  whatsappGroupLink?: string;
  status: RepStatus;
  notes: string;
  createdBy: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export type CredentialAccountType = 'rep' | 'assistant';

export interface AccountCredential {
  uid: string;
  accountType: CredentialAccountType;
  username: string;
  authEmail: string;
  password: string;
  updatedBy: string;
  updatedAt?: Timestamp;
}

export interface LoginAlias {
  uid: string;
  role: CredentialAccountType;
  authEmail: string;
  updatedAt?: Timestamp;
}

export interface Brand {
  id: string;
  name: string;
  normalizedName: string;
  logoUrl?: string;
  isActive: boolean;
  sortOrder: number;
  createdBy: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface Product {
  id: string;
  brandId: string;
  brandName: string;
  name: string;
  name_ar?: string;
  name_bad?: string;
  productType?: string;
  imageUrl?: string;
  normalizedKey: string;
  unit: string;
  isActive: boolean;
  createdBy: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface ProductTypeDefinition {
  key: string;
  name: string;
  name_ar?: string;
  name_bad?: string;
}

export type WhatsAppAutoSendMode =
  | 'auto_group'
  | 'auto_prefilled'
  | 'copy_only'
  | 'off'
  | 'auto_group_paste';

export interface GlobalSettings {
  adminWhatsappNumber: string;
  companyName: string;
  whatsappWebhookUrl?: string;
  whatsappDefaultGroupLink?: string;
  whatsappMessageTemplate?: string;
  whatsappItemTemplate?: string;
  whatsappAutoSendMode?: WhatsAppAutoSendMode;
  orderScheduleEnabled?: boolean;
  orderOpenTime?: string;
  orderCloseTime?: string;
  productTypes?: ProductTypeDefinition[];
  updatedBy: string;
  updatedAt?: Timestamp;
}

export interface DailyPeriod {
  workingDate: string;
  isClosed: boolean;
  note: string;
  updatedBy: string;
  updatedAt?: Timestamp;
}

export interface SubmissionItem {
  productId: string;
  productName: string;
  brandId: string;
  brandName: string;
  unit: string;
  quantity: number;
}

export interface Submission {
  id: string;
  repId: string;
  repName: string;
  repUsername: string;
  cityId?: string;
  cityName?: string;
  workingDate: string;
  status: SubmissionStatus;
  items: SubmissionItem[];
  totalQuantity: number;
  itemCount: number;
  note: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface AppNotification {
  id: string;
  type: NotificationType;
  repId: string;
  repName: string;
  cityId: string;
  cityName: string;
  workingDate: string;
  submissionId: string;
  itemCount: number;
  totalQuantity: number;
  message: string;
  readBy: string[];
  createdAt?: Timestamp;
}

export interface AuditLog {
  id: string;
  action: AuditAction;
  actorId: string;
  actorName: string;
  actorRole: 'admin' | 'rep';
  itemCount: number;
  totalQuantity: number;
  summary: string;
  timestamp?: Timestamp;
}

export interface ToastMessage {
  id: string;
  type: 'success' | 'error' | 'info';
  title: string;
  description?: string;
}
