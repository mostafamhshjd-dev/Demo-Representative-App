import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  Banknote,
  Building2,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Loader2,
  MapPin,
  MessageCircle,
  Navigation,
  Package,
  PackageCheck,
  Phone,
  RefreshCw,
  RotateCcw,
  Shield,
  Sparkles,
  Store,
  Truck,
  User,
  Zap,
} from 'lucide-react';
import {
  CourierProfile,
  GeoPoint,
  Language,
  MerchantReturnBatch,
  ShipmentTask,
  TaskCategory,
  TransferHandoff,
} from '../types/courier';
import { t } from '../i18n/translations';
import {
  buildGoogleMapsUrl,
  calculateHaversineKm,
  formatDistance,
  formatWhatsAppUrl,
} from '../utils/geo';
import { PullToRefresh } from '../components/PullToRefresh';

interface TasksScreenProps {
  courier: CourierProfile;
  tasks: ShipmentTask[];
  merchantReturnBatches: MerchantReturnBatch[];
  transferHandoffs: TransferHandoff[];
  cashCustody: number;
  currencySymbol?: string;
  courierLocation: GeoPoint;
  isOnline?: boolean;
  loading: boolean;
  refreshCooldown?: boolean;
  deliveringMerchantBatchId?: string | null;
  confirmingHandoffId?: string | null;
  liveMapEnabled?: boolean;
  branchTransferEnabled?: boolean;
  showBranchLabel?: boolean;
  singleMapDeliveryMode?: boolean;
  lang: Language;
  onRefresh: () => void;
  onSelectShipment: (shipment: ShipmentTask) => void;
  onOpenOnMap: (shipment: ShipmentTask) => void;
  onOpenTransferOnMap: (handoff: TransferHandoff) => void;
  onConfirmTransferHandoff: (handoff: TransferHandoff) => Promise<void> | void;
  onOpenMerchantReturnOnMap: (batch: MerchantReturnBatch) => void;
  onDeliverMerchantReturnBatch: (batch: MerchantReturnBatch, recipientName?: string) => Promise<void>;
}

function isPickupInCustody(item: ShipmentTask): boolean {
  const s = (item.status || '').toLowerCase();
  return (
    item.statusId === 5 ||
    s === 'picked_up' ||
    s === 'in_custody' ||
    s === 'collected' ||
    s.includes('في عهدة')
  );
}

function isDeliveryCompleted(item: ShipmentTask): boolean {
  if (item.category === 'pickup') return false;
  const s = (item.status || '').toLowerCase();
  return s === 'delivered' || item.statusId === 8;
}

export const TasksScreen: React.FC<TasksScreenProps> = ({
  courier,
  tasks,
  merchantReturnBatches,
  transferHandoffs,
  cashCustody,
  currencySymbol,
  courierLocation,
  isOnline = true,
  loading,
  refreshCooldown = false,
  deliveringMerchantBatchId = null,
  confirmingHandoffId = null,
  liveMapEnabled = true,
  branchTransferEnabled = true,
  showBranchLabel = true,
  singleMapDeliveryMode = false,
  lang,
  onRefresh,
  onSelectShipment,
  onOpenOnMap,
  onOpenTransferOnMap,
  onConfirmTransferHandoff,
  onOpenMerchantReturnOnMap,
  onDeliverMerchantReturnBatch,
}) => {
  const curr = currencySymbol || courier.currencySymbol || t(lang, 'currency');
  const [activeCategory, setActiveCategory] = useState<TaskCategory>('delivery');
  const [recipientNames, setRecipientNames] = useState<Record<string, string>>({});
  const [expandedBatches, setExpandedBatches] = useState<Record<string, boolean>>({});
  const [expandedTransfers, setExpandedTransfers] = useState<Record<string, boolean>>({});
  const userPickedTabRef = useRef(false);

  const counts = useMemo(() => {
    const active = tasks.filter(
      (item) => item.category !== 'returns' && !isDeliveryCompleted(item)
    );
    const deliveryCount = active.filter((i) => i.category === 'delivery').length;
    const pickupCount = singleMapDeliveryMode ? 0 : active.filter((i) => i.category === 'pickup').length;
    const branchTransfersCount =
      !singleMapDeliveryMode && branchTransferEnabled ? transferHandoffs.length : 0;
    const merchantReturnTasksCount = singleMapDeliveryMode
      ? 0
      : active.filter((i) => i.category === 'merchant_returns').length;
    const merchantReturnsCount = singleMapDeliveryMode
      ? 0
      : merchantReturnBatches.length + merchantReturnTasksCount;
    return {
      delivery: deliveryCount,
      pickup: pickupCount,
      branchTransfers: branchTransfersCount,
      merchantReturns: merchantReturnsCount,
      totalRemaining:
        deliveryCount + pickupCount + branchTransfersCount + merchantReturnsCount,
    };
  }, [tasks, merchantReturnBatches, transferHandoffs, branchTransferEnabled, singleMapDeliveryMode]);

  // Leave warehouse tabs automatically when in single_map delivery mode or when branchTransferEnabled is false
  useEffect(() => {
    if (singleMapDeliveryMode && activeCategory !== 'delivery') {
      setActiveCategory('delivery');
      return;
    }
    if (!branchTransferEnabled && activeCategory === 'branch_transfer') {
      setActiveCategory('delivery');
    }
  }, [branchTransferEnabled, singleMapDeliveryMode, activeCategory]);

  // If the courier has 0 delivery orders on load, switch automatically to the first non-empty tab (only outside single_map direct delivery mode).
  useEffect(() => {
    if (singleMapDeliveryMode) return;
    if (userPickedTabRef.current) return;
    if (counts.delivery === 0 && activeCategory === 'delivery') {
      if (counts.pickup > 0) {
        setActiveCategory('pickup');
      } else if (branchTransferEnabled && counts.branchTransfers > 0) {
        setActiveCategory('branch_transfer');
      } else if (counts.merchantReturns > 0) {
        setActiveCategory('merchant_returns');
      }
    }
  }, [
    counts.delivery,
    counts.pickup,
    counts.branchTransfers,
    counts.merchantReturns,
    branchTransferEnabled,
    singleMapDeliveryMode,
    activeCategory,
  ]);

  const filteredTasks = useMemo(() => {
    return tasks
      .filter((item) => item.category === activeCategory && !isDeliveryCompleted(item))
      .map((item) => {
        const distKm =
          typeof item.distanceKm === 'number' && Number.isFinite(item.distanceKm)
            ? item.distanceKm
            : item.lat !== null && item.lng !== null
              ? calculateHaversineKm(
                  courierLocation.lat,
                  courierLocation.lng,
                  item.lat,
                  item.lng
                )
              : null;
        return { item, distKm };
      })
      .sort((a, b) => {
        // For pickup tab: keep awaiting pickup (status_id = 4) above already picked up (status_id = 5)
        if (activeCategory === 'pickup') {
          const aPicked = isPickupInCustody(a.item) ? 1 : 0;
          const bPicked = isPickupInCustody(b.item) ? 1 : 0;
          if (aPicked !== bPicked) return aPicked - bPicked;
        }
        const aNearest = a.item.isNearest ? 0 : 1;
        const bNearest = b.item.isNearest ? 0 : 1;
        if (aNearest !== bNearest) return aNearest - bNearest;
        if (a.distKm === null && b.distKm === null) return 0;
        if (a.distKm === null) return 1;
        if (b.distKm === null) return -1;
        return a.distKm - b.distKm;
      });
  }, [tasks, activeCategory, courierLocation.lat, courierLocation.lng]);

  const sortedMerchantReturnBatches = useMemo(() => {
    return merchantReturnBatches
      .map((batch) => {
        const distKm =
          typeof batch.distanceKm === 'number' && Number.isFinite(batch.distanceKm)
            ? batch.distanceKm
            : batch.lat !== null && batch.lng !== null
              ? calculateHaversineKm(
                  courierLocation.lat,
                  courierLocation.lng,
                  batch.lat,
                  batch.lng
                )
              : null;
        return { batch, distKm };
      })
      .sort((a, b) => {
        const aNearest = a.batch.isNearest ? 0 : 1;
        const bNearest = b.batch.isNearest ? 0 : 1;
        if (aNearest !== bNearest) return aNearest - bNearest;
        if (a.distKm === null && b.distKm === null) return 0;
        if (a.distKm === null) return 1;
        if (b.distKm === null) return -1;
        return a.distKm - b.distKm;
      });
  }, [merchantReturnBatches, courierLocation.lat, courierLocation.lng]);

  const sortedTransferHandoffs = useMemo(() => {
    return transferHandoffs
      .map((handoff) => {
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

        const branchDistKm =
          typeof handoff.branchDistanceKm === 'number' && Number.isFinite(handoff.branchDistanceKm)
            ? handoff.branchDistanceKm
            : hasBranchCoords
              ? calculateHaversineKm(
                  courierLocation.lat,
                  courierLocation.lng,
                  handoff.targetBranchLat as number,
                  handoff.targetBranchLng as number
                )
              : null;

        const counterpartDistKm = hasCounterpartCoords
          ? calculateHaversineKm(
              courierLocation.lat,
              courierLocation.lng,
              handoff.counterpartLat as number,
              handoff.counterpartLng as number
            )
          : handoff.phase === 2 &&
              typeof handoff.distanceKm === 'number' &&
              Number.isFinite(handoff.distanceKm)
            ? handoff.distanceKm
            : handoff.phase === 2 &&
                typeof handoff.distanceMeters === 'number' &&
                Number.isFinite(handoff.distanceMeters)
              ? handoff.distanceMeters / 1000
              : null;

        const primaryDistKm =
          counterpartDistKm !== null
            ? counterpartDistKm
            : typeof handoff.distanceKm === 'number' && Number.isFinite(handoff.distanceKm)
              ? handoff.distanceKm
              : branchDistKm;

        const hasCounterpartAssigned = Boolean(
          handoff.phase === 2 ||
            handoff.counterpartName ||
            handoff.counterpartCourierId ||
            hasCounterpartCoords
        );

        const isMeetingPoint = Boolean(
          hasCounterpartAssigned &&
            (handoff.isMeetingPoint ||
              (counterpartDistKm !== null && counterpartDistKm <= 0.3) ||
              (typeof handoff.distanceMeters === 'number' && handoff.distanceMeters <= 300))
        );

        const isNearRoute = Boolean(
          handoff.isNearRoute ||
            (branchDistKm !== null && branchDistKm <= 3.0) ||
            (primaryDistKm !== null && primaryDistKm <= 3.0)
        );

        return {
          handoff,
          hasCounterpartAssigned,
          hasCounterpartCoords,
          hasBranchCoords,
          branchDistKm,
          counterpartDistKm,
          primaryDistKm,
          isMeetingPoint,
          isNearRoute,
        };
      })
      .sort((a, b) => {
        if (a.isMeetingPoint !== b.isMeetingPoint) return a.isMeetingPoint ? -1 : 1;
        const aNearest = a.handoff.isNearest ? 0 : 1;
        const bNearest = b.handoff.isNearest ? 0 : 1;
        if (aNearest !== bNearest) return aNearest - bNearest;
        if (a.primaryDistKm === null && b.primaryDistKm === null) return 0;
        if (a.primaryDistKm === null) return 1;
        if (b.primaryDistKm === null) return -1;
        return a.primaryDistKm - b.primaryDistKm;
      });
  }, [transferHandoffs, courierLocation.lat, courierLocation.lng]);

  const progressPct = useMemo(() => {
    const total = Math.max(1, courier.totalToday || courier.completedToday + counts.totalRemaining);
    return Math.min(100, Math.round((courier.completedToday / total) * 100));
  }, [courier.completedToday, courier.totalToday, counts.totalRemaining]);

  const firstName = courier.name.split(' ')[0] || courier.name;

  const sectionTitle =
    activeCategory === 'pickup'
      ? t(lang, 'upcomingPickups')
      : activeCategory === 'branch_transfer'
        ? t(lang, 'upcomingBranchTransfers')
        : activeCategory === 'merchant_returns'
          ? t(lang, 'upcomingMerchantReturns')
          : t(lang, 'upcomingShipments');

  const branchDisplay = courier.branch?.trim() || t(lang, 'unassignedBranch');

  return (
    <PullToRefresh lang={lang} refreshing={loading} onRefresh={onRefresh}>
      <div className="w-full max-w-2xl mx-auto px-4 pt-3 pb-28 space-y-4">
        {/* Prominent Receiver Handover Confirmation Alert (multi-branch mode only) */}
        {branchTransferEnabled &&
          transferHandoffs
            .filter((h) => h.role === 'receiver' && h.awaitingMyReceiveConfirm)
            .map((h) => {
            const isConfirming = confirmingHandoffId === h.id;
            return (
              <section
                key={`receive-alert-${h.id}`}
                role="alert"
                className="rounded-2xl bg-emerald-950/95 border-2 border-emerald-400 p-4 shadow-[0_12px_32px_rgba(16,185,129,0.28)] space-y-3"
              >
                <p className="text-xs sm:text-sm font-extrabold text-emerald-100 leading-relaxed">
                  {t(lang, 'receiverConfirmBannerText', {
                    code: h.trackingNumber,
                    count: h.shipmentsCount,
                  })}
                </p>
                <button
                  type="button"
                  disabled={isConfirming}
                  onClick={() => onConfirmTransferHandoff(h)}
                  className="w-full min-h-[48px] px-4 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-slate-950 font-display text-sm font-extrabold flex items-center justify-center gap-2 shadow-md active:scale-[0.98] transition cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
                >
                  {isConfirming ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                      <span>{t(lang, 'confirmingHandoff')}</span>
                    </>
                  ) : (
                    <>
                      <CheckCircle2 className="w-4 h-4 shrink-0" />
                      <span>{t(lang, 'confirmReceiveNowBtn')}</span>
                    </>
                  )}
                </button>
              </section>
            );
          })}

        {/* Driver Header Briefing + Operational Ready Badge */}
        <section className="bg-surface-container-low border border-outline-variant/25 rounded-2xl p-4 shadow-sm flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="relative shrink-0">
              <div className="w-12 h-12 rounded-full bg-surface-container-high ring-2 ring-primary/60 flex items-center justify-center overflow-hidden text-sm font-bold text-primary">
                {courier.avatarUrl ? (
                  <img
                    src={courier.avatarUrl}
                    alt={courier.name}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <span>{firstName.slice(0, 2)}</span>
                )}
              </div>
              <span
                className={`absolute bottom-0 right-0 w-3.5 h-3.5 rounded-full ring-2 ring-surface-container-low ${
                  isOnline ? 'bg-primary' : 'bg-outline'
                }`}
              />
            </div>

            <div className="flex flex-col min-w-0">
              <span className="font-display text-base sm:text-lg font-bold text-on-surface truncate">
                {t(lang, 'welcomeCaptain')} {firstName}
              </span>
              {showBranchLabel && (
                <span className="text-xs text-on-surface-variant truncate">
                  {t(lang, 'branchLabel')}: {branchDisplay}
                </span>
              )}
            </div>
          </div>

          <div
            className={`inline-flex items-center gap-2 px-3.5 min-h-[36px] rounded-full border text-xs font-bold shrink-0 ${
              isOnline
                ? 'bg-primary/15 border-primary/35 text-primary'
                : 'bg-surface-container-high border-outline-variant/40 text-on-surface-variant'
            }`}
          >
            <span
              className={`w-2 h-2 rounded-full shrink-0 ${
                isOnline ? 'bg-primary' : 'bg-outline'
              }`}
            />
            <span className="whitespace-nowrap">
              {isOnline ? t(lang, 'readyForWork') : t(lang, 'offline')}
            </span>
          </div>
        </section>

      {/* Realtime Telemetry KPI Strip */}
      <section className="grid grid-cols-2 gap-3">
        {/* Cash Custody KPI */}
        <div className="bg-surface-container-high border border-outline-variant/25 rounded-2xl p-4 flex flex-col justify-between shadow-sm">
          <div className="flex items-center justify-between mb-1.5">
            <span className="text-xs font-semibold text-secondary">
              {t(lang, 'cashCustody')}
            </span>
            <div className="w-8 h-8 rounded-full bg-secondary/15 flex items-center justify-center text-secondary">
              <Banknote className="w-4 h-4" />
            </div>
          </div>
          <div className="flex items-baseline gap-1.5">
            <span className="font-telemetry text-2xl sm:text-3xl font-bold text-secondary tracking-tight tabular-nums">
              {cashCustody.toLocaleString('en-US')}
            </span>
            <span className="text-xs font-semibold text-secondary/85">
              {curr}
            </span>
          </div>
          <div className="mt-2 flex items-center gap-1 text-[11px] text-on-surface-variant">
            <CheckCircle2 className="w-3.5 h-3.5 text-secondary shrink-0" />
            <span className="truncate">{t(lang, 'readyForDeposit')}</span>
          </div>
        </div>

        {/* Remaining Stops KPI */}
        <div className="bg-surface-container-high border border-outline-variant/25 rounded-2xl p-4 flex flex-col justify-between shadow-sm">
          <div className="flex items-center justify-between mb-1.5">
            <span className="text-xs font-semibold text-primary">
              {t(lang, 'remainingToday')}
            </span>
            <div className="w-8 h-8 rounded-full bg-primary/15 flex items-center justify-center text-primary">
              <Truck className="w-4 h-4" />
            </div>
          </div>
          <div className="flex items-baseline gap-1.5">
            <span className="font-telemetry text-2xl sm:text-3xl font-bold text-primary tracking-tight tabular-nums">
              {counts.totalRemaining}
            </span>
            <span className="text-xs font-semibold text-primary/85">
              {t(lang, 'shipmentUnit')}
            </span>
          </div>
          <div className="mt-2 flex items-center gap-1 text-[11px] text-on-surface-variant">
            <Clock className="w-3.5 h-3.5 text-primary shrink-0" />
            <span className="truncate">
              {t(lang, 'planProgress', { pct: progressPct })}
            </span>
          </div>
        </div>
      </section>

      {/* Segmented Category Filter Tabs (hidden in single_map direct delivery mode to avoid warehouse labels) */}
      {!singleMapDeliveryMode && (
      <section
        className={`grid ${
          branchTransferEnabled ? 'grid-cols-2 sm:grid-cols-4' : 'grid-cols-3'
        } gap-1 bg-surface-container-low border border-outline-variant/25 p-1 rounded-2xl sm:rounded-full shadow-sm`}
        role="tablist"
      >
        {(
          [
            {
              id: 'delivery',
              label: t(lang, 'tabDelivery'),
              count: counts.delivery,
              icon: <Truck className="w-3.5 h-3.5 shrink-0" />,
            },
            {
              id: 'pickup',
              label: t(lang, 'tabPickup'),
              count: counts.pickup,
              icon: <Store className="w-3.5 h-3.5 shrink-0" />,
            },
            {
              id: 'branch_transfer',
              label: t(lang, 'tabBranchTransfer'),
              count: counts.branchTransfers,
              icon: <ArrowLeftRight className="w-3.5 h-3.5 shrink-0" />,
            },
            {
              id: 'merchant_returns',
              label: t(lang, 'tabMerchantReturns'),
              count: counts.merchantReturns,
              icon: <RotateCcw className="w-3.5 h-3.5 shrink-0" />,
            },
          ] as const
        )
          .filter((tab) => branchTransferEnabled || tab.id !== 'branch_transfer')
          .map((tab) => {
          const selected = activeCategory === tab.id;
          const isAccentSecondary = tab.id === 'pickup' || tab.id === 'merchant_returns';
          const isTransferTab = tab.id === 'branch_transfer';
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={selected}
              onClick={() => {
                userPickedTabRef.current = true;
                setActiveCategory(tab.id);
              }}
              className={`min-h-[42px] py-1.5 px-2 rounded-xl sm:rounded-full text-xs font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                selected
                  ? isAccentSecondary
                    ? 'bg-secondary text-on-secondary shadow-sm'
                    : isTransferTab
                      ? 'bg-sky-500 text-slate-950 shadow-sm'
                      : 'bg-primary text-on-primary shadow-sm'
                  : 'text-on-surface-variant hover:text-on-surface'
              }`}
            >
              {tab.icon}
              <span className="truncate">{tab.label}</span>
              <span
                className={`px-2 py-0.5 rounded-full text-[11px] font-bold tabular-nums shrink-0 ${
                  selected
                    ? isAccentSecondary
                      ? 'bg-on-secondary/20 text-on-secondary'
                      : isTransferTab
                        ? 'bg-slate-950/20 text-slate-950'
                        : 'bg-on-primary/20 text-on-primary'
                    : isTransferTab && tab.count > 0
                      ? 'bg-sky-500/20 text-sky-400'
                      : isAccentSecondary && tab.count > 0
                        ? 'bg-secondary/20 text-secondary'
                        : 'bg-surface-container-high text-on-surface-variant'
                }`}
              >
                {tab.count}
              </span>
            </button>
          );
        })}
      </section>
      )}

      {/* Section Header + Manual Instant Refresh */}
      <div className="flex items-center justify-between gap-2 pt-1">
        <h2 className="font-display text-base sm:text-lg font-bold text-on-surface truncate">
          {sectionTitle}
        </h2>
        <div className="flex items-center gap-2 shrink-0">
          <span className="text-xs text-on-surface-variant hidden sm:inline">
            {t(lang, 'smartOrderNearest')}
          </span>
          <button
            type="button"
            onClick={onRefresh}
            disabled={loading || refreshCooldown}
            className="inline-flex items-center gap-1.5 px-3 min-h-[40px] rounded-full bg-surface-container-low border border-outline-variant/30 text-xs font-bold text-primary hover:bg-surface-container-high active:scale-95 transition cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>{t(lang, 'refreshNow')}</span>
          </button>
        </div>
      </div>

      {/* Branch-to-Branch Transfers Tab Queue */}
      {activeCategory === 'branch_transfer' ? (
        loading && sortedTransferHandoffs.length === 0 ? (
          <div className="py-12 text-center text-sm text-on-surface-variant">
            {t(lang, 'loadingTasks')}
          </div>
        ) : sortedTransferHandoffs.length === 0 ? (
          <div className="bg-surface-container-low border border-outline-variant/25 rounded-2xl p-8 text-center space-y-3">
            <ArrowLeftRight className="w-10 h-10 text-sky-400 mx-auto opacity-80" />
            <p className="text-sm font-semibold text-on-surface">{t(lang, 'noBranchTransfers')}</p>
            <button
              type="button"
              onClick={onRefresh}
              disabled={loading || refreshCooldown}
              className="inline-flex items-center justify-center gap-2 px-4 min-h-[44px] rounded-full bg-primary/15 border border-primary/35 text-primary text-xs font-bold hover:bg-primary/20 active:scale-95 transition cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
              <span>{t(lang, 'refreshNow')}</span>
            </button>
          </div>
        ) : (
          <div className="space-y-3.5">
            {sortedTransferHandoffs.map(
              ({
                handoff,
                hasCounterpartAssigned,
                hasCounterpartCoords,
                hasBranchCoords,
                branchDistKm,
                counterpartDistKm,
                primaryDistKm,
                isMeetingPoint,
                isNearRoute,
              }) => {
                const isReceiver = handoff.role === 'receiver';
                const isExpanded = Boolean(expandedTransfers[handoff.id]);
                const isConfirming = confirmingHandoffId === handoff.id;

                const navLat = hasCounterpartCoords
                  ? handoff.counterpartLat
                  : handoff.targetBranchLat;
                const navLng = hasCounterpartCoords
                  ? handoff.counterpartLng
                  : handoff.targetBranchLng;
                const mapsUrl = buildGoogleMapsUrl(
                  navLat,
                  navLng,
                  handoff.targetBranchAddress || handoff.targetBranchName
                );
                const canShowOnAppMap = hasCounterpartCoords || hasBranchCoords;
                const counterpartWaUrl = handoff.counterpartPhone
                  ? formatWhatsAppUrl(handoff.counterpartPhone)
                  : '';

                return (
                  <article
                    key={handoff.id}
                    className={`bg-surface-container-low border rounded-2xl p-4 shadow-sm flex flex-col gap-3 overflow-hidden transition-colors ${
                      isMeetingPoint
                        ? 'border-emerald-400 ring-1 ring-emerald-400/40'
                        : isNearRoute
                          ? 'border-sky-400/60'
                          : 'border-outline-variant/30'
                    }`}
                  >
                    {/* Top Row: Waybill Code + Role Badge + Near Route + Distance */}
                    <div className="flex items-start justify-between gap-2 flex-wrap">
                      <div className="flex items-center gap-1.5 flex-wrap text-xs min-w-0">
                        <span
                          className="font-telemetry text-xs font-bold bg-surface-container-highest text-on-surface px-2.5 py-1 rounded-lg tabular-nums shrink-0"
                          dir="ltr"
                        >
                          #{handoff.trackingNumber}
                        </span>

                        <span
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 border ${
                            isReceiver
                              ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-400'
                              : 'bg-sky-500/15 border-sky-500/35 text-sky-400'
                          }`}
                        >
                          <span>
                            {isReceiver
                              ? t(lang, 'transferRoleReceive')
                              : t(lang, 'transferRoleDeliver')}
                          </span>
                        </span>

                        {isNearRoute && (
                          <span className="px-2 py-0.5 rounded-full bg-amber-500/15 border border-amber-400/40 text-amber-400 text-[10px] font-extrabold inline-flex items-center gap-1">
                            <Sparkles className="w-3 h-3 shrink-0" />
                            <span>{t(lang, 'nearYourRouteBadge')}</span>
                          </span>
                        )}

                        {handoff.isNearest && (
                          <span className="px-2 py-0.5 rounded-full bg-primary/15 text-primary text-[10px] font-extrabold">
                            {t(lang, 'nearestNowBadge')}
                          </span>
                        )}
                      </div>

                      {primaryDistKm !== null && (
                        <span className="text-xs font-bold text-primary inline-flex items-center gap-1 tabular-nums shrink-0">
                          <MapPin className="w-3.5 h-3.5" />
                          <span>
                            {t(lang, 'distanceAwayLabel', {
                              dist: formatDistance(primaryDistKm, lang),
                            })}
                          </span>
                        </span>
                      )}
                    </div>

                    {/* 300m Meeting Point Live Alert inside card */}
                    {isMeetingPoint && (
                      <div className="rounded-xl bg-emerald-500/15 border border-emerald-400/60 px-3 py-2.5 text-xs font-extrabold text-emerald-300 flex items-center gap-2">
                        <span>{t(lang, 'meetingPointAlertText')}</span>
                      </div>
                    )}

                    {/* Destination Branch Details + Full Address + Branch Distance */}
                    <div className="rounded-xl bg-surface-container border border-outline-variant/25 p-3 space-y-1.5 min-w-0">
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <div className="flex items-center gap-2 min-w-0 flex-1">
                          <div className="w-8 h-8 rounded-lg bg-slate-900 border border-amber-400/70 flex items-center justify-center text-base shrink-0">
                            <span>🏢</span>
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="text-[10px] font-semibold text-on-surface-variant">
                              {t(lang, 'destinationBranchLabel')}
                              {handoff.sourceBranchName
                                ? ` · ${handoff.sourceBranchName} ←`
                                : ''}
                            </div>
                            <h3 className="font-display text-sm sm:text-base font-bold text-on-surface truncate">
                              {handoff.targetBranchName || t(lang, 'awaitingCounterpartTitle')}
                            </h3>
                          </div>
                        </div>

                        {branchDistKm !== null && (
                          <span className="px-2 py-0.5 rounded-full bg-surface-container-high border border-outline-variant/30 text-[11px] font-bold text-secondary tabular-nums shrink-0">
                            {t(lang, 'distanceAwayLabel', {
                              dist: formatDistance(branchDistKm, lang),
                            })}
                          </span>
                        )}
                      </div>

                      {handoff.targetBranchAddress && (
                        <p className="text-xs text-on-surface-variant flex items-start gap-1.5 leading-relaxed min-w-0 pt-0.5">
                          <MapPin className="w-3.5 h-3.5 text-outline shrink-0 mt-0.5" />
                          <span className="break-words min-w-0">{handoff.targetBranchAddress}</span>
                        </p>
                      )}
                    </div>

                    {/* Shipments Count + Expandable GM... Waybills List */}
                    <div className="rounded-xl bg-surface-container border border-outline-variant/20 overflow-hidden">
                      <button
                        type="button"
                        onClick={() =>
                          handoff.shipments.length > 0 &&
                          setExpandedTransfers((prev) => ({
                            ...prev,
                            [handoff.id]: !prev[handoff.id],
                          }))
                        }
                        className={`w-full px-3 py-2.5 flex items-center justify-between gap-2 text-xs font-bold transition ${
                          handoff.shipments.length > 0
                            ? 'hover:bg-surface-container-high cursor-pointer'
                            : 'cursor-default'
                        }`}
                      >
                        <div className="flex items-center gap-2 text-on-surface min-w-0">
                          <Package className="w-4 h-4 text-sky-400 shrink-0" />
                          <span className="truncate">
                            {t(lang, 'transferShipmentsCountLabel')}:{' '}
                            <span className="font-telemetry text-primary tabular-nums">
                              {handoff.shipmentsCount} {t(lang, 'shipmentUnit')}
                            </span>
                          </span>
                        </div>

                        {handoff.shipments.length > 0 && (
                          <span className="inline-flex items-center gap-1 text-[11px] font-bold text-primary shrink-0">
                            <span>
                              {isExpanded
                                ? t(lang, 'hideWaybillsList')
                                : t(lang, 'showWaybillsList', {
                                    count: handoff.shipments.length,
                                  })}
                            </span>
                            {isExpanded ? (
                              <ChevronUp className="w-4 h-4" />
                            ) : (
                              <ChevronDown className="w-4 h-4" />
                            )}
                          </span>
                        )}
                      </button>

                      {isExpanded && handoff.shipments.length > 0 && (
                        <div className="border-t border-outline-variant/20 bg-surface-container-lowest/70 divide-y divide-outline-variant/15">
                          {handoff.shipments.map((w) => (
                            <div
                              key={w.id + '-' + w.trackingNumber}
                              className="px-3 py-2 flex items-center justify-between gap-2 text-[11px] min-w-0"
                            >
                              <div className="flex items-center gap-1.5 min-w-0 flex-1 overflow-hidden">
                                <span
                                  dir="ltr"
                                  className="font-telemetry font-bold text-on-surface tabular-nums shrink-0"
                                >
                                  #{w.trackingNumber}
                                </span>
                                {w.recipientName && (
                                  <>
                                    <span className="text-on-surface-variant shrink-0">·</span>
                                    <span className="text-on-surface-variant truncate min-w-0 flex-1">
                                      {w.recipientName}
                                    </span>
                                  </>
                                )}
                              </div>
                              {w.pieces !== undefined && (
                                <span className="text-secondary font-bold shrink-0 tabular-nums">
                                  {w.pieces} {t(lang, 'pieceUnit')}
                                </span>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* Counterpart Courier Live Status OR Receiving Branch HQ Destination */}
                    {hasCounterpartAssigned ? (
                      <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/35 p-3 space-y-2.5">
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0 flex-1">
                            <div className="w-9 h-9 rounded-full bg-gradient-to-br from-emerald-500 to-amber-500 text-white flex items-center justify-center text-base shrink-0 shadow-sm">
                              <span>🤝</span>
                            </div>
                            <div className="min-w-0 flex-1">
                              <div className="text-[10px] font-bold text-emerald-400">
                                {t(lang, 'counterpartAssignedTitle')}
                              </div>
                              <div className="font-display text-sm font-bold text-on-surface truncate">
                                {handoff.counterpartName || t(lang, 'transferPhaseCourierLabel')}
                              </div>
                              {(handoff.counterpartBranchName || handoff.targetBranchName) && (
                                <div className="text-[11px] text-on-surface-variant truncate flex items-center gap-1">
                                  <Building2 className="w-3 h-3 shrink-0" />
                                  <span className="truncate">
                                    {handoff.counterpartBranchName || handoff.targetBranchName}
                                  </span>
                                </div>
                              )}
                            </div>
                          </div>

                          {counterpartDistKm !== null && (
                            <div className="flex flex-col items-end shrink-0">
                              <span className="text-[10px] text-on-surface-variant">
                                {t(lang, 'counterpartDistanceLabel')}
                              </span>
                              <span className="font-telemetry text-xs font-extrabold text-emerald-400 tabular-nums">
                                {formatDistance(counterpartDistKm, lang)}
                              </span>
                            </div>
                          )}
                        </div>

                        {handoff.counterpartPhone && (
                          <div className="grid grid-cols-2 gap-2">
                            <a
                              href={`tel:${handoff.counterpartPhone}`}
                              className="min-h-[40px] rounded-xl bg-surface-container-high hover:bg-surface-bright text-on-surface text-xs font-bold flex items-center justify-center gap-1.5 transition"
                            >
                              <Phone className="w-3.5 h-3.5 text-primary shrink-0" />
                              <span>{t(lang, 'call')}</span>
                            </a>
                            <a
                              href={counterpartWaUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="min-h-[40px] rounded-xl bg-surface-container-high hover:bg-surface-bright text-on-surface text-xs font-bold flex items-center justify-center gap-1.5 transition"
                            >
                              <MessageCircle className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                              <span>{t(lang, 'whatsapp')}</span>
                            </a>
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className="rounded-xl bg-surface-container-high/60 border border-amber-400/35 p-3 flex items-center justify-between gap-2.5">
                        <div className="flex items-start gap-2 min-w-0">
                          <span className="text-base leading-none mt-0.5 shrink-0">🏢</span>
                          <div className="min-w-0">
                            <div className="text-xs font-bold text-amber-400">
                              {t(lang, 'awaitingCounterpartTitle')}
                            </div>
                            <p className="text-[11px] text-on-surface-variant leading-snug mt-0.5">
                              {t(lang, 'awaitingCounterpartDesc')}
                            </p>
                          </div>
                        </div>
                        {handoff.targetBranchPhone && (
                          <a
                            href={`tel:${handoff.targetBranchPhone}`}
                            aria-label={t(lang, 'call')}
                            className="w-9 h-9 rounded-xl bg-surface-container border border-outline-variant/30 text-primary flex items-center justify-center shrink-0"
                          >
                            <Phone className="w-4 h-4" />
                          </a>
                        )}
                      </div>
                    )}

                    {/* Quick Action Buttons: View on App Map + Google Maps + Confirm Handover */}
                    <div className="space-y-2 pt-0.5">
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => onOpenTransferOnMap(handoff)}
                          disabled={!canShowOnAppMap}
                          className="min-h-[44px] px-2.5 rounded-xl bg-sky-500/15 hover:bg-sky-500/25 border border-sky-400/40 text-sky-300 text-xs font-bold flex items-center justify-center gap-1.5 active:scale-[0.98] transition cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                        >
                          <span className="truncate">{t(lang, 'showOnAppMapBtn')}</span>
                        </button>

                        <a
                          href={mapsUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="min-h-[44px] px-2.5 rounded-xl bg-surface-container-high hover:bg-surface-bright border border-outline-variant/30 text-on-surface text-xs font-bold flex items-center justify-center gap-1.5 active:scale-[0.98] transition"
                        >
                          <span className="truncate">{t(lang, 'googleMapsRouteBtn')}</span>
                        </a>
                      </div>

                      {(() => {
                        const isAwaitingReceiver =
                          !isReceiver && handoff.handoffStage === 'awaiting_receiver_confirm';
                        if (isAwaitingReceiver) {
                          return (
                            <button
                              type="button"
                              disabled
                              className="w-full min-h-[48px] px-4 py-2.5 rounded-xl bg-amber-500/15 border border-amber-400/50 text-amber-300 font-display text-xs sm:text-sm font-bold flex items-center justify-center gap-2 opacity-90 cursor-not-allowed"
                            >
                              <span>{t(lang, 'awaitingReceiverConfirmState')}</span>
                            </button>
                          );
                        }
                        return (
                          <button
                            type="button"
                            disabled={isConfirming}
                            onClick={() => onConfirmTransferHandoff(handoff)}
                            className={`w-full min-h-[48px] px-4 py-2.5 rounded-xl font-display text-xs sm:text-sm font-bold flex items-center justify-center gap-2 active:scale-[0.98] transition disabled:opacity-60 disabled:cursor-not-allowed cursor-pointer ${
                              isMeetingPoint || (isReceiver && handoff.awaitingMyReceiveConfirm)
                                ? 'bg-emerald-400 hover:bg-emerald-300 text-slate-950 shadow-[0_6px_22px_-4px_rgba(16,185,129,0.55)]'
                                : 'bg-primary hover:bg-primary-fixed text-on-primary shadow-[0_6px_20px_-4px_rgba(16,185,129,0.35)]'
                            }`}
                          >
                            {isConfirming ? (
                              <>
                                <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                                <span>{t(lang, 'confirmingHandoff')}</span>
                              </>
                            ) : (
                              <span>
                                {isReceiver
                                  ? t(lang, 'confirmTransferReceiveBtn')
                                  : t(lang, 'confirmTransferDeliverBtn')}
                              </span>
                            )}
                          </button>
                        );
                      })()}
                    </div>
                  </article>
                );
              }
            )}
          </div>
        )
      ) : /* Merchant Return Batches Tab Queue */
      activeCategory === 'merchant_returns' ? (
        loading && sortedMerchantReturnBatches.length === 0 && filteredTasks.length === 0 ? (
          <div className="py-12 text-center text-sm text-on-surface-variant">
            {t(lang, 'loadingTasks')}
          </div>
        ) : sortedMerchantReturnBatches.length === 0 && filteredTasks.length === 0 ? (
          <div className="bg-surface-container-low border border-outline-variant/25 rounded-2xl p-8 text-center space-y-3">
            <CheckCircle2 className="w-10 h-10 text-primary mx-auto opacity-80" />
            <p className="text-sm font-semibold text-on-surface">{t(lang, 'noTasksInTab')}</p>
            <button
              type="button"
              onClick={onRefresh}
              disabled={loading || refreshCooldown}
              className="inline-flex items-center justify-center gap-2 px-4 min-h-[44px] rounded-full bg-primary/15 border border-primary/35 text-primary text-xs font-bold hover:bg-primary/20 active:scale-95 transition cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
              <span>{t(lang, 'refreshNow')}</span>
            </button>
          </div>
        ) : (
          <div className="space-y-3.5">
            {sortedMerchantReturnBatches.map(({ batch, distKm }) => {
              const isSubmitting = deliveringMerchantBatchId === batch.id;
              const isExpanded = Boolean(expandedBatches[batch.id]);
              const visibleShipments = isExpanded ? batch.shipments : batch.shipments.slice(0, 4);
              const whatsappUrl = formatWhatsAppUrl(batch.merchantPhone);
              const hasCoords = batch.lat !== null && batch.lng !== null;
              const mapsUrl = buildGoogleMapsUrl(batch.lat, batch.lng, batch.address);
              const batchCurrency = batch.currencySymbol || curr;

              return (
                <article
                  key={batch.id}
                  className="bg-surface-container-low border border-secondary/40 rounded-2xl p-4 shadow-sm flex flex-col gap-3 overflow-hidden"
                >
                  {/* Batch Header + Distance */}
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-2 flex-wrap text-xs min-w-0">
                      <span
                        className="font-telemetry text-xs font-bold bg-surface-container-highest text-on-surface px-2.5 py-1 rounded-lg tabular-nums shrink-0"
                        dir="ltr"
                      >
                        #{batch.batchCode}
                      </span>
                      <span className="text-[11px] font-bold text-secondary inline-flex items-center gap-1">
                        <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                        <span>{t(lang, 'merchantReturnBatchLabel')}</span>
                      </span>
                      {batch.isNearest && (
                        <span className="px-2 py-0.5 rounded-full bg-primary/15 text-primary text-[10px] font-extrabold">
                          {t(lang, 'nearestNowBadge')}
                        </span>
                      )}
                    </div>

                    {distKm !== null && (
                      <span className="text-xs font-bold text-primary inline-flex items-center gap-1 tabular-nums shrink-0">
                        <MapPin className="w-3.5 h-3.5" />
                        <span>{formatDistance(distKm, lang)}</span>
                      </span>
                    )}
                  </div>

                  {/* Merchant Name, Phone, Address */}
                  <div className="space-y-1.5 min-w-0">
                    <div className="flex items-center justify-between gap-2 min-w-0">
                      <h3 className="font-display text-base font-bold text-on-surface flex items-center gap-2 min-w-0 flex-1">
                        <Store className="w-4 h-4 text-secondary shrink-0" />
                        <span className="truncate">{batch.merchantName}</span>
                      </h3>
                      {batch.merchantPhone && (
                        <span
                          dir="ltr"
                          className="font-telemetry text-[11px] font-semibold text-on-surface-variant shrink-0 tabular-nums"
                        >
                          {batch.merchantPhone}
                        </span>
                      )}
                    </div>

                    {batch.address && (
                      <p className="text-xs sm:text-sm text-on-surface-variant flex items-start gap-1.5 leading-relaxed min-w-0">
                        <MapPin className="w-4 h-4 text-outline shrink-0 mt-0.5" />
                        <span className="break-words min-w-0">{batch.address}</span>
                      </p>
                    )}

                    {batch.isApproxLocation && (
                      <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-secondary">
                        <MapPin className="w-3 h-3 shrink-0" />
                        <span>{t(lang, 'approxLocationNote')}</span>
                      </span>
                    )}
                  </div>

                  {/* Financial Status Badge */}
                  {batch.cashToMerchant > 0 ? (
                    <div className="flex items-center gap-2 px-3.5 py-2.5 rounded-xl bg-secondary/15 border border-secondary/45 text-secondary font-bold text-xs sm:text-sm">
                      <Banknote className="w-4 h-4 shrink-0" />
                      <span className="tabular-nums">
                        {t(lang, 'cashToMerchantBadge', {
                          amount: batch.cashToMerchant.toLocaleString('en-US'),
                          currency: batchCurrency,
                        })}
                      </span>
                    </div>
                  ) : (
                    <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-surface-container border border-outline-variant/25 text-on-surface-variant font-semibold text-xs">
                      <Package className="w-4 h-4 text-primary shrink-0" />
                      <span>{t(lang, 'returnsOnlyNoCashBadge')}</span>
                    </div>
                  )}

                  {/* Returned Orders Count & Waybills List */}
                  <div className="space-y-2 min-w-0">
                    <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-surface-container border border-outline-variant/20 min-w-0">
                      <div className="flex items-center gap-2 text-secondary text-xs font-bold min-w-0">
                        <Package className="w-4 h-4 shrink-0" />
                        <span className="tabular-nums truncate">
                          {t(lang, 'returnedOrdersCountLabel')}: {batch.shipmentsCount}
                        </span>
                      </div>
                      <span className="text-[11px] font-bold text-primary whitespace-nowrap shrink-0 tabular-nums">
                        {batch.totalPieces} {t(lang, 'pieceUnit')}
                      </span>
                    </div>

                    {batch.shipments.length > 0 && (
                      <div className="rounded-xl bg-surface-container-lowest/70 border border-outline-variant/20 divide-y divide-outline-variant/15 overflow-hidden">
                        {visibleShipments.map((w) => {
                          const secondaryLabel = w.recipientName || w.itemsSummary || w.notes || '';
                          return (
                            <div
                              key={w.id + '-' + w.trackingNumber}
                              className="px-3 py-2 flex items-center justify-between gap-2 text-[11px] min-w-0 overflow-hidden"
                            >
                              <div className="flex items-center gap-1.5 min-w-0 flex-1 overflow-hidden">
                                <span
                                  dir="ltr"
                                  className="font-telemetry font-bold text-on-surface tabular-nums shrink-0"
                                >
                                  #{w.trackingNumber}
                                </span>
                                {secondaryLabel && (
                                  <>
                                    <span className="text-on-surface-variant shrink-0">·</span>
                                    <span className="text-on-surface-variant truncate min-w-0 flex-1">
                                      {secondaryLabel}
                                    </span>
                                  </>
                                )}
                              </div>
                              <span className="text-secondary font-bold shrink-0 whitespace-nowrap tabular-nums">
                                {w.pieces} {t(lang, 'pieceUnit')}
                              </span>
                            </div>
                          );
                        })}
                        {batch.shipments.length > 4 && (
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedBatches((prev) => ({
                                ...prev,
                                [batch.id]: !prev[batch.id],
                              }))
                            }
                            className="w-full px-3 py-1.5 text-[11px] font-bold text-primary text-center hover:bg-surface-container transition cursor-pointer"
                          >
                            {isExpanded
                              ? lang === 'ar'
                                ? 'عرض أقل'
                                : 'Show less'
                              : `+${batch.shipments.length - 4} ${
                                  lang === 'ar' ? 'بوالص أخرى — عرض الكل' : 'more waybills'
                                }`}
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Merchant Call / WhatsApp / Open Location on Map */}
                  <div className={`grid ${liveMapEnabled ? 'grid-cols-3' : 'grid-cols-2'} gap-2 pt-0.5`}>
                    <a
                      href={batch.merchantPhone ? `tel:${batch.merchantPhone}` : undefined}
                      className={`min-h-[44px] bg-surface-container-high hover:bg-surface-bright active:scale-[0.98] text-on-surface rounded-xl flex items-center justify-center gap-1.5 text-xs font-bold transition-all ${
                        !batch.merchantPhone ? 'opacity-50 pointer-events-none' : ''
                      }`}
                    >
                      <Phone className="w-4 h-4 text-primary shrink-0" />
                      <span>{t(lang, 'call')}</span>
                    </a>

                    <a
                      href={batch.merchantPhone ? whatsappUrl : undefined}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={`min-h-[44px] bg-surface-container-high hover:bg-surface-bright active:scale-[0.98] text-on-surface rounded-xl flex items-center justify-center gap-1.5 text-xs font-bold transition-all ${
                        !batch.merchantPhone ? 'opacity-50 pointer-events-none' : ''
                      }`}
                    >
                      <MessageCircle className="w-4 h-4 text-primary shrink-0" />
                      <span>{t(lang, 'whatsapp')}</span>
                    </a>

                    {liveMapEnabled && (
                      hasCoords ? (
                        <button
                          type="button"
                          onClick={() => onOpenMerchantReturnOnMap(batch)}
                          className="min-h-[44px] px-1.5 bg-surface-container-highest hover:bg-surface-bright active:scale-[0.98] text-on-surface rounded-xl flex items-center justify-center gap-1 text-[11px] font-bold transition-all cursor-pointer"
                        >
                          <MapPin className="w-4 h-4 text-secondary shrink-0" />
                          <span className="truncate">{t(lang, 'openLocationOnMap')}</span>
                        </button>
                      ) : (
                        <a
                          href={mapsUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="min-h-[44px] px-1.5 bg-surface-container-highest hover:bg-surface-bright active:scale-[0.98] text-on-surface rounded-xl flex items-center justify-center gap-1 text-[11px] font-bold transition-all"
                        >
                          <Navigation className="w-4 h-4 text-secondary shrink-0" />
                          <span className="truncate">{t(lang, 'navMap')}</span>
                        </a>
                      )
                    )}
                  </div>

                  {/* Optional Recipient Name + Primary Confirm Button */}
                  <div className="space-y-2 pt-1 border-t border-outline-variant/20">
                    <label className="block text-[11px] font-semibold text-on-surface-variant">
                      {t(lang, 'merchantRecipientNameLabel')}
                    </label>
                    <input
                      type="text"
                      value={recipientNames[batch.id] ?? ''}
                      onChange={(e) =>
                        setRecipientNames((prev) => ({ ...prev, [batch.id]: e.target.value }))
                      }
                      disabled={isSubmitting}
                      placeholder={t(lang, 'merchantRecipientNamePlaceholder')}
                      className="w-full min-h-[42px] px-3 rounded-xl bg-surface-container border border-outline-variant/30 text-xs sm:text-sm text-on-surface placeholder:text-on-surface-variant/60 focus:outline-none focus:border-primary transition"
                    />

                    <button
                      type="button"
                      disabled={isSubmitting}
                      onClick={() =>
                        onDeliverMerchantReturnBatch(batch, recipientNames[batch.id]?.trim())
                      }
                      className="w-full min-h-[48px] px-4 py-2.5 rounded-xl bg-primary hover:bg-primary-fixed active:scale-[0.98] text-on-primary text-sm font-bold flex items-center justify-center gap-2 shadow-[0_6px_20px_-4px_rgba(16,185,129,0.4)] transition-all disabled:opacity-60 cursor-pointer"
                    >
                      {isSubmitting ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                          <span>{t(lang, 'confirmingDeliverToMerchant')}</span>
                        </>
                      ) : (
                        <>
                          <PackageCheck className="w-4 h-4 shrink-0" />
                          <span>{t(lang, 'confirmDeliverToMerchantBtn')}</span>
                        </>
                      )}
                    </button>
                  </div>
                </article>
              );
            })}

            {filteredTasks.map(({ item, distKm }) => {
              const mapsUrl = buildGoogleMapsUrl(item.lat, item.lng, item.address);
              const whatsappUrl = formatWhatsAppUrl(item.customerPhone);
              const itemCurrency = item.currencySymbol || curr;

              return (
                <article
                  key={item.id}
                  className="bg-surface-container-low border border-outline-variant/30 rounded-2xl p-4 shadow-sm flex flex-col gap-3 overflow-hidden"
                >
                  <div
                    role="button"
                    tabIndex={0}
                    onClick={() => onSelectShipment(item)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        onSelectShipment(item);
                      }
                    }}
                    className="space-y-2 cursor-pointer focus:outline-none min-w-0"
                  >
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className="flex items-center gap-2 flex-wrap text-xs min-w-0">
                        <span
                          className="font-telemetry text-xs font-bold bg-surface-container-highest text-on-surface px-2.5 py-1 rounded-lg tabular-nums shrink-0"
                          dir="ltr"
                        >
                          #{item.trackingNumber}
                        </span>
                        <span className="text-[11px] font-bold text-secondary inline-flex items-center gap-1">
                          <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                          <span>{item.statusLabel || t(lang, 'merchantReturnPinLabel')}</span>
                        </span>
                        {item.isNearest && (
                          <span className="px-2 py-0.5 rounded-full bg-primary/15 text-primary text-[10px] font-extrabold">
                            {t(lang, 'nearestNowBadge')}
                          </span>
                        )}
                      </div>
                      {distKm !== null && (
                        <span className="text-xs font-bold text-primary inline-flex items-center gap-1 tabular-nums shrink-0">
                          <MapPin className="w-3.5 h-3.5" />
                          <span>{formatDistance(distKm, lang)}</span>
                        </span>
                      )}
                    </div>

                    <h3 className="font-display text-base font-bold text-on-surface flex items-center gap-2 min-w-0">
                      <Store className="w-4 h-4 text-secondary shrink-0" />
                      <span className="truncate">{item.merchantName || item.customerName}</span>
                    </h3>

                    {item.address && (
                      <p className="text-xs sm:text-sm text-on-surface-variant flex items-start gap-1.5 leading-relaxed min-w-0">
                        <MapPin className="w-4 h-4 text-outline shrink-0 mt-0.5" />
                        <span className="break-words min-w-0">{item.address}</span>
                      </p>
                    )}

                    {item.isApproxLocation && (
                      <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-secondary">
                        <MapPin className="w-3 h-3 shrink-0" />
                        <span>{t(lang, 'approxLocationNote')}</span>
                      </span>
                    )}

                    {item.codAmount > 0 && (
                      <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-surface-container border border-outline-variant/20 text-secondary text-xs font-bold">
                        <Banknote className="w-4 h-4 shrink-0" />
                        <span className="font-telemetry tabular-nums">
                          {item.codAmount.toLocaleString('en-US')} {itemCurrency}
                        </span>
                      </div>
                    )}
                  </div>

                  <div className={`grid ${liveMapEnabled ? 'grid-cols-3' : 'grid-cols-2'} gap-2 pt-0.5`}>
                    <a
                      href={item.customerPhone ? `tel:${item.customerPhone}` : undefined}
                      className={`min-h-[44px] bg-surface-container-high hover:bg-surface-bright text-on-surface rounded-xl flex items-center justify-center gap-1.5 text-xs font-bold transition-all ${
                        !item.customerPhone ? 'opacity-50 pointer-events-none' : ''
                      }`}
                    >
                      <Phone className="w-4 h-4 text-primary shrink-0" />
                      <span>{t(lang, 'call')}</span>
                    </a>
                    <a
                      href={item.customerPhone ? whatsappUrl : undefined}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={`min-h-[44px] bg-surface-container-high hover:bg-surface-bright text-on-surface rounded-xl flex items-center justify-center gap-1.5 text-xs font-bold transition-all ${
                        !item.customerPhone ? 'opacity-50 pointer-events-none' : ''
                      }`}
                    >
                      <MessageCircle className="w-4 h-4 text-primary shrink-0" />
                      <span>{t(lang, 'whatsapp')}</span>
                    </a>
                    {liveMapEnabled && (
                      <a
                        href={mapsUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="min-h-[44px] bg-surface-container-highest hover:bg-surface-bright text-on-surface rounded-xl flex items-center justify-center gap-1.5 text-xs font-bold transition-all"
                      >
                        <Navigation className="w-4 h-4 text-secondary shrink-0" />
                        <span>{t(lang, 'navigate')}</span>
                      </a>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )
      ) : /* Standard 3-Tab Shipment & Pickup Cards Queue */
      loading && filteredTasks.length === 0 ? (
        <div className="py-12 text-center text-sm text-on-surface-variant">
          {t(lang, 'loadingTasks')}
        </div>
      ) : filteredTasks.length === 0 ? (
        <div className="bg-surface-container-low border border-outline-variant/25 rounded-2xl p-8 text-center space-y-3">
          <CheckCircle2 className="w-10 h-10 text-primary mx-auto opacity-80" />
          <p className="text-sm font-semibold text-on-surface">
            {t(lang, 'noTasksInTab')}
          </p>
          <button
            type="button"
            onClick={onRefresh}
            disabled={loading || refreshCooldown}
            className="inline-flex items-center justify-center gap-2 px-4 min-h-[44px] rounded-full bg-primary/15 border border-primary/35 text-primary text-xs font-bold hover:bg-primary/20 active:scale-95 transition cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            <span>{t(lang, 'refreshNow')}</span>
          </button>
        </div>
      ) : (
        <div className="space-y-3.5">
          {filteredTasks.map(({ item, distKm }, idx) => {
            const isPickup = item.category === 'pickup';
            const pickedUp = isPickup && isPickupInCustody(item);
            const isFirst = idx === 0 && activeCategory === 'delivery';
            const mapsUrl = buildGoogleMapsUrl(item.lat, item.lng, item.address);
            const whatsappUrl = formatWhatsAppUrl(item.customerPhone);
            const waybills = item.batchShipments || [];
            const pickupCount = Math.max(item.shipmentsCount ?? 0, waybills.length, item.itemsCount ?? 1);

            return (
              <article
                key={item.id}
                className={`bg-surface-container-low border rounded-2xl p-4 shadow-sm flex flex-col gap-3 transition-colors overflow-hidden ${
                  isPickup && !pickedUp
                    ? 'border-secondary/40 hover:border-secondary/70'
                    : 'border-outline-variant/25 hover:border-primary/40'
                }`}
              >
                {/* Clickable Top Section -> Opens Pickup Batch or Shipment Details */}
                <div
                  role="button"
                  tabIndex={0}
                  onClick={() => onSelectShipment(item)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onSelectShipment(item);
                    }
                  }}
                  className="space-y-2.5 cursor-pointer focus:outline-none min-w-0"
                >
                  {/* Waybill / Batch Code + Status + Haversine Distance */}
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-2 flex-wrap text-xs min-w-0">
                      <span
                        className="font-telemetry text-xs font-bold bg-surface-container-highest text-on-surface px-2.5 py-1 rounded-lg tabular-nums shrink-0"
                        dir="ltr"
                      >
                        #{item.batchCode || item.trackingNumber}
                      </span>

                      {isPickup ? (
                        <>
                          {item.isPickupBatch && (
                            <span className="text-[11px] font-bold text-secondary inline-flex items-center gap-1">
                              <Package className="w-3.5 h-3.5 shrink-0" />
                              {t(lang, 'pickupBatchLabel')}
                            </span>
                          )}
                          <span
                            className={`text-[11px] font-bold inline-flex items-center gap-1 ${
                              pickedUp ? 'text-primary' : 'text-secondary'
                            }`}
                          >
                            {pickedUp ? (
                              <PackageCheck className="w-3.5 h-3.5 shrink-0" />
                            ) : (
                              <Clock className="w-3.5 h-3.5 shrink-0" />
                            )}
                            <span>
                              {pickedUp
                                ? t(lang, 'pickupStatusInCustody')
                                : item.statusLabel || t(lang, 'pickupStatusAwaiting')}
                            </span>
                          </span>
                        </>
                      ) : (
                        <>
                          {item.priority === 'urgent' && (
                            <span className="text-tertiary text-[11px] font-bold inline-flex items-center gap-1">
                              <Zap className="w-3 h-3" />
                              {t(lang, 'urgentDelivery')}
                            </span>
                          )}

                          {item.priority === 'high_value' && (
                            <span className="text-secondary text-[11px] font-bold inline-flex items-center gap-1">
                              <Shield className="w-3 h-3" />
                              {t(lang, 'highValue')}
                            </span>
                          )}

                          {item.priority === 'normal' && (item.statusLabel || item.timeWindow) && (
                            <span className="text-on-surface-variant text-[11px] font-medium inline-flex items-center gap-1">
                              <Clock className="w-3 h-3" />
                              {item.statusLabel || item.timeWindow}
                            </span>
                          )}
                        </>
                      )}
                      {item.isNearest && (
                        <span className="px-2 py-0.5 rounded-full bg-primary/15 text-primary text-[10px] font-extrabold">
                          {t(lang, 'nearestNowBadge')}
                        </span>
                      )}
                    </div>

                    {distKm !== null && (
                      <span className="text-xs font-bold text-primary inline-flex items-center gap-1 tabular-nums shrink-0">
                        <MapPin className="w-3.5 h-3.5" />
                        <span>{formatDistance(distKm, lang)}</span>
                      </span>
                    )}
                  </div>

                  {/* Merchant / Customer Name & Phone & Address */}
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center justify-between gap-2 min-w-0">
                      <h3 className="font-display text-base font-bold text-on-surface flex items-center gap-2 min-w-0 flex-1">
                        {isPickup ? (
                          <Store className="w-4 h-4 text-secondary shrink-0" />
                        ) : (
                          <User className="w-4 h-4 text-primary shrink-0" />
                        )}
                        <span className="truncate">
                          {isPickup ? item.merchantName || item.customerName : item.customerName}
                        </span>
                      </h3>
                      {isPickup && item.customerPhone && (
                        <span
                          dir="ltr"
                          className="font-telemetry text-[11px] font-semibold text-on-surface-variant shrink-0 tabular-nums"
                        >
                          {item.customerPhone}
                        </span>
                      )}
                    </div>
                    {item.address && (
                      <p className="text-xs sm:text-sm text-on-surface-variant flex items-start gap-1.5 leading-relaxed min-w-0">
                        <MapPin className="w-4 h-4 text-outline shrink-0 mt-0.5" />
                        <span className="break-words min-w-0">{item.address}</span>
                      </p>
                    )}
                    {item.isApproxLocation && (
                      <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-secondary">
                        <MapPin className="w-3 h-3 shrink-0" />
                        <span>{t(lang, 'approxLocationNote')}</span>
                      </span>
                    )}
                  </div>

                  {/* Pickup Expected Count & Waybill Preview OR COD / Prepaid Strip */}
                  {isPickup ? (
                    <div className="space-y-2 min-w-0">
                      <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-surface-container border border-outline-variant/20 min-w-0">
                        <div className="flex items-center gap-2 text-secondary text-xs font-bold min-w-0">
                          <Package className="w-4 h-4 shrink-0" />
                          <span className="tabular-nums truncate">
                            {t(lang, 'expectedShipmentsLabel')}: {pickupCount}
                          </span>
                        </div>
                        <span className="text-[11px] font-semibold text-primary whitespace-nowrap shrink-0">
                          {t(lang, 'reviewAndReceiveBatch')}
                        </span>
                      </div>

                      {waybills.length > 0 && (
                        <div className="rounded-xl bg-surface-container-lowest/70 border border-outline-variant/20 divide-y divide-outline-variant/15 overflow-hidden">
                          {waybills.slice(0, 3).map((w) => {
                            const secondaryLabel = w.recipientName || w.itemsSummary || w.notes || '';
                            return (
                              <div
                                key={w.id + '-' + w.trackingNumber}
                                className="px-3 py-2 flex items-center justify-between gap-2 text-[11px] min-w-0 overflow-hidden"
                              >
                                <div className="flex items-center gap-1.5 min-w-0 flex-1 overflow-hidden">
                                  <span
                                    dir="ltr"
                                    className="font-telemetry font-bold text-on-surface tabular-nums shrink-0"
                                  >
                                    #{w.trackingNumber}
                                  </span>
                                  {secondaryLabel && (
                                    <>
                                      <span className="text-on-surface-variant shrink-0">·</span>
                                      <span className="text-on-surface-variant truncate min-w-0 flex-1">
                                        {secondaryLabel}
                                      </span>
                                    </>
                                  )}
                                </div>
                                <span className="text-secondary font-bold shrink-0 whitespace-nowrap tabular-nums">
                                  {w.pieces} {t(lang, 'pieceUnit')}
                                </span>
                              </div>
                            );
                          })}
                          {waybills.length > 3 && (
                            <div className="px-3 py-1.5 text-[11px] font-bold text-primary text-center truncate">
                              +{waybills.length - 3}{' '}
                              {lang === 'ar'
                                ? 'بوالص أخرى — اضغط للمراجعة الكاملة'
                                : 'more waybills — tap to review'}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-surface-container border border-outline-variant/20">
                      {item.isPrepaid || item.codAmount <= 0 ? (
                        <div className="flex items-center gap-2 text-primary text-xs font-bold">
                          <CheckCircle2 className="w-4 h-4 shrink-0" />
                          <span>{t(lang, 'prepaid')}</span>
                        </div>
                      ) : (
                        <div className="flex items-center gap-2 text-secondary text-xs font-bold">
                          <Banknote className="w-4 h-4 shrink-0" />
                          <span>{t(lang, 'codCollect')}:</span>
                          <span className="font-telemetry text-sm font-extrabold tabular-nums">
                            {item.codAmount.toLocaleString('en-US')} {item.currencySymbol || curr}
                          </span>
                        </div>
                      )}
                      <span className="text-[11px] font-semibold text-primary whitespace-nowrap">
                        {t(lang, 'tapForDetails')}
                      </span>
                    </div>
                  )}
                </div>

                {/* Pickup Primary Action: Open Full Review/QR/Manual Receive Screen */}
                {isPickup && (
                  <div className="flex flex-col gap-2">
                    {pickedUp ? (
                      <button
                        type="button"
                        onClick={() => onSelectShipment(item)}
                        className="w-full min-h-[46px] px-3 py-2 rounded-xl bg-primary/12 border border-primary/35 text-primary text-xs font-bold flex items-center justify-center gap-2 active:scale-[0.98] transition cursor-pointer"
                      >
                        <PackageCheck className="w-4 h-4 shrink-0" />
                        <span>{t(lang, 'pickupConfirmedBadge')}</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => onSelectShipment(item)}
                        className="w-full min-h-[48px] px-4 py-2.5 rounded-xl bg-primary hover:bg-primary-fixed active:scale-[0.98] text-on-primary text-sm font-bold flex items-center justify-center gap-2 shadow-sm transition-all cursor-pointer"
                      >
                        <PackageCheck className="w-4 h-4 shrink-0" />
                        <span>{t(lang, 'reviewAndReceiveBatch')}</span>
                      </button>
                    )}
                  </div>
                )}

                {/* Thumb-Sized Driver Action Corridor */}
                <div className={`grid ${liveMapEnabled ? 'grid-cols-3' : 'grid-cols-2'} gap-2 pt-0.5`}>
                  <a
                    href={`tel:${item.customerPhone}`}
                    className="min-h-[46px] bg-surface-container-high hover:bg-surface-bright active:scale-[0.98] text-on-surface rounded-xl flex items-center justify-center gap-1.5 text-xs font-bold transition-all"
                  >
                    <Phone className="w-4 h-4 text-primary shrink-0" />
                    <span>{t(lang, 'call')}</span>
                  </a>

                  <a
                    href={whatsappUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="min-h-[46px] bg-surface-container-high hover:bg-surface-bright active:scale-[0.98] text-on-surface rounded-xl flex items-center justify-center gap-1.5 text-xs font-bold transition-all"
                  >
                    <MessageCircle className="w-4 h-4 text-primary shrink-0" />
                    <span>{t(lang, 'whatsapp')}</span>
                  </a>

                  {liveMapEnabled && (
                    isPickup ? (
                      <button
                        type="button"
                        onClick={() => onOpenOnMap(item)}
                        className="min-h-[46px] bg-surface-container-highest hover:bg-surface-bright active:scale-[0.98] text-on-surface rounded-xl flex items-center justify-center gap-1.5 text-xs font-bold transition-all cursor-pointer"
                      >
                        <MapPin className="w-4 h-4 text-secondary shrink-0" />
                        <span>{t(lang, 'navMap')}</span>
                      </button>
                    ) : (
                      <a
                        href={mapsUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className={`min-h-[46px] rounded-xl flex items-center justify-center gap-1.5 text-xs font-bold transition-all active:scale-[0.98] ${
                          isFirst
                            ? 'bg-primary text-on-primary shadow-sm'
                            : 'bg-surface-container-highest hover:bg-surface-bright text-on-surface'
                        }`}
                      >
                        <Navigation
                          className={`w-4 h-4 shrink-0 ${isFirst ? 'text-on-primary' : 'text-primary'}`}
                        />
                        <span>{t(lang, 'navigate')}</span>
                      </a>
                    )
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Sync Footer Note */}
      <div className="flex items-center justify-center gap-2 py-3 text-on-surface-variant text-xs">
        <CheckCircle2 className="w-4 h-4 text-primary shrink-0" />
        <span>{t(lang, 'allSynced')}</span>
      </div>
      </div>
    </PullToRefresh>
  );
};
