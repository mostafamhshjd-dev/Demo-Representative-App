import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { App as CapacitorApp } from '@capacitor/app';
import {
  APP_VERSION_CODE,
  BOOT_TENANT_STATE,
  clearAuthSession,
  COURIER_POLL_SECONDS,
  fetchTenantBranding,
  getAuthToken,
  getStoredCourier,
  getStoredTenantBranding,
  getTenantManifestUrl,
  initTenantFromUrl,
  resolveApiAssetUrl,
  resolveTenantCapabilities,
  sanitizeTenantSlug,
  saveAuthSession,
  saveTenantBranding,
  saveTenantSlug,
  setUnauthorizedHandler,
  STORAGE_KEYS,
  webstackApi,
} from './config/api.js';
import {
  ActiveRouteStop,
  ActiveRouteSummary,
  ActiveTab,
  BranchTarget,
  CourierProfile,
  CustodyParcel,
  CustodySummary,
  DeliveryOutcome,
  DispatchOffer,
  GeoPoint,
  Language,
  MerchantReturnBatch,
  MerchantReturnGroup,
  MerchantReturnGroupItem,
  RescueTransferLogItem,
  ShipmentTask,
  ShiftsStateSummary,
  ShiftTemplate,
  SosReason,
  TenantBranding,
  ThemeMode,
  TransferHandoff,
  WalletSummary,
} from './types/courier';
import {
  DEFAULT_CAIRO_COORDS,
} from './data/previewData';
import {
  extractAuthPayload,
  formatAreaWithNeighborhood,
  normalizeCustodyResponse,
  normalizeShipment,
  normalizeTasksResponse,
} from './utils/apiAdapters';
import {
  isValidCoordPair,
  normalizeActiveRouteResponse,
  normalizeDispatchOffersResponse,
} from './utils/dispatchAdapters';
import {
  isEndpointUnavailableError,
  normalizeShiftsResponse,
  normalizeWalletResponse,
} from './utils/deliveryAdapters';
import {
  applyPendingKeysToGroups,
  buildMerchantReturnGroups,
  getMerchantReturnGroupPendingKeys,
  getMerchantReturnItemPendingKeys,
  normalizePendingReturnsResponse,
  resolvePositiveShipmentId,
} from './utils/merchantReturns';
import { t } from './i18n/translations';
import { AppHeader } from './components/AppHeader';
import { BottomNav } from './components/BottomNav';
import { DispatchOfferModal } from './components/DispatchOfferModal';
import { UpdatePromptModal } from './components/UpdatePromptModal';
import {
  EmergencyOtpModal,
  SosHandoffSubmitPayload,
} from './components/EmergencyOtpModal';
import { ToastBanner, ToastMessage } from './components/ToastBanner';
import {
  OutcomeBottomSheet,
  OutcomeSubmissionPayload,
} from './components/OutcomeBottomSheet';
import { LoginScreen } from './screens/LoginScreen';
import { TasksScreen } from './screens/TasksScreen';
import { DeliveryOrdersScreen } from './screens/DeliveryOrdersScreen';
import {
  CustomShiftBookingPayload,
  ShiftsScreen,
} from './screens/ShiftsScreen';
import { WalletScreen } from './screens/WalletScreen';
import { ShipmentDetailsScreen } from './screens/ShipmentDetailsScreen';
import {
  PickupBatchScreen,
  PickupConfirmActionPayload,
} from './screens/PickupBatchScreen';
import { CustodyScreen } from './screens/CustodyScreen';
import { SmartMapScreen } from './screens/SmartMapScreen';
import { ProfileScreen } from './screens/ProfileScreen';
import {
  captureAndPushCurrentLocation,
  captureFreshGps,
  getCachedLastGps,
  pushImmediateLocation,
  startSilentLocationService,
} from './services/backgroundLocation';
import {
  announceNewOrder,
  stopVoiceAlerts,
  unlockAudioAlerts,
} from './services/voiceAlerts';

// Lazy-load MapLibre GL map so single/multi tenants never download it
const DeliveryMapScreen = React.lazy(() => import('./screens/DeliveryMapScreen'));

const DISPATCH_POLL_INTERVAL_MS = 7000;

const EMPTY_COURIER: CourierProfile = {
  id: '',
  name: '',
  code: '',
  phone: '',
  zone: '',
  branch: '',
  zoneTag: '',
  vehicle: '',
  shiftLabel: '',
  deliveryRate: 0,
  deliveryRateDelta: '',
  completedToday: 0,
  totalToday: 0,
  rating: 0,
  ratingCount: 0,
  weeklyCompleted: 0,
  weeklyTarget: 0,
  weeklyBonus: 0,
  dispatcherPhone: '',
};

function sanitizeStoredCourier(raw: unknown): CourierProfile {
  if (!raw || typeof raw !== 'object') return EMPTY_COURIER;
  const c = raw as Partial<CourierProfile>;
  const isMockVehicle = c.vehicle === 'دراجة نارية (سكوتر #ق س ر 492)';
  const isMockStats =
    c.deliveryRate === 94 &&
    c.deliveryRateDelta === '+2.4%' &&
    c.rating === 4.9 &&
    c.ratingCount === 142;
  const isMockWeekly =
    c.weeklyCompleted === 86 && c.weeklyTarget === 90 && c.weeklyBonus === 750;
  const isMockPhone = c.dispatcherPhone === '+201000000999';
  return {
    ...EMPTY_COURIER,
    ...c,
    vehicle: isMockVehicle ? '' : c.vehicle || '',
    deliveryRate: isMockStats ? 0 : typeof c.deliveryRate === 'number' ? c.deliveryRate : 0,
    deliveryRateDelta: isMockStats || c.deliveryRateDelta === '+2.4%' ? '' : c.deliveryRateDelta || '',
    rating: isMockStats ? 0 : typeof c.rating === 'number' ? c.rating : 0,
    ratingCount: isMockStats ? 0 : typeof c.ratingCount === 'number' ? c.ratingCount : 0,
    weeklyCompleted: isMockWeekly ? 0 : typeof c.weeklyCompleted === 'number' ? c.weeklyCompleted : 0,
    weeklyTarget: isMockWeekly ? 0 : typeof c.weeklyTarget === 'number' ? c.weeklyTarget : 0,
    weeklyBonus: isMockWeekly ? 0 : typeof c.weeklyBonus === 'number' ? c.weeklyBonus : 0,
    dispatcherPhone: isMockPhone ? '' : c.dispatcherPhone || '',
    zoneTag: c.zoneTag === 'النطاق A' ? '' : c.zoneTag || '',
  };
}

const EMPTY_SHIFTS_STATE: ShiftsStateSummary = {
  templates: [],
  bookedShifts: [],
  currentShift: null,
  todayOrdersCount: 0,
  todayDeliveredCount: 0,
};

const EMPTY_WALLET_STATE: WalletSummary = {
  netBalance: 0,
  settlementCycle: 'daily',
  financialRoutingMode: 'normal',
  totalCredit: 0,
  totalDebit: 0,
  totalCodCollected: 0,
  totalCommissionEarned: 0,
  totalSalaryBonus: 0,
  totalOutOfPocket: 0,
  totalAdvancesDeductions: 0,
  totalShortage: 0,
  transactions: [],
};

const EMPTY_ACTIVE_ROUTE: ActiveRouteSummary = {
  totalStops: 0,
  completedStops: 0,
  remainingStops: 0,
  totalDistanceKm: null,
  totalCod: 0,
  stops: [],
};

function playFeedbackChime() {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(660, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(880, ctx.currentTime + 0.12);
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.2);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.22);
  } catch {
    // Ignore audio context autoplay restrictions
  }
}

function playDispatchOfferAlert() {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const notes = [
      { freq: 784, start: 0, dur: 0.14 },
      { freq: 1046.5, start: 0.16, dur: 0.16 },
      { freq: 1318.5, start: 0.34, dur: 0.24 },
    ];
    notes.forEach(({ freq, start, dur }) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, ctx.currentTime + start);
      gain.gain.setValueAtTime(0.001, ctx.currentTime + start);
      gain.gain.linearRampToValueAtTime(0.14, ctx.currentTime + start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + start + dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(ctx.currentTime + start);
      osc.stop(ctx.currentTime + start + dur + 0.02);
    });
  } catch {
    // Ignore audio context autoplay restrictions
  }
}

export default function App() {
  const [lang, setLang] = useState<Language>(() => {
    try {
      return localStorage.getItem(STORAGE_KEYS.LANG) === 'en' ? 'en' : 'ar';
    } catch {
      return 'ar';
    }
  });

  const [theme, setTheme] = useState<ThemeMode>(() => {
    try {
      return localStorage.getItem(STORAGE_KEYS.THEME) === 'light' ? 'light' : 'dark';
    } catch {
      return 'dark';
    }
  });

  const [tenantSlug, setTenantSlug] = useState<string>(() => BOOT_TENANT_STATE.tenantSlug);
  const [tenantBranding, setTenantBranding] = useState<TenantBranding | null>(() =>
    BOOT_TENANT_STATE.tenantSlug
      ? getStoredTenantBranding(BOOT_TENANT_STATE.tenantSlug)
      : null
  );
  const [brandingLoading, setBrandingLoading] = useState<boolean>(() =>
    Boolean(BOOT_TENANT_STATE.tenantSlug)
  );

  const [isAuthenticated, setIsAuthenticated] = useState<boolean>(() => Boolean(getAuthToken()));
  const [courier, setCourier] = useState<CourierProfile>(() =>
    sanitizeStoredCourier(getStoredCourier())
  );

  const [activeTab, setActiveTab] = useState<ActiveTab>('tasks');
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine !== false : true
  );
  const [soundEnabled, setSoundEnabled] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.SOUND_ENABLED);
      return saved === null ? true : saved === 'true';
    } catch {
      return true;
    }
  });

  const [tasks, setTasks] = useState<ShipmentTask[]>([]);
  const [merchantReturnBatches, setMerchantReturnBatches] = useState<MerchantReturnBatch[]>([]);
  const [transferHandoffs, setTransferHandoffs] = useState<TransferHandoff[]>([]);
  const [branchTarget, setBranchTarget] = useState<BranchTarget | null>(null);
  const [shouldReturnToBranch, setShouldReturnToBranch] = useState(false);
  const [nearBranchSuggestion, setNearBranchSuggestion] = useState(false);
  const [apiCurrencySymbol, setApiCurrencySymbol] = useState<string>('');
  const [confirmingHandoffId, setConfirmingHandoffId] = useState<string | null>(null);
  const [custody, setCustody] = useState<CustodySummary>({
    totalCodCash: 0,
    merchantPayoutCustodyTotal: 0,
    merchantPayoutBatches: [],
    shiftLabelAr: 'الوردية الحالية',
    shiftLabelEn: 'Current Shift',
    successfulOrders: 0,
    electronicPaidAmount: 0,
    shippingFeesAmount: 0,
    deadlineTimeAr: '07:00 م',
    deadlineTimeEn: '07:00 PM',
    masterBarcode: 'MASTER-EOD',
    shiftNumber: '--',
    lastUpdatedAr: 'جاري التحديث...',
    lastUpdatedEn: 'Syncing...',
    pendingParcels: [],
  });
  const [tasksLoading, setTasksLoading] = useState(false);
  const [custodyLoading, setCustodyLoading] = useState(false);

  const [dispatchOffers, setDispatchOffers] = useState<DispatchOffer[]>([]);
  const [dispatchRespondingAction, setDispatchRespondingAction] = useState<
    'accept' | 'reject' | null
  >(null);
  const [activeRoute, setActiveRoute] = useState<ActiveRouteSummary>(EMPTY_ACTIVE_ROUTE);
  const [activeRouteLoading, setActiveRouteLoading] = useState(false);
  const [confirmingRoutePickupId, setConfirmingRoutePickupId] = useState<string | null>(null);
  const [deliveringStopId, setDeliveringStopId] = useState<string | null>(null);
  const [pickedUpStopIds, setPickedUpStopIds] = useState<Set<string>>(() => new Set());
  const [pendingMerchantReturnKeys, setPendingMerchantReturnKeys] = useState<Set<string>>(
    () => new Set()
  );
  const [serverPendingReturnGroups, setServerPendingReturnGroups] = useState<MerchantReturnGroup[]>(
    []
  );
  const [pendingReturnsLoaded, setPendingReturnsLoaded] = useState(false);
  const [requestingMerchantReturnKey, setRequestingMerchantReturnKey] = useState<string | null>(
    null
  );

  const [shiftsState, setShiftsState] = useState<ShiftsStateSummary>(EMPTY_SHIFTS_STATE);
  const [shiftsLoading, setShiftsLoading] = useState(false);
  const [shiftActing, setShiftActing] = useState(false);
  const [shiftBookingKey, setShiftBookingKey] = useState<string | null>(null);

  const [walletState, setWalletState] = useState<WalletSummary>(EMPTY_WALLET_STATE);
  const [walletLoading, setWalletLoading] = useState(false);

  const [emergencyOpen, setEmergencyOpen] = useState(false);
  const [rescueLogs, setRescueLogs] = useState<RescueTransferLogItem[]>([]);
  const [sosSubmitting, setSosSubmitting] = useState(false);
  const [otpSubmitting, setOtpSubmitting] = useState(false);

  const [selectedShipment, setSelectedShipment] = useState<ShipmentTask | null>(null);
  const [detailsLoading, setDetailsLoading] = useState(false);
  const [outcomeTarget, setOutcomeTarget] = useState<ShipmentTask | null>(null);
  const [outcomeInitialMode, setOutcomeInitialMode] = useState<DeliveryOutcome>('delivered');
  const [outcomeSubmitting, setOutcomeSubmitting] = useState(false);
  const [confirmingPickupId, setConfirmingPickupId] = useState<string | null>(null);
  const [deliveringMerchantBatchId, setDeliveringMerchantBatchId] = useState<string | null>(null);
  const [focusedMapTaskId, setFocusedMapTaskId] = useState<string | null>(null);
  const [receivedTransfersCustody, setReceivedTransfersCustody] = useState<CustodyParcel[]>([]);

  const [courierLocation, setCourierLocation] = useState<GeoPoint>(
    () => getCachedLastGps() || DEFAULT_CAIRO_COORDS
  );
  const [installedVersionCode, setInstalledVersionCode] = useState<number | null>(null);
  const [dismissedUpdateCode, setDismissedUpdateCode] = useState<number>(0);
  const lastVersionCheckAtRef = useRef<number>(0);
  const [toast, setToast] = useState<ToastMessage | null>(null);

  const toastTimerRef = useRef<number | null>(null);
  const knownTaskIdsRef = useRef<Set<string>>(new Set());
  const tasksBaselineReadyRef = useRef<boolean>(false);
  const tasksInFlightRef = useRef<boolean>(false);
  const custodyInFlightRef = useRef<boolean>(false);
  const dispatchOffersInFlightRef = useRef<boolean>(false);
  const dispatchRespondInFlightRef = useRef<boolean>(false);
  const routePickupInFlightRef = useRef<boolean>(false);
  const activeRouteInFlightRef = useRef<boolean>(false);
  const pendingReturnsInFlightRef = useRef<boolean>(false);
  const isSingleMapRef = useRef<boolean>(false);
  const dismissedOfferIdsRef = useRef<Set<string>>(new Set());
  const alertedOfferIdsRef = useRef<Set<string>>(new Set());
  const currentlyShownOfferIdRef = useRef<string | null>(null);
  const hasDefaultedToRouteRef = useRef<boolean>(false);
  const pendingTasksRefreshRef = useRef<boolean>(false);
  const pendingCustodyRefreshRef = useRef<boolean>(false);
  const confirmedReceivedTransferIdsRef = useRef<Set<string>>(new Set());
  const seenServerTransferTrackingsRef = useRef<Set<string>>(new Set());
  const lastSyncAtRef = useRef<number>(0);
  const lastManualRefreshAtRef = useRef<number>(0);
  const cooldownTimerRef = useRef<number | null>(null);
  const [refreshCooldown, setRefreshCooldown] = useState<boolean>(false);
  const soundEnabledRef = useRef<boolean>(soundEnabled);
  soundEnabledRef.current = soundEnabled;
  const tenantBrandingRef = useRef<TenantBranding | null>(tenantBranding);
  tenantBrandingRef.current = tenantBranding;
  const courierRef = useRef<CourierProfile>(courier);
  courierRef.current = courier;
  const courierLocationRef = useRef<GeoPoint>(courierLocation);
  courierLocationRef.current = courierLocation;
  const lastMapOpenGpsPushAtRef = useRef<number>(0);
  const dispatchActiveRef = useRef<boolean>(false);

  const pushLocationImmediatelyNow = useCallback((reason: string) => {
    void captureAndPushCurrentLocation(courierLocationRef.current, {
      reason,
      courierUserId: courierRef.current.id,
    }).then((pt) => {
      if (pt) setCourierLocation(pt);
    });
  }, []);

  const notify = useCallback(
    (text: string, variant: 'success' | 'info' | 'error' = 'success') => {
      if (toastTimerRef.current) {
        window.clearTimeout(toastTimerRef.current);
      }
      setToast({ id: Date.now(), text, variant });
      toastTimerRef.current = window.setTimeout(() => {
        setToast(null);
      }, 3400);
    },
    []
  );

  // Sync HTML dir/lang & dark class
  useEffect(() => {
    const html = document.documentElement;
    html.lang = lang;
    html.dir = lang === 'ar' ? 'rtl' : 'ltr';
    try {
      localStorage.setItem(STORAGE_KEYS.LANG, lang);
    } catch {
      // ignore
    }
  }, [lang]);

  useEffect(() => {
    const html = document.documentElement;
    html.classList.toggle('dark', theme === 'dark');
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute('content', theme === 'dark' ? '#0F172A' : '#F8FAFC');
    }
    try {
      localStorage.setItem(STORAGE_KEYS.THEME, theme);
    } catch {
      // ignore
    }
  }, [theme]);

  const resetInMemoryTenantSession = useCallback(() => {
    tasksBaselineReadyRef.current = false;
    knownTaskIdsRef.current = new Set();
    confirmedReceivedTransferIdsRef.current.clear();
    seenServerTransferTrackingsRef.current.clear();
    setTasks([]);
    setMerchantReturnBatches([]);
    setTransferHandoffs([]);
    setBranchTarget(null);
    setShouldReturnToBranch(false);
    setNearBranchSuggestion(false);
    setApiCurrencySymbol('');
    setReceivedTransfersCustody([]);
    setSelectedShipment(null);
    setOutcomeTarget(null);
    setFocusedMapTaskId(null);
    setDispatchOffers([]);
    setDispatchRespondingAction(null);
    setActiveRoute(EMPTY_ACTIVE_ROUTE);
    setConfirmingRoutePickupId(null);
    setDeliveringStopId(null);
    setPickedUpStopIds(new Set());
    setShiftsState(EMPTY_SHIFTS_STATE);
    setWalletState(EMPTY_WALLET_STATE);
    setEmergencyOpen(false);
    setRescueLogs([]);
    dismissedOfferIdsRef.current.clear();
    alertedOfferIdsRef.current.clear();
    currentlyShownOfferIdRef.current = null;
    hasDefaultedToRouteRef.current = false;
    dispatchRespondInFlightRef.current = false;
    routePickupInFlightRef.current = false;
    setCourier(EMPTY_COURIER);
    setCustody({
      totalCodCash: 0,
      merchantPayoutCustodyTotal: 0,
      merchantPayoutBatches: [],
      shiftLabelAr: 'الوردية الحالية',
      shiftLabelEn: 'Current Shift',
      successfulOrders: 0,
      electronicPaidAmount: 0,
      shippingFeesAmount: 0,
      deadlineTimeAr: '07:00 م',
      deadlineTimeEn: '07:00 PM',
      masterBarcode: 'MASTER-EOD',
      shiftNumber: '--',
      lastUpdatedAr: 'جاري التحديث...',
      lastUpdatedEn: 'Syncing...',
      pendingParcels: [],
    });
  }, []);

  const lookupTenantBranding = useCallback(async (rawSlug: string) => {
    const clean = sanitizeTenantSlug(rawSlug);
    if (!clean) {
      setTenantBranding(null);
      setBrandingLoading(false);
      return;
    }

    const cached = getStoredTenantBranding(clean);
    if (cached) {
      setTenantBranding(cached);
    }
    setBrandingLoading(true);

    try {
      const fresh = await fetchTenantBranding(clean);
      if (fresh) {
        setTenantBranding(fresh);
        if (fresh.currencySymbol) {
          setApiCurrencySymbol((prev) => prev || fresh.currencySymbol || '');
        }
      }
    } catch {
      // Keep cached branding if available; never substitute WebStack for a specific ?c=CODE tenant
    } finally {
      setBrandingLoading(false);
    }
  }, []);

  // Watch URL changes (popstate) for ?c=NEW_CODE tenant switching
  useEffect(() => {
    const handlePopState = () => {
      const state = initTenantFromUrl();
      setTenantSlug(state.tenantSlug);
      if (state.switched) {
        resetInMemoryTenantSession();
        setIsAuthenticated(false);
      }
      if (state.tenantSlug) {
        setTenantBranding(getStoredTenantBranding(state.tenantSlug));
        void lookupTenantBranding(state.tenantSlug);
      } else {
        setTenantBranding(null);
      }
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [lookupTenantBranding, resetInMemoryTenantSession]);

  // Fetch tenant branding on boot when tenantSlug is present
  useEffect(() => {
    if (!tenantSlug) {
      setTenantBranding(null);
      return;
    }
    void lookupTenantBranding(tenantSlug);
  }, [tenantSlug, lookupTenantBranding]);

  // Unlock Web Audio API on first user gesture so pocket/order alerts play reliably
  useEffect(() => {
    const handleFirstGesture = () => {
      unlockAudioAlerts();
    };
    window.addEventListener('pointerdown', handleFirstGesture, { once: true, passive: true });
    window.addEventListener('touchstart', handleFirstGesture, { once: true, passive: true });
    return () => {
      window.removeEventListener('pointerdown', handleFirstGesture);
      window.removeEventListener('touchstart', handleFirstGesture);
    };
  }, []);

  // Read actual installed Android APK versionCode via Capacitor App.getInfo().build
  useEffect(() => {
    const isAndroidNative = (() => {
      try {
        return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
      } catch {
        return false;
      }
    })();
    if (!isAndroidNative) return;

    let cancelled = false;
    void CapacitorApp.getInfo()
      .then((info) => {
        if (cancelled) return;
        const nativeBuild = Number(info?.build);
        if (Number.isInteger(nativeBuild) && nativeBuild > 0) {
          setInstalledVersionCode(nativeBuild);
        } else {
          setInstalledVersionCode(APP_VERSION_CODE > 0 ? APP_VERSION_CODE : 0);
        }
      })
      .catch(() => {
        if (cancelled) return;
        setInstalledVersionCode(APP_VERSION_CODE > 0 ? APP_VERSION_CODE : 0);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  // Re-check branding/app_versions & re-show modal when returning from background (Android Native only)
  useEffect(() => {
    const isAndroidNative = (() => {
      try {
        return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
      } catch {
        return false;
      }
    })();
    if (!isAndroidNative) return;

    const handleResume = () => {
      // Never persist dismissal across foreground resumes — always show if server is newer
      setDismissedUpdateCode(0);
      if (!tenantSlug) return;
      const now = Date.now();
      if (now - lastVersionCheckAtRef.current < 5000) return;
      lastVersionCheckAtRef.current = now;
      void lookupTenantBranding(tenantSlug);
    };

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        handleResume();
      }
    };

    document.addEventListener('visibilitychange', handleVisibility);
    let appStateHandle: { remove: () => Promise<void> } | null = null;
    void CapacitorApp.addListener('appStateChange', ({ isActive }) => {
      if (isActive) {
        handleResume();
      }
    })
      .then((handle) => {
        appStateHandle = handle;
      })
      .catch(() => {});

    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      if (appStateHandle) {
        void appStateHandle.remove().catch(() => {});
      }
    };
  }, [tenantSlug, lookupTenantBranding]);

  // Compute Play Store-style in-app update prompt (Android Native only)
  const availableUpdate = useMemo(() => {
    const isAndroidNative = (() => {
      try {
        return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
      } catch {
        return false;
      }
    })();
    if (!isAndroidNative) return null;
    if (installedVersionCode === null) return null;
    const update = tenantBranding?.courierUpdate;
    if (!update || !update.apkUrl) return null;
    const serverVersionCode = Number(update.versionCode);
    if (!Number.isFinite(serverVersionCode) || serverVersionCode <= 0) return null;
    if (serverVersionCode <= installedVersionCode) return null;
    if (!update.forceUpdate && dismissedUpdateCode === serverVersionCode) return null;
    return update;
  }, [tenantBranding?.courierUpdate, installedVersionCode, dismissedUpdateCode]);

  // Dynamically sync document.title, favicon, apple-touch-icon & manifest URL for White-Label PWA
  useEffect(() => {
    let cancelled = false;

    const applyHeadIcons = (href: string, clearWhenEmpty: boolean) => {
      if (typeof document === 'undefined') return;
      const iconLinks = document.querySelectorAll('link[rel="icon"]');
      const appleLinks = document.querySelectorAll('link[rel="apple-touch-icon"]');
      if (href) {
        iconLinks.forEach((el) => el.setAttribute('href', href));
        appleLinks.forEach((el) => el.setAttribute('href', href));
      } else if (clearWhenEmpty) {
        iconLinks.forEach((el) => el.removeAttribute('href'));
        appleLinks.forEach((el) => el.removeAttribute('href'));
      }
    };

    const applyHeadTitle = (title: string) => {
      if (typeof document === 'undefined' || !title) return;
      document.title = title;
      const ogTitle = document.querySelector('meta[property="og:title"]');
      if (ogTitle) ogTitle.setAttribute('content', title);
      const appleTitle = document.querySelector('meta[name="apple-mobile-web-app-title"]');
      if (appleTitle) appleTitle.setAttribute('content', title);
    };

    const pickManifestCourierIcon = (manifest: Record<string, unknown>): string => {
      const icons = manifest.icons;
      if (!Array.isArray(icons)) return '';
      const resolveSrc = (item: unknown): string => {
        if (!item || typeof item !== 'object') return '';
        const src = String((item as Record<string, unknown>).src ?? '').trim();
        return src ? resolveApiAssetUrl(src) : '';
      };
      const courier512 = icons.find((it) => {
        if (!it || typeof it !== 'object') return false;
        const src = String((it as Record<string, unknown>).src ?? '').toLowerCase();
        return src.includes('courier-icon-512') || src.includes('courier_icon_512');
      });
      if (courier512) return resolveSrc(courier512);
      const icon512 = icons.find((it) => {
        if (!it || typeof it !== 'object') return false;
        const sizes = String((it as Record<string, unknown>).sizes ?? '').toLowerCase();
        return sizes.includes('512');
      });
      if (icon512) return resolveSrc(icon512);
      const icon192 = icons.find((it) => {
        if (!it || typeof it !== 'object') return false;
        const sizes = String((it as Record<string, unknown>).sizes ?? '').toLowerCase();
        return sizes.includes('192') || sizes.includes('180');
      });
      if (icon192) return resolveSrc(icon192);
      return resolveSrc(icons[0]);
    };

    try {
      const cleanSlug = sanitizeTenantSlug(tenantSlug);
      const hasTenant = Boolean(cleanSlug);
      const resolvedBrandName =
        (lang === 'ar' ? tenantBranding?.nameAr : tenantBranding?.nameEn) ||
        tenantBranding?.name ||
        '';
      const brandName =
        resolvedBrandName ||
        (hasTenant ? (lang === 'ar' ? 'جاري التحميل...' : 'Loading...') : 'WebStack Courier');
      const courierIconHref =
        tenantBranding?.courierIconUrl ||
        tenantBranding?.logoUrl ||
        (hasTenant ? '' : './webstack-logo.png');

      if (typeof document !== 'undefined') {
        applyHeadTitle(brandName);
        applyHeadIcons(courierIconHref, hasTenant);

        let manifestLink = document.querySelector('link[rel="manifest"]');
        if (!manifestLink && document.head) {
          manifestLink = document.createElement('link');
          manifestLink.setAttribute('rel', 'manifest');
          document.head.appendChild(manifestLink);
        }

        if (!cleanSlug) {
          manifestLink?.setAttribute('href', './manifest.json');
          return;
        }

        const targetManifestUrl = getTenantManifestUrl(cleanSlug);
        manifestLink?.setAttribute('href', targetManifestUrl);

        // Read manifest JSON to pick courier-icon-512.png (if branding.php did not provide a dedicated icon)
        // and fallback company name, without reverting manifest href back to generic ./manifest.json
        const hasDedicatedCourierIcon = Boolean(
          tenantBranding?.courierIconUrl &&
            /courier[-_]?icon|512/i.test(tenantBranding.courierIconUrl)
        );
        if (!hasDedicatedCourierIcon || !resolvedBrandName) {
          const enrichFromManifest = async () => {
            try {
              if (typeof fetch !== 'function') return;
              const res = await fetch(targetManifestUrl, {
                credentials: 'omit',
                cache: 'no-store',
                headers: {
                  Accept: 'application/manifest+json, application/json',
                },
              });
              if (cancelled || !res.ok) return;

              const contentType = (res.headers.get('content-type') || '').toLowerCase();
              const rawText = await res.text();
              const trimmed = rawText.trim();
              if (!contentType.includes('json') || !trimmed || trimmed.startsWith('<')) return;

              const parsed = JSON.parse(trimmed) as Record<string, unknown>;
              if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || cancelled) {
                return;
              }

              if (!resolvedBrandName) {
                const manifestName = String(parsed.name || parsed.short_name || '').trim();
                if (manifestName) applyHeadTitle(manifestName);
              }

              const manifestIcon = pickManifestCourierIcon(parsed);
              if (manifestIcon && !hasDedicatedCourierIcon) {
                applyHeadIcons(manifestIcon, false);
              }
            } catch {
              // Keep dynamic tenant manifest URL active even if background metadata read fails (e.g. CORS)
            }
          };

          void enrichFromManifest();
        }
      }
    } catch {
      // Never let manifest/title synchronization crash React
    }

    return () => {
      cancelled = true;
    };
  }, [tenantSlug, tenantBranding, lang]);

  // Register global 401 handler -> clears token and returns to Login
  useEffect(() => {
    setUnauthorizedHandler(() => {
      setIsAuthenticated(false);
      setSelectedShipment(null);
      setOutcomeTarget(null);
      notify(t(lang, 'sessionExpired'), 'error');
    });
    return () => setUnauthorizedHandler(null);
  }, [lang, notify]);

  // Track network connectivity for normal online/offline badge & push GPS immediately when back online
  useEffect(() => {
    const onOnline = () => {
      setIsOnline(true);
      if (courierRef.current.id) {
        pushLocationImmediatelyNow('online');
      }
    };
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [pushLocationImmediatelyNow]);

  // Fetch tasks from GET /courier/tasks.php (supports silent Smart Auto-Sync)
  const loadTasks = useCallback(
    async (options?: { silent?: boolean; queueIfBusy?: boolean }) => {
      const silent = Boolean(options?.silent);
      if (tasksInFlightRef.current) {
        if (options?.queueIfBusy) {
          pendingTasksRefreshRef.current = true;
        }
        return;
      }
      tasksInFlightRef.current = true;
      if (!silent) setTasksLoading(true);
      try {
        const raw = await webstackApi.getTasks();
        const parsed = normalizeTasksResponse(raw);
        const visibleHandoffs = parsed.transferHandoffs.filter(
          (h) => !confirmedReceivedTransferIdsRef.current.has(h.id)
        );
        const rawHandoffIds = new Set(parsed.transferHandoffs.map((h) => h.id));
        confirmedReceivedTransferIdsRef.current.forEach((id) => {
          if (!rawHandoffIds.has(id)) {
            confirmedReceivedTransferIdsRef.current.delete(id);
          }
        });

        const definedParsedFlags = {
          ...(parsed.branchMode !== undefined ? { branchMode: parsed.branchMode } : {}),
          ...(parsed.isSingleBranch !== undefined ? { isSingleBranch: parsed.isSingleBranch } : {}),
          ...(parsed.liveMapEnabled !== undefined ? { liveMapEnabled: parsed.liveMapEnabled } : {}),
          ...(parsed.branchTransferEnabled !== undefined
            ? { branchTransferEnabled: parsed.branchTransferEnabled }
            : {}),
        };
        const effectiveBranchTransferEnabled = resolveTenantCapabilities(
          { ...(tenantBrandingRef.current || { slug: '' }), ...definedParsedFlags },
          { ...(courierRef.current || {}), ...definedParsedFlags }
        ).branchTransferEnabled;
        const alertableHandoffs = effectiveBranchTransferEnabled ? visibleHandoffs : [];

        // Detect newly assigned tasks after initial baseline load
        const incomingActive = parsed.tasks.filter(
          (item) =>
            item.category !== 'returns' &&
            (item.category === 'pickup' || (item.status !== 'delivered' && item.statusId !== 8))
        );
        const allIncomingIds = [
          ...incomingActive.map((i) => i.id),
          ...parsed.merchantReturnBatches.map((b) => b.id),
          ...alertableHandoffs.map((h) => h.id),
        ];

        if (tasksBaselineReadyRef.current) {
          const newTasks = incomingActive.filter((item) => !knownTaskIdsRef.current.has(item.id));
          let newCount = 0;
          allIncomingIds.forEach((taskId) => {
            if (!knownTaskIdsRef.current.has(taskId)) {
              newCount += 1;
            }
          });
          if (newCount > 0) {
            const firstNew = newTasks[0];
            announceNewOrder({
              merchantName: firstNew?.merchantName,
              area: firstNew
                ? formatAreaWithNeighborhood(
                    firstNew.district || firstNew.address,
                    firstNew.neighborhoodName
                  )
                : undefined,
              lang,
              soundEnabled: soundEnabledRef.current,
            });
            notify(
              newCount === 1
                ? t(lang, 'newTaskArrived')
                : t(lang, 'newTasksArrived', { count: newCount }),
              'info'
            );
          }
        } else {
          tasksBaselineReadyRef.current = true;
        }

        knownTaskIdsRef.current = new Set([
          ...parsed.tasks.map((item) => item.id),
          ...parsed.merchantReturnBatches.map((b) => b.id),
          ...alertableHandoffs.map((h) => h.id),
        ]);
        setTasks(parsed.tasks);
        setMerchantReturnBatches(parsed.merchantReturnBatches);
        setTransferHandoffs(visibleHandoffs);
        setBranchTarget(parsed.branchTarget);
        setShouldReturnToBranch(parsed.shouldReturnToBranch);
        setNearBranchSuggestion(parsed.nearBranchSuggestion);
        if (parsed.currencySymbol) {
          setApiCurrencySymbol(parsed.currencySymbol);
        }

        // Keep currently viewed shipment/pickup batch in sync with latest server data
        setSelectedShipment((prev) => {
          if (!prev) return prev;
          const updated = parsed.tasks.find((item) => item.id === prev.id);
          return updated ? { ...prev, ...updated } : prev;
        });

        if (parsed.cashCustody !== undefined) {
          setCustody((prev) => ({ ...prev, totalCodCash: parsed.cashCustody as number }));
        }

        if (
          parsed.branchMode !== undefined ||
          parsed.isSingleBranch !== undefined ||
          parsed.liveMapEnabled !== undefined ||
          parsed.branchTransferEnabled !== undefined ||
          parsed.dispatchEnabled !== undefined
        ) {
          const cleanSlug = sanitizeTenantSlug(tenantSlug);
          setTenantBranding((prev) => {
            const nextBranding: TenantBranding = {
              ...(prev || { slug: cleanSlug, name: '' }),
              slug: prev?.slug || cleanSlug,
              ...(parsed.branchMode !== undefined ? { branchMode: parsed.branchMode } : {}),
              ...(parsed.isSingleBranch !== undefined ? { isSingleBranch: parsed.isSingleBranch } : {}),
              ...(parsed.liveMapEnabled !== undefined ? { liveMapEnabled: parsed.liveMapEnabled } : {}),
              ...(parsed.branchTransferEnabled !== undefined
                ? { branchTransferEnabled: parsed.branchTransferEnabled }
                : {}),
              ...(parsed.dispatchEnabled !== undefined ? { dispatchEnabled: parsed.dispatchEnabled } : {}),
            };
            if (cleanSlug) {
              saveTenantBranding(cleanSlug, nextBranding);
            }
            return nextBranding;
          });
        }

        if (
          parsed.completedToday !== undefined ||
          parsed.totalToday !== undefined ||
          parsed.branchName ||
          parsed.currencySymbol ||
          parsed.branchMode !== undefined ||
          parsed.isSingleBranch !== undefined ||
          parsed.liveMapEnabled !== undefined ||
          parsed.branchTransferEnabled !== undefined ||
          parsed.dispatchEnabled !== undefined
        ) {
          setCourier((prev) => {
            const nextCourier: CourierProfile = {
              ...prev,
              completedToday: parsed.completedToday ?? prev.completedToday,
              totalToday: parsed.totalToday ?? prev.totalToday,
              branch: parsed.branchName || prev.branch,
              currencySymbol: parsed.currencySymbol || prev.currencySymbol,
              ...(parsed.branchMode !== undefined ? { branchMode: parsed.branchMode } : {}),
              ...(parsed.isSingleBranch !== undefined ? { isSingleBranch: parsed.isSingleBranch } : {}),
              ...(parsed.liveMapEnabled !== undefined ? { liveMapEnabled: parsed.liveMapEnabled } : {}),
              ...(parsed.branchTransferEnabled !== undefined
                ? { branchTransferEnabled: parsed.branchTransferEnabled }
                : {}),
              ...(parsed.dispatchEnabled !== undefined ? { dispatchEnabled: parsed.dispatchEnabled } : {}),
            };
            if (
              (parsed.branchName && parsed.branchName !== prev.branch) ||
              (parsed.currencySymbol && parsed.currencySymbol !== prev.currencySymbol) ||
              parsed.branchMode !== prev.branchMode ||
              parsed.isSingleBranch !== prev.isSingleBranch ||
              parsed.liveMapEnabled !== prev.liveMapEnabled ||
              parsed.branchTransferEnabled !== prev.branchTransferEnabled ||
              parsed.dispatchEnabled !== prev.dispatchEnabled
            ) {
              saveAuthSession(getAuthToken(), nextCourier, false);
            }
            return nextCourier;
          });
        }
      } catch (err) {
        if (!silent && (err as { status?: number })?.status !== 401) {
          notify(
            lang === 'ar'
              ? 'تعذر تحديث قائمة المهام من الخادم'
              : 'Could not refresh tasks from server',
            'error'
          );
        }
      } finally {
        tasksInFlightRef.current = false;
        if (!silent) setTasksLoading(false);
        if (pendingTasksRefreshRef.current) {
          pendingTasksRefreshRef.current = false;
          void loadTasks({ silent: true });
        }
      }
    },
    [lang, notify]
  );

  // Fetch custody from GET /courier/custody.php (supports silent Smart Auto-Sync)
  const loadCustody = useCallback(
    async (options?: { silent?: boolean; queueIfBusy?: boolean }) => {
      const silent = Boolean(options?.silent);
      if (custodyInFlightRef.current) {
        if (options?.queueIfBusy) {
          pendingCustodyRefreshRef.current = true;
        }
        return;
      }
      custodyInFlightRef.current = true;
      if (!silent) setCustodyLoading(true);
      try {
        const raw = await webstackApi.getCustody();
        const normalizedCustody = normalizeCustodyResponse(raw);
        const serverTransferTrackings = new Set(
          normalizedCustody.pendingParcels
            .filter((p) => p.type === 'transfer_received')
            .map((p) => p.trackingNumber.toUpperCase())
        );
        serverTransferTrackings.forEach((tr) => seenServerTransferTrackingsRef.current.add(tr));
        setReceivedTransfersCustody((prev) =>
          prev.filter((p) => {
            const key = p.trackingNumber.toUpperCase();
            if (seenServerTransferTrackingsRef.current.has(key) && !serverTransferTrackings.has(key)) {
              seenServerTransferTrackingsRef.current.delete(key);
              return false;
            }
            return true;
          })
        );

        setCustody(normalizedCustody);
        if (normalizedCustody.currencySymbol) {
          setApiCurrencySymbol(normalizedCustody.currencySymbol);
        }
      } catch (err) {
        if (!silent && (err as { status?: number })?.status !== 401) {
          notify(
            lang === 'ar' ? 'تعذر تحميل بيانات العهدة' : 'Could not load custody summary',
            'error'
          );
        }
      } finally {
        custodyInFlightRef.current = false;
        if (!silent) setCustodyLoading(false);
        if (pendingCustodyRefreshRef.current) {
          pendingCustodyRefreshRef.current = false;
          void loadCustody({ silent: true });
        }
      }
    },
    [lang, notify]
  );

  // Fetch Active Route from GET /courier/active_route.php (strictly for single_map + dispatch_enabled)
  const loadActiveRoute = useCallback(
    async (options?: { silent?: boolean }) => {
      if (!dispatchActiveRef.current) return;
      if (activeRouteInFlightRef.current) return;
      const silent = Boolean(options?.silent);
      activeRouteInFlightRef.current = true;
      if (!silent) setActiveRouteLoading(true);
      try {
        const raw = await webstackApi.getActiveRoute();
        const parsed = normalizeActiveRouteResponse(raw);
        setActiveRoute(parsed);
        if (parsed.currencySymbol) {
          setApiCurrencySymbol((prev) => prev || parsed.currencySymbol || '');
        }
      } catch (err) {
        if (!silent && (err as { status?: number })?.status !== 401) {
          notify(
            lang === 'ar'
              ? 'تعذر تحديث خط السير النشط حالياً'
              : 'Could not refresh active route right now',
            'error'
          );
        }
      } finally {
        activeRouteInFlightRef.current = false;
        if (!silent) setActiveRouteLoading(false);
      }
    },
    [lang, notify]
  );

  // Load Shifts & Templates in one request (strictly for single_map)
  const loadShifts = useCallback(async (options?: { silent?: boolean }) => {
    const silent = Boolean(options?.silent);
    if (!silent) setShiftsLoading(true);
    try {
      const start = new Date();
      const end = new Date();
      end.setDate(start.getDate() + 6);
      const from = start.toISOString().slice(0, 10);
      const to = end.toISOString().slice(0, 10);
      const raw = await webstackApi.getShifts({
        from,
        to,
        courier_user_id: courierRef.current.id,
      });
      const normalized = normalizeShiftsResponse(raw);
      setShiftsState({ ...normalized, unavailable: false });
    } catch (err) {
      if (isEndpointUnavailableError(err)) {
        setShiftsState((prev) => ({ ...prev, unavailable: true }));
      }
    } finally {
      if (!silent) setShiftsLoading(false);
    }
  }, []);

  // Load Wallet & Smart Financial Routing (strictly for single_map)
  const loadWallet = useCallback(async (options?: { silent?: boolean }) => {
    const silent = Boolean(options?.silent);
    if (!silent) setWalletLoading(true);
    try {
      const raw = await webstackApi.getWallet({
        limit: 30,
        courier_user_id: courierRef.current.id,
      });
      const normalized = normalizeWalletResponse(raw);
      setWalletState({ ...normalized, unavailable: false });
      if (normalized.currencySymbol) {
        setApiCurrencySymbol((prev) => prev || normalized.currencySymbol || '');
      }
    } catch (err) {
      if (isEndpointUnavailableError(err)) {
        setWalletState((prev) => ({ ...prev, unavailable: true }));
      }
    } finally {
      if (!silent) setWalletLoading(false);
    }
  }, []);

  // Load pending merchant returns from GET /courier/pending_returns.php (strictly single_map)
  const loadPendingReturns = useCallback(
    async (options?: { silent?: boolean }) => {
      if (!isSingleMapRef.current) return;
      if (pendingReturnsInFlightRef.current) return;
      pendingReturnsInFlightRef.current = true;
      try {
        const raw = await webstackApi.getPendingReturns();
        const groups = normalizePendingReturnsResponse(raw);
        setServerPendingReturnGroups(groups);
        setPendingReturnsLoaded(true);

        // Prune local optimistic pending keys that the server no longer returns
        // (i.e. merchant has confirmed receipt on the server).
        const activeServerKeys = new Set<string>();
        groups.forEach((g) => {
          getMerchantReturnGroupPendingKeys(g).forEach((k) => activeServerKeys.add(k));
        });
        setPendingMerchantReturnKeys((prev) => {
          if (prev.size === 0) return prev;
          let changed = false;
          const next = new Set<string>();
          prev.forEach((k) => {
            if (activeServerKeys.has(k)) {
              next.add(k);
            } else {
              changed = true;
            }
          });
          if (!changed) return prev;
          try {
            const storageKey = `ws_pending_merchant_returns_${tenantSlug || 'default'}_${courierRef.current.id || 'anon'}`;
            localStorage.setItem(storageKey, JSON.stringify(Array.from(next)));
          } catch {
            // Ignore storage errors
          }
          return next;
        });
      } catch (err) {
        if (!options?.silent && (err as { status?: number })?.status !== 401 && !isEndpointUnavailableError(err)) {
          notify(
            lang === 'ar'
              ? 'تعذر تحديث قائمة المرتجعات للتاجر'
              : 'Could not refresh merchant returns',
            'error'
          );
        }
      } finally {
        pendingReturnsInFlightRef.current = false;
      }
    },
    [lang, notify, tenantSlug]
  );

  // Smart Auto-Sync:
  // - Initial load on sign in (only when document is visible; otherwise deferred until return)
  // - Polling interval controlled by COURIER_POLL_SECONDS (default 60s; 15s on VPS)
  // - Completely stops setInterval when document.hidden === true
  // - Never sends a new request while an earlier tasks/custody request is in-flight
  // - On return to app (visibilitychange / focus / online), refreshes ONCE only if COURIER_POLL_SECONDS has elapsed
  useEffect(() => {
    if (!isAuthenticated) {
      tasksBaselineReadyRef.current = false;
      knownTaskIdsRef.current = new Set();
      lastSyncAtRef.current = 0;
      return;
    }

    const pollIntervalMs = Math.max(5, Number(COURIER_POLL_SECONDS) || 60) * 1000;
    let pollTimer: number | null = null;

    const runSync = (options?: { silent?: boolean }) => {
      if (tasksInFlightRef.current || custodyInFlightRef.current) return;
      lastSyncAtRef.current = Date.now();
      loadTasks(options);
      loadCustody(options);
      if (isSingleMapRef.current) {
        void loadPendingReturns({ silent: true });
      }
    };

    const stopPolling = () => {
      if (pollTimer !== null) {
        window.clearInterval(pollTimer);
        pollTimer = null;
      }
    };

    const startPolling = () => {
      if (typeof document !== 'undefined' && document.hidden) {
        stopPolling();
        return;
      }
      if (pollTimer !== null) return;
      pollTimer = window.setInterval(() => {
        if (typeof document !== 'undefined' && document.hidden) {
          stopPolling();
          return;
        }
        runSync({ silent: true });
      }, pollIntervalMs);
    };

    const syncIfDueOnReturn = () => {
      if (typeof document !== 'undefined' && document.hidden) return;
      if (tasksInFlightRef.current || custodyInFlightRef.current) return;
      const now = Date.now();
      if (now - lastSyncAtRef.current < pollIntervalMs) return;
      runSync({ silent: true });
    };

    if (typeof document === 'undefined' || !document.hidden) {
      runSync();
      startPolling();
    }

    const handleVisibilityChange = () => {
      if (document.hidden) {
        stopPolling();
      } else {
        syncIfDueOnReturn();
        startPolling();
      }
    };

    const handleFocus = () => {
      if (typeof document !== 'undefined' && document.hidden) {
        stopPolling();
        return;
      }
      syncIfDueOnReturn();
      startPolling();
    };

    const handleOnline = () => {
      if (typeof document !== 'undefined' && document.hidden) return;
      syncIfDueOnReturn();
      startPolling();
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('focus', handleFocus);
    window.addEventListener('online', handleOnline);

    return () => {
      stopPolling();
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('focus', handleFocus);
      window.removeEventListener('online', handleOnline);
    };
  }, [isAuthenticated, loadTasks, loadCustody]);

  // Cleanup manual refresh cooldown timer on unmount
  useEffect(() => {
    return () => {
      if (cooldownTimerRef.current !== null) {
        window.clearTimeout(cooldownTimerRef.current);
      }
    };
  }, []);

  // Manual "Refresh Now" handler with 3-second cooldown protection & in-flight guard
  const handleManualRefresh = useCallback(
    (source: 'tasks' | 'custody' = 'tasks') => {
      if (tasksInFlightRef.current || custodyInFlightRef.current) return;
      const now = Date.now();
      if (now - lastManualRefreshAtRef.current < 3000) return;

      lastManualRefreshAtRef.current = now;
      lastSyncAtRef.current = now;
      setRefreshCooldown(true);
      if (cooldownTimerRef.current !== null) {
        window.clearTimeout(cooldownTimerRef.current);
      }
      cooldownTimerRef.current = window.setTimeout(() => {
        setRefreshCooldown(false);
        cooldownTimerRef.current = null;
      }, 3000);

      if (source === 'custody') {
        loadTasks({ silent: true });
        loadCustody();
        if (isSingleMapRef.current) {
          void loadPendingReturns({ silent: true });
        }
      } else {
        loadTasks();
        loadCustody({ silent: true });
      }
    },
    [loadTasks, loadCustody, loadPendingReturns]
  );

  // Always-on silent Background Geolocation service:
  // - single/multi: unchanged 30s / 50m default
  // - single_map with active shift or active order: fast 9s updates (8-10s range)
  const isSingleMapModeEarly =
    (tenantBranding?.branchMode ?? courier.branchMode) === 'single_map';
  const hasActiveDeliveryShiftOrOrder =
    shiftsState.currentShift?.status === 'active' ||
    shiftsState.currentShift?.status === 'on_break' ||
    activeRoute.remainingStops > 0;

  useEffect(() => {
    if (!isAuthenticated) return;
    const handle = startSilentLocationService(
      (point) => {
        setCourierLocation(point);
      },
      isSingleMapModeEarly
        ? {
            intervalMs: hasActiveDeliveryShiftOrOrder ? 9_000 : 30_000,
            minDistanceMeters: hasActiveDeliveryShiftOrOrder ? 20 : 50,
            enabled:
              shiftsState.currentShift?.status !== 'ended' || activeRoute.remainingStops > 0,
            courierUserId: courier.id,
          }
        : undefined
    );
    return () => {
      handle.stop();
    };
  }, [
    isAuthenticated,
    isSingleMapModeEarly,
    hasActiveDeliveryShiftOrOrder,
    shiftsState.currentShift?.status,
    activeRoute.remainingStops,
    courier.id,
  ]);

  // Immediately push GPS to /courier/location.php whenever the courier opens the map screen
  useEffect(() => {
    if (!isAuthenticated || !isOnline || activeTab !== 'map') return;
    const now = Date.now();
    if (now - lastMapOpenGpsPushAtRef.current < 3000) return;
    lastMapOpenGpsPushAtRef.current = now;
    pushLocationImmediatelyNow('map_open');
  }, [isAuthenticated, isOnline, activeTab, pushLocationImmediatelyNow]);

  // Login Handler -> POST /auth/login.php
  const handleLoginSubmit = async (
    identifier: string,
    password: string,
    submittedTenantSlug: string
  ) => {
    const cleanSubmittedSlug = sanitizeTenantSlug(submittedTenantSlug || tenantSlug);
    const prevSavedSlug = sanitizeTenantSlug(tenantSlug);
    if (prevSavedSlug && cleanSubmittedSlug && prevSavedSlug !== cleanSubmittedSlug) {
      clearAuthSession();
      resetInMemoryTenantSession();
    }

    const raw = await webstackApi.login(identifier, password, cleanSubmittedSlug);
    const {
      token,
      courier: profile,
      tenantSlug: responseTenantSlug,
      tenantBranding: responseBranding,
    } = extractAuthPayload(raw);

    if (!token) {
      throw new Error(
        lang === 'ar'
          ? 'تعذر إتمام تسجيل الدخول، يرجى المحاولة مرة أخرى.'
          : 'Unable to complete sign in, please try again.'
      );
    }

    const finalSlug = saveTenantSlug(responseTenantSlug || cleanSubmittedSlug);
    setTenantSlug(finalSlug);

    if (responseBranding && finalSlug) {
      setTenantBranding((prev) => {
        const merged = {
          ...(prev || {}),
          ...responseBranding,
          slug: finalSlug,
          name: responseBranding.name || prev?.name || '',
          nameAr: responseBranding.nameAr || prev?.nameAr,
          nameEn: responseBranding.nameEn || prev?.nameEn,
          logoUrl: responseBranding.logoUrl || prev?.logoUrl,
          apkUrl: responseBranding.apkUrl || prev?.apkUrl,
          supportPhone: responseBranding.supportPhone || prev?.supportPhone,
          currencySymbol: responseBranding.currencySymbol || prev?.currencySymbol,
        };
        return saveTenantBranding(finalSlug, merged) || merged;
      });
    } else if (finalSlug) {
      void lookupTenantBranding(finalSlug);
    }

    const loginCaps = resolveTenantCapabilities(
      responseBranding || tenantBrandingRef.current,
      profile
    );
    const isLoginSingleMap = loginCaps.branchMode === 'single_map';
    hasDefaultedToRouteRef.current = false;
    saveAuthSession(token, profile, false);
    setCourier(profile);
    setIsAuthenticated(true);
    setActiveTab(isLoginSingleMap || loginCaps.instantDispatchActive ? 'route' : 'tasks');
    if (isLoginSingleMap || loginCaps.instantDispatchActive) {
      hasDefaultedToRouteRef.current = true;
    }
    notify(
      lang === 'ar' ? `مرحباً يا ${profile.name}` : `Welcome back, ${profile.name}`,
      'success'
    );
  };

  // Logout Handler -> POST /auth/logout.php (preserves saved tenant slug for easy re-login)
  const handleLogout = async () => {
    try {
      await webstackApi.logout();
    } catch {
      // Proceed with local sign-out even if offline
    }
    clearAuthSession();
    resetInMemoryTenantSession();
    setIsAuthenticated(false);
    setActiveTab('tasks');
  };

  const handleToggleSound = () => {
    setSoundEnabled((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(STORAGE_KEYS.SOUND_ENABLED, String(next));
      } catch {
        // ignore
      }
      if (next) {
        unlockAudioAlerts();
        playFeedbackChime();
      } else {
        stopVoiceAlerts();
      }
      return next;
    });
  };

  // Open Shipment Details -> calls GET /courier/shipment_details.php
  const handleOpenShipmentDetails = async (shipment: ShipmentTask) => {
    setSelectedShipment(shipment);
    setDetailsLoading(true);
    try {
      const raw = await webstackApi.getShipmentDetails(shipment.id, shipment.trackingNumber);
      const data = raw?.data ?? raw?.shipment ?? raw;
      if (data && typeof data === 'object') {
        const fresh = normalizeShipment(data);
        setSelectedShipment({
          ...shipment,
          ...fresh,
          neighborhoodName: fresh.neighborhoodName || shipment.neighborhoodName,
          shippingFee:
            fresh.shippingFee && fresh.shippingFee > 0 ? fresh.shippingFee : shipment.shippingFee,
        });
      }
    } catch {
      // Keep existing task data cleanly if detail endpoint fails
    } finally {
      setDetailsLoading(false);
    }
  };

  // Submit Delivery Outcome -> calls POST /courier/update_status.php
  const handleOutcomeSubmit = async (payload: OutcomeSubmissionPayload) => {
    setOutcomeSubmitting(true);
    try {
      const payloadWithGps: OutcomeSubmissionPayload = {
        ...payload,
        lat: typeof payload.lat === 'number' ? payload.lat : courierLocation.lat,
        lng: typeof payload.lng === 'number' ? payload.lng : courierLocation.lng,
        delivered_lat:
          typeof payload.delivered_lat === 'number'
            ? payload.delivered_lat
            : typeof payload.lat === 'number'
              ? payload.lat
              : courierLocation.lat,
        delivered_lng:
          typeof payload.delivered_lng === 'number'
            ? payload.delivered_lng
            : typeof payload.lng === 'number'
              ? payload.lng
              : courierLocation.lng,
        courier_user_id: courier.id,
      };
      if (isSingleMapDelivery) {
        const mappedOutcome =
          payloadWithGps.status === 'delivered'
            ? 'full_delivered'
            : payloadWithGps.status === 'partial_return'
              ? 'partial_delivered'
              : 'rejected';
        const rawShipmentId = String(payloadWithGps.shipment_id ?? '')
          .trim()
          .replace(/^batch-/i, '');
        if (!rawShipmentId || /^(stop|order)-/i.test(rawShipmentId)) {
          throw new Error(
            lang === 'ar'
              ? 'تعذر تحديد رقم الشحنة (shipment_id) لهذا الطلب'
              : 'Could not determine shipment_id for this order'
          );
        }
        const resolvedShipmentId = /^\d+$/.test(rawShipmentId)
          ? Number(rawShipmentId)
          : rawShipmentId;
        await webstackApi.recordDeliveryOutcome({
          shipment_id: resolvedShipmentId,
          tracking_number: payloadWithGps.tracking_number,
          outcome: mappedOutcome,
          reason: payloadWithGps.reason,
          collected_amount: payloadWithGps.collected_amount,
          delivered_lat: payloadWithGps.delivered_lat,
          delivered_lng: payloadWithGps.delivered_lng,
          lat: payloadWithGps.lat,
          lng: payloadWithGps.lng,
          notes: payloadWithGps.notes,
          delivered_pieces: payloadWithGps.delivered_pieces,
          returned_pieces: payloadWithGps.returned_pieces,
          courier_user_id: payloadWithGps.courier_user_id,
        });
      } else {
        await webstackApi.updateShipmentStatus(payloadWithGps as unknown as Record<string, unknown>);
      }

      // Optimistically update local tasks & custody state
      setTasks((prev) =>
        prev.map((item) => {
          if (item.id !== payloadWithGps.shipment_id) return item;
          return {
            ...item,
            status: payloadWithGps.status,
            category:
              payloadWithGps.status === 'full_return' || payloadWithGps.status === 'postponed'
                ? 'returns'
                : item.category,
          };
        })
      );

      if (payloadWithGps.status === 'delivered' || payloadWithGps.status === 'partial_return') {
        const collected = payloadWithGps.collected_amount || 0;
        const currSym = apiCurrencySymbol || courier.currencySymbol || t(lang, 'currency');
        setCustody((prev) => {
          const nextParcels = [...prev.pendingParcels];
          if (payloadWithGps.status === 'partial_return') {
            nextParcels.unshift({
              id: isSingleMapDelivery ? payloadWithGps.shipment_id : `ret-${Date.now()}`,
              ...(isSingleMapDelivery
                ? {
                    shipmentId: payloadWithGps.shipment_id,
                    merchantName: outcomeTarget?.merchantName || undefined,
                    merchantPhone: outcomeTarget?.merchantPhone || undefined,
                    merchantAddress: outcomeTarget?.merchantAddress || undefined,
                    merchantLat: outcomeTarget?.merchantLat ?? null,
                    merchantLng: outcomeTarget?.merchantLng ?? null,
                    returnHandoffStatus: 'in_custody' as const,
                    status: 'partial_return',
                  }
                : {}),
              trackingNumber: `${payloadWithGps.tracking_number}-R`,
              type: 'partial_return',
              typeLabelAr: 'تسليم جزئي -R',
              typeLabelEn: 'Partial Delivery -R',
              summaryAr: `${payloadWithGps.returned_pieces || 1} قطعة مرتجعة${payloadWithGps.reason ? ` (${payloadWithGps.reason})` : ''}`,
              summaryEn: `${payloadWithGps.returned_pieces || 1} piece(s) returned`,
              metaAr: `المحصّل: ${collected} ${currSym}`,
              metaEn: `Collected: ${collected} ${currSym}`,
              pieces: payloadWithGps.returned_pieces || 1,
            });
          }
          return {
            ...prev,
            totalCodCash: prev.totalCodCash + collected,
            successfulOrders: prev.successfulOrders + 1,
            pendingParcels: nextParcels,
          };
        });
        setCourier((prev) => ({
          ...prev,
          completedToday: prev.completedToday + 1,
        }));
      } else if (payloadWithGps.status === 'full_return' || payloadWithGps.status === 'postponed') {
        const collectedShipping =
          payloadWithGps.status === 'full_return' &&
          payloadWithGps.return_shipping_payer === 'customer'
            ? Math.max(0, payloadWithGps.collected_shipping_amount || 0)
            : 0;
        const currSym = apiCurrencySymbol || courier.currencySymbol || t(lang, 'currency');
        const shippingMetaAr =
          payloadWithGps.status === 'full_return'
            ? payloadWithGps.return_shipping_payer === 'customer'
              ? ` • محصّل شحن: ${collectedShipping} ${currSym}`
              : payloadWithGps.return_shipping_payer === 'merchant'
                ? ' • الشحن على التاجر'
                : ' • مرتجع مجاني'
            : '';
        const shippingMetaEn =
          payloadWithGps.status === 'full_return'
            ? payloadWithGps.return_shipping_payer === 'customer'
              ? ` • Shipping collected: ${collectedShipping} ${currSym}`
              : payloadWithGps.return_shipping_payer === 'merchant'
                ? ' • Shipping on merchant'
                : ' • Free return'
            : '';

        setCustody((prev) => ({
          ...prev,
          totalCodCash: prev.totalCodCash + collectedShipping,
          pendingParcels: [
            {
              id:
                isSingleMapDelivery && payloadWithGps.status === 'full_return'
                  ? payloadWithGps.shipment_id
                  : `ret-${Date.now()}`,
              ...(isSingleMapDelivery && payloadWithGps.status === 'full_return'
                ? {
                    shipmentId: payloadWithGps.shipment_id,
                    merchantName: outcomeTarget?.merchantName || undefined,
                    merchantPhone: outcomeTarget?.merchantPhone || undefined,
                    merchantAddress: outcomeTarget?.merchantAddress || undefined,
                    merchantLat: outcomeTarget?.merchantLat ?? null,
                    merchantLng: outcomeTarget?.merchantLng ?? null,
                    returnHandoffStatus: 'in_custody' as const,
                    status: 'full_return',
                  }
                : {}),
              trackingNumber:
                payloadWithGps.status === 'full_return'
                  ? `${payloadWithGps.tracking_number}-R`
                  : payloadWithGps.tracking_number,
              type: payloadWithGps.status === 'full_return' ? 'full_return' : 'postponed',
              typeLabelAr:
                payloadWithGps.status === 'full_return' ? 'مرتجع كلي - رفض استلام' : 'مؤجل بطلب العميل',
              typeLabelEn: payloadWithGps.status === 'full_return' ? 'Full Return' : 'Postponed',
              summaryAr: payloadWithGps.reason || 'طرد معلق للمخزن',
              summaryEn: payloadWithGps.reason || 'Pending warehouse parcel',
              metaAr: `رقم الشحنة #${payloadWithGps.tracking_number}${shippingMetaAr}`,
              metaEn: `Waybill #${payloadWithGps.tracking_number}${shippingMetaEn}`,
              pieces: payloadWithGps.returned_pieces || 1,
            },
            ...prev.pendingParcels,
          ],
        }));
      }

      if (isSingleMapDelivery) {
        setActiveRoute((prev) => {
          const nextStops = prev.stops.map((s) =>
            s.shipmentId === payloadWithGps.shipment_id || s.id === payloadWithGps.shipment_id
              ? {
                  ...s,
                  isCompleted: true,
                  status: payloadWithGps.status,
                  completedAt: new Date().toISOString(),
                }
              : s
          );
          const nextPending = nextStops.find((s) => !s.isCompleted);
          setFocusedMapTaskId(nextPending ? nextPending.shipmentTask.id : null);
          const completedStops = nextStops.filter((s) => s.isCompleted).length;
          return {
            ...prev,
            stops: nextStops,
            completedStops,
            remainingStops: nextStops.length - completedStops,
          };
        });
      }

      if (soundEnabled) playFeedbackChime();
      notify(t(lang, 'outcomeSavedToast'), 'success');
      setOutcomeTarget(null);
      setSelectedShipment(null);

      lastSyncAtRef.current = Date.now();
      loadTasks({ silent: true, queueIfBusy: true });
      loadCustody({ silent: true, queueIfBusy: true });
      if (dispatchActiveRef.current) {
        loadActiveRoute({ silent: true });
      }
      if (isSingleMapRef.current && (payloadWithGps.status === 'full_return' || payloadWithGps.status === 'partial_return')) {
        void loadPendingReturns({ silent: true });
      }
    } catch (err) {
      const msg =
        err instanceof Error && err.message
          ? err.message
          : lang === 'ar'
            ? 'تعذر حفظ نتيجة التسليم، حاول مرة أخرى'
            : 'Failed to save outcome, please retry';
      notify(msg, 'error');
    } finally {
      setOutcomeSubmitting(false);
    }
  };

  // Finalize Pickup Order / Batch -> POST /api/v1/courier/pickup_receive.php
  // Supports full receive or partial receive with permanent cancellation of unreceived shipments
  const handleConfirmPickup = async ({
    task,
    receivedVia,
    waybills,
    unreceivedWaybills,
    cancelUnreceived,
  }: PickupConfirmActionPayload) => {
    setConfirmingPickupId(task.id);
    const confirmedTrackingNumbers = waybills.map((w) => w.trackingNumber);
    const confirmedIds = waybills.map((w) => w.id);
    const unreceivedIds = unreceivedWaybills.map((w) => w.id);
    const resolvedBatchId = task.batchId ?? task.id.replace(/^batch-/, '');

    try {
      await webstackApi.finalizePickup({
        action: 'finalize_pickup',
        cancel_unreceived: cancelUnreceived,
        batch_id: resolvedBatchId,
        pickup_batch_id: resolvedBatchId,
        shipment_id: task.isPickupBatch ? undefined : task.id,
        id: task.isPickupBatch ? resolvedBatchId : task.id,
        tracking_number: task.trackingNumber,
        received_shipment_ids: confirmedIds,
        received_tracking_numbers: confirmedTrackingNumbers,
        unreceived_shipment_ids: unreceivedIds,
        shipment_ids: confirmedIds,
        tracking_numbers: confirmedTrackingNumbers,
        received_count: waybills.length,
        cancelled_count: unreceivedWaybills.length,
        received_via: receivedVia,
        is_batch: task.isPickupBatch ? 1 : 0,
      });

      const applyConfirmed = (item: ShipmentTask): ShipmentTask => {
        if (item.id !== task.id) return item;
        // Retain ONLY received waybills (cancelled/unreceived shipments are removed)
        const nextWaybills = (item.batchShipments || waybills)
          .filter((w) => confirmedTrackingNumbers.includes(w.trackingNumber))
          .map((w) => ({
            ...w,
            status: 'picked_up',
            statusId: 5,
            received: true,
            receivedVia,
          }));

        return {
          ...item,
          status: 'picked_up',
          statusId: 5,
          receivedVia,
          shipmentsCount: nextWaybills.length || waybills.length,
          itemsCount: nextWaybills.length || waybills.length,
          statusLabel:
            lang === 'ar'
              ? 'بيك أب في عهدتي — مطلوب تسليمها للمخزن'
              : 'Pickup In My Custody — Handover to Warehouse',
          batchShipments: nextWaybills,
        };
      };

      setTasks((prev) => prev.map(applyConfirmed));
      setSelectedShipment((prev) => (prev && prev.id === task.id ? applyConfirmed(prev) : prev));
      pushLocationImmediatelyNow('pickup_accepted');

      if (soundEnabled) playFeedbackChime();
      notify(
        cancelUnreceived && unreceivedWaybills.length > 0
          ? t(lang, 'partialPickupConfirmedToast', {
              received: waybills.length,
              cancelled: unreceivedWaybills.length,
            })
          : t(lang, 'pickupConfirmedToast'),
        'success'
      );
      loadTasks({ silent: true });
      loadCustody({ silent: true });
      if (dispatchActiveRef.current) {
        loadActiveRoute({ silent: true });
      }
    } catch (err) {
      const msg =
        err instanceof Error && err.message
          ? err.message
          : lang === 'ar'
            ? 'تعذر تأكيد استلام أمر البيك أب، حاول مرة أخرى'
            : 'Could not confirm pickup, please retry';
      notify(msg, 'error');
    } finally {
      setConfirmingPickupId(null);
    }
  };

  const handleDeliverMerchantReturnBatch = async (
    batch: MerchantReturnBatch,
    recipientName?: string
  ) => {
    setDeliveringMerchantBatchId(batch.id);
    try {
      await webstackApi.deliverMerchantReturnBatch({
        action: 'deliver_return_batch',
        batch_id: batch.batchId,
        return_batch_id: batch.batchId,
        id: batch.batchId,
        batch_code: batch.batchCode,
        merchant_id: batch.merchantId,
        received_by: recipientName || undefined,
        recipient_name: recipientName || undefined,
        delivered_to_name: recipientName || undefined,
        cash_to_merchant: batch.cashToMerchant,
        cash_handed_over: batch.cashToMerchant,
        shipment_ids: batch.shipments.map((s) => s.id),
        tracking_numbers: batch.shipments.map((s) => s.trackingNumber),
      });

      setMerchantReturnBatches((prev) => prev.filter((item) => item.id !== batch.id));

      if (batch.cashToMerchant > 0) {
        setCustody((prev) => {
          const nextBatches = prev.merchantPayoutBatches.filter(
            (p) => p.batchId !== batch.batchId && p.batchCode !== batch.batchCode
          );
          const nextTotal = Math.max(
            0,
            prev.merchantPayoutCustodyTotal - batch.cashToMerchant
          );
          return {
            ...prev,
            merchantPayoutCustodyTotal: nextBatches.length === 0 && nextTotal <= 0 ? 0 : nextTotal,
            merchantPayoutBatches: nextBatches,
          };
        });
      }

      if (soundEnabled) playFeedbackChime();
      notify(t(lang, 'merchantReturnDeliveredToast'), 'success');
      loadTasks({ silent: true });
      loadCustody({ silent: true });
    } catch (err) {
      const msg =
        err instanceof Error && err.message
          ? err.message
          : lang === 'ar'
            ? 'تعذر تأكيد تسليم دفعة المرتجع للتاجر، حاول مرة أخرى'
            : 'Could not confirm return batch delivery, please retry';
      notify(msg, 'error');
    } finally {
      setDeliveringMerchantBatchId(null);
    }
  };

  const tenantCaps = useMemo(
    () => resolveTenantCapabilities(tenantBranding, courier),
    [tenantBranding, courier]
  );
  const isSingleMapDelivery = tenantCaps.branchMode === 'single_map';
  isSingleMapRef.current = isSingleMapDelivery;
  dispatchActiveRef.current = isSingleMapDelivery || tenantCaps.instantDispatchActive;

  // Land automatically on «الطلبات» (route) for single_map
  useEffect(() => {
    if (
      isAuthenticated &&
      (isSingleMapDelivery || tenantCaps.instantDispatchActive) &&
      !hasDefaultedToRouteRef.current
    ) {
      hasDefaultedToRouteRef.current = true;
      setActiveTab('route');
    }
  }, [isAuthenticated, isSingleMapDelivery, tenantCaps.instantDispatchActive]);

  // Initial load of single_map Wallet, Shifts, Custody & Pending Returns silently when entering single_map
  useEffect(() => {
    if (!isAuthenticated || !isSingleMapDelivery) return;
    void loadWallet({ silent: true });
    void loadShifts({ silent: true });
    void loadCustody({ silent: true });
    void loadPendingReturns({ silent: true });
  }, [isAuthenticated, isSingleMapDelivery, loadWallet, loadShifts, loadCustody, loadPendingReturns]);

  // Persist pending merchant return confirmation keys strictly for single_map
  const pendingMerchantReturnStorageKey = useMemo(
    () => `ws_pending_merchant_returns_${tenantSlug || 'default'}_${courier.id || 'anon'}`,
    [tenantSlug, courier.id]
  );

  useEffect(() => {
    if (!isSingleMapDelivery) return;
    try {
      const raw = localStorage.getItem(pendingMerchantReturnStorageKey);
      if (!raw) {
        setPendingMerchantReturnKeys(new Set());
        return;
      }
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        setPendingMerchantReturnKeys(
          new Set(parsed.filter((v): v is string => typeof v === 'string' && v.trim() !== ''))
        );
      }
    } catch {
      // Ignore storage parse issues
    }
  }, [isSingleMapDelivery, pendingMerchantReturnStorageKey]);

  const singleMapMerchantReturnGroups = useMemo(() => {
    if (!isSingleMapDelivery) return [] as MerchantReturnGroup[];
    if (pendingReturnsLoaded) {
      return applyPendingKeysToGroups(serverPendingReturnGroups, pendingMerchantReturnKeys);
    }
    return buildMerchantReturnGroups({
      merchantReturnBatches,
      custodyParcels: custody.pendingParcels,
      tasks,
      routeStops: activeRoute.stops,
      pendingConfirmKeys: pendingMerchantReturnKeys,
    });
  }, [
    isSingleMapDelivery,
    pendingReturnsLoaded,
    serverPendingReturnGroups,
    merchantReturnBatches,
    custody.pendingParcels,
    tasks,
    activeRoute.stops,
    pendingMerchantReturnKeys,
  ]);

  const handleRequestMerchantReturn = useCallback(
    async (group: MerchantReturnGroup, selectedItems?: MerchantReturnGroupItem[]) => {
      if (!isSingleMapDelivery || requestingMerchantReturnKey) return;

      const candidateItems = (selectedItems && selectedItems.length > 0
        ? selectedItems
        : group.items
      ).filter((item) => item.returnHandoffStatus !== 'pending_merchant_confirm');

      if (candidateItems.length === 0) {
        notify(
          lang === 'ar' ? 'اختر أوردر واحد على الأقل' : 'Select at least one order',
          'error'
        );
        return;
      }

      const validPairs: Array<{ item: MerchantReturnGroupItem; shipmentId: number }> = [];
      const invalidTracking: string[] = [];

      candidateItems.forEach((item) => {
        const parsedId = resolvePositiveShipmentId(item);
        if (parsedId !== null && parsedId > 0) {
          validPairs.push({ item, shipmentId: parsedId });
        } else {
          invalidTracking.push(`#${item.trackingNumber}`);
        }
      });

      if (validPairs.length === 0) {
        notify(
          lang === 'ar'
            ? `تعذر تحديد رقم الشحنة الصحيح (${invalidTracking.join('، ')})`
            : `Could not resolve a valid shipment ID (${invalidTracking.join(', ')})`,
          'error'
        );
        return;
      }

      const isSingleAction =
        Boolean(selectedItems && selectedItems.length === 1) && validPairs.length === 1;
      setRequestingMerchantReturnKey(
        isSingleAction ? `${group.groupKey}::${validPairs[0].item.key}` : group.groupKey
      );

      const succeededItems: MerchantReturnGroupItem[] = [];
      const failedMessages: string[] = [];

      if (invalidTracking.length > 0) {
        failedMessages.push(
          lang === 'ar'
            ? `رقم شحنة غير صالح: ${invalidTracking.join('، ')}`
            : `Invalid shipment ID: ${invalidTracking.join(', ')}`
        );
      }

      try {
        // Server reads ONLY { "shipment_id": <int> } per request with Content-Type: application/json
        for (const { item, shipmentId } of validPairs) {
          try {
            await webstackApi.requestMerchantReturnDelivery(shipmentId);
            succeededItems.push(item);
          } catch (err) {
            const detail =
              err instanceof Error && err.message
                ? err.message
                : lang === 'ar'
                  ? 'فشل الإرسال'
                  : 'Request failed';
            failedMessages.push(`#${item.trackingNumber}: ${detail}`);
          }
        }

        if (succeededItems.length > 0) {
          // NEVER hide/remove returned shipments until the merchant confirms receipt on the server.
          // Only switch the succeeded items' status to «في انتظار تأكيد الاستلام من التاجر».
          const newKeys: string[] = [];
          succeededItems.forEach((item) => {
            getMerchantReturnItemPendingKeys(item).forEach((k) => newKeys.push(k));
          });

          setPendingMerchantReturnKeys((prev) => {
            const next = new Set(prev);
            newKeys.forEach((k) => next.add(k));
            try {
              localStorage.setItem(
                pendingMerchantReturnStorageKey,
                JSON.stringify(Array.from(next))
              );
            } catch {
              // Ignore storage quota errors
            }
            return next;
          });

          const newKeySet = new Set(newKeys);
          setServerPendingReturnGroups((prevGroups) =>
            applyPendingKeysToGroups(prevGroups, newKeySet)
          );

          if (soundEnabledRef.current) playFeedbackChime();
          if (failedMessages.length === 0) {
            notify(
              lang === 'ar'
                ? succeededItems.length === 1
                  ? `تم إرسال طلب تسليم #${succeededItems[0].trackingNumber} — في انتظار تأكيد الاستلام من التاجر`
                  : `تم إرسال طلب تسليم ${succeededItems.length} شحنات — في انتظار تأكيد الاستلام من التاجر`
                : succeededItems.length === 1
                  ? `Return handoff sent for #${succeededItems[0].trackingNumber} — awaiting merchant confirmation`
                  : `Return handoff sent for ${succeededItems.length} shipments — awaiting merchant confirmation`,
              'success'
            );
          } else {
            notify(
              lang === 'ar'
                ? `تم إرسال ${succeededItems.length} طلب بنجاح، وتعذر إرسال: ${failedMessages.join(' | ')}`
                : `Sent ${succeededItems.length} request(s), failed: ${failedMessages.join(' | ')}`,
              'error'
            );
          }

          void loadPendingReturns({ silent: true });
          void loadCustody({ silent: true, queueIfBusy: true });
          void loadTasks({ silent: true, queueIfBusy: true });
          void loadActiveRoute({ silent: true });
        } else if (failedMessages.length > 0) {
          notify(failedMessages[0], 'error');
        }
      } finally {
        setRequestingMerchantReturnKey(null);
      }
    },
    [
      isSingleMapDelivery,
      requestingMerchantReturnKey,
      pendingMerchantReturnStorageKey,
      lang,
      notify,
      loadPendingReturns,
      loadCustody,
      loadTasks,
      loadActiveRoute,
    ]
  );

  // Redirect away from map/route/shifts/wallet tabs automatically if disabled for this tenant
  useEffect(() => {
    if (!tenantCaps.liveMapEnabled && activeTab === 'map') {
      setActiveTab('tasks');
      setFocusedMapTaskId(null);
    }
    if (!isSingleMapDelivery && !tenantCaps.instantDispatchActive && activeTab === 'route') {
      setActiveTab('tasks');
    }
    if (!isSingleMapDelivery && (activeTab === 'shifts' || activeTab === 'wallet')) {
      setActiveTab('tasks');
    }
  }, [tenantCaps.liveMapEnabled, tenantCaps.instantDispatchActive, isSingleMapDelivery, activeTab]);

  // Strict Instant Dispatch mode (ONLY single_map + dispatch_enabled === true):
  // - Polls GET /api/v1/courier/dispatch_offers.php every 4 seconds while authenticated, online, and visible
  // - Immediately closes popup if accepted by another courier (409 or disappeared from dispatch_offers)
  // - Stops immediately when offline, in background, or outside dispatch mode
  // - Plays distinct alert sound + vibration pattern when a brand new offer arrives
  useEffect(() => {
    if (!isAuthenticated || (!isSingleMapDelivery && !tenantCaps.instantDispatchActive)) {
      setDispatchOffers([]);
      setDispatchRespondingAction(null);
      setActiveRoute(EMPTY_ACTIVE_ROUTE);
      currentlyShownOfferIdRef.current = null;
      return;
    }

    // Load active route once on entering dispatch mode while visible & online
    if (isOnline && (typeof document === 'undefined' || !document.hidden)) {
      void loadActiveRoute({ silent: false });
    }

    if (!isOnline) {
      return;
    }

    let timer: number | null = null;

    const pollDispatchOffers = async () => {
      if (dispatchOffersInFlightRef.current) return;
      if (dispatchRespondInFlightRef.current) return;
      if (typeof document !== 'undefined' && document.hidden) return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;

      dispatchOffersInFlightRef.current = true;
      try {
        const raw = await webstackApi.getDispatchOffers();
        const incoming = normalizeDispatchOffersResponse(raw);
        const now = Date.now();
        const validOffers = incoming.filter(
          (offer) =>
            !dismissedOfferIdsRef.current.has(offer.id) &&
            offer.expiresAtMs > now + 500
        );

        // If the currently displayed offer disappeared from server (and we didn't dismiss/respond locally),
        // close the card immediately and inform the courier that another courier took it.
        const shownId = currentlyShownOfferIdRef.current;
        if (
          shownId &&
          !dismissedOfferIdsRef.current.has(shownId) &&
          !validOffers.some((o) => o.id === shownId)
        ) {
          dismissedOfferIdsRef.current.add(shownId);
          currentlyShownOfferIdRef.current = null;
          notify(t(lang, 'dispatchOfferTaken'), 'info');
        }

        const newOffers: DispatchOffer[] = [];
        validOffers.forEach((offer) => {
          if (!alertedOfferIdsRef.current.has(offer.id)) {
            alertedOfferIdsRef.current.add(offer.id);
            newOffers.push(offer);
          }
        });

        if (newOffers.length > 0) {
          const firstOffer = newOffers[0];
          const firstOrder = firstOffer.orders?.[0];
          announceNewOrder({
            merchantName: firstOffer.merchantName,
            area: firstOffer.generalArea || firstOrder?.address,
            lang,
            soundEnabled: soundEnabledRef.current,
          });
        }

        setDispatchOffers((prev) => {
          const byId = new Map<string, DispatchOffer>();
          validOffers.forEach((o) => byId.set(o.id, o));
          if (prev.length > 0 && byId.has(prev[0].id)) {
            const first = prev[0];
            const rest = validOffers.filter((o) => o.id !== first.id);
            return [first, ...rest];
          }
          return validOffers;
        });
      } catch {
        // Silent retry on next 4s interval; 401 is handled globally by apiRequest
      } finally {
        dispatchOffersInFlightRef.current = false;
      }
    };

    const stopTimer = () => {
      if (timer !== null) {
        window.clearInterval(timer);
        timer = null;
      }
    };

    const startTimer = () => {
      if (typeof document !== 'undefined' && document.hidden) {
        stopTimer();
        return;
      }
      if (timer !== null) return;
      timer = window.setInterval(() => {
        if (typeof document !== 'undefined' && document.hidden) {
          stopTimer();
          return;
        }
        void pollDispatchOffers();
      }, DISPATCH_POLL_INTERVAL_MS);
    };

    if (typeof document === 'undefined' || !document.hidden) {
      void pollDispatchOffers();
      startTimer();
    }

    const onVisibility = () => {
      if (document.hidden) {
        stopTimer();
      } else {
        void pollDispatchOffers();
        startTimer();
      }
    };

    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      stopTimer();
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [isAuthenticated, isSingleMapDelivery, tenantCaps.instantDispatchActive, isOnline, loadActiveRoute]);

  const handleRespondDispatchOffer = useCallback(
    async (offer: DispatchOffer, action: 'accept' | 'reject') => {
      if (dispatchRespondInFlightRef.current) return;
      dispatchRespondInFlightRef.current = true;
      setDispatchRespondingAction(action);

      try {
        let submitPt = courierLocationRef.current;
        if (action === 'accept') {
          const freshPt = await captureFreshGps(courierLocationRef.current);
          submitPt = freshPt;
          setCourierLocation(freshPt);
        }

        await webstackApi.respondDispatchOffer({
          offer_id: offer.id,
          action,
          lat: submitPt.lat,
          lng: submitPt.lng,
          ...(offer.shipmentIds.length === 1 ? { shipment_id: offer.shipmentIds[0] } : {}),
        });

        dismissedOfferIdsRef.current.add(offer.id);
        setDispatchOffers((prev) => prev.filter((item) => item.id !== offer.id));

        if (action === 'accept') {
          // Immediately push current GPS to /courier/location.php so tracking icon appears right away
          void pushImmediateLocation(submitPt, {
            reason: 'order_accepted',
            courierUserId: courierRef.current.id,
          });
          if (soundEnabledRef.current) playFeedbackChime();
          notify(t(lang, 'dispatchOfferAcceptedToast'), 'success');
          setSelectedShipment(null);
          setFocusedMapTaskId(null);
          setActiveTab('route');
          void loadActiveRoute({ silent: false });
          void loadTasks({ silent: true, queueIfBusy: true });
        } else {
          notify(t(lang, 'dispatchOfferRejectedToast'), 'info');
        }
      } catch (err) {
        const status =
          (err as { status?: number; code?: number })?.status ??
          (err as { code?: number })?.code;
        if (status === 409) {
          dismissedOfferIdsRef.current.add(offer.id);
          setDispatchOffers((prev) => prev.filter((item) => item.id !== offer.id));
          notify(
            lang === 'ar' ? 'تم قبول الطلب من مندوب آخر' : t(lang, 'dispatchOfferTaken'),
            'error'
          );
        } else {
          const msg =
            err instanceof Error && err.message
              ? err.message
              : lang === 'ar'
                ? 'تعذر إرسال الرد على العرض، حاول مرة أخرى'
                : 'Could not send offer response, please retry';
          notify(msg, 'error');
        }
      } finally {
        dispatchRespondInFlightRef.current = false;
        setDispatchRespondingAction(null);
      }
    },
    [courierLocation.lat, courierLocation.lng, lang, loadActiveRoute, loadTasks, notify]
  );

  const handleExpireDispatchOffer = useCallback(
    (offer: DispatchOffer) => {
      dismissedOfferIdsRef.current.add(offer.id);
      setDispatchOffers((prev) => prev.filter((item) => item.id !== offer.id));
      notify(t(lang, 'dispatchOfferExpiredToast'), 'info');
    },
    [lang, notify]
  );

  const handleOpenRouteStopOnMap = useCallback(
    (stop: ActiveRouteStop) => {
      if (!tenantCaps.liveMapEnabled) return;
      if (!isValidCoordPair(stop.lat, stop.lng)) {
        notify(
          lang === 'ar'
            ? 'موقع العميل غير مسجّل — تواصل مع العميل'
            : 'Customer location not saved — contact customer',
          'info'
        );
        return;
      }
      setSelectedShipment(null);
      setFocusedMapTaskId(stop.shipmentTask.id);
      setActiveTab('map');
    },
    [lang, notify, tenantCaps.liveMapEnabled]
  );

  const handleOpenMerchantOnMap = useCallback(
    (stop: ActiveRouteStop) => {
      if (!tenantCaps.liveMapEnabled) return;
      if (!isValidCoordPair(stop.merchantLat, stop.merchantLng)) {
        notify(
          lang === 'ar'
            ? 'موقع التاجر غير مسجّل — تواصل مع التاجر'
            : 'Merchant location not saved — contact merchant',
          'info'
        );
        return;
      }
      setSelectedShipment(null);
      setFocusedMapTaskId(`route-merchant-${stop.id}`);
      setActiveTab('map');
    },
    [lang, notify, tenantCaps.liveMapEnabled]
  );

  const handleConfirmMerchantPickup = useCallback(
    async (stop: ActiveRouteStop, paidOutOfPocketAmount?: number) => {
      if (routePickupInFlightRef.current) return;
      routePickupInFlightRef.current = true;
      setConfirmingRoutePickupId(stop.id);

      // Snapshot previous state for clean rollback if server rejects
      const prevPickedIdsSnapshot = new Set(pickedUpStopIds);
      const prevRouteStopsSnapshot = activeRoute.stops;
      const prevTasksSnapshot = tasks;

      // Optimistic UI: IMMEDIATELY transition Stage 1 (merchant) -> Stage 2 (customer)
      setPickedUpStopIds((prev) => {
        const next = new Set(prev);
        next.add(stop.id);
        next.add(stop.shipmentId);
        return next;
      });
      setActiveRoute((prev) => ({
        ...prev,
        stops: prev.stops.map((s) =>
          s.id === stop.id || s.shipmentId === stop.shipmentId
            ? {
                ...s,
                isPickedUpFromMerchant: true,
                status: 'picked_up',
                statusId: 5,
                paidOutOfPocketAmount: paidOutOfPocketAmount ?? s.paidOutOfPocketAmount,
              }
            : s
        ),
      }));
      setTasks((prev) =>
        prev.map((task) =>
          task.id === stop.shipmentId || task.id === stop.id
            ? { ...task, status: 'picked_up', statusId: 5, category: 'delivery' }
            : task
        )
      );
      // Automatically switch map focus from merchant pin to customer pin
      setFocusedMapTaskId(stop.shipmentTask.id);

      try {
        const freshPt = await captureFreshGps(courierLocation);
        setCourierLocation(freshPt);
        void pushImmediateLocation(freshPt, {
          reason: 'merchant_pickup',
          courierUserId: courier.id,
        });
        await webstackApi.confirmPickup({
          shipment_id: stop.shipmentId,
          tracking_number: stop.trackingNumber,
          courier_user_id: courier.id,
          action: 'confirm_pickup',
          status: 'picked_up',
          status_id: 5,
          received_via: 'manual',
          lat: freshPt.lat,
          lng: freshPt.lng,
          ...(paidOutOfPocketAmount && paidOutOfPocketAmount > 0
            ? { paid_out_of_pocket_amount: paidOutOfPocketAmount }
            : {}),
        });

        if (soundEnabledRef.current) playFeedbackChime();
        notify(
          paidOutOfPocketAmount && paidOutOfPocketAmount > 0
            ? lang === 'ar'
              ? 'تم تأكيد الاستلام وتسجيل المبلغ المدفوع من جيبك في المحفظة'
              : 'Pickup confirmed and out-of-pocket amount logged'
            : t(lang, 'deliveryMerchantPickedUpToast'),
          'success'
        );
        void loadTasks({ silent: true, queueIfBusy: true });
        void loadActiveRoute({ silent: true });
        if (paidOutOfPocketAmount && paidOutOfPocketAmount > 0) {
          void loadWallet({ silent: true });
        }
      } catch (err) {
        // Roll back optimistic Stage 2 transition on failure
        setPickedUpStopIds(prevPickedIdsSnapshot);
        setActiveRoute((prev) => ({ ...prev, stops: prevRouteStopsSnapshot }));
        setTasks(prevTasksSnapshot);
        setFocusedMapTaskId(`route-merchant-${stop.id}`);
        const msg =
          err instanceof Error && err.message
            ? err.message
            : lang === 'ar'
              ? 'تعذر تأكيد الاستلام من التاجر، حاول مرة أخرى'
              : 'Could not confirm merchant pickup, please retry';
        notify(msg, 'error');
      } finally {
        routePickupInFlightRef.current = false;
        setConfirmingRoutePickupId(null);
      }
    },
    [
      activeRoute.stops,
      courier.id,
      courierLocation,
      lang,
      loadActiveRoute,
      loadTasks,
      loadWallet,
      notify,
      pickedUpStopIds,
      tasks,
    ]
  );

  // One-tap Full Delivery in single_map (auto-captures fresh GPS & sends delivered_lat / delivered_lng!)
  const handleQuickFullDelivery = useCallback(
    async (stop: ActiveRouteStop) => {
      if (deliveringStopId) return;
      setDeliveringStopId(stop.id);
      try {
        const candidateId = [stop.shipmentId, stop.shipmentTask?.id, stop.id]
          .map((v) => String(v ?? '').trim().replace(/^batch-/i, ''))
          .find((v) => v && !/^(stop|order)-/i.test(v));
        if (!candidateId) {
          throw new Error(
            lang === 'ar'
              ? 'تعذر تحديد رقم الشحنة (shipment_id) لهذا الطلب'
              : 'Could not determine shipment_id for this order'
          );
        }
        const resolvedShipmentId = /^\d+$/.test(candidateId)
          ? Number(candidateId)
          : candidateId;
        const freshPt = await captureFreshGps(courierLocation);
        setCourierLocation(freshPt);
        await webstackApi.recordDeliveryOutcome({
          shipment_id: resolvedShipmentId,
          tracking_number: stop.trackingNumber,
          courier_user_id: courier.id,
          outcome: 'full_delivered',
          collected_amount: stop.isPrepaid ? 0 : stop.codAmount,
          lat: freshPt.lat,
          lng: freshPt.lng,
          delivered_lat: freshPt.lat,
          delivered_lng: freshPt.lng,
        });

        setActiveRoute((prev) => {
          const nextStops = prev.stops.map((s) =>
            s.id === stop.id || s.shipmentId === stop.shipmentId
              ? {
                  ...s,
                  isCompleted: true,
                  status: 'delivered',
                  statusId: 8,
                  completedAt: new Date().toISOString(),
                }
              : s
          );
          const nextPending = nextStops.find((s) => !s.isCompleted);
          setFocusedMapTaskId(nextPending ? nextPending.shipmentTask.id : null);
          const completedStops = nextStops.filter((s) => s.isCompleted).length;
          return {
            ...prev,
            stops: nextStops,
            completedStops,
            remainingStops: nextStops.length - completedStops,
          };
        });

        if (soundEnabledRef.current) playFeedbackChime();
        notify(
          lang === 'ar'
            ? 'تم تسجيل التسليم بالكامل وحفظ موقع باب العميل بنجاح'
            : 'Delivered in full with doorstep GPS saved',
          'success'
        );
        void loadActiveRoute({ silent: true });
        void loadWallet({ silent: true });
        void loadTasks({ silent: true, queueIfBusy: true });
      } catch (err) {
        const msg =
          err instanceof Error && err.message
            ? err.message
            : lang === 'ar'
              ? 'تعذر حفظ التسليم، حاول مرة أخرى'
              : 'Could not save delivery, please retry';
        notify(msg, 'error');
      } finally {
        setDeliveringStopId(null);
      }
    },
    [courier.id, courierLocation, deliveringStopId, lang, loadActiveRoute, loadTasks, loadWallet, notify]
  );

  // Shifts Actions (book / cancel / start / break / end_break / finish) with immediate GPS push on start & finish
  const handleBookShift = useCallback(
    async (template: ShiftTemplate, mode: 'day' | 'week', dateIso: string) => {
      const key = `${template.id}-${mode}-${dateIso}`;
      setShiftBookingKey(key);
      try {
        await webstackApi.postShift({
          action: 'book',
          courier_user_id: courier.id,
          template_id: template.id,
          booking_mode: mode,
          shift_date: dateIso,
          date: dateIso,
        });
        if (soundEnabledRef.current) playFeedbackChime();
        notify(
          lang === 'ar'
            ? mode === 'week'
              ? 'تم حجز الشفت للأسبوع بالكامل بنجاح'
              : 'تم حجز الشفت بنجاح'
            : 'Shift booked successfully',
          'success'
        );
        await loadShifts({ silent: true });
      } catch (err) {
        if (isEndpointUnavailableError(err)) {
          notify(
            lang === 'ar' ? 'خدمة حجز الشفتات قيد التفعيل على الخادم حالياً' : 'Shift booking not yet active',
            'info'
          );
        } else {
          notify(
            err instanceof Error ? err.message : lang === 'ar' ? 'تعذر حجز الشفت' : 'Could not book shift',
            'error'
          );
        }
      } finally {
        setShiftBookingKey(null);
      }
    },
    [courier.id, lang, loadShifts, notify]
  );

  // Custom flexible shift booking (one or multiple days with start_time & end_time)
  const handleBookCustomShift = useCallback(
    async ({ dates, startTime, endTime }: CustomShiftBookingPayload): Promise<boolean> => {
      if (dates.length === 0) return false;
      const key = `custom-${dates[0]}-${startTime}-${endTime}`;
      setShiftBookingKey(key);
      try {
        let bookedCount = 0;
        let lastError: unknown = null;
        for (const dateIso of dates) {
          try {
            await webstackApi.postShift({
              action: 'book',
              courier_user_id: courier.id,
              shift_date: dateIso,
              date: dateIso,
              start_time: startTime,
              end_time: endTime,
              booking_mode: 'custom',
            });
            bookedCount += 1;
          } catch (err) {
            lastError = err;
          }
        }
        if (bookedCount === 0 && lastError) {
          throw lastError;
        }
        if (soundEnabledRef.current) playFeedbackChime();
        notify(
          lang === 'ar'
            ? bookedCount === dates.length
              ? bookedCount === 1
                ? 'تم حجز الشفت المخصص بنجاح'
                : `تم حجز ${bookedCount} شفتات مخصصة بنجاح`
              : `تم حجز ${bookedCount} من أصل ${dates.length} أيام`
            : `Booked ${bookedCount} of ${dates.length} shift(s)`,
          bookedCount === dates.length ? 'success' : 'info'
        );
        await loadShifts({ silent: true });
        return true;
      } catch (err) {
        if (isEndpointUnavailableError(err)) {
          notify(
            lang === 'ar'
              ? 'خدمة حجز الشفتات قيد التفعيل على الخادم حالياً'
              : 'Shift booking not yet active',
            'info'
          );
        } else {
          notify(
            err instanceof Error
              ? err.message
              : lang === 'ar'
                ? 'تعذر حجز الشفت المخصص'
                : 'Could not book custom shift',
            'error'
          );
        }
        return false;
      } finally {
        setShiftBookingKey(null);
      }
    },
    [courier.id, lang, loadShifts, notify]
  );

  const handleShiftAction = useCallback(
    async (action: 'cancel' | 'start' | 'break' | 'end_break' | 'finish', shiftId?: string) => {
      if (shiftActing) return;
      setShiftActing(true);
      try {
        const targetShiftId = shiftId || shiftsState.currentShift?.id;
        let freshPt = courierLocation;
        if (action === 'start' || action === 'end_break' || action === 'finish') {
          freshPt = await captureFreshGps(courierLocation);
          setCourierLocation(freshPt);
          await pushImmediateLocation(freshPt, {
            reason:
              action === 'start'
                ? 'shift_start'
                : action === 'end_break'
                  ? 'shift_resume'
                  : 'shift_end',
            courierUserId: courier.id,
          });
        }

        await webstackApi.postShift({
          action,
          courier_user_id: courier.id,
          shift_id: targetShiftId,
          ...(action === 'start' || action === 'finish'
            ? { lat: freshPt.lat, lng: freshPt.lng }
            : {}),
        });

        // Optimistic update so UI responds instantaneously
        const now = Date.now();
        setShiftsState((prev) => {
          if (action === 'cancel') {
            return {
              ...prev,
              bookedShifts: prev.bookedShifts.map((b) =>
                b.id === targetShiftId
                  ? { ...b, status: 'ended' as const, isCancelled: true, rawStatus: 'cancelled' }
                  : b
              ),
              currentShift:
                prev.currentShift && prev.currentShift.id === targetShiftId
                  ? {
                      ...prev.currentShift,
                      status: 'ended' as const,
                      isCancelled: true,
                      rawStatus: 'cancelled',
                    }
                  : prev.currentShift,
            };
          }
          const base = prev.currentShift || {
            id: targetShiftId || 'local-shift',
            name: lang === 'ar' ? 'الشفت الحالي' : 'Current Shift',
            shiftDate: new Date().toISOString().slice(0, 10),
            startTime: '--:--',
            endTime: '--:--',
            status: 'not_started' as const,
          };
          if (action === 'start') {
            return { ...prev, currentShift: { ...base, status: 'active', startedAtMs: now, endedAtMs: null } };
          }
          if (action === 'break') {
            return { ...prev, currentShift: { ...base, status: 'on_break', breakStartedAtMs: now } };
          }
          if (action === 'end_break') {
            const addedBreak = base.breakStartedAtMs
              ? Math.floor((now - base.breakStartedAtMs) / 1000)
              : 0;
            return {
              ...prev,
              currentShift: {
                ...base,
                status: 'active',
                breakStartedAtMs: null,
                totalBreakSeconds: (base.totalBreakSeconds || 0) + addedBreak,
              },
            };
          }
          return { ...prev, currentShift: { ...base, status: 'ended', endedAtMs: now } };
        });

        if (soundEnabledRef.current) playFeedbackChime();
        notify(
          lang === 'ar'
            ? action === 'start'
              ? 'تم بدء الشفت وتفعيل التتبع'
              : action === 'break'
                ? 'تم بدء الاستراحة'
                : action === 'end_break'
                  ? 'تمت العودة من الاستراحة'
                  : action === 'cancel'
                    ? 'تم إلغاء حجز الشفت بنجاح'
                    : 'تم إنهاء الشفت وحفظ آخر موقع GPS'
            : 'Shift updated successfully',
          'success'
        );
        void loadShifts({ silent: true });
      } catch (err) {
        if (isEndpointUnavailableError(err)) {
          notify(
            lang === 'ar' ? 'خدمة الشفتات قيد التفعيل على الخادم حالياً' : 'Shifts endpoint not yet active',
            'info'
          );
        } else {
          notify(
            err instanceof Error ? err.message : lang === 'ar' ? 'تعذر تحديث حالة الشفت' : 'Shift action failed',
            'error'
          );
        }
      } finally {
        setShiftActing(false);
      }
    },
    [courier.id, courierLocation, lang, loadShifts, notify, shiftActing, shiftsState.currentShift?.id]
  );

  // Emergency SOS with fresh GPS -> POST /courier/sos_handoff.php (action: 'sos')
  const handleSendSos = useCallback(
    async ({
      reason,
      message,
      shipmentId,
      batchId,
    }: {
      reason: SosReason;
      message: string;
      shipmentId?: string;
      batchId?: string;
    }): Promise<boolean> => {
      setSosSubmitting(true);
      try {
        const freshPt = await captureFreshGps(courierLocation);
        setCourierLocation(freshPt);
        await webstackApi.sosHandoff({
          action: 'sos',
          courier_user_id: courier.id,
          reason,
          message: message || undefined,
          shipment_id: shipmentId,
          batch_id: batchId,
          lat: freshPt.lat,
          lng: freshPt.lng,
        });
        if (soundEnabledRef.current) playDispatchOfferAlert();
        notify(
          lang === 'ar' ? 'تم إرسال بلاغ الطوارئ وموقعك الحالي للإدارة' : 'SOS alert sent with live GPS',
          'success'
        );
        return true;
      } catch (err) {
        if (isEndpointUnavailableError(err)) {
          notify(
            lang === 'ar' ? 'خدمة بلاغات الطوارئ قيد التفعيل على الخادم حالياً' : 'SOS endpoint not yet active',
            'info'
          );
        } else {
          notify(
            err instanceof Error ? err.message : lang === 'ar' ? 'تعذر إرسال بلاغ الطوارئ' : 'Could not send SOS',
            'error'
          );
        }
        return false;
      } finally {
        setSosSubmitting(false);
      }
    },
    [courier.id, courierLocation, lang, notify]
  );

  // Rescue Transfer / OTP Confirm / Merchant Return -> POST /courier/sos_handoff.php
  const handleSubmitHandoff = useCallback(
    async (payload: SosHandoffSubmitPayload): Promise<boolean> => {
      setOtpSubmitting(true);
      try {
        const freshPt = await captureFreshGps(courierLocation);
        await webstackApi.sosHandoff({
          action: payload.action,
          courier_user_id: courier.id,
          shipment_id: payload.shipmentId,
          batch_id: payload.batchId,
          to_courier_id: payload.toCourierId,
          otp_code: payload.otpCode,
          reason: payload.reason,
          lat: freshPt.lat,
          lng: freshPt.lng,
        });
        setRescueLogs((prev) => [
          {
            id: `handoff-${Date.now()}`,
            type: payload.action === 'return_merchant' ? 'merchant_return' : 'rescue_transfer',
            trackingNumber: payload.shipmentId || payload.batchId || '-',
            status: payload.action === 'create_rescue' ? 'pending' : 'completed',
            statusLabel:
              payload.action === 'confirm_rescue'
                ? lang === 'ar'
                  ? 'تم تأكيد الإنقاذ بـ OTP'
                  : 'Rescue OTP Confirmed'
                : payload.action === 'create_rescue'
                  ? lang === 'ar'
                    ? `طلب تحويل إنقاذ للمندوب ${payload.toCourierId || ''}`.trim()
                    : `Rescue requested to ${payload.toCourierId || ''}`.trim()
                  : lang === 'ar'
                    ? 'تم تسجيل مرتجع للتاجر'
                    : 'Merchant return recorded',
            counterpartName: payload.toCourierId || undefined,
            notes: payload.reason || undefined,
            createdAt: new Date().toLocaleTimeString(lang === 'ar' ? 'ar-EG' : 'en-US', {
              hour: '2-digit',
              minute: '2-digit',
            }),
          },
          ...prev,
        ]);
        if (soundEnabledRef.current) playFeedbackChime();
        notify(
          lang === 'ar'
            ? payload.action === 'confirm_rescue'
              ? 'تم تأكيد استلام الإنقاذ بكود OTP بنجاح'
              : payload.action === 'create_rescue'
                ? 'تم إنشاء طلب تحويل الإنقاذ بنجاح'
                : 'تم تسجيل المرتجع للتاجر بنجاح'
            : 'Operation completed successfully',
          'success'
        );
        void loadActiveRoute({ silent: true });
        void loadTasks({ silent: true, queueIfBusy: true });
        return true;
      } catch (err) {
        if (isEndpointUnavailableError(err)) {
          notify(
            lang === 'ar' ? 'خدمة الإنقاذ والمرتجع قيد التفعيل على الخادم حالياً' : 'Handoff endpoint not yet active',
            'info'
          );
        } else {
          notify(
            err instanceof Error
              ? err.message
              : lang === 'ar'
                ? 'تعذر تنفيذ العملية، تأكد من البيانات وحاول مجدداً'
                : 'Operation failed',
            'error'
          );
        }
        return false;
      } finally {
        setOtpSubmitting(false);
      }
    },
    [courier.id, courierLocation, lang, loadActiveRoute, loadTasks, notify]
  );

  const handleOpenOutcomeWithMode = useCallback(
    (shipment: ShipmentTask, initialMode: DeliveryOutcome = 'delivered') => {
      setOutcomeInitialMode(initialMode);
      setOutcomeTarget(shipment);
    },
    []
  );

  const handleRefreshActiveRoute = useCallback(() => {
    if (activeRouteInFlightRef.current) return;
    const now = Date.now();
    if (now - lastManualRefreshAtRef.current < 3000) return;
    lastManualRefreshAtRef.current = now;
    setRefreshCooldown(true);
    if (cooldownTimerRef.current !== null) {
      window.clearTimeout(cooldownTimerRef.current);
    }
    cooldownTimerRef.current = window.setTimeout(() => {
      setRefreshCooldown(false);
      cooldownTimerRef.current = null;
    }, 3000);
    void loadActiveRoute({ silent: false });
    void loadTasks({ silent: true, queueIfBusy: true });
    if (isSingleMapDelivery) {
      void loadCustody({ silent: true, queueIfBusy: true });
      void loadPendingReturns({ silent: true });
    }
  }, [loadActiveRoute, loadTasks, loadCustody, loadPendingReturns, isSingleMapDelivery]);

  const handleOpenTaskOnMap = useCallback(
    (task: ShipmentTask) => {
      if (!tenantCaps.liveMapEnabled) return;
      if (task.lat === null || task.lng === null) {
        notify(
          lang === 'ar'
            ? 'لا تتوفر إحداثيات موقع لهذا التاجر حالياً'
            : 'No location coordinates available for this merchant yet',
          'info'
        );
        return;
      }
      setSelectedShipment(null);
      setFocusedMapTaskId(task.id);
      setActiveTab('map');
    },
    [lang, notify, tenantCaps.liveMapEnabled]
  );

  const handleConfirmTransferHandoff = async (handoff: TransferHandoff) => {
    if (confirmingHandoffId) return;
    const isReceiver = handoff.role === 'receiver';
    if (!isReceiver && handoff.handoffStage === 'awaiting_receiver_confirm') {
      return;
    }

    setConfirmingHandoffId(handoff.id);
    const rawTransferId = handoff.transferId || handoff.id.replace(/^handoff-/, '');
    const action = isReceiver ? 'confirm_receive' : 'confirm_handover';

    try {
      const response = await webstackApi.confirmTransfer({
        transfer_id: rawTransferId,
        action,
        lat: courierLocation.lat,
        lng: courierLocation.lng,
      });

      const resData = response?.data ?? response ?? {};
      const nextStage = String(resData.handoff_stage ?? response?.handoff_stage ?? '')
        .trim()
        .toLowerCase();

      if (isReceiver) {
        confirmedReceivedTransferIdsRef.current.add(handoff.id);
        setTransferHandoffs((prev) => prev.filter((item) => item.id !== handoff.id));
        setFocusedMapTaskId((prev) => (prev === handoff.id ? null : prev));

        const shipmentsCount = Math.max(
          handoff.shipmentsCount || 0,
          handoff.shipments?.length || 0,
          1
        );
        const previewCodes = (handoff.shipments || [])
          .slice(0, 3)
          .map((s) => `#${s.trackingNumber}`)
          .join('، ');
        const receivedParcel: CustodyParcel = {
          id: `transfer-custody-${rawTransferId}`,
          trackingNumber: handoff.trackingNumber,
          type: 'transfer_received',
          typeLabelAr: 'بوليصة نقل مستلمة — للتسليم إلى الفرع',
          typeLabelEn: 'Received Transfer — For Branch Handover',
          summaryAr: `${shipmentsCount} شحنة مستلمة${previewCodes ? ` (${previewCodes})` : ''}`,
          summaryEn: `${shipmentsCount} received shipment(s)${previewCodes ? ` (${previewCodes})` : ''}`,
          metaAr: `${handoff.sourceBranchName ? `من ${handoff.sourceBranchName} • ` : ''}للتسليم إلى ${handoff.targetBranchName || 'الفرع'}`,
          metaEn: `${handoff.sourceBranchName ? `From ${handoff.sourceBranchName} • ` : ''}Handover to ${handoff.targetBranchName || 'Branch'}`,
          pieces: shipmentsCount,
        };
        setReceivedTransfersCustody((prev) => {
          const key = handoff.trackingNumber.toUpperCase();
          if (prev.some((p) => p.trackingNumber.toUpperCase() === key)) return prev;
          return [receivedParcel, ...prev];
        });

        if (soundEnabled) playFeedbackChime();
        notify(
          t(lang, 'handoverReceivedSuccessToast', { code: handoff.trackingNumber }),
          'success'
        );
      } else if (nextStage === 'completed' || resData.completed === true) {
        setTransferHandoffs((prev) => prev.filter((item) => item.id !== handoff.id));
        setFocusedMapTaskId((prev) => (prev === handoff.id ? null : prev));
        if (soundEnabled) playFeedbackChime();
        notify(t(lang, 'handoffConfirmedToast'), 'success');
      } else {
        setTransferHandoffs((prev) =>
          prev.map((item) =>
            item.id === handoff.id
              ? {
                  ...item,
                  handoffStage: 'awaiting_receiver_confirm',
                  status: 'awaiting_receiver_confirm',
                }
              : item
          )
        );
        if (soundEnabled) playFeedbackChime();
        notify(t(lang, 'handoverSentToast'), 'success');
      }

      lastSyncAtRef.current = Date.now();
      loadTasks({ silent: true, queueIfBusy: true });
      loadCustody({ silent: true, queueIfBusy: true });
    } catch (err) {
      const msg =
        err instanceof Error && err.message
          ? err.message
          : lang === 'ar'
            ? 'تعذر تأكيد تسليم/استلام بوليصة نقل الفروع'
            : 'Could not confirm branch transfer handoff';
      notify(msg, 'error');
    } finally {
      setConfirmingHandoffId(null);
    }
  };

  const handleOpenTransferOnMap = useCallback(
    (handoff: TransferHandoff) => {
      if (!tenantCaps.liveMapEnabled || !tenantCaps.branchTransferEnabled) return;
      const hasCounterpartCoords =
        typeof handoff.counterpartLat === 'number' &&
        typeof handoff.counterpartLng === 'number' &&
        !Number.isNaN(handoff.counterpartLat) &&
        !Number.isNaN(handoff.counterpartLng);
      const hasBranchCoords =
        typeof handoff.targetBranchLat === 'number' &&
        typeof handoff.targetBranchLng === 'number' &&
        !Number.isNaN(handoff.targetBranchLat) &&
        !Number.isNaN(handoff.targetBranchLng);

      if (!hasCounterpartCoords && !hasBranchCoords) {
        notify(
          lang === 'ar'
            ? 'لا تتوفر إحداثيات لموقع الفرع أو المندوب المقابل حالياً'
            : 'No coordinates available for this branch or counterpart courier yet',
          'info'
        );
        return;
      }
      setSelectedShipment(null);
      setFocusedMapTaskId(handoff.id);
      setActiveTab('map');
    },
    [lang, notify, tenantCaps.liveMapEnabled, tenantCaps.branchTransferEnabled]
  );

  const handleOpenMerchantReturnOnMap = useCallback(
    (batch: MerchantReturnBatch) => {
      if (!tenantCaps.liveMapEnabled) return;
      if (batch.lat === null || batch.lng === null) {
        notify(
          lang === 'ar'
            ? 'لا تتوفر إحداثيات موقع لهذا التاجر حالياً'
            : 'No location coordinates available for this merchant yet',
          'info'
        );
        return;
      }
      setSelectedShipment(null);
      setFocusedMapTaskId(batch.id);
      setActiveTab('map');
    },
    [lang, notify, tenantCaps.liveMapEnabled]
  );

  // Merge confirmed status_id = 5 pickup orders into Custody parcels automatically.
  // Status 4 (awaiting pickup) is NEVER included; once warehouse receives them (status 6 / removed by server), they vanish automatically.
  const effectiveCustody = useMemo<CustodySummary>(() => {
    const existingTracking = new Set(
      custody.pendingParcels.map((p) => p.trackingNumber.toUpperCase())
    );
    const confirmedPickups: CustodyParcel[] = [];

    tasks.forEach((task) => {
      if (task.category !== 'pickup') return;
      const isInCourierCustody =
        task.statusId === 5 || task.status === 'picked_up' || task.status === 'in_custody';
      if (!isInCourierCustody) return;

      const code = task.batchCode || task.trackingNumber;
      if (existingTracking.has(code.toUpperCase())) return;
      existingTracking.add(code.toUpperCase());

      const count = Math.max(
        task.shipmentsCount ?? 0,
        task.batchShipments?.length ?? 0,
        task.itemsCount ?? 1
      );

      confirmedPickups.push({
        id: `pickup-custody-${task.id}`,
        trackingNumber: code,
        type: 'pickup_in_custody',
        typeLabelAr: 'بيك أب في عهدتي — مطلوب للمخزن',
        typeLabelEn: 'Pickup In Custody — Warehouse Due',
        summaryAr: `${count} شحنة مستلمة من التاجر (${task.merchantName || task.customerName})`,
        summaryEn: `${count} shipment(s) picked up from ${task.merchantName || task.customerName}`,
        metaAr:
          task.receivedVia === 'qr'
            ? 'تم الاستلام عبر مسح QR • مطلوب تسليمها للمخزن'
            : 'مطلوب تسليمها لأمين المخزن (حالة 5)',
        metaEn:
          task.receivedVia === 'qr'
            ? 'Received via QR scan • Handover to warehouse'
            : 'Pending warehouse handover (Status 5)',
        pieces: count,
      });
    });

    const confirmedReceivedTransfers = receivedTransfersCustody.filter((p) => {
      const key = p.trackingNumber.toUpperCase();
      if (existingTracking.has(key)) return false;
      existingTracking.add(key);
      return true;
    });

    return {
      ...custody,
      pendingParcels: [...confirmedReceivedTransfers, ...confirmedPickups, ...custody.pendingParcels],
    };
  }, [custody, tasks, receivedTransfersCustody]);

  const mapTasks = useMemo(() => {
    if (!tenantCaps.instantDispatchActive || activeRoute.stops.length === 0) {
      return tasks;
    }
    const existingIds = new Set(tasks.map((item) => item.id));
    const extras: ShipmentTask[] = [];
    activeRoute.stops.forEach((stop) => {
      if (stop.isCompleted) return;
      const isPickedUp =
        stop.isPickedUpFromMerchant ||
        pickedUpStopIds.has(stop.id) ||
        pickedUpStopIds.has(stop.shipmentId);
      // Only expose customer pin on the map AFTER pickup is confirmed from merchant
      if (isPickedUp && !existingIds.has(stop.shipmentTask.id)) {
        extras.push(stop.shipmentTask);
      }
      // Always expose merchant pickup pin so "فتح موقع التاجر على الخريطة" focuses cleanly
      if (
        typeof stop.merchantLat === 'number' &&
        typeof stop.merchantLng === 'number' &&
        Number.isFinite(stop.merchantLat) &&
        Number.isFinite(stop.merchantLng)
      ) {
        extras.push({
          ...stop.shipmentTask,
          id: `route-merchant-${stop.id}`,
          category: 'pickup',
          customerName: stop.merchantName || stop.customerName,
          customerPhone: stop.merchantPhone || '',
          address: stop.merchantAddress || '',
          lat: stop.merchantLat,
          lng: stop.merchantLng,
        });
      }
    });
    return extras.length > 0 ? [...tasks, ...extras] : tasks;
  }, [tenantCaps.instantDispatchActive, activeRoute.stops, tasks, pickedUpStopIds]);

  if (!isAuthenticated) {
    return (
      <>
        <ToastBanner toast={toast} />
        <LoginScreen
          lang={lang}
          tenantSlug={tenantSlug}
          branding={tenantBranding}
          brandingLoading={brandingLoading}
          onToggleLanguage={setLang}
          onLoginSubmit={handleLoginSubmit}
        />
        <UpdatePromptModal
          update={availableUpdate}
          lang={lang}
          onDismiss={() => setDismissedUpdateCode(availableUpdate?.versionCode || 0)}
        />
      </>
    );
  }

  const activeCurrencySymbol =
    apiCurrencySymbol ||
    custody.currencySymbol ||
    courier.currencySymbol ||
    tenantBranding?.currencySymbol ||
    t(lang, 'currency');

  const visibleTransferHandoffs = tenantCaps.branchTransferEnabled ? transferHandoffs : [];

  const pendingTaskCount =
    tasks.filter((item) => {
      if (item.category === 'returns') return false;
      if (isSingleMapDelivery) {
        return item.category === 'delivery' && item.status !== 'delivered' && item.statusId !== 8;
      }
      return item.category === 'pickup' || (item.status !== 'delivered' && item.statusId !== 8);
    }).length +
    (isSingleMapDelivery ? 0 : merchantReturnBatches.length + visibleTransferHandoffs.length);

  const activeOffer =
    isSingleMapDelivery || tenantCaps.instantDispatchActive ? dispatchOffers[0] || null : null;
  currentlyShownOfferIdRef.current = activeOffer?.id || null;

  const headerTitle = selectedShipment
    ? selectedShipment.category === 'pickup'
      ? t(lang, 'titlePickupBatch')
      : t(lang, 'titleDetails')
    : isSingleMapDelivery
      ? activeTab === 'route'
        ? lang === 'ar'
          ? 'الطلبات'
          : 'Orders'
        : activeTab === 'map'
          ? lang === 'ar'
            ? 'الخريطة'
            : 'Map'
          : activeTab === 'shifts'
            ? lang === 'ar'
              ? 'الشفتات'
              : 'Shifts'
            : activeTab === 'wallet'
              ? lang === 'ar'
                ? 'المحفظة'
                : 'Wallet'
              : t(lang, 'titleProfile')
      : activeTab === 'tasks'
        ? t(lang, 'titleTasks')
        : activeTab === 'route' && tenantCaps.instantDispatchActive
          ? t(lang, 'titleRoute')
          : activeTab === 'map' && tenantCaps.liveMapEnabled
            ? t(lang, 'titleMap')
            : activeTab === 'custody'
              ? t(lang, 'titleCustody')
              : t(lang, 'titleProfile');

  return (
    <div className="min-h-dvh w-full bg-surface text-on-surface flex flex-col overflow-x-hidden">
      <ToastBanner toast={toast} />

      <AppHeader
        title={headerTitle}
        courier={courier}
        branding={tenantBranding}
        tenantSlug={tenantSlug}
        brandingLoading={brandingLoading}
        lang={lang}
        isOnline={isOnline}
        showBack={Boolean(selectedShipment)}
        showEmergencyBtn={isSingleMapDelivery}
        onEmergencyClick={() => setEmergencyOpen(true)}
        onBack={() => setSelectedShipment(null)}
        onAvatarClick={() => {
          setSelectedShipment(null);
          setActiveTab('profile');
        }}
      />

      <main className="flex-1 w-full pt-15 min-w-0">
        {selectedShipment ? (
          selectedShipment.category === 'pickup' ? (
            <PickupBatchScreen
              batch={selectedShipment}
              lang={lang}
              loading={detailsLoading}
              submitting={confirmingPickupId === selectedShipment.id}
              liveMapEnabled={tenantCaps.liveMapEnabled}
              onOpenOnMap={handleOpenTaskOnMap}
              onConfirmPickup={handleConfirmPickup}
            />
          ) : (
            <ShipmentDetailsScreen
              shipment={selectedShipment}
              currencySymbol={selectedShipment.currencySymbol || activeCurrencySymbol}
              lang={lang}
              loading={detailsLoading}
              liveMapEnabled={tenantCaps.liveMapEnabled}
              onOpenOutcomeSheet={() => handleOpenOutcomeWithMode(selectedShipment, 'delivered')}
            />
          )
        ) : isSingleMapDelivery && activeTab === 'route' ? (
          <DeliveryOrdersScreen
            route={activeRoute}
            directTasks={tasks}
            currencySymbol={activeCurrencySymbol}
            courierLocation={courierLocation}
            lang={lang}
            isOnline={isOnline}
            loading={activeRouteLoading}
            refreshCooldown={refreshCooldown}
            financialRoutingMode={walletState.financialRoutingMode}
            confirmingPickupStopId={confirmingRoutePickupId}
            deliveringStopId={deliveringStopId}
            pickedUpStopIds={pickedUpStopIds}
            merchantReturnGroups={singleMapMerchantReturnGroups}
            requestingMerchantReturnKey={requestingMerchantReturnKey}
            onRequestMerchantReturn={handleRequestMerchantReturn}
            onNotify={notify}
            onRefresh={handleRefreshActiveRoute}
            onOpenOnMap={handleOpenRouteStopOnMap}
            onOpenMerchantOnMap={handleOpenMerchantOnMap}
            onConfirmMerchantPickup={handleConfirmMerchantPickup}
            onQuickFullDelivery={handleQuickFullDelivery}
            onOpenOutcomeSheet={handleOpenOutcomeWithMode}
          />
        ) : isSingleMapDelivery && activeTab === 'map' && tenantCaps.liveMapEnabled ? (
          <Suspense
            fallback={
              <div className="w-full h-[calc(100dvh-60px-68px)] flex items-center justify-center bg-surface text-on-surface-variant text-sm font-bold">
                {lang === 'ar' ? 'جاري تحميل الخريطة السريعة...' : 'Loading Map...'}
              </div>
            }
          >
            <DeliveryMapScreen
              route={activeRoute}
              directTasks={tasks}
              courierLocation={courierLocation}
              currencySymbol={activeCurrencySymbol}
              lang={lang}
              soundEnabled={soundEnabled}
              onToggleSound={handleToggleSound}
              focusedStopId={focusedMapTaskId}
              pickedUpStopIds={pickedUpStopIds}
              confirmingPickupStopId={confirmingRoutePickupId}
              deliveringStopId={deliveringStopId}
              onClearFocusedStop={() => setFocusedMapTaskId(null)}
              onRefresh={handleRefreshActiveRoute}
              onConfirmMerchantPickup={handleConfirmMerchantPickup}
              onQuickFullDelivery={handleQuickFullDelivery}
              onOpenOutcomeSheet={handleOpenOutcomeWithMode}
            />
          </Suspense>
        ) : isSingleMapDelivery && activeTab === 'shifts' ? (
          <ShiftsScreen
            shifts={shiftsState}
            currencySymbol={activeCurrencySymbol}
            lang={lang}
            loading={shiftsLoading}
            acting={shiftActing}
            bookingKey={shiftBookingKey}
            onRefresh={() => void loadShifts()}
            onBookShift={handleBookShift}
            onBookCustomShift={handleBookCustomShift}
            onShiftAction={handleShiftAction}
          />
        ) : isSingleMapDelivery && activeTab === 'wallet' ? (
          <WalletScreen
            wallet={walletState}
            currencySymbol={activeCurrencySymbol}
            lang={lang}
            loading={walletLoading}
            onRefresh={() => void loadWallet()}
          />
        ) : activeTab === 'tasks' ? (
          <TasksScreen
            courier={courier}
            tasks={tasks}
            merchantReturnBatches={merchantReturnBatches}
            transferHandoffs={visibleTransferHandoffs}
            cashCustody={effectiveCustody.totalCodCash}
            currencySymbol={activeCurrencySymbol}
            courierLocation={courierLocation}
            isOnline={isOnline}
            loading={tasksLoading}
            refreshCooldown={refreshCooldown}
            deliveringMerchantBatchId={deliveringMerchantBatchId}
            confirmingHandoffId={confirmingHandoffId}
            liveMapEnabled={tenantCaps.liveMapEnabled}
            branchTransferEnabled={tenantCaps.branchTransferEnabled}
            showBranchLabel={tenantCaps.showBranchLabel}
            singleMapDeliveryMode={isSingleMapDelivery}
            lang={lang}
            onRefresh={() => handleManualRefresh('tasks')}
            onSelectShipment={handleOpenShipmentDetails}
            onOpenOnMap={handleOpenTaskOnMap}
            onOpenTransferOnMap={handleOpenTransferOnMap}
            onConfirmTransferHandoff={handleConfirmTransferHandoff}
            onOpenMerchantReturnOnMap={handleOpenMerchantReturnOnMap}
            onDeliverMerchantReturnBatch={handleDeliverMerchantReturnBatch}
          />
        ) : activeTab === 'map' && tenantCaps.liveMapEnabled ? (
          <SmartMapScreen
            tasks={mapTasks}
            merchantReturnBatches={merchantReturnBatches}
            transferHandoffs={visibleTransferHandoffs}
            branchTarget={tenantCaps.branchTransferEnabled ? branchTarget : null}
            shouldReturnToBranch={tenantCaps.branchTransferEnabled ? shouldReturnToBranch : false}
            nearBranchSuggestion={tenantCaps.branchTransferEnabled ? nearBranchSuggestion : false}
            currencySymbol={activeCurrencySymbol}
            courierLocation={courierLocation}
            loading={tasksLoading}
            refreshCooldown={refreshCooldown}
            onRefresh={() => handleManualRefresh('tasks')}
            lang={lang}
            theme={theme}
            focusedTaskId={focusedMapTaskId}
            confirmingHandoffId={confirmingHandoffId}
            onClearFocusedTask={() => setFocusedMapTaskId(null)}
            onOpenShipmentDetails={handleOpenShipmentDetails}
            onOpenOutcomeDirect={(shipment) => handleOpenOutcomeWithMode(shipment, 'delivered')}
            onConfirmTransferHandoff={handleConfirmTransferHandoff}
            onNotify={notify}
          />
        ) : activeTab === 'custody' ? (
          <CustodyScreen
            custody={effectiveCustody}
            currencySymbol={effectiveCustody.currencySymbol || activeCurrencySymbol}
            lang={lang}
            loading={custodyLoading}
            refreshCooldown={refreshCooldown}
            singleMapMode={isSingleMapDelivery}
            courierLocation={courierLocation}
            merchantReturnGroups={isSingleMapDelivery ? singleMapMerchantReturnGroups : undefined}
            requestingMerchantReturnKey={isSingleMapDelivery ? requestingMerchantReturnKey : null}
            onRequestMerchantReturn={isSingleMapDelivery ? handleRequestMerchantReturn : undefined}
            onNotify={notify}
            onRefresh={() => handleManualRefresh('custody')}
          />
        ) : (
          <ProfileScreen
            courier={courier}
            currencySymbol={activeCurrencySymbol}
            showBranchLabel={tenantCaps.showBranchLabel}
            lang={lang}
            theme={theme}
            soundEnabled={soundEnabled}
            onChangeLanguage={setLang}
            onToggleTheme={() => setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'))}
            onToggleSound={handleToggleSound}
            onLogout={handleLogout}
          />
        )}
      </main>

      {!selectedShipment && (
        <BottomNav
          activeTab={activeTab}
          lang={lang}
          pendingCount={pendingTaskCount}
          liveMapEnabled={tenantCaps.liveMapEnabled}
          dispatchActive={isSingleMapDelivery || tenantCaps.instantDispatchActive}
          singleMapMode={isSingleMapDelivery}
          activeRouteCount={activeRoute.remainingStops}
          onChange={(tab) => {
            setSelectedShipment(null);
            setActiveTab(tab);
            if (tab === 'route' && (isSingleMapDelivery || tenantCaps.instantDispatchActive)) {
              void loadActiveRoute({ silent: activeRoute.stops.length > 0 });
            }
            if (tab === 'shifts' && isSingleMapDelivery) {
              void loadShifts({ silent: shiftsState.templates.length > 0 });
            }
            if (tab === 'wallet' && isSingleMapDelivery) {
              void loadWallet({ silent: walletState.transactions.length > 0 });
            }
          }}
        />
      )}

      {/* Talabat-style Instant Dispatch Offer Popup (ONLY single_map) */}
      {(isSingleMapDelivery || tenantCaps.instantDispatchActive) && (
        <DispatchOfferModal
          offer={activeOffer}
          currencySymbol={activeCurrencySymbol}
          lang={lang}
          submittingAction={dispatchRespondingAction}
          financialRoutingMode={walletState.financialRoutingMode}
          onRespond={handleRespondDispatchOffer}
          onExpire={handleExpireDispatchOffer}
        />
      )}

      {/* Emergency SOS & Rescue/Return OTP Modal (ONLY single_map) */}
      {isSingleMapDelivery && (
        <EmergencyOtpModal
          open={emergencyOpen}
          lang={lang}
          rescueLogs={rescueLogs}
          sosSubmitting={sosSubmitting}
          otpSubmitting={otpSubmitting}
          onClose={() => setEmergencyOpen(false)}
          onSendSos={handleSendSos}
          onSubmitHandoff={handleSubmitHandoff}
        />
      )}

      {/* Shared Record Delivery Outcome Bottom Sheet */}
      <OutcomeBottomSheet
        open={Boolean(outcomeTarget)}
        shipment={outcomeTarget}
        currencySymbol={outcomeTarget?.currencySymbol || activeCurrencySymbol}
        courierLocation={courierLocation}
        lang={lang}
        submitting={outcomeSubmitting}
        initialOutcome={outcomeInitialMode}
        onClose={() => setOutcomeTarget(null)}
        onSubmit={handleOutcomeSubmit}
        onNotify={notify}
      />

      {/* Play Store-style In-App Auto-Update Modal (Android Native only) */}
      <UpdatePromptModal
        update={availableUpdate}
        lang={lang}
        onDismiss={() => setDismissedUpdateCode(availableUpdate?.versionCode || 0)}
      />
    </div>
  );
}
