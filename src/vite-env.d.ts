/// <reference types="vite/client" />

declare module '../config/api.js' {
  import type { TenantBranding } from '../types/courier';

  export const COURIER_POLL_SECONDS: number;
  export const API_BASE_URL: string;
  export const DEFAULT_TENANT_SLUG: string;
  export const DEFAULT_COMPANY_NAME: string;
  export const APP_VERSION_CODE: number;
  export const APP_VERSION_NAME: string;
  export function getBakedTenantLogoUrl(): string;
  export function isNativeOrStandalone(): boolean;
  export const BOOT_TENANT_STATE: {
    tenantSlug: string;
    switched: boolean;
    fromUrl: boolean;
  };
  export const STORAGE_KEYS: {
    TOKEN: string;
    COURIER: string;
    DEMO_MODE: string;
    THEME: string;
    LANG: string;
    SHIFT_ACTIVE: string;
    SOUND_ENABLED: string;
    TENANT: string;
    BRANDING_PREFIX: string;
  };
  export function sanitizeTenantSlug(raw: string): string;
  export function getUrlTenantSlug(): string;
  export function getTenantSlug(): string;
  export function saveTenantSlug(slug: string): string;
  export function initTenantFromUrl(): {
    tenantSlug: string;
    switched: boolean;
    fromUrl: boolean;
  };
  export function resolveApiAssetUrl(rawUrl: string): string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  export function normalizeTenantBranding(raw: any, fallbackSlug?: string): TenantBranding;
  export function getStoredTenantBranding(slug: string): TenantBranding | null;
  export function saveTenantBranding(
    slug: string,
    branding: TenantBranding | null
  ): TenantBranding | null;
  export function getTenantManifestUrl(slug: string): string;
  export function fetchTenantBranding(slug: string): Promise<TenantBranding | null>;

  export function setUnauthorizedHandler(handler: (() => void) | null): void;
  export function getAuthToken(): string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  export function getStoredCourier(): any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  export function saveAuthSession(token: string, courier: any, isDemo?: boolean): void;
  export function isDemoSession(): boolean;
  export function clearAuthSession(): void;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  export function apiRequest(endpoint: string, options?: any): Promise<any>;
  export const webstackApi: {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    login: (identifier: string, password: string, tenantSlug?: string) => Promise<any>;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    logout: () => Promise<any>;
    getTenantBranding: (slug: string) => Promise<TenantBranding | null>;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    getTasks: (params?: Record<string, string | number | undefined>) => Promise<any>;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    getShipmentDetails: (shipmentId: string, trackingNumber?: string) => Promise<any>;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    updateShipmentStatus: (payload: Record<string, unknown>) => Promise<any>;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    confirmPickup: (payload: Record<string, unknown>) => Promise<any>;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    finalizePickup: (payload: Record<string, unknown>) => Promise<any>;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    deliverMerchantReturnBatch: (payload: Record<string, unknown>) => Promise<any>;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    getPendingReturns: () => Promise<any>;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    requestMerchantReturnDelivery: (payload: Record<string, unknown>) => Promise<any>;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    confirmTransfer: (payload: Record<string, unknown>) => Promise<any>;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    getCustody: () => Promise<any>;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    sendLocation: (coords: Record<string, unknown>) => Promise<any>;
  };
}
