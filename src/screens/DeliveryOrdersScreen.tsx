import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowLeftRight,
  Banknote,
  Check,
  CheckCircle2,
  Clock,
  Compass,
  ExternalLink,
  Loader2,
  Lock,
  MapPin,
  MessageCircle,
  Navigation,
  Package,
  PackageCheck,
  Phone,
  RefreshCw,
  RotateCcw,
  Route,
  Store,
  User,
  Wallet,
  WifiOff,
  XCircle,
} from 'lucide-react';
import {
  ActiveRouteStop,
  ActiveRouteSummary,
  DeliveryOutcome,
  FinancialRoutingMode,
  GeoPoint,
  Language,
  MerchantReturnGroup,
  MerchantReturnGroupItem,
  ShipmentTask,
} from '../types/courier';
import { MerchantReturnsSection } from '../components/MerchantReturnsSection';
import { buildGoogleMapsUrl, formatDistance, formatWhatsAppUrl } from '../utils/geo';
import { formatMoney } from '../utils/formatMoney';
import { isTodayLocalDateString } from '../utils/deliveryAdapters';
import { formatAreaWithNeighborhood } from '../utils/apiAdapters';
import {
  isValidCoordPair,
  mergeActiveRouteAndDirectTasks,
} from '../utils/dispatchAdapters';

interface DeliveryOrdersScreenProps {
  route: ActiveRouteSummary;
  directTasks?: ShipmentTask[];
  currencySymbol: string;
  courierLocation?: GeoPoint;
  lang: Language;
  isOnline: boolean;
  loading: boolean;
  refreshCooldown: boolean;
  financialRoutingMode: FinancialRoutingMode;
  confirmingPickupStopId?: string | null;
  deliveringStopId?: string | null;
  pickedUpStopIds?: Set<string>;
  merchantReturnGroups?: MerchantReturnGroup[];
  requestingMerchantReturnKey?: string | null;
  onRequestMerchantReturn?: (
    group: MerchantReturnGroup,
    selectedItems?: MerchantReturnGroupItem[]
  ) => void;
  onNotify?: (text: string, variant?: 'success' | 'info' | 'error') => void;
  onRefresh: () => void;
  onOpenOnMap: (stop: ActiveRouteStop) => void;
  onOpenMerchantOnMap: (stop: ActiveRouteStop) => void;
  onConfirmMerchantPickup: (stop: ActiveRouteStop, paidOutOfPocketAmount?: number) => void;
  onQuickFullDelivery: (stop: ActiveRouteStop) => void;
  onOpenOutcomeSheet: (shipment: ShipmentTask, initialOutcome: DeliveryOutcome) => void;
}

function formatWaitDuration(startedAtMs: number, nowMs: number): string {
  const sec = Math.max(0, Math.floor((nowMs - startedAtMs) / 1000));
  const mins = Math.floor(sec / 60);
  const remSec = sec % 60;
  const hrs = Math.floor(mins / 60);
  const remMins = mins % 60;
  if (hrs > 0) {
    return `${hrs}:${String(remMins).padStart(2, '0')}:${String(remSec).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(remSec).padStart(2, '0')}`;
}

export const DeliveryOrdersScreen: React.FC<DeliveryOrdersScreenProps> = ({
  route,
  directTasks,
  currencySymbol,
  courierLocation,
  lang,
  isOnline,
  loading,
  refreshCooldown,
  financialRoutingMode,
  confirmingPickupStopId = null,
  deliveringStopId = null,
  pickedUpStopIds,
  merchantReturnGroups = [],
  requestingMerchantReturnKey = null,
  onRequestMerchantReturn,
  onNotify,
  onRefresh,
  onOpenOnMap,
  onOpenMerchantOnMap,
  onConfirmMerchantPickup,
  onQuickFullDelivery,
  onOpenOutcomeSheet,
}) => {
  const [sectionTab, setSectionTab] = useState<'active' | 'merchant_returns'>('active');
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [outOfPocketChecked, setOutOfPocketChecked] = useState<Record<string, boolean>>({});
  const [outOfPocketAmount, setOutOfPocketAmount] = useState<Record<string, string>>({});
  const [localWaitStartMap, setLocalWaitStartMap] = useState<Record<string, number>>({});

  // Live 1-second ticker for merchant waiting timers
  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  // Merge active stops from /courier/active_route.php AND unbatched active orders from /courier/tasks.php
  const todayStops = useMemo(() => {
    return mergeActiveRouteAndDirectTasks(route.stops, directTasks, (stop) => {
      if (!stop.isCompleted) return true;
      return isTodayLocalDateString(stop.completedAt || stop.createdAt);
    });
  }, [route.stops, directTasks]);

  // Capture local merchant arrival timestamp for stops still awaiting pickup
  useEffect(() => {
    setLocalWaitStartMap((prev) => {
      let changed = false;
      const next = { ...prev };
      todayStops.forEach((s) => {
        if (!s.isCompleted && !s.isPickedUpFromMerchant && !next[s.id]) {
          next[s.id] = s.arrivedMerchantAtMs || s.acceptedAtMs || Date.now();
          changed = true;
        }
      });
      return changed ? next : prev;
    });
  }, [todayStops]);

  const activeRemainingCount = todayStops.filter((s) => !s.isCompleted).length;
  const merchantReturnCount = merchantReturnGroups.reduce((sum, g) => sum + g.items.length, 0);
  const activeCodTotal = todayStops
    .filter((s) => !s.isCompleted && !s.isPrepaid)
    .reduce((sum, s) => sum + s.codAmount, 0);
  const firstPendingIndex = todayStops.findIndex((s) => !s.isCompleted);
  const displayCurrency = route.currencySymbol || currencySymbol;
  const effectiveRoutingMode: FinancialRoutingMode =
    route.financialRoutingMode || financialRoutingMode || 'normal';

  const handleConfirmPickupClick = (stop: ActiveRouteStop) => {
    const useOutOfPocket = Boolean(outOfPocketChecked[stop.id]);
    const rawAmt = outOfPocketAmount[stop.id] || '';
    const parsed = useOutOfPocket ? Number(rawAmt) : 0;
    const validAmount = useOutOfPocket && Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
    onConfirmMerchantPickup(stop, validAmount);
  };

  return (
    <div className="max-w-2xl mx-auto px-3 sm:px-4 pt-3.5 sm:pt-4 pb-28 space-y-3.5 sm:space-y-4">
      {/* Header Summary Card */}
      <section className="rounded-2xl bg-surface-container-low border border-outline-variant/35 p-3.5 sm:p-4 space-y-3 shadow-sm">
        <div className="flex items-start justify-between gap-2.5 flex-wrap">
          <div className="flex items-start gap-2.5 min-w-0 flex-1">
            <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-primary/15 text-primary flex items-center justify-center shrink-0 mt-0.5">
              <Route className="w-5 h-5" />
            </div>
            <div className="min-w-0 flex-1">
              <h2 className="text-[15px] sm:text-base font-extrabold text-on-surface leading-snug">
                {lang === 'ar' ? 'الطلبات وخط السير' : 'Orders & Active Route'}
              </h2>
              <p className="text-[11px] font-medium flex items-center gap-1.5 mt-0.5 text-on-surface-variant leading-snug">
                {isOnline ? (
                  <>
                    <span className="w-2 h-2 rounded-full bg-primary animate-pulse shrink-0" />
                    <span>
                      {lang === 'ar'
                        ? 'جاري استقبال عروض الطلبات الفورية'
                        : 'Listening for instant delivery offers'}
                    </span>
                  </>
                ) : (
                  <>
                    <WifiOff className="w-3 h-3 text-tertiary shrink-0" />
                    <span className="text-tertiary">
                      {lang === 'ar' ? 'متوقف مؤقتاً بدون إنترنت' : 'Paused while offline'}
                    </span>
                  </>
                )}
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={loading || refreshCooldown}
            onClick={onRefresh}
            className="min-h-[38px] px-2.5 sm:px-3 rounded-xl bg-surface-container-high hover:bg-surface-bright text-on-surface border border-outline-variant/35 text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer shrink-0 self-start"
          >
            {loading ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
            ) : (
              <RefreshCw className="w-3.5 h-3.5 shrink-0" />
            )}
            <span>{lang === 'ar' ? 'تحديث' : 'Refresh'}</span>
          </button>
        </div>

        {/* Calm Financial Routing Notice ONLY when prepaid_only or suspended */}
        {effectiveRoutingMode === 'prepaid_only' && (
          <div className="px-3 py-2.5 rounded-xl bg-secondary/10 border border-secondary/30 text-secondary text-xs font-semibold flex items-center gap-2 leading-relaxed">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>
              {lang === 'ar'
                ? 'تصلك حالياً طلبات مدفوعة مسبقاً لتصفية المديونية'
                : 'You are currently receiving prepaid orders to settle your balance'}
            </span>
          </div>
        )}
        {effectiveRoutingMode === 'suspended_settlement' && (
          <div className="px-3 py-2.5 rounded-xl bg-tertiary/12 border border-tertiary/35 text-tertiary text-xs font-semibold flex items-center gap-2 leading-relaxed">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>
              {lang === 'ar'
                ? 'حسابك موقوف مؤقتاً للتصفية المالية — يرجى مراجعة الإدارة'
                : 'Account temporarily paused for financial settlement'}
            </span>
          </div>
        )}

        {/* Quick Metrics */}
        <div className="grid grid-cols-3 gap-1.5 sm:gap-2">
          <div className="rounded-xl bg-surface-container border border-outline-variant/25 p-2 sm:p-2.5 text-center">
            <p className="text-[10px] font-semibold text-on-surface-variant leading-tight">
              {lang === 'ar' ? 'محطات اليوم' : 'Today Stops'}
            </p>
            <p className="font-telemetry text-lg font-extrabold text-on-surface tabular-nums mt-0.5">
              {todayStops.length}
            </p>
          </div>
          <div className="rounded-xl bg-surface-container border border-outline-variant/25 p-2 sm:p-2.5 text-center">
            <p className="text-[10px] font-semibold text-on-surface-variant leading-tight">
              {lang === 'ar' ? 'المتبقية' : 'Remaining'}
            </p>
            <p className="font-telemetry text-lg font-extrabold text-secondary tabular-nums mt-0.5">
              {activeRemainingCount}
            </p>
          </div>
          <div className="rounded-xl bg-primary/10 border border-primary/25 p-2 sm:p-2.5 text-center">
            <p className="text-[10px] font-semibold text-on-surface-variant leading-tight">
              {lang === 'ar' ? 'تحصيل COD' : 'COD Total'}
            </p>
            <p className="font-telemetry text-sm sm:text-base font-extrabold text-primary tabular-nums mt-1 leading-tight break-words">
              {formatMoney(activeCodTotal)} {displayCurrency}
            </p>
          </div>
        </div>
      </section>

      {/* Section Toggle: Active Orders | Returns to Merchant (single_map ONLY) */}
      <div
        role="tablist"
        aria-label={lang === 'ar' ? 'أقسام الطلبات' : 'Order Sections'}
        className="grid grid-cols-2 gap-1.5 p-1 rounded-2xl bg-surface-container-low border border-outline-variant/35 shadow-sm"
      >
        <button
          type="button"
          role="tab"
          aria-selected={sectionTab === 'active'}
          onClick={() => setSectionTab('active')}
          className={`min-h-[42px] px-2.5 rounded-xl text-xs font-extrabold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
            sectionTab === 'active'
              ? 'bg-primary text-on-primary shadow-sm'
              : 'text-on-surface-variant hover:text-on-surface'
          }`}
        >
          <Route className="w-3.5 h-3.5 shrink-0" />
          <span className="truncate">{lang === 'ar' ? 'الطلبات النشطة' : 'Active Orders'}</span>
          <span
            className={`min-w-[20px] h-5 px-1.5 rounded-full text-[10px] font-extrabold inline-flex items-center justify-center tabular-nums ${
              sectionTab === 'active'
                ? 'bg-white/20 text-on-primary'
                : 'bg-surface-container-high text-on-surface'
            }`}
          >
            {activeRemainingCount}
          </span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={sectionTab === 'merchant_returns'}
          onClick={() => setSectionTab('merchant_returns')}
          className={`min-h-[42px] px-2.5 rounded-xl text-xs font-extrabold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
            sectionTab === 'merchant_returns'
              ? 'bg-secondary text-white shadow-sm'
              : 'text-on-surface-variant hover:text-on-surface'
          }`}
        >
          <RotateCcw className="w-3.5 h-3.5 shrink-0" />
          <span className="truncate">{lang === 'ar' ? 'مرتجعات للتاجر' : 'Merchant Returns'}</span>
          {merchantReturnCount > 0 && (
            <span
              className={`min-w-[20px] h-5 px-1.5 rounded-full text-[10px] font-extrabold inline-flex items-center justify-center tabular-nums ${
                sectionTab === 'merchant_returns'
                  ? 'bg-white/25 text-white'
                  : 'bg-secondary text-white'
              }`}
            >
              {merchantReturnCount}
            </span>
          )}
        </button>
      </div>

      {sectionTab === 'merchant_returns' ? (
        <MerchantReturnsSection
          groups={merchantReturnGroups}
          courierLocation={courierLocation}
          lang={lang}
          requestingGroupKey={requestingMerchantReturnKey}
          onRequestMerchantReturn={(group, selectedItems) =>
            onRequestMerchantReturn?.(group, selectedItems)
          }
          onNotify={onNotify}
        />
      ) : loading && todayStops.length === 0 ? (
        <div className="space-y-3">
          {[1, 2].map((n) => (
            <div
              key={n}
              className="rounded-2xl bg-surface-container-low border border-outline-variant/30 p-4 space-y-3 animate-pulse"
            >
              <div className="flex items-center gap-3">
                <div className="w-8 h-8 rounded-full bg-surface-container-high" />
                <div className="h-4 w-44 rounded bg-surface-container-high" />
              </div>
              <div className="h-14 w-full rounded-xl bg-surface-container-high" />
              <div className="h-12 w-full rounded-xl bg-surface-container-high" />
            </div>
          ))}
        </div>
      ) : todayStops.length === 0 ? (
        <section className="rounded-3xl bg-surface-container-low border border-dashed border-outline-variant/45 p-8 text-center space-y-3">
          <div className="w-14 h-14 mx-auto rounded-2xl bg-primary/10 text-primary flex items-center justify-center">
            <Package className="w-7 h-7" />
          </div>
          <h3 className="text-base font-extrabold text-on-surface">
            {lang === 'ar' ? 'لا توجد رحلات نشطة حالياً' : 'No active trips right now'}
          </h3>
          <p className="text-xs text-on-surface-variant max-w-xs mx-auto leading-relaxed">
            {lang === 'ar'
              ? 'فور قبول عرض طلب جديد سيظهر هنا مرتباً حسب خط السير المباشر من التاجر للعميل.'
              : 'Accepted instant orders will appear here ordered for direct merchant-to-customer delivery.'}
          </p>
        </section>
      ) : (
        <div className="space-y-3">
          {todayStops.map((stop, index) => {
            const isCurrent = index === firstPendingIndex;
            const isLast = index === todayStops.length - 1;
            const stopCurr = stop.currencySymbol || displayCurrency;
            const isPickedUp =
              stop.isCompleted ||
              stop.isPickedUpFromMerchant ||
              Boolean(pickedUpStopIds?.has(stop.id)) ||
              Boolean(pickedUpStopIds?.has(stop.shipmentId));
            const isConfirmingPickup = confirmingPickupStopId === stop.id;
            const isQuickDelivering = deliveringStopId === stop.id;
            const waitStartMs =
              stop.arrivedMerchantAtMs || stop.acceptedAtMs || localWaitStartMap[stop.id] || nowMs;
            const hasMerchantCoords = isValidCoordPair(stop.merchantLat, stop.merchantLng);
            const hasCustomerCoords = isValidCoordPair(stop.lat, stop.lng);
            const waText =
              lang === 'ar'
                ? `السلام عليكم، أنا مندوب التوصيل بخصوص طلبكم رقم #${stop.trackingNumber}. حاولت الاتصال بكم والهاتف مغلق/لا يرد، برجاء التواصل لتأكيد استلام الطلب.`
                : `Hello, I am your delivery courier for order #${stop.trackingNumber}. I tried calling you — please reply to confirm delivery.`;

            return (
              <div key={stop.id} className="relative flex gap-2 sm:gap-3">
                {/* Timeline Column */}
                <div className="flex flex-col items-center shrink-0 pt-2">
                  <div
                    className={`w-7 h-7 sm:w-8 sm:h-8 rounded-full flex items-center justify-center font-telemetry text-xs sm:text-sm font-extrabold tabular-nums ${
                      stop.isCompleted
                        ? 'bg-primary text-on-primary'
                        : isCurrent
                          ? isPickedUp
                            ? 'bg-primary/20 text-primary ring-2 ring-primary'
                            : 'bg-secondary/20 text-secondary ring-2 ring-secondary'
                          : 'bg-surface-container-high text-on-surface border border-outline-variant/50'
                    }`}
                  >
                    {stop.isCompleted ? <Check className="w-4 h-4" /> : stop.stopOrder}
                  </div>
                  {!isLast && (
                    <div
                      className={`w-0.5 flex-1 my-1 rounded-full ${
                        stop.isCompleted ? 'bg-primary/45' : 'bg-outline-variant/40'
                      }`}
                    />
                  )}
                </div>

                {/* Card */}
                <article
                  className={`flex-1 min-w-0 rounded-2xl border p-3 sm:p-4 space-y-3 ${
                    stop.isCompleted
                      ? 'bg-surface-container-low/65 border-outline-variant/25 opacity-80'
                      : isCurrent
                        ? isPickedUp
                          ? 'bg-surface-container-low border-primary/50 shadow-md shadow-primary/10'
                          : 'bg-surface-container-low border-secondary/50 shadow-md shadow-secondary/10'
                        : 'bg-surface-container-low border-outline-variant/35'
                  }`}
                >
                  {stop.isCompleted ? (
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className="min-w-0">
                        <h3 className="text-sm font-extrabold text-on-surface">
                          {stop.customerName}
                        </h3>
                        <p className="font-telemetry text-[11px] font-semibold text-on-surface-variant" dir="ltr">
                          #{stop.trackingNumber}
                        </p>
                      </div>
                      <span className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-primary/12 text-primary text-xs font-extrabold">
                        <CheckCircle2 className="w-4 h-4" />
                        <span>{stop.statusLabel || (lang === 'ar' ? 'مكتمل' : 'Completed')}</span>
                      </span>
                    </div>
                  ) : !isPickedUp ? (
                    /* PHASE 1: At Merchant -> Wait Timer + Optional Out-of-Pocket Cash + Pickup Confirm */
                    <>
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-secondary/15 text-secondary border border-secondary/35 text-[11px] font-extrabold">
                          <Store className="w-3.5 h-3.5 shrink-0" />
                          <span>{lang === 'ar' ? 'الاستلام من التاجر' : 'Merchant Pickup'}</span>
                        </span>

                        {/* Live Wait Timer at Merchant */}
                        <span
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-surface-container-high text-on-surface border border-outline-variant/40 text-xs font-telemetry font-extrabold tabular-nums"
                          dir="ltr"
                        >
                          <Clock className="w-3.5 h-3.5 text-secondary" />
                          <span>{formatWaitDuration(waitStartMs, nowMs)}</span>
                        </span>
                      </div>

                      <div className="rounded-xl bg-surface-container border border-outline-variant/30 p-3 space-y-1.5">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="text-sm font-extrabold text-on-surface truncate">
                              {stop.merchantName || (lang === 'ar' ? 'التاجر' : 'Merchant')}
                            </p>
                            {stop.merchantAddress && (
                              <p className="text-xs text-on-surface-variant mt-0.5 flex items-start gap-1.5 leading-relaxed">
                                <MapPin className="w-3.5 h-3.5 shrink-0 mt-0.5 text-secondary" />
                                <span>{stop.merchantAddress}</span>
                              </p>
                            )}
                          </div>
                          {stop.merchantDistanceKm !== null && stop.merchantDistanceKm !== undefined && (
                            <span className="shrink-0 font-telemetry text-xs font-extrabold text-primary tabular-nums">
                              {formatDistance(stop.merchantDistanceKm, lang)}
                            </span>
                          )}
                        </div>
                        {(stop.district || stop.neighborhoodName) && (
                          <div className="flex items-center gap-1.5 text-[11px] text-on-surface-variant pt-1.5 border-t border-outline-variant/20">
                            <Navigation className="w-3 h-3 text-outline shrink-0" />
                            <span>{lang === 'ar' ? 'المنطقة العامة' : 'Area'}:</span>
                            <strong className="text-on-surface">
                              {formatAreaWithNeighborhood(stop.district, stop.neighborhoodName)}
                            </strong>
                          </div>
                        )}
                      </div>

                      {/* Order Contents + COD */}
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <div className="inline-flex items-center gap-1.5 text-xs font-bold">
                          <Wallet className="w-3.5 h-3.5 text-primary shrink-0" />
                          {stop.isPrepaid ? (
                            <span className="text-primary">{lang === 'ar' ? 'مدفوع مسبقاً' : 'Prepaid'}</span>
                          ) : (
                            <span className="font-telemetry text-sm font-extrabold text-on-surface tabular-nums">
                              {formatMoney(stop.codAmount)} {stopCurr}
                            </span>
                          )}
                        </div>
                        <span className="font-telemetry text-[11px] font-bold text-on-surface-variant" dir="ltr">
                          #{stop.trackingNumber}
                        </span>
                      </div>

                      {/* Privacy lock note */}
                      <div className="flex items-center gap-1.5 text-[11px] text-on-surface-variant">
                        <Lock className="w-3.5 h-3.5 shrink-0 text-outline" />
                        <span>
                          {lang === 'ar'
                            ? 'بيانات العميل التفصيلية تظهر فوراً بعد تأكيد الاستلام من التاجر'
                            : 'Customer details unlock immediately after confirming pickup'}
                        </span>
                      </div>

                      {/* Optional Out-of-Pocket Cash Paid to Merchant */}
                      <div className="rounded-xl bg-surface-container border border-outline-variant/30 p-3 space-y-2.5">
                        <label className="flex items-center gap-2.5 cursor-pointer select-none">
                          <input
                            type="checkbox"
                            checked={Boolean(outOfPocketChecked[stop.id])}
                            onChange={(e) =>
                              setOutOfPocketChecked((prev) => ({
                                ...prev,
                                [stop.id]: e.target.checked,
                              }))
                            }
                            className="w-4 h-4 accent-primary rounded cursor-pointer"
                          />
                          <Banknote className="w-4 h-4 text-primary shrink-0" />
                          <span className="text-xs font-bold text-on-surface">
                            {lang === 'ar'
                              ? 'دفعت للتاجر كاش من جيبي'
                              : 'Paid merchant cash out of pocket'}
                          </span>
                        </label>

                        {outOfPocketChecked[stop.id] && (
                          <div className="flex items-center gap-2 bg-surface-container-high border border-primary/40 rounded-xl px-3 h-11">
                            <input
                              type="number"
                              inputMode="decimal"
                              min={0}
                              step="any"
                              value={outOfPocketAmount[stop.id] || ''}
                              onChange={(e) =>
                                setOutOfPocketAmount((prev) => ({
                                  ...prev,
                                  [stop.id]: e.target.value,
                                }))
                              }
                              placeholder={
                                lang === 'ar' ? 'المبلغ المدفوع (يُسجّل لك)' : 'Amount paid'
                              }
                              className="w-full bg-transparent text-sm font-telemetry font-bold text-primary focus:outline-none tabular-nums"
                              dir="ltr"
                            />
                            <span className="text-xs font-bold text-primary shrink-0">{stopCurr}</span>
                          </div>
                        )}
                      </div>

                      {/* Explicit warning if merchant pickup GPS is missing */}
                      {!hasMerchantCoords && (
                        <div className="rounded-xl bg-amber-500/12 border border-amber-500/35 px-3 py-2.5 flex items-center gap-2 text-xs font-bold text-amber-500">
                          <AlertCircle className="w-4 h-4 shrink-0" />
                          <span>
                            {lang === 'ar'
                              ? 'موقع التاجر غير مسجّل — تواصل مع التاجر'
                              : 'Merchant location not saved — contact merchant'}
                          </span>
                        </div>
                      )}

                      {/* Actions */}
                      <div className="space-y-2">
                        <div className="grid grid-cols-2 gap-1.5 sm:gap-2">
                          {stop.merchantPhone ? (
                            <a
                              href={`tel:${stop.merchantPhone}`}
                              className="min-h-[52px] sm:min-h-[44px] px-2 py-2 rounded-xl bg-primary/14 hover:bg-primary/22 text-primary border border-primary/30 text-[11px] sm:text-xs font-extrabold inline-flex flex-col sm:flex-row items-center justify-center gap-1 sm:gap-1.5 text-center leading-tight"
                            >
                              <Phone className="w-4 h-4 shrink-0" />
                              <span>{lang === 'ar' ? 'اتصال بالتاجر' : 'Call Merchant'}</span>
                            </a>
                          ) : (
                            <div className="min-h-[52px] sm:min-h-[44px] px-2 py-2 rounded-xl bg-surface-container text-on-surface-variant/60 text-[11px] sm:text-xs font-bold inline-flex items-center justify-center text-center leading-tight">
                              {lang === 'ar' ? 'بدون رقم للتاجر' : 'No Phone'}
                            </div>
                          )}

                          {hasMerchantCoords ? (
                            <a
                              href={buildGoogleMapsUrl(
                                stop.merchantLat,
                                stop.merchantLng,
                                stop.merchantAddress || stop.merchantName
                              )}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="min-h-[52px] sm:min-h-[44px] px-2 py-2 rounded-xl bg-surface-container-high hover:bg-surface-bright text-on-surface border border-outline-variant/40 text-[11px] sm:text-xs font-bold inline-flex flex-col sm:flex-row items-center justify-center gap-1 sm:gap-1.5 text-center leading-tight"
                            >
                              <ExternalLink className="w-4 h-4 text-primary shrink-0" />
                              <span>{lang === 'ar' ? 'خرائط جوجل' : 'Google Maps'}</span>
                            </a>
                          ) : (
                            <div className="min-h-[52px] sm:min-h-[44px] px-2 py-2 rounded-xl bg-surface-container text-on-surface-variant/60 text-[11px] sm:text-xs font-bold inline-flex items-center justify-center text-center leading-tight">
                              {lang === 'ar' ? 'بدون GPS' : 'No GPS'}
                            </div>
                          )}
                        </div>

                        {hasMerchantCoords && (
                          <button
                            type="button"
                            onClick={() => onOpenMerchantOnMap(stop)}
                            className="w-full min-h-[48px] px-4 rounded-2xl bg-secondary hover:bg-secondary/90 text-white text-sm font-extrabold inline-flex items-center justify-center gap-2 shadow-md shadow-secondary/20 cursor-pointer"
                          >
                            <Compass className="w-5 h-5 shrink-0" />
                            <span>{lang === 'ar' ? 'التوجيه للتاجر' : 'Navigate to Merchant'}</span>
                          </button>
                        )}
                      </div>

                      <button
                        type="button"
                        disabled={Boolean(confirmingPickupStopId)}
                        onClick={() => handleConfirmPickupClick(stop)}
                        className="w-full min-h-[52px] px-4 rounded-2xl bg-primary hover:bg-primary-fixed text-on-primary text-sm font-extrabold inline-flex items-center justify-center gap-2 shadow-lg shadow-primary/25 transition-all active:scale-[0.98] disabled:opacity-60 cursor-pointer"
                      >
                        {isConfirmingPickup ? (
                          <>
                            <Loader2 className="w-5 h-5 animate-spin shrink-0" />
                            <span>{lang === 'ar' ? 'جاري التأكيد...' : 'Confirming...'}</span>
                          </>
                        ) : (
                          <>
                            <PackageCheck className="w-5 h-5 shrink-0" />
                            <span>
                              {lang === 'ar' ? 'تأكيد الاستلام من التاجر' : 'Confirm Merchant Pickup'}
                            </span>
                          </>
                        )}
                      </button>
                    </>
                  ) : (
                    /* PHASE 2: Delivering to Customer -> Call + WhatsApp + External Nav + 3 Direct Outcome Buttons */
                    <>
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-primary/15 text-primary border border-primary/35 text-[11px] font-extrabold leading-tight">
                          <Package className="w-3.5 h-3.5 shrink-0" />
                          <span>{lang === 'ar' ? 'في طريق التسليم للعميل' : 'Delivering to Customer'}</span>
                        </span>
                        <span className="font-telemetry text-[11px] font-bold text-on-surface-variant" dir="ltr">
                          #{stop.trackingNumber}
                        </span>
                      </div>

                      {/* Customer Card */}
                      <div className="rounded-xl bg-surface-container border border-primary/25 p-3 space-y-2.5">
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <div className="flex items-center gap-2 min-w-0">
                            <User className="w-4 h-4 text-primary shrink-0" />
                            <h3 className="text-sm font-extrabold text-on-surface break-words">
                              {stop.customerName}
                            </h3>
                          </div>
                          {stop.isPrepaid ? (
                            <span className="text-xs font-extrabold text-primary shrink-0">
                              {lang === 'ar' ? 'مدفوع مسبقاً' : 'Prepaid'}
                            </span>
                          ) : (
                            <span className="font-telemetry text-sm font-extrabold text-primary tabular-nums shrink-0">
                              {formatMoney(stop.codAmount)} {stopCurr}
                            </span>
                          )}
                        </div>

                        {stop.address && (
                          <p className="text-xs font-semibold text-on-surface flex items-start gap-1.5 leading-relaxed">
                            <MapPin className="w-3.5 h-3.5 shrink-0 mt-0.5 text-primary" />
                            <span>{stop.address}</span>
                          </p>
                        )}
                        {stop.neighborhoodName && !stop.address?.includes(stop.neighborhoodName) && (
                          <p className="text-[11px] font-semibold text-on-surface-variant flex items-center gap-1.5">
                            <Navigation className="w-3 h-3 shrink-0 text-outline" />
                            <span>
                              {formatAreaWithNeighborhood(stop.district, stop.neighborhoodName)}
                            </span>
                          </p>
                        )}

                        {stop.itemsSummary && (
                          <p className="text-[11px] text-on-surface-variant pt-1.5 border-t border-outline-variant/20">
                            {stop.itemsSummary}
                          </p>
                        )}

                        {stop.notes && (
                          <p className="text-[11px] font-semibold text-secondary pt-1">
                            {stop.notes}
                          </p>
                        )}

                        {stop.customerPhone && (
                          <p
                            className="font-telemetry text-sm font-extrabold text-on-surface tabular-nums select-all pt-1"
                            dir="ltr"
                          >
                            {stop.customerPhone}
                          </p>
                        )}
                      </div>

                      {/* Quick Contact & External Nav Row (stacked icon+label on narrow 334px screens to avoid clipping) */}
                      <div className="grid grid-cols-3 gap-1.5 sm:gap-2">
                        <a
                          href={stop.customerPhone ? `tel:${stop.customerPhone}` : '#'}
                          onClick={(e) => {
                            if (!stop.customerPhone) e.preventDefault();
                          }}
                          className="min-h-[52px] sm:min-h-[44px] px-1.5 sm:px-2 py-2 rounded-xl bg-primary/14 hover:bg-primary/22 text-primary border border-primary/30 text-[11px] sm:text-xs font-extrabold inline-flex flex-col sm:flex-row items-center justify-center gap-1 whitespace-nowrap"
                        >
                          <Phone className="w-4 h-4 shrink-0" />
                          <span>{lang === 'ar' ? 'اتصال' : 'Call'}</span>
                        </a>

                        <a
                          href={formatWhatsAppUrl(stop.customerPhone, waText)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="min-h-[52px] sm:min-h-[44px] px-1.5 sm:px-2 py-2 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-500 border border-emerald-500/35 text-[11px] sm:text-xs font-extrabold inline-flex flex-col sm:flex-row items-center justify-center gap-1 whitespace-nowrap"
                        >
                          <MessageCircle className="w-4 h-4 shrink-0" />
                          <span>{lang === 'ar' ? 'واتساب' : 'WhatsApp'}</span>
                        </a>

                        {hasCustomerCoords ? (
                          <a
                            href={buildGoogleMapsUrl(stop.lat, stop.lng, stop.address)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="min-h-[52px] sm:min-h-[44px] px-1.5 sm:px-2 py-2 rounded-xl bg-surface-container-high hover:bg-surface-bright text-on-surface border border-outline-variant/40 text-[11px] sm:text-xs font-extrabold inline-flex flex-col sm:flex-row items-center justify-center gap-1 whitespace-nowrap"
                          >
                            <ExternalLink className="w-4 h-4 text-secondary shrink-0" />
                            <span>{lang === 'ar' ? 'خرائط' : 'Maps'}</span>
                          </a>
                        ) : (
                          <div className="min-h-[52px] sm:min-h-[44px] px-1.5 sm:px-2 py-2 rounded-xl bg-surface-container text-on-surface-variant/60 text-[10px] sm:text-xs font-bold inline-flex items-center justify-center text-center leading-tight">
                            {lang === 'ar' ? 'بدون GPS' : 'No GPS'}
                          </div>
                        )}
                      </div>

                      {hasCustomerCoords ? (
                        <button
                          type="button"
                          onClick={() => onOpenOnMap(stop)}
                          className="w-full min-h-[46px] px-3 rounded-xl bg-primary/14 hover:bg-primary/22 text-primary border border-primary/35 text-xs sm:text-sm font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                        >
                          <Compass className="w-4 h-4 shrink-0" />
                          <span>
                            {lang === 'ar' ? 'التوجيه للعميل' : 'Navigate to Customer'}
                          </span>
                        </button>
                      ) : (
                        <div className="rounded-xl bg-amber-500/12 border border-amber-500/35 px-3 py-2 flex items-center gap-2 text-xs font-bold text-amber-500">
                          <AlertCircle className="w-4 h-4 shrink-0" />
                          <span>
                            {lang === 'ar'
                              ? 'موقع العميل غير مسجّل — تواصل مع العميل'
                              : 'Customer location not saved — contact customer'}
                          </span>
                        </div>
                      )}

                      {/* 3 Clear Direct Delivery Outcome Buttons (all capture GPS automatically!) */}
                      <div className="space-y-2 pt-1">
                        <button
                          type="button"
                          disabled={Boolean(deliveringStopId)}
                          onClick={() => onQuickFullDelivery(stop)}
                          className="w-full min-h-[52px] px-3 rounded-2xl bg-primary hover:bg-primary-fixed text-on-primary text-[13px] sm:text-sm font-extrabold inline-flex items-center justify-center gap-2 shadow-lg shadow-primary/25 transition-all active:scale-[0.98] disabled:opacity-60 cursor-pointer leading-tight"
                        >
                          {isQuickDelivering ? (
                            <>
                              <Loader2 className="w-5 h-5 animate-spin shrink-0" />
                              <span>{lang === 'ar' ? 'جاري حفظ التسليم والموقع...' : 'Saving delivery & GPS...'}</span>
                            </>
                          ) : (
                            <>
                              <CheckCircle2 className="w-5 h-5 shrink-0" />
                              <span>
                                {lang === 'ar' ? 'تم التسليم بالكامل' : 'Delivered in Full'}
                              </span>
                            </>
                          )}
                        </button>

                        <div className="grid grid-cols-2 gap-1.5 sm:gap-2">
                          <button
                            type="button"
                            disabled={Boolean(deliveringStopId)}
                            onClick={() => onOpenOutcomeSheet(stop.shipmentTask, 'partial_return')}
                            className="min-h-[52px] sm:min-h-[46px] px-2 py-2 rounded-xl bg-secondary/14 hover:bg-secondary/22 text-secondary border border-secondary/35 text-[11px] sm:text-xs font-extrabold inline-flex flex-col sm:flex-row items-center justify-center gap-1 sm:gap-1.5 text-center leading-tight cursor-pointer disabled:opacity-50"
                          >
                            <ArrowLeftRight className="w-4 h-4 shrink-0" />
                            <span>{lang === 'ar' ? 'تسليم جزئي' : 'Partial Delivery'}</span>
                          </button>

                          <button
                            type="button"
                            disabled={Boolean(deliveringStopId)}
                            onClick={() => onOpenOutcomeSheet(stop.shipmentTask, 'full_return')}
                            className="min-h-[52px] sm:min-h-[46px] px-2 py-2 rounded-xl bg-tertiary/12 hover:bg-tertiary/20 text-tertiary border border-tertiary/35 text-[11px] sm:text-xs font-extrabold inline-flex flex-col sm:flex-row items-center justify-center gap-1 sm:gap-1.5 text-center leading-tight cursor-pointer disabled:opacity-50"
                          >
                            <XCircle className="w-4 h-4 shrink-0" />
                            <span>
                              {lang === 'ar' ? 'رفض / تعذّر التسليم' : 'Refused / Failed'}
                            </span>
                          </button>
                        </div>
                      </div>
                    </>
                  )}
                </article>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
