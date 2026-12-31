// WebStack Courier API Configuration, Multi-Tenant Slug Isolation & White-Label Branding
import { Capacitor } from '@capacitor/core';

// مدة التحديث التلقائي للبيانات والمهام بالثواني — غيّر الرقم إلى 15 عند النقل إلى VPS
export const COURIER_POLL_SECONDS = 60;

export const DEFAULT_DOMAIN = 'https://shipping-system.codix.uk';

export const API_BASE_URL = (
  import.meta.env.VITE_API_BASE_URL || '/api/v1'
).replace(/\/+$/, '');

export const DEFAULT_TENANT_SLUG = sanitizeTenantSlug(
  import.meta.env.VITE_TENANT_CODE ||
    import.meta.env.VITE_DEFAULT_TENANT_SLUG ||
    import.meta.env.VITE_TENANT_SLUG ||
    ''
);

export const DEFAULT_COMPANY_NAME = String(
  import.meta.env.VITE_COMPANY_NAME || import.meta.env.VITE_APP_NAME || ''
).trim();

const rawVersionCode = Number.parseInt(String(import.meta.env.VITE_APP_VERSION_CODE || '1'), 10);
export const APP_VERSION_CODE = Number.isFinite(rawVersionCode) && rawVersionCode > 0 ? rawVersionCode : 1;
export const APP_VERSION_NAME = String(import.meta.env.VITE_APP_VERSION_NAME || '2.4.0').trim() || '2.4.0';

/**
 * Local bundled tenant logo copied into public/tenant-logo.png during tenant builds.
 */
export function getBakedTenantLogoUrl() {
  const base = import.meta.env.BASE_URL || './';
  return `${base.endsWith('/') ? base : `${base}/`}tenant-logo.png`;
}

/**
 * Returns true when running inside a native Capacitor app (Android/iOS)
 * or an installed PWA standalone window.
 */
export function isNativeOrStandalone() {
  try {
    if (Capacitor.isNativePlatform()) return true;
  } catch {
    // Ignore when Capacitor bridge is unavailable
  }
  if (typeof window === 'undefined') return false;
  try {
    if (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) {
      return true;
    }
    if (window.matchMedia && window.matchMedia('(display-mode: fullscreen)').matches) {
      return true;
    }
    if (
      typeof window.navigator !== 'undefined' &&
      'standalone' in window.navigator &&
      window.navigator.standalone === true
    ) {
      return true;
    }
  } catch {
    // Ignore matchMedia errors
  }
  return false;
}

export const STORAGE_KEYS = {
  TOKEN: 'webstack_courier_token',
  COURIER: 'webstack_courier_user',
  DEMO_MODE: 'webstack_courier_demo',
  THEME: 'webstack_courier_theme',
  LANG: 'webstack_courier_lang',
  SHIFT_ACTIVE: 'webstack_courier_shift',
  SOUND_ENABLED: 'webstack_courier_sound',
  TENANT: 'webstack_courier_tenant',
  BRANDING_PREFIX: 'webstack_courier_branding_',
};

const INFINITY_CHALLENGE_KEY = 'ws_if_challenge_reloaded';

let unauthorizedHandler = null;

/**
 * Sanitize tenant slug to safe lowercase alphanumeric, hyphen, and underscore characters.
 */
export function sanitizeTenantSlug(raw) {
  if (raw === null || raw === undefined) return '';
  return String(raw)
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '');
}

/**
 * Read ?c=CODE from window.location.search and sanitize it.
 */
export function getUrlTenantSlug() {
  if (typeof window === 'undefined') return '';
  try {
    const params = new URLSearchParams(window.location.search || '');
    return sanitizeTenantSlug(params.get('c') || '');
  } catch {
    return '';
  }
}

export function getTenantSlug() {
  try {
    const saved = sanitizeTenantSlug(localStorage.getItem(STORAGE_KEYS.TENANT) || '');
    return saved || DEFAULT_TENANT_SLUG;
  } catch {
    return DEFAULT_TENANT_SLUG;
  }
}

export function saveTenantSlug(slug) {
  const clean = sanitizeTenantSlug(slug);
  try {
    if (clean) {
      localStorage.setItem(STORAGE_KEYS.TENANT, clean);
    } else {
      localStorage.removeItem(STORAGE_KEYS.TENANT);
    }
  } catch {
    // Ignore storage quota errors
  }
  return clean;
}

/**
 * Register a global handler invoked whenever the API responds with HTTP 401.
 */
export function setUnauthorizedHandler(handler) {
  unauthorizedHandler = handler;
}

export function getAuthToken() {
  try {
    return localStorage.getItem(STORAGE_KEYS.TOKEN) || '';
  } catch {
    return '';
  }
}

export function getStoredCourier() {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.COURIER);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function saveAuthSession(token, courier, isDemo = false) {
  try {
    if (token) {
      localStorage.setItem(STORAGE_KEYS.TOKEN, token);
    }
    if (courier) {
      localStorage.setItem(STORAGE_KEYS.COURIER, JSON.stringify(courier));
    }
    localStorage.setItem(STORAGE_KEYS.DEMO_MODE, isDemo ? 'true' : 'false');
  } catch {
    // Ignore storage quota errors in private contexts
  }
}

export function isDemoSession() {
  try {
    return localStorage.getItem(STORAGE_KEYS.DEMO_MODE) === 'true';
  } catch {
    return false;
  }
}

/**
 * Clear auth session keys on logout or tenant switch.
 * Intentionally preserves STORAGE_KEYS.TENANT to streamline re-login.
 */
export function clearAuthSession() {
  try {
    localStorage.removeItem(STORAGE_KEYS.TOKEN);
    localStorage.removeItem(STORAGE_KEYS.COURIER);
    localStorage.removeItem(STORAGE_KEYS.DEMO_MODE);
  } catch {
    // Ignore
  }
}

/**
 * Enforce strict tenant isolation on boot:
 * - Reads ?c=CODE from URL.
 * - If ?c=NEW_CODE differs from stored tenant, immediately clears old session & saves new slug.
 */
export function initTenantFromUrl() {
  try {
    const urlSlug = getUrlTenantSlug();
    let storedSlug = '';
    try {
      storedSlug = sanitizeTenantSlug(localStorage.getItem(STORAGE_KEYS.TENANT) || '');
    } catch {
      storedSlug = '';
    }

    if (urlSlug) {
      const switched =
        Boolean(storedSlug && storedSlug !== urlSlug) ||
        (!storedSlug && Boolean(getAuthToken()));
      if (switched) {
        clearAuthSession();
      }
      saveTenantSlug(urlSlug);
      return {
        tenantSlug: urlSlug,
        switched,
        fromUrl: true,
      };
    }

    const fallbackSlug = storedSlug || DEFAULT_TENANT_SLUG;
    if (fallbackSlug && !storedSlug) {
      saveTenantSlug(fallbackSlug);
    }
    return {
      tenantSlug: fallbackSlug,
      switched: false,
      fromUrl: false,
    };
  } catch {
    return {
      tenantSlug: DEFAULT_TENANT_SLUG,
      switched: false,
      fromUrl: false,
    };
  }
}

// Run immediately on module load so localStorage is sanitized before React state initializes
export const BOOT_TENANT_STATE = initTenantFromUrl();

export function resolveApiAssetUrl(rawUrl) {
  if (typeof rawUrl !== 'string') return '';
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';
  if (/^(https?:|data:|blob:)/i.test(trimmed)) return trimmed;

  const base = /^https?:\/\//i.test(API_BASE_URL)
    ? new URL(API_BASE_URL).origin
    : DEFAULT_DOMAIN;
  try {
    return new URL(trimmed, base).href;
  } catch {
    return trimmed;
  }
}

export function parseOptionalBoolean(value) {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') {
    if (value === 1) return true;
    if (value === 0) return false;
  }
  if (typeof value === 'string') {
    const v = value.trim().toLowerCase();
    if (v === '1' || v === 'true' || v === 'yes' || v === 'on') return true;
    if (v === '0' || v === 'false' || v === 'no' || v === 'off') return false;
  }
  return undefined;
}

export function normalizeBranchMode(raw) {
  if (typeof raw !== 'string') return undefined;
  const v = raw.trim().toLowerCase();
  if (v === 'single' || v === 'single_branch' || v === 'one_branch') return 'single';
  if (v === 'single_map' || v === 'single_with_map' || v === 'one_branch_map') return 'single_map';
  if (v === 'multi' || v === 'multi_branch' || v === 'branches') return 'multi';
  return undefined;
}

export function extractTenantModeFlags(...sources) {
  let branchMode;
  let isSingleBranch;
  let liveMapEnabled;
  let branchTransferEnabled;
  let dispatchEnabled;

  const inspect = (obj) => {
    if (!obj || typeof obj !== 'object') return;
    if (branchMode === undefined) {
      branchMode = normalizeBranchMode(obj.branch_mode ?? obj.branchMode ?? obj.edition_mode);
    }
    if (isSingleBranch === undefined) {
      isSingleBranch = parseOptionalBoolean(obj.is_single_branch ?? obj.isSingleBranch);
    }
    if (liveMapEnabled === undefined) {
      liveMapEnabled = parseOptionalBoolean(obj.live_map_enabled ?? obj.liveMapEnabled);
    }
    if (branchTransferEnabled === undefined) {
      branchTransferEnabled = parseOptionalBoolean(
        obj.branch_transfer_enabled ?? obj.branchTransferEnabled
      );
    }
    if (dispatchEnabled === undefined) {
      dispatchEnabled = parseOptionalBoolean(
        obj.dispatch_enabled ?? obj.dispatchEnabled ?? obj.instant_dispatch_enabled
      );
    }
  };

  for (const src of sources) {
    if (!src || typeof src !== 'object') continue;
    inspect(src);
    inspect(src.features);
    inspect(src.settings);
    inspect(src.capabilities);
    inspect(src.tenant);
    inspect(src.company);
    inspect(src.branding);
  }

  return {
    ...(branchMode !== undefined ? { branchMode } : {}),
    ...(isSingleBranch !== undefined ? { isSingleBranch } : {}),
    ...(liveMapEnabled !== undefined ? { liveMapEnabled } : {}),
    ...(branchTransferEnabled !== undefined ? { branchTransferEnabled } : {}),
    ...(dispatchEnabled !== undefined ? { dispatchEnabled } : {}),
  };
}

/**
 * Derive runtime UI capabilities strictly respecting live_map_enabled independently of is_single_branch.
 */
export function resolveTenantCapabilities(branding, profile) {
  const branchMode = branding?.branchMode ?? profile?.branchMode;
  const rawSingle = branding?.isSingleBranch ?? profile?.isSingleBranch;
  const rawLiveMap = branding?.liveMapEnabled ?? profile?.liveMapEnabled;
  const rawTransfer = branding?.branchTransferEnabled ?? profile?.branchTransferEnabled;
  const rawDispatch = branding?.dispatchEnabled ?? profile?.dispatchEnabled;

  const isSingleBranch =
    typeof rawSingle === 'boolean'
      ? rawSingle
      : branchMode === 'single' || branchMode === 'single_map'
        ? true
        : branchMode === 'multi'
          ? false
          : false;

  // NEVER hide map just because is_single_branch === true; rely strictly on live_map_enabled (or branch_mode === 'single' when flag absent)
  const liveMapEnabled =
    typeof rawLiveMap === 'boolean'
      ? rawLiveMap
      : branchMode === 'single'
        ? false
        : true;

  const branchTransferEnabled =
    typeof rawTransfer === 'boolean'
      ? rawTransfer
      : branchMode === 'single' || branchMode === 'single_map' || isSingleBranch
        ? false
        : true;

  const effectiveMode =
    branchMode ||
    (isSingleBranch ? (liveMapEnabled ? 'single_map' : 'single') : 'multi');

  // Strict activation guard: instant dispatch mode runs ONLY when branch_mode === 'single_map' && dispatch_enabled === true
  const dispatchEnabled = rawDispatch === true;
  const instantDispatchActive =
    branding?.branchMode === 'single_map'
      ? branding?.dispatchEnabled === true
      : effectiveMode === 'single_map' && dispatchEnabled;

  return {
    branchMode: effectiveMode,
    isSingleBranch,
    liveMapEnabled,
    branchTransferEnabled,
    dispatchEnabled,
    instantDispatchActive,
    showBranchLabel: !isSingleBranch,
  };
}

export function normalizeTenantBranding(raw, fallbackSlug = '') {
  const container =
    raw && typeof raw === 'object'
      ? raw.data ?? raw.tenant ?? raw.branding ?? raw.company ?? raw
      : {};
  const b = container && typeof container === 'object' ? container : {};

  const slug = sanitizeTenantSlug(
    String(b.slug ?? b.tenant_slug ?? b.code ?? fallbackSlug ?? '')
  );
  const name = String(
    b.app_name ??
      b.courier_app_name ??
      b.name ??
      b.company_name ??
      b.tenant_name ??
      b.title ??
      ''
  ).trim();
  const nameAr = String(b.name_ar ?? b.app_name_ar ?? b.company_name_ar ?? name).trim();
  const nameEn = String(b.name_en ?? b.app_name_en ?? b.company_name_en ?? name).trim();
  const courierIconRaw = String(
    b.courier_icon_512_url ??
      b.courier_icon_512 ??
      b.courier_app_icon_512_url ??
      b.courier_app_icon_url ??
      b.courier_icon_url ??
      b.courier_icon ??
      b.icon_512_url ??
      b.icon_512 ??
      b.app_icon_512_url ??
      b.app_icon_url ??
      b.app_icon ??
      b.icon_url ??
      b.pwa_icon_512 ??
      b.pwa_icon_url ??
      (b.icons && typeof b.icons === 'object' && !Array.isArray(b.icons)
        ? b.icons.courier_512 ?? b.icons.icon_512 ?? b.icons['512'] ?? ''
        : '') ??
      ''
  ).trim();
  const courierIconUrl = resolveApiAssetUrl(courierIconRaw);
  const logoRaw = String(
    b.logo_url ?? b.logo ?? b.company_logo ?? courierIconRaw ?? ''
  ).trim();
  const logoUrl = resolveApiAssetUrl(logoRaw);
  const currencySymbol = String(
    b.currency_symbol ?? b.currency ?? b.currency_code ?? ''
  ).trim();
  const apkRaw = String(
    b.apk_url ?? b.android_apk_url ?? b.download_url ?? b.courier_apk_url ?? ''
  ).trim();
  const apkUrl = resolveApiAssetUrl(apkRaw);
  const supportPhone = String(
    b.support_phone ?? b.dispatcher_phone ?? b.branch_phone ?? b.phone ?? ''
  ).trim();

  const rawAppVersions =
    b.app_versions && typeof b.app_versions === 'object'
      ? b.app_versions
      : raw && typeof raw === 'object' && raw.app_versions && typeof raw.app_versions === 'object'
        ? raw.app_versions
        : raw && typeof raw === 'object' && raw.data && raw.data.app_versions && typeof raw.data.app_versions === 'object'
          ? raw.data.app_versions
          : null;
  const rawCourierVersion =
    rawAppVersions && rawAppVersions.courier && typeof rawAppVersions.courier === 'object'
      ? rawAppVersions.courier
      : b.courier_version && typeof b.courier_version === 'object'
        ? b.courier_version
        : null;

  let courierUpdate;
  if (rawCourierVersion) {
    const parsedCode = Number.parseInt(
      String(
        rawCourierVersion.version_code ??
          rawCourierVersion.versionCode ??
          rawCourierVersion.build_number ??
          0
      ),
      10
    );
    const parsedName = String(
      rawCourierVersion.version_name ??
        rawCourierVersion.versionName ??
        rawCourierVersion.version ??
        ''
    ).trim();
    const updateApkRaw = String(
      rawCourierVersion.apk_url ??
        rawCourierVersion.download_url ??
        rawCourierVersion.url ??
        apkRaw ??
        ''
    ).trim();
    const releaseNotes = String(
      rawCourierVersion.release_notes ??
        rawCourierVersion.releaseNotes ??
        rawCourierVersion.notes ??
        rawCourierVersion.changelog ??
        rawCourierVersion.message ??
        ''
    ).trim();
    const forceUpdate =
      parseOptionalBoolean(
        rawCourierVersion.force_update ??
          rawCourierVersion.forceUpdate ??
          rawCourierVersion.mandatory
      ) === true;

    if (Number.isFinite(parsedCode) && parsedCode > 0) {
      courierUpdate = {
        versionCode: parsedCode,
        versionName: parsedName || String(parsedCode),
        apkUrl: resolveApiAssetUrl(updateApkRaw) || apkUrl || undefined,
        releaseNotes: releaseNotes || undefined,
        forceUpdate,
      };
    }
  }

  const modeFlags = extractTenantModeFlags(b, raw);

  return {
    slug,
    name: name || nameAr || nameEn,
    nameAr: nameAr || undefined,
    nameEn: nameEn || undefined,
    logoUrl: logoUrl || undefined,
    courierIconUrl: courierIconUrl || undefined,
    currencySymbol: currencySymbol || undefined,
    apkUrl: apkUrl || undefined,
    supportPhone: supportPhone || undefined,
    ...(courierUpdate ? { courierUpdate } : {}),
    ...modeFlags,
  };
}

export function getStoredTenantBranding(slug) {
  const clean = sanitizeTenantSlug(slug);
  if (!clean) return null;
  try {
    const raw = localStorage.getItem(`${STORAGE_KEYS.BRANDING_PREFIX}${clean}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function saveTenantBranding(slug, branding) {
  const clean = sanitizeTenantSlug(slug || branding?.slug || '');
  if (!clean || !branding) return null;
  const normalized = { ...branding, slug: clean };
  try {
    localStorage.setItem(
      `${STORAGE_KEYS.BRANDING_PREFIX}${clean}`,
      JSON.stringify(normalized)
    );
  } catch {
    // Ignore storage quota errors
  }
  return normalized;
}

export function getTenantManifestUrl(slug) {
  const clean = sanitizeTenantSlug(slug);
  if (!clean) return './manifest.json';
  const base = /^https?:\/\//i.test(API_BASE_URL)
    ? API_BASE_URL
    : `${DEFAULT_DOMAIN}${API_BASE_URL.startsWith('/') ? '' : '/'}${API_BASE_URL}`;
  return `${base}/tenant/manifest.php?c=${encodeURIComponent(clean)}&app=courier`;
}

/**
 * Authenticated HTTP helper for WebStack Courier API.
 * Automatically injects ?c=, X-Tenant-Code, X-Tenant-Slug, Authorization: Bearer <token>, X-Auth-Token,
 * handles InfinityFree __test / aes.js challenge safely, and handles HTTP 401/422.
 *
 * @param {string} endpoint - Endpoint path, e.g. '/courier/tasks.php'
 * @param {RequestInit & { skipAuth?: boolean, tenantSlug?: string, query?: Record<string, string | number | undefined> }} [options]
 */
export async function apiRequest(endpoint, options = {}) {
  const {
    skipAuth = false,
    tenantSlug: explicitTenantSlug,
    query,
    headers: customHeaders = {},
    body,
    ...rest
  } = options;

  let url = endpoint.startsWith('http')
    ? endpoint
    : `${API_BASE_URL}${endpoint.startsWith('/') ? endpoint : `/${endpoint}`}`;

  const activeTenantSlug = sanitizeTenantSlug(
    explicitTenantSlug !== undefined ? explicitTenantSlug : getTenantSlug()
  );

  const params = new URLSearchParams();
  if (query && typeof query === 'object') {
    Object.entries(query).forEach(([key, val]) => {
      if (val !== undefined && val !== null && val !== '') {
        params.append(key, String(val));
      }
    });
  }
  if (activeTenantSlug && !params.has('c') && !/[?&]c=/.test(url)) {
    params.set('c', activeTenantSlug);
  }
  params.set('_t', String(Date.now()));
  const qs = params.toString();
  if (qs) {
    url += (url.includes('?') ? '&' : '?') + qs;
  }

  const headers = {
    Accept: 'application/json',
    ...customHeaders,
  };

  if (activeTenantSlug) {
    headers['X-Tenant-Code'] = activeTenantSlug;
    headers['X-Tenant-Slug'] = activeTenantSlug;
  }

  const isFormData = typeof FormData !== 'undefined' && body instanceof FormData;
  if (!isFormData && body !== undefined && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }

  if (!skipAuth) {
    const rawToken = getAuthToken();
    const cleanToken = rawToken ? rawToken.replace(/^Bearer\s+/i, '').trim() : '';
    if (cleanToken) {
      headers.Authorization = `Bearer ${cleanToken}`;
      headers['X-Auth-Token'] = cleanToken;
    }
  }

  function isTechnicalOrHtmlText(str) {
    if (typeof str !== 'string') return true;
    const trimmed = str.trim();
    if (!trimmed) return true;
    if (trimmed.startsWith('<') || trimmed.startsWith('{') || trimmed.startsWith('[')) return true;
    if (/^HTTP\s+\d+/i.test(trimmed)) return true;
    if (/^(Failed to fetch|NetworkError|Load failed|TypeError)/i.test(trimmed)) return true;
    return false;
  }

  function extractCleanApiMessage(payloadObj, statusCode, isLoginRequest) {
    const rawCandidate =
      payloadObj && typeof payloadObj === 'object'
        ? payloadObj.message || payloadObj.error || payloadObj.msg
        : '';

    if (
      typeof rawCandidate === 'string' &&
      rawCandidate.trim() &&
      rawCandidate.trim().toUpperCase() !== 'UNAUTHORIZED' &&
      !isTechnicalOrHtmlText(rawCandidate)
    ) {
      return rawCandidate.trim();
    }

    if (statusCode === 0) {
      return 'تعذر الاتصال بالخادم، يرجى التحقق من اتصال الإنترنت والمحاولة مرة أخرى.';
    }
    if (statusCode === 422) {
      return 'كود الشركة غير صحيح أو غير مفعّل، يرجى التحقق من الكود والمحاولة مرة أخرى.';
    }
    if (statusCode === 401) {
      return isLoginRequest
        ? 'بيانات الدخول غير صحيحة، يرجى التأكد من رقم الهاتف وكلمة المرور.'
        : 'انتهت جلسة العمل، يرجى تسجيل الدخول مرة أخرى.';
    }
    if (statusCode >= 500) {
      return 'حدث خطأ مؤقت في الخادم، يرجى المحاولة مرة أخرى.';
    }
    return isLoginRequest
      ? 'تعذر تسجيل الدخول، يرجى التأكد من البيانات والمحاولة مرة أخرى.'
      : 'تعذر إتمام الطلب، يرجى المحاولة مرة أخرى.';
  }

  let response;
  try {
    response = await fetch(url, {
      cache: 'no-store',
      ...rest,
      credentials: 'omit',
      headers,
      body: isFormData
        ? body
        : body !== undefined && typeof body !== 'string'
          ? JSON.stringify(body)
          : body,
    });
  } catch {
    const err = new Error('تعذر الاتصال بالخادم، يرجى التحقق من اتصال الإنترنت والمحاولة مرة أخرى.');
    err.status = 0;
    err.isNetworkError = true;
    throw err;
  }

  const rawText = await response.text();

  // Safely handle InfinityFree anti-bot JS challenge (__test / aes.js) via single sessionStorage reload
  const isInfinityFreeChallenge =
    typeof rawText === 'string' &&
    /<script/i.test(rawText) &&
    (/__test/i.test(rawText) || /aes\.js/i.test(rawText) || /slowAES/i.test(rawText));

  if (isInfinityFreeChallenge) {
    let alreadyReloaded = false;
    try {
      alreadyReloaded = sessionStorage.getItem(INFINITY_CHALLENGE_KEY) === '1';
      if (!alreadyReloaded && typeof window !== 'undefined') {
        sessionStorage.setItem(INFINITY_CHALLENGE_KEY, '1');
        window.location.reload();
        return new Promise(() => {});
      }
    } catch {
      // Ignore sessionStorage restrictions
    }
    const challengeErr = new Error(
      'جاري التحقق من أمان الاتصال بالخادم، يرجى تحديث الصفحة والمحاولة مرة أخرى.'
    );
    challengeErr.status = 503;
    challengeErr.isChallengeError = true;
    throw challengeErr;
  }

  let data = null;
  if (rawText) {
    try {
      data = JSON.parse(rawText);
    } catch {
      data = null;
    }
  }

  if (data !== null) {
    try {
      sessionStorage.removeItem(INFINITY_CHALLENGE_KEY);
    } catch {
      // Ignore
    }
  }

  if (response.status === 401) {
    if (!skipAuth) {
      clearAuthSession();
      if (typeof unauthorizedHandler === 'function') {
        unauthorizedHandler();
      }
    }
    const message = extractCleanApiMessage(data, 401, skipAuth);
    const err = new Error(message);
    err.status = 401;
    err.code = 401;
    err.data = data;
    throw err;
  }

  const responseCode =
    data && typeof data === 'object' && data.code !== undefined
      ? Number(data.code)
      : response.status;

  if (!response.ok || (data && data.success === false)) {
    const effectiveStatus =
      response.status === 422 || responseCode === 422 ? 422 : response.status;
    const message = extractCleanApiMessage(data, effectiveStatus, skipAuth);
    const err = new Error(message);
    err.status = effectiveStatus;
    err.code = Number.isNaN(responseCode) ? effectiveStatus : responseCode;
    err.data = data;
    throw err;
  }

  if (data && typeof data === 'object') {
    Object.defineProperty(data, '__httpStatus', {
      value: response.status,
      enumerable: false,
      configurable: true,
    });
    Object.defineProperty(data, '__rawText', {
      value: rawText,
      enumerable: false,
      configurable: true,
    });
    Object.defineProperty(data, '__url', {
      value: url,
      enumerable: false,
      configurable: true,
    });
  }

  return data;
}

/**
 * Fetch White-Label tenant branding (company name, logo_url, currency, apk_url) without token.
 */
export async function fetchTenantBranding(slug) {
  const clean = sanitizeTenantSlug(slug);
  if (!clean) return null;

  const raw = await apiRequest('/tenant/branding.php', {
    method: 'GET',
    skipAuth: true,
    tenantSlug: clean,
    query: { c: clean },
  });

  if (!raw || typeof raw !== 'object') {
    return null;
  }

  const normalized = normalizeTenantBranding(raw, clean);
  if (
    !normalized.slug &&
    !normalized.name &&
    !normalized.logoUrl &&
    !normalized.courierIconUrl &&
    normalized.branchMode === undefined &&
    normalized.liveMapEnabled === undefined &&
    normalized.branchTransferEnabled === undefined &&
    normalized.isSingleBranch === undefined &&
    normalized.dispatchEnabled === undefined
  ) {
    return null;
  }
  return saveTenantBranding(clean, normalized);
}

export const webstackApi = {
  login: (identifier, password, tenantSlug) => {
    const resolvedSlug = sanitizeTenantSlug(tenantSlug || getTenantSlug());
    return apiRequest('/auth/login.php', {
      method: 'POST',
      skipAuth: true,
      tenantSlug: resolvedSlug,
      body: {
        tenant_slug: resolvedSlug,
        phone: identifier,
        mobile: identifier,
        username: identifier,
        email: identifier,
        identifier,
        password,
        app_type: 'courier',
        device_name:
          typeof navigator !== 'undefined' && navigator.userAgent
            ? navigator.userAgent.slice(0, 80)
            : 'WebStack Courier',
      },
    });
  },

  logout: () =>
    apiRequest('/auth/logout.php', {
      method: 'POST',
      body: { app_type: 'courier' },
    }),

  getTenantBranding: (slug) => fetchTenantBranding(slug),

  getTasks: (params) =>
    apiRequest('/courier/tasks.php', {
      method: 'GET',
      query: params,
    }),

  getShipmentDetails: (shipmentId, trackingNumber) =>
    apiRequest('/courier/shipment_details.php', {
      method: 'GET',
      query: {
        id: shipmentId,
        shipment_id: shipmentId,
        tracking_number: trackingNumber,
      },
    }),

  updateShipmentStatus: (payload) =>
    apiRequest('/courier/update_status.php', {
      method: 'POST',
      body: payload,
    }),

  confirmPickup: (payload) =>
    apiRequest('/courier/update_status.php', {
      method: 'POST',
      body: {
        action: 'confirm_pickup',
        status: 'picked_up',
        status_id: 5,
        received_via: payload?.received_via || 'manual',
        ...payload,
      },
    }),

  finalizePickup: (payload) =>
    apiRequest('/courier/pickup_receive.php', {
      method: 'POST',
      body: {
        action: 'finalize_pickup',
        cancel_unreceived: Boolean(payload?.cancel_unreceived),
        received_via: payload?.received_via || 'manual',
        ...payload,
      },
    }),

  deliverMerchantReturnBatch: (payload) =>
    apiRequest('/courier/return_batch_deliver.php', {
      method: 'POST',
      body: {
        action: 'deliver_return_batch',
        ...payload,
      },
    }),

  confirmTransfer: (payload) =>
    apiRequest('/courier/confirm_transfer.php', {
      method: 'POST',
      body: payload,
    }),

  getCustody: () =>
    apiRequest('/courier/custody.php', {
      method: 'GET',
    }),

  sendLocation: (coords) =>
    apiRequest('/courier/location.php', {
      method: 'POST',
      body: coords,
    }),

  getDispatchOffers: () =>
    apiRequest('/courier/dispatch_offers.php', {
      method: 'GET',
    }),

  respondDispatchOffer: (payload) =>
    apiRequest('/courier/dispatch_respond.php', {
      method: 'POST',
      body: payload,
    }),

  getActiveRoute: () =>
    apiRequest('/courier/active_route.php', {
      method: 'GET',
    }),

  // single_map Live Delivery Endpoints (strictly used in single_map only)
  getShifts: (params) =>
    apiRequest('/courier/shifts.php', {
      method: 'GET',
      query: params,
    }),

  postShift: (payload) =>
    apiRequest('/courier/shifts.php', {
      method: 'POST',
      body: payload,
    }),

  getWallet: (params) =>
    apiRequest('/courier/wallet.php', {
      method: 'GET',
      query: { limit: 30, ...(params || {}) },
    }),

  sosHandoff: (payload) =>
    apiRequest('/courier/sos_handoff.php', {
      method: 'POST',
      body: payload,
    }),

  recordDeliveryOutcome: (payload) =>
    apiRequest('/courier/delivery_outcome.php', {
      method: 'POST',
      body: payload,
    }),

  getPendingReturns: () =>
    apiRequest('/courier/pending_returns.php', {
      method: 'GET',
    }),

  requestMerchantReturnDelivery: (shipmentId) => {
    const rawId =
      typeof shipmentId === 'object' && shipmentId !== null
        ? shipmentId.shipment_id ?? shipmentId.shipmentId ?? shipmentId.id
        : shipmentId;
    const id = Number(rawId);
    if (!Number.isInteger(id) || id <= 0) {
      const err = new Error('تعذر تحديد رقم الشحنة الصحيح.');
      err.status = 400;
      return Promise.reject(err);
    }
    return apiRequest('/courier/request_return_handoff.php', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: { shipment_id: id },
    });
  },
};
