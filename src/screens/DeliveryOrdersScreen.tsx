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
  ShipmentTask,
} from '../types/courier';
import { buildGoogleMapsUrl, formatDistance, formatWhatsAppUrl } from '../utils/geo';
import { formatMoney } from '../utils/formatMoney';
import { isTodayLocalDateString } from '../utils/deliveryAdapters';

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

function isTaskActiveForOrders(task: ShipmentTask): boolean {
  const sid = typeof task.statusId === 'number' ? task.statusId : null;
  if (sid === 4 || sid === 5 || sid === 6 || sid === 7) return true;
  if (sid !== null && [8, 9, 10, 11, 12, 13, 14, 15, 16].includes(sid)) return false;

  const statusLower = `${task.status || ''} ${task.statusLabel || ''}`.toLowerCase();
  if (
    statusLower.includes('delivered') ||
    statusLower.includes('full_return') ||
    statusLower.includes('partial_return') ||
    statusLower.includes('cancelled') ||
    statusLower.includes('canceled') ||
    statusLower.includes('completed') ||
    statusLower.includes('returned_to_merchant') ||
    statusLower.includes('postponed') ||
    statusLower.includes('تم التسليم') ||
    statusLower.includes('مرتجع كلي') ||
    statusLower.includes('ملغي') ||
    statusLower.includes('ملغى') ||
    statusLower.includes('مؤجل')
  ) {
    return false;
  }
  if (task.category === 'returns' || task.category === 'merchant_returns') {
    return false;
  }
  return task.category === 'delivery' || task.category === 'pickup';
}

function isDirectTaskPickedUp(task: ShipmentTask): boolean {
  const sid = typeof task.statusId === 'number' ? task.statusId : null;
  if (sid === 7) return true;
  if (sid === 4 || sid === 5) return false;

  const s = `${task.status || ''} ${task.statusLabel || ''}`.toLowerCase();
  if (
    s.includes('out_for_delivery') ||
    s.includes('delivering') ||
    s.includes('in_transit') ||
    s.includes('picked_up') ||
    s.includes('خارج للتوصيل') ||
    s.includes('في الطريق') ||
    s.includes('تم الاستلام')
  ) {
    return true;
  }
  return task.category === 'delivery';
}

function mapDirectTaskToRouteStop(task: ShipmentTask, orderNum: number): ActiveRouteStop {
  return {
    id: task.id,
    shipmentId: task.id,
    trackingNumber: task.trackingNumber,
    stopOrder: orderNum,
    stopType: task.category === 'pickup' ? 'pickup' : 'delivery',
    customerName: task.customerName || task.merchantName || '',
    customerPhone: task.customerPhone || '',
    merchantName: task.merchantName || '',
    merchantAddress: task.category === 'pickup' ? task.address : undefined,
    merchantLat: task.category === 'pickup' ? task.lat : undefined,
    merchantLng: task.category === 'pickup' ? task.lng : undefined,
    isPickedUpFromMerchant: isDirectTaskPickedUp(task),
    createdAt: task.updatedAt,
    address: task.address || '',
    district: task.district || '',
    itemsSummary: task.itemsSummary || '',
    itemsCount: task.itemsCount || 1,
    codAmount: task.codAmount || 0,
    shippingFee: task.shippingFee,
    isPrepaid: Boolean(task.isPrepaid),
    locationAccuracy: task.isApproxLocation ? 'area' : 'exact',
    distanceFromPrevKm: task.distanceKm ?? null,
    lat: task.lat,
    lng: task.lng,
    status: task.status,
    statusId: task.statusId ?? null,
    statusLabel: task.statusLabel,
    isCompleted: false,
    currencySymbol: task.currencySymbol,
    notes: task.notes,
    shipmentTask: task,
  };
}

export const DeliveryOrdersScreen: React.FC<DeliveryOrdersScreenProps> = ({
  route,
  directTasks,
  currencySymbol,
  lang,
  isOnline,
  loading,
  refreshCooldown,
  financialRoutingMode,
  confirmingPickupStopId = null,
  deliveringStopId = null,
  pickedUpStopIds,
  onRefresh,
  onOpenOnMap,
  onOpenMerchantOnMap,
  onConfirmMerchantPickup,
  onQuickFullDelivery,
  onOpenOutcomeSheet,
}) => {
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
    const routeStops = route.stops.filter((stop) => {
      if (!stop.isCompleted) return true;
      return isTodayLocalDateString(stop.completedAt || stop.createdAt);
    });

    const seenIds = new Set<string>();
    const seenTracking = new Set<string>();
    for (const stop of routeStops) {
      if (stop.shipmentId) seenIds.add(String(stop.shipmentId));
      if (stop.id) seenIds.add(String(stop.id));
      if (stop.trackingNumber) seenTracking.add(stop.trackingNumber.trim().toLowerCase());
    }

    const merged: ActiveRouteStop[] = [...routeStops];
    if (Array.isArray(directTasks) && directTasks.length > 0) {
      for (const task of directTasks) {
        if (!isTaskActiveForOrders(task)) continue;
        const idKey = String(task.id || '');
        const trkKey = (task.trackingNumber || '').trim().toLowerCase();
        if ((idKey && seenIds.has(idKey)) || (trkKey && seenTracking.has(trkKey))) {
          continue;
        }
        if (idKey) seenIds.add(idKey);
        if (trkKey) seenTracking.add(trkKey);
        merged.push(mapDirectTaskToRouteStop(task, merged.length + 1));
      }
    }

    return merged;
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
    <div className="max-w-2xl mx-auto px-4 pt-4 pb-28 space-y-4">
      {/* Header Summary Card */}
      <section className="rounded-2xl bg-surface-container-low border border-outline-variant/35 p-4 space-y-3 shadow-sm">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-primary/15 text-primary flex items-center justify-center shrink-0">
              <Route className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-extrabold text-on-surface truncate">
                {lang === 'ar' ? 'الطلبات وخط السير' : 'Orders & Active Route'}
              </h2>
              <p className="text-[11px] font-medium flex items-center gap-1.5 mt-0.5 text-on-surface-variant">
                {isOnline ? (
                  <>
                    <span className="w-2 h-2 rounded-full bg-primary animate-pulse shrink-0" />
                    <span className="truncate">
                      {lang === 'ar'
                        ? 'جاري استقبال عروض الطلبات الفورية'
                        : 'Listening for instant delivery offers'}
                    </span>
                  </>
                ) : (
                  <>
                    <WifiOff className="w-3 h-3 text-tertiary shrink-0" />
                    <span className="truncate text-tertiary">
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
            className="min-h-[40px] px-3 rounded-xl bg-surface-container-high hover:bg-surface-bright text-on-surface border border-outline-variant/35 text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer shrink-0"
          >
            {loading ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <RefreshCw className="w-3.5 h-3.5" />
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
        <div className="grid grid-cols-3 gap-2">
          <div className="rounded-xl bg-surface-container border border-outline-variant/25 p-2.5 text-center">
            <p className="text-[10px] font-semibold text-on-surface-variant">
              {lang === 'ar' ? 'محطات اليوم' : 'Today Stops'}
            </p>
            <p className="font-telemetry text-lg font-extrabold text-on-surface tabular-nums mt-0.5">
              {todayStops.length}
            </p>
          </div>
          <div className="rounded-xl bg-surface-container border border-outline-variant/25 p-2.5 text-center">
            <p className="text-[10px] font-semibold text-on-surface-variant">
              {lang === 'ar' ? 'المتبقية' : 'Remaining'}
            </p>
            <p className="font-telemetry text-lg font-extrabold text-secondary tabular-nums mt-0.5">
              {activeRemainingCount}
            </p>
          </div>
          <div className="rounded-xl bg-primary/10 border border-primary/25 p-2.5 text-center">
            <p className="text-[10px] font-semibold text-on-surface-variant">
              {lang === 'ar' ? 'تحصيل COD' : 'COD Total'}
            </p>
            <p className="font-telemetry text-base font-extrabold text-primary tabular-nums mt-0.5 truncate">
              {formatMoney(activeCodTotal)} {displayCurrency}
            </p>
          </div>
        </div>
      </section>

      {/* Loading Skeleton */}
      {loading && todayStops.length === 0 ? (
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
            const hasMerchantCoords =
              typeof stop.merchantLat === 'number' &&
              typeof stop.merchantLng === 'number' &&
              Number.isFinite(stop.merchantLat) &&
              Number.isFinite(stop.merchantLng);
            const waText =
              lang === 'ar'
                ? `السلام عليكم، أنا مندوب التوصيل بخصوص طلبكم رقم #${stop.trackingNumber}. حاولت الاتصال بكم والهاتف مغلق/لا يرد، برجاء التواصل لتأكيد استلام الطلب.`
                : `Hello, I am your delivery courier for order #${stop.trackingNumber}. I tried calling you — please reply to confirm delivery.`;

            return (
              <div key={stop.id} className="relative flex gap-3">
                {/* Timeline Column */}
                <div className="flex flex-col items-center shrink-0 pt-2">
                  <div
                    className={`w-8 h-8 rounded-full flex items-center justify-center font-telemetry text-sm font-extrabold tabular-nums ${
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
                  className={`flex-1 min-w-0 rounded-2xl border p-4 space-y-3 ${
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
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <h3 className="text-sm font-extrabold text-on-surface truncate">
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
                        {stop.district && (
                          <div className="flex items-center gap-1.5 text-[11px] text-on-surface-variant pt-1.5 border-t border-outline-variant/20">
                            <Navigation className="w-3 h-3 text-outline shrink-0" />
                            <span>{lang === 'ar' ? 'المنطقة العامة' : 'Area'}:</span>
                            <strong className="text-on-surface">{stop.district}</strong>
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

                      {/* Actions */}
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => onOpenMerchantOnMap(stop)}
                          className="min-h-[44px] px-3 rounded-xl bg-surface-container-high hover:bg-surface-bright text-on-surface border border-outline-variant/40 text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                        >
                          <Compass className="w-4 h-4 text-secondary shrink-0" />
                          <span className="truncate">{lang === 'ar' ? 'موقع التاجر' : 'Merchant Map'}</span>
                        </button>
                        <a
                          href={buildGoogleMapsUrl(
                            hasMerchantCoords ? stop.merchantLat : null,
                            hasMerchantCoords ? stop.merchantLng : null,
                            stop.merchantAddress || stop.merchantName
                          )}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="min-h-[44px] px-3 rounded-xl bg-surface-container-high hover:bg-surface-bright text-on-surface border border-outline-variant/40 text-xs font-bold inline-flex items-center justify-center gap-1.5"
                        >
                          <ExternalLink className="w-4 h-4 text-primary shrink-0" />
                          <span className="truncate">{lang === 'ar' ? 'ملاحة خارجية' : 'Google Maps'}</span>
                        </a>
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
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-primary/15 text-primary border border-primary/35 text-[11px] font-extrabold">
                          <Package className="w-3.5 h-3.5 shrink-0" />
                          <span>{lang === 'ar' ? 'في طريق التسليم للعميل' : 'Delivering to Customer'}</span>
                        </span>
                        <span className="font-telemetry text-[11px] font-bold text-on-surface-variant" dir="ltr">
                          #{stop.trackingNumber}
                        </span>
                      </div>

                      {/* Customer Card */}
                      <div className="rounded-xl bg-surface-container border border-primary/25 p-3 space-y-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <User className="w-4 h-4 text-primary shrink-0" />
                            <h3 className="text-sm font-extrabold text-on-surface truncate">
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

                        {stop.itemsSummary && (
                          <p className="text-[11px] text-on-surface-variant pt-1.5 border-t border-outline-variant/20">
                            {stop.itemsSummary}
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

                      {/* Quick Contact & External Nav Row */}
                      <div className="grid grid-cols-3 gap-2">
                        <a
                          href={stop.customerPhone ? `tel:${stop.customerPhone}` : '#'}
                          onClick={(e) => {
                            if (!stop.customerPhone) e.preventDefault();
                          }}
                          className="min-h-[44px] px-2 rounded-xl bg-primary/14 hover:bg-primary/22 text-primary border border-primary/30 text-xs font-extrabold inline-flex items-center justify-center gap-1"
                        >
                          <Phone className="w-4 h-4 shrink-0" />
                          <span className="truncate">{lang === 'ar' ? 'اتصال' : 'Call'}</span>
                        </a>

                        <a
                          href={formatWhatsAppUrl(stop.customerPhone, waText)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="min-h-[44px] px-2 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-500 border border-emerald-500/35 text-xs font-extrabold inline-flex items-center justify-center gap-1"
                        >
                          <MessageCircle className="w-4 h-4 shrink-0" />
                          <span className="truncate">{lang === 'ar' ? 'واتساب' : 'WhatsApp'}</span>
                        </a>

                        <a
                          href={buildGoogleMapsUrl(stop.lat, stop.lng, stop.address)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="min-h-[44px] px-2 rounded-xl bg-surface-container-high hover:bg-surface-bright text-on-surface border border-outline-variant/40 text-xs font-extrabold inline-flex items-center justify-center gap-1"
                        >
                          <ExternalLink className="w-4 h-4 text-secondary shrink-0" />
                          <span className="truncate">{lang === 'ar' ? 'ملاحة' : 'Maps'}</span>
                        </a>
                      </div>

                      <button
                        type="button"
                        onClick={() => onOpenOnMap(stop)}
                        className="w-full min-h-[40px] px-3 rounded-xl bg-surface-container hover:bg-surface-container-high text-on-surface-variant border border-outline-variant/30 text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <Compass className="w-4 h-4 text-primary shrink-0" />
                        <span>
                          {lang === 'ar' ? 'عرض المسار على الخريطة السريعة' : 'Show on Live Map'}
                        </span>
                      </button>

                      {/* 3 Clear Direct Delivery Outcome Buttons (all capture GPS automatically!) */}
                      <div className="space-y-2 pt-1">
                        <button
                          type="button"
                          disabled={Boolean(deliveringStopId)}
                          onClick={() => onQuickFullDelivery(stop)}
                          className="w-full min-h-[52px] px-4 rounded-2xl bg-primary hover:bg-primary-fixed text-on-primary text-sm font-extrabold inline-flex items-center justify-center gap-2 shadow-lg shadow-primary/25 transition-all active:scale-[0.98] disabled:opacity-60 cursor-pointer"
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

                        <div className="grid grid-cols-2 gap-2">
                          <button
                            type="button"
                            disabled={Boolean(deliveringStopId)}
                            onClick={() => onOpenOutcomeSheet(stop.shipmentTask, 'partial_return')}
                            className="min-h-[46px] px-2.5 rounded-xl bg-secondary/14 hover:bg-secondary/22 text-secondary border border-secondary/35 text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                          >
                            <ArrowLeftRight className="w-4 h-4 shrink-0" />
                            <span>{lang === 'ar' ? 'تسليم جزئي' : 'Partial Delivery'}</span>
                          </button>

                          <button
                            type="button"
                            disabled={Boolean(deliveringStopId)}
                            onClick={() => onOpenOutcomeSheet(stop.shipmentTask, 'full_return')}
                            className="min-h-[46px] px-2.5 rounded-xl bg-tertiary/12 hover:bg-tertiary/20 text-tertiary border border-tertiary/35 text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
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
