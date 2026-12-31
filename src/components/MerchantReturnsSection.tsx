import React, { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import {
  AlertCircle,
  Check,
  Clock,
  ExternalLink,
  Loader2,
  MapPin,
  PackageX,
  Phone,
  RotateCcw,
  Send,
  Store,
  X,
} from 'lucide-react';
import {
  GeoPoint,
  Language,
  MerchantReturnGroup,
  MerchantReturnGroupItem,
} from '../types/courier';
import { buildGoogleMapsUrl } from '../utils/geo';
import { isValidCoordPair } from '../utils/dispatchAdapters';

interface MerchantReturnsSectionProps {
  groups: MerchantReturnGroup[];
  courierLocation?: GeoPoint;
  lang: Language;
  requestingGroupKey?: string | null;
  onRequestMerchantReturn: (
    group: MerchantReturnGroup,
    selectedItems?: MerchantReturnGroupItem[]
  ) => void;
  onNotify?: (text: string, variant?: 'success' | 'info' | 'error') => void;
}

const MerchantMapPreviewModal: React.FC<{
  group: MerchantReturnGroup | null;
  courierLocation?: GeoPoint;
  lang: Language;
  onClose: () => void;
}> = ({ group, courierLocation, lang, onClose }) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);

  useEffect(() => {
    if (!group || !containerRef.current || !isValidCoordPair(group.lat, group.lng)) return;

    const map = L.map(containerRef.current, {
      center: [group.lat!, group.lng!],
      zoom: 15,
      zoomControl: true,
    });
    mapRef.current = map;

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap',
    }).addTo(map);

    const merchantIcon = L.divIcon({
      className: '',
      html: `<div style="width:32px;height:32px;border-radius:9999px;background:#f59e0b;color:#fff;border:3px solid #fff;box-shadow:0 4px 12px rgba(0,0,0,0.35);display:flex;align-items:center;justify-content:center;font-size:15px;">🏪</div>`,
      iconSize: [32, 32],
      iconAnchor: [16, 16],
    });
    L.marker([group.lat!, group.lng!], { icon: merchantIcon }).addTo(map);

    const boundsPoints: L.LatLngExpression[] = [[group.lat!, group.lng!]];
    if (courierLocation && isValidCoordPair(courierLocation.lat, courierLocation.lng)) {
      const courierIcon = L.divIcon({
        className: '',
        html: `<div style="width:18px;height:18px;border-radius:9999px;background:#10b981;border:3px solid #fff;box-shadow:0 2px 8px rgba(0,0,0,0.35);"></div>`,
        iconSize: [18, 18],
        iconAnchor: [9, 9],
      });
      L.marker([courierLocation.lat, courierLocation.lng], { icon: courierIcon }).addTo(map);
      boundsPoints.push([courierLocation.lat, courierLocation.lng]);
    }

    if (boundsPoints.length > 1) {
      map.fitBounds(L.latLngBounds(boundsPoints), { padding: [44, 44], maxZoom: 16 });
    }

    window.setTimeout(() => map.invalidateSize(), 120);

    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, [group, courierLocation]);

  if (!group || !isValidCoordPair(group.lat, group.lng)) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/65 backdrop-blur-xs flex items-end sm:items-center justify-center p-3"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg rounded-3xl bg-surface-container-low border border-outline-variant/40 overflow-hidden shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-outline-variant/30">
          <div className="flex items-center gap-2 min-w-0">
            <Store className="w-4 h-4 text-secondary shrink-0" />
            <div className="min-w-0">
              <h3 className="text-sm font-extrabold text-on-surface truncate">
                {group.merchantName}
              </h3>
              <p className="font-telemetry text-[11px] text-on-surface-variant tabular-nums" dir="ltr">
                {group.lat!.toFixed(5)}, {group.lng!.toFixed(5)}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={lang === 'ar' ? 'إغلاق' : 'Close'}
            className="w-9 h-9 rounded-xl bg-surface-container-high text-on-surface inline-flex items-center justify-center cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div ref={containerRef} className="w-full h-72 bg-surface-container" />

        <div className="p-3.5 border-t border-outline-variant/30 flex items-center gap-2">
          <a
            href={buildGoogleMapsUrl(
              group.lat,
              group.lng,
              group.merchantAddress || group.merchantName
            )}
            target="_blank"
            rel="noopener noreferrer"
            className="flex-1 min-h-[46px] rounded-2xl bg-primary text-on-primary text-xs sm:text-sm font-extrabold inline-flex items-center justify-center gap-2"
          >
            <ExternalLink className="w-4 h-4 shrink-0" />
            <span>{lang === 'ar' ? 'فتح في خرائط جوجل' : 'Open in Google Maps'}</span>
          </a>
          {group.merchantPhone && (
            <a
              href={`tel:${group.merchantPhone}`}
              className="min-h-[46px] px-4 rounded-2xl bg-primary/14 text-primary border border-primary/30 text-xs sm:text-sm font-extrabold inline-flex items-center justify-center gap-1.5"
            >
              <Phone className="w-4 h-4 shrink-0" />
              <span>{lang === 'ar' ? 'اتصال' : 'Call'}</span>
            </a>
          )}
        </div>
      </div>
    </div>
  );
};

export const MerchantReturnsSection: React.FC<MerchantReturnsSectionProps> = ({
  groups,
  courierLocation,
  lang,
  requestingGroupKey = null,
  onRequestMerchantReturn,
  onNotify,
}) => {
  const [mapPreviewGroup, setMapPreviewGroup] = useState<MerchantReturnGroup | null>(null);
  const [selectedByGroup, setSelectedByGroup] = useState<Record<string, string[]>>({});
  const [selectionWarningGroup, setSelectionWarningGroup] = useState<string | null>(null);
  const totalShipments = groups.reduce((sum, g) => sum + g.items.length, 0);

  // Keep selections valid whenever items move to pending_merchant_confirm or leave the list
  useEffect(() => {
    setSelectedByGroup((prev) => {
      let changed = false;
      const next: Record<string, string[]> = {};
      groups.forEach((group) => {
        const eligibleSet = new Set(
          group.items
            .filter((i) => i.returnHandoffStatus !== 'pending_merchant_confirm')
            .map((i) => i.key)
        );
        const existing = prev[group.groupKey] || [];
        const filtered = existing.filter((k) => eligibleSet.has(k));
        if (filtered.length !== existing.length) changed = true;
        if (filtered.length > 0) next[group.groupKey] = filtered;
      });
      if (Object.keys(prev).some((gk) => !groups.some((g) => g.groupKey === gk))) {
        changed = true;
      }
      return changed ? next : prev;
    });
  }, [groups]);

  const toggleItemSelection = (groupKey: string, itemKey: string) => {
    setSelectionWarningGroup((prev) => (prev === groupKey ? null : prev));
    setSelectedByGroup((prev) => {
      const current = new Set(prev[groupKey] || []);
      if (current.has(itemKey)) {
        current.delete(itemKey);
      } else {
        current.add(itemKey);
      }
      return {
        ...prev,
        [groupKey]: Array.from(current),
      };
    });
  };

  const toggleSelectAllForGroup = (group: MerchantReturnGroup) => {
    const eligibleKeys = group.items
      .filter((i) => i.returnHandoffStatus !== 'pending_merchant_confirm')
      .map((i) => i.key);
    setSelectionWarningGroup((prev) => (prev === group.groupKey ? null : prev));
    setSelectedByGroup((prev) => {
      const current = prev[group.groupKey] || [];
      const allSelected =
        eligibleKeys.length > 0 && eligibleKeys.every((k) => current.includes(k));
      return {
        ...prev,
        [group.groupKey]: allSelected ? [] : eligibleKeys,
      };
    });
  };

  return (
    <div className="space-y-3.5">
      {/* Info banner */}
      <div className="rounded-2xl bg-secondary/10 border border-secondary/30 px-3.5 py-2.5 flex items-start gap-2.5">
        <RotateCcw className="w-4 h-4 text-secondary shrink-0 mt-0.5" />
        <div className="min-w-0 space-y-0.5">
          <p className="text-xs font-extrabold text-on-surface">
            {lang === 'ar'
              ? `مرتجعات للتاجر (${totalShipments} شحنة لدى ${groups.length} ${groups.length === 1 ? 'تاجر' : 'تجار'})`
              : `Returns to Merchant (${totalShipments} shipment(s) across ${groups.length} merchant(s))`}
          </p>
          <p className="text-[11px] text-on-surface-variant leading-relaxed">
            {lang === 'ar'
              ? 'تبقى الشحنات المرتجعة (كلي أو جزئي) في عهدتك هنا ولا تختفي حتى يؤكد التاجر استلامها فعلياً.'
              : 'Returned shipments stay in your custody list until the merchant confirms receipt.'}
          </p>
        </div>
      </div>

      {groups.length === 0 ? (
        <section className="rounded-3xl bg-surface-container-low border border-dashed border-outline-variant/45 p-8 text-center space-y-3">
          <div className="w-14 h-14 mx-auto rounded-2xl bg-secondary/12 text-secondary flex items-center justify-center">
            <PackageX className="w-7 h-7" />
          </div>
          <h3 className="text-base font-extrabold text-on-surface">
            {lang === 'ar' ? 'لا توجد مرتجعات للتاجر حالياً' : 'No returns to merchant right now'}
          </h3>
          <p className="text-xs text-on-surface-variant max-w-xs mx-auto leading-relaxed">
            {lang === 'ar'
              ? 'أي شحنة يتم تسجيلها كمرتجع كلي أو جزئي ستظهر هنا مجمّعة حسب التاجر.'
              : 'Any shipment marked as full or partial return will appear here grouped by merchant.'}
          </p>
        </section>
      ) : (
        <div className="space-y-3">
          {groups.map((group) => {
            const hasCoords = isValidCoordPair(group.lat, group.lng);
            const isGroupSubmitting = requestingGroupKey === group.groupKey;
            const isAnyItemInGroupSubmitting = Boolean(
              requestingGroupKey && requestingGroupKey.startsWith(`${group.groupKey}::`)
            );
            const isBusy = isGroupSubmitting || isAnyItemInGroupSubmitting;
            const disableOther = Boolean(requestingGroupKey && !isBusy);
            const eligibleItems = group.items.filter(
              (item) => item.returnHandoffStatus !== 'pending_merchant_confirm'
            );
            const selectedKeySet = new Set(selectedByGroup[group.groupKey] || []);
            const selectedItems = eligibleItems.filter((item) => selectedKeySet.has(item.key));
            const allEligibleSelected =
              eligibleItems.length > 0 && selectedItems.length === eligibleItems.length;
            const showWarning = selectionWarningGroup === group.groupKey && selectedItems.length === 0;

            return (
              <article
                key={group.groupKey}
                className={`rounded-2xl border p-3.5 sm:p-4 space-y-3 shadow-sm ${
                  group.allPendingConfirm
                    ? 'bg-surface-container-low border-amber-500/45'
                    : 'bg-surface-container-low border-secondary/45'
                }`}
              >
                {/* Merchant Header */}
                <div className="flex items-start justify-between gap-2 flex-wrap">
                  <div className="flex items-start gap-2.5 min-w-0 flex-1">
                    <div
                      className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                        group.allPendingConfirm
                          ? 'bg-amber-500/15 text-amber-500'
                          : 'bg-secondary/15 text-secondary'
                      }`}
                    >
                      <Store className="w-5 h-5" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <h3 className="text-sm sm:text-[15px] font-extrabold text-on-surface break-words leading-snug">
                        {group.merchantName}
                      </h3>
                      <p className="text-[11px] font-semibold text-on-surface-variant mt-0.5 tabular-nums">
                        {lang === 'ar'
                          ? `${group.items.length} ${group.items.length === 1 ? 'شحنة' : 'شحنات'} • ${group.totalPieces} قطعة`
                          : `${group.items.length} shipment(s) • ${group.totalPieces} piece(s)`}
                      </p>
                    </div>
                  </div>

                  {group.allPendingConfirm ? (
                    <span className="shrink-0 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-amber-500/15 text-amber-500 border border-amber-500/35 text-[11px] font-extrabold">
                      <Clock className="w-3.5 h-3.5 shrink-0" />
                      <span>
                        {lang === 'ar' ? 'بانتظار تأكيد التاجر' : 'Awaiting Merchant'}
                      </span>
                    </span>
                  ) : (
                    <span className="shrink-0 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-secondary/15 text-secondary border border-secondary/35 text-[11px] font-extrabold">
                      <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                      <span>{lang === 'ar' ? 'مرتجع في عهدتك' : 'In Your Custody'}</span>
                    </span>
                  )}
                </div>

                {/* Merchant Contact & GPS Info */}
                <div className="rounded-xl bg-surface-container border border-outline-variant/30 p-3 space-y-2">
                  {group.merchantPhone ? (
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <span className="text-[11px] font-semibold text-on-surface-variant">
                        {lang === 'ar' ? 'هاتف التاجر' : 'Merchant Phone'}
                      </span>
                      <a
                        href={`tel:${group.merchantPhone}`}
                        className="font-telemetry text-xs sm:text-sm font-extrabold text-primary tabular-nums"
                        dir="ltr"
                      >
                        {group.merchantPhone}
                      </a>
                    </div>
                  ) : (
                    <div className="flex items-center gap-1.5 text-[11px] font-semibold text-on-surface-variant">
                      <Phone className="w-3.5 h-3.5 text-outline shrink-0" />
                      <span>
                        {lang === 'ar' ? 'رقم التاجر غير متاح حالياً' : 'Merchant phone unavailable'}
                      </span>
                    </div>
                  )}

                  {group.merchantAddress && (
                    <p className="text-xs text-on-surface flex items-start gap-1.5 leading-relaxed pt-1 border-t border-outline-variant/20">
                      <MapPin className="w-3.5 h-3.5 text-secondary shrink-0 mt-0.5" />
                      <span>{group.merchantAddress}</span>
                    </p>
                  )}

                  {hasCoords ? (
                    <div className="flex items-center justify-between gap-2 flex-wrap pt-1 border-t border-outline-variant/20">
                      <span className="text-[11px] font-semibold text-on-surface-variant flex items-center gap-1">
                        <MapPin className="w-3.5 h-3.5 text-primary shrink-0" />
                        <span>{lang === 'ar' ? 'الإحداثيات' : 'Coordinates'}</span>
                      </span>
                      <span
                        className="font-telemetry text-[11px] font-bold text-on-surface tabular-nums select-all"
                        dir="ltr"
                      >
                        {group.lat!.toFixed(5)}, {group.lng!.toFixed(5)}
                      </span>
                    </div>
                  ) : (
                    <div className="flex items-center gap-1.5 text-[11px] font-bold text-amber-500 pt-1 border-t border-outline-variant/20">
                      <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                      <span>
                        {lang === 'ar'
                          ? 'إحداثيات التاجر غير مسجّلة'
                          : 'Merchant GPS coordinates missing'}
                      </span>
                    </div>
                  )}
                </div>

                {/* Quick Contact & Map Buttons */}
                <div className="grid grid-cols-3 gap-1.5 sm:gap-2">
                  {group.merchantPhone ? (
                    <a
                      href={`tel:${group.merchantPhone}`}
                      className="min-h-[46px] px-2 py-1.5 rounded-xl bg-primary/14 hover:bg-primary/22 text-primary border border-primary/30 text-[11px] sm:text-xs font-extrabold inline-flex flex-col sm:flex-row items-center justify-center gap-1 text-center leading-tight"
                    >
                      <Phone className="w-4 h-4 shrink-0" />
                      <span>{lang === 'ar' ? 'اتصال' : 'Call'}</span>
                    </a>
                  ) : (
                    <div className="min-h-[46px] px-2 py-1.5 rounded-xl bg-surface-container text-on-surface-variant/60 text-[10px] sm:text-xs font-bold inline-flex items-center justify-center text-center leading-tight">
                      {lang === 'ar' ? 'بدون رقم' : 'No Phone'}
                    </div>
                  )}

                  {hasCoords ? (
                    <button
                      type="button"
                      onClick={() => setMapPreviewGroup(group)}
                      className="min-h-[46px] px-2 py-1.5 rounded-xl bg-secondary/14 hover:bg-secondary/22 text-secondary border border-secondary/35 text-[11px] sm:text-xs font-extrabold inline-flex flex-col sm:flex-row items-center justify-center gap-1 text-center leading-tight cursor-pointer"
                    >
                      <MapPin className="w-4 h-4 shrink-0" />
                      <span>{lang === 'ar' ? 'الخريطة' : 'Map'}</span>
                    </button>
                  ) : (
                    <div className="min-h-[46px] px-2 py-1.5 rounded-xl bg-surface-container text-on-surface-variant/60 text-[10px] sm:text-xs font-bold inline-flex items-center justify-center text-center leading-tight">
                      {lang === 'ar' ? 'بدون خريطة' : 'No Map'}
                    </div>
                  )}

                  {hasCoords ? (
                    <a
                      href={buildGoogleMapsUrl(
                        group.lat,
                        group.lng,
                        group.merchantAddress || group.merchantName
                      )}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="min-h-[46px] px-2 py-1.5 rounded-xl bg-surface-container-high hover:bg-surface-bright text-on-surface border border-outline-variant/40 text-[11px] sm:text-xs font-extrabold inline-flex flex-col sm:flex-row items-center justify-center gap-1 text-center leading-tight"
                    >
                      <ExternalLink className="w-4 h-4 text-primary shrink-0" />
                      <span>{lang === 'ar' ? 'جوجل ماب' : 'Google Maps'}</span>
                    </a>
                  ) : (
                    <div className="min-h-[46px] px-2 py-1.5 rounded-xl bg-surface-container text-on-surface-variant/60 text-[10px] sm:text-xs font-bold inline-flex items-center justify-center text-center leading-tight">
                      {lang === 'ar' ? 'بدون GPS' : 'No GPS'}
                    </div>
                  )}
                </div>

                {/* Return Shipments List */}
                <div className="space-y-2">
                  {eligibleItems.length > 1 && (
                    <div className="flex items-center justify-between gap-2 px-1">
                      <button
                        type="button"
                        disabled={isBusy || disableOther}
                        onClick={() => toggleSelectAllForGroup(group)}
                        role="checkbox"
                        aria-checked={allEligibleSelected}
                        className="inline-flex items-center gap-2 py-1 text-xs font-extrabold text-on-surface cursor-pointer disabled:opacity-60"
                      >
                        <span
                          className={`w-5 h-5 rounded-md border-2 inline-flex items-center justify-center shrink-0 transition-colors ${
                            allEligibleSelected
                              ? 'bg-secondary border-secondary text-white'
                              : 'bg-surface-container-low border-outline-variant/80 text-transparent'
                          }`}
                        >
                          <Check className="w-3.5 h-3.5 stroke-[3]" />
                        </span>
                        <span>
                          {allEligibleSelected
                            ? lang === 'ar'
                              ? 'إلغاء تحديد الكل'
                              : 'Deselect All'
                            : lang === 'ar'
                              ? 'تحديد الكل'
                              : 'Select All'}
                        </span>
                      </button>
                      <span className="text-[11px] font-bold text-on-surface-variant tabular-nums">
                        {lang === 'ar'
                          ? `محدد ${selectedItems.length} من ${eligibleItems.length}`
                          : `${selectedItems.length} / ${eligibleItems.length} selected`}
                      </span>
                    </div>
                  )}

                  {group.items.map((item) => {
                    const isPending = item.returnHandoffStatus === 'pending_merchant_confirm';
                    const isSelected = !isPending && selectedKeySet.has(item.key);
                    const isItemSubmitting = requestingGroupKey === `${group.groupKey}::${item.key}`;

                    return (
                      <div
                        key={item.key}
                        className={`rounded-xl border p-2.5 sm:p-3 space-y-2 transition-colors ${
                          isPending
                            ? 'bg-amber-500/5 border-amber-500/45'
                            : isSelected
                              ? 'bg-secondary/8 border-secondary/55'
                              : 'bg-surface-container-lowest/80 border-outline-variant/30'
                        }`}
                      >
                        <div className="flex items-start gap-2.5">
                          {/* Clear Checkbox for eligible orders */}
                          {isPending ? (
                            <div
                              aria-hidden="true"
                              className="w-6 h-6 mt-0.5 rounded-lg bg-amber-500/15 border border-amber-500/40 text-amber-500 inline-flex items-center justify-center shrink-0"
                            >
                              <Clock className="w-3.5 h-3.5" />
                            </div>
                          ) : (
                            <button
                              type="button"
                              role="checkbox"
                              aria-checked={isSelected}
                              aria-label={
                                lang === 'ar'
                                  ? `تحديد الشحنة ${item.trackingNumber}`
                                  : `Select shipment ${item.trackingNumber}`
                              }
                              disabled={isBusy || disableOther}
                              onClick={() => toggleItemSelection(group.groupKey, item.key)}
                              className="min-w-[32px] min-h-[32px] -m-1 p-1 inline-flex items-center justify-center shrink-0 cursor-pointer disabled:opacity-60"
                            >
                              <span
                                className={`w-6 h-6 rounded-lg border-2 inline-flex items-center justify-center transition-colors ${
                                  isSelected
                                    ? 'bg-secondary border-secondary text-white shadow-sm'
                                    : 'bg-surface-container-low border-outline-variant/90 text-transparent'
                                }`}
                              >
                                <Check className="w-4 h-4 stroke-[3]" />
                              </span>
                            </button>
                          )}

                          <div
                            className="min-w-0 flex-1 space-y-1.5"
                            onClick={() => {
                              if (!isPending && !isBusy && !disableOther) {
                                toggleItemSelection(group.groupKey, item.key);
                              }
                            }}
                          >
                            <div className="flex items-center justify-between gap-2 flex-wrap">
                              <span
                                className="font-telemetry text-xs sm:text-sm font-extrabold text-primary tabular-nums"
                                dir="ltr"
                              >
                                #{item.trackingNumber}
                              </span>

                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span
                                  className={`px-2 py-0.5 rounded-lg text-[10px] font-extrabold border ${
                                    item.returnType === 'partial_return'
                                      ? 'bg-secondary/15 text-secondary border-secondary/35'
                                      : 'bg-tertiary/15 text-tertiary border-tertiary/35'
                                  }`}
                                >
                                  {item.returnType === 'partial_return'
                                    ? lang === 'ar'
                                      ? 'مرتجع جزئي'
                                      : 'Partial Return'
                                    : lang === 'ar'
                                      ? 'مرتجع كلي'
                                      : 'Full Return'}
                                </span>

                                {isPending && (
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-amber-500/15 text-amber-500 border border-amber-500/40 text-[10px] font-extrabold">
                                    <Clock className="w-3 h-3 shrink-0" />
                                    <span>
                                      {lang === 'ar'
                                        ? 'في انتظار تأكيد الاستلام من التاجر'
                                        : 'Awaiting Merchant Receipt Confirmation'}
                                    </span>
                                  </span>
                                )}
                              </div>
                            </div>

                            <div className="flex items-center justify-between gap-2 text-[11px] text-on-surface-variant">
                              <span className="truncate">
                                {item.customerName
                                  ? lang === 'ar'
                                    ? `العميل: ${item.customerName}`
                                    : `Customer: ${item.customerName}`
                                  : item.summary ||
                                    (lang === 'ar'
                                      ? 'شحنة مرتجعة في عهدتك'
                                      : 'Returned shipment')}
                              </span>
                              <span className="shrink-0 font-bold tabular-nums">
                                {lang === 'ar' ? `${item.pieces} قطعة` : `${item.pieces} pc`}
                              </span>
                            </div>
                          </div>
                        </div>

                        {/* Single-order handoff action or waiting label */}
                        {isPending ? (
                          <div className="w-full min-h-[36px] px-2.5 py-1.5 rounded-lg bg-amber-500/10 border border-amber-500/30 text-amber-500 text-[11px] font-extrabold inline-flex items-center justify-center gap-1.5 text-center">
                            <Clock className="w-3.5 h-3.5 shrink-0" />
                            <span>
                              {lang === 'ar'
                                ? 'تم الإرسال — بانتظار التاجر'
                                : 'Sent — Awaiting Merchant'}
                            </span>
                          </div>
                        ) : (
                          eligibleItems.length > 1 && (
                            <button
                              type="button"
                              disabled={isBusy || disableOther}
                              onClick={() => onRequestMerchantReturn(group, [item])}
                              className="w-full min-h-[38px] px-3 rounded-lg bg-secondary/12 hover:bg-secondary/20 text-secondary border border-secondary/35 text-[11px] font-extrabold inline-flex items-center justify-center gap-1.5 transition-colors disabled:opacity-60 cursor-pointer"
                            >
                              {isItemSubmitting ? (
                                <>
                                  <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                                  <span>
                                    {lang === 'ar' ? 'جاري الإرسال...' : 'Sending...'}
                                  </span>
                                </>
                              ) : (
                                <>
                                  <Send className="w-3.5 h-3.5 shrink-0" />
                                  <span>
                                    {lang === 'ar'
                                      ? 'إرسال هذا الأوردر للتاجر'
                                      : 'Send This Order to Merchant'}
                                  </span>
                                </>
                              )}
                            </button>
                          )
                        )}
                      </div>
                    );
                  })}
                </div>

                {/* Inline selection warning */}
                {showWarning && (
                  <div className="rounded-xl bg-tertiary/12 border border-tertiary/40 px-3 py-2 text-xs font-extrabold text-tertiary flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    <span>
                      {lang === 'ar'
                        ? 'اختر أوردر واحد على الأقل'
                        : 'Select at least one order'}
                    </span>
                  </div>
                )}

                {/* Bulk / Single Action Button */}
                {group.allPendingConfirm ? (
                  <div className="w-full min-h-[48px] px-3.5 py-2.5 rounded-2xl bg-amber-500/12 border border-amber-500/35 text-amber-500 text-xs font-extrabold flex items-center justify-center gap-2 text-center leading-snug">
                    <Clock className="w-4 h-4 shrink-0" />
                    <span>
                      {lang === 'ar'
                        ? 'تم الإرسال — في انتظار تأكيد الاستلام من التاجر'
                        : 'Sent — Waiting for merchant to confirm receipt'}
                    </span>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={isBusy || disableOther}
                    onClick={() => {
                      if (eligibleItems.length === 1) {
                        setSelectionWarningGroup(null);
                        onRequestMerchantReturn(group, [eligibleItems[0]]);
                        return;
                      }
                      if (selectedItems.length === 0) {
                        setSelectionWarningGroup(group.groupKey);
                        onNotify?.(
                          lang === 'ar'
                            ? 'اختر أوردر واحد على الأقل'
                            : 'Select at least one order',
                          'error'
                        );
                        return;
                      }
                      setSelectionWarningGroup(null);
                      onRequestMerchantReturn(group, selectedItems);
                    }}
                    className="w-full min-h-[50px] px-4 rounded-2xl bg-secondary hover:bg-secondary/90 text-white text-xs sm:text-sm font-extrabold inline-flex items-center justify-center gap-2 shadow-md shadow-secondary/20 transition-all active:scale-[0.98] disabled:opacity-60 cursor-pointer"
                  >
                    {isGroupSubmitting ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                        <span>
                          {lang === 'ar' ? 'جاري إرسال الطلب...' : 'Sending request...'}
                        </span>
                      </>
                    ) : (
                      <>
                        <Send className="w-4 h-4 shrink-0" />
                        <span>
                          {eligibleItems.length === 1
                            ? lang === 'ar'
                              ? 'إرسال طلب تسليم المرتجع للتاجر'
                              : 'Request Return Handover to Merchant'
                            : selectedItems.length > 0
                              ? lang === 'ar'
                                ? `إرسال طلب تسليم المحدد للتاجر (${selectedItems.length})`
                                : `Send Selected Returns (${selectedItems.length})`
                              : lang === 'ar'
                                ? 'إرسال طلب تسليم المحدد للتاجر'
                                : 'Send Selected Returns to Merchant'}
                        </span>
                      </>
                    )}
                  </button>
                )}
              </article>
            );
          })}
        </div>
      )}

      <MerchantMapPreviewModal
        group={mapPreviewGroup}
        courierLocation={courierLocation}
        lang={lang}
        onClose={() => setMapPreviewGroup(null)}
      />
    </div>
  );
};
