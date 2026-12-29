import React from 'react';
import {
  Check,
  CheckCircle2,
  Compass,
  ExternalLink,
  Loader2,
  Lock,
  MapPin,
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
} from 'lucide-react';
import {
  ActiveRouteStop,
  ActiveRouteSummary,
  GeoPoint,
  Language,
  LocationAccuracyLevel,
  ShipmentTask,
  ThemeMode,
} from '../types/courier';
import { buildGoogleMapsUrl, formatDistance } from '../utils/geo';
import { t } from '../i18n/translations';
import { formatAreaWithNeighborhood } from '../utils/apiAdapters';
import { StopMiniMap } from '../components/StopMiniMap';

interface ActiveRouteScreenProps {
  route: ActiveRouteSummary;
  currencySymbol: string;
  courierLocation?: GeoPoint;
  theme?: ThemeMode;
  lang: Language;
  isOnline: boolean;
  loading: boolean;
  refreshCooldown: boolean;
  directDeliveryMode?: boolean;
  confirmingPickupStopId?: string | null;
  pickedUpStopIds?: Set<string>;
  onRefresh: () => void;
  onOpenOnMap: (stop: ActiveRouteStop) => void;
  onOpenMerchantOnMap: (stop: ActiveRouteStop) => void;
  onConfirmMerchantPickup: (stop: ActiveRouteStop) => void;
  onUpdateStatus: (shipment: ShipmentTask, stop: ActiveRouteStop) => void;
}

function getAccuracyMeta(level: LocationAccuracyLevel, lang: Language) {
  if (level === 'exact') {
    return {
      label: t(lang, 'accuracyExact'),
      className: 'bg-primary/14 text-primary border-primary/30',
    };
  }
  if (level === 'area') {
    return {
      label: t(lang, 'accuracyArea'),
      className: 'bg-secondary/14 text-secondary border-secondary/35',
    };
  }
  return {
    label: t(lang, 'accuracyGovernorate'),
    className: 'bg-tertiary/12 text-tertiary border-tertiary/30',
  };
}

export const ActiveRouteScreen: React.FC<ActiveRouteScreenProps> = ({
  route,
  currencySymbol,
  courierLocation,
  theme = 'dark',
  lang,
  isOnline,
  loading,
  refreshCooldown,
  directDeliveryMode = true,
  confirmingPickupStopId = null,
  pickedUpStopIds,
  onRefresh,
  onOpenOnMap,
  onOpenMerchantOnMap,
  onConfirmMerchantPickup,
  onUpdateStatus,
}) => {
  const displayCurrency = route.currencySymbol || currencySymbol;
  const firstPendingIndex = route.stops.findIndex((s) => !s.isCompleted);

  return (
    <div className="max-w-2xl mx-auto px-4 pt-4 pb-28 space-y-4">
      {/* Route Summary & Live Status Header */}
      <section className="rounded-2xl bg-surface-container-low border border-outline-variant/35 p-4 space-y-3 shadow-sm">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-primary/15 text-primary flex items-center justify-center shrink-0">
              <Route className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-extrabold text-on-surface truncate">
                {directDeliveryMode ? t(lang, 'titleDeliveryRoute') : t(lang, 'activeRouteTitle')}
              </h2>
              <p className="text-[11px] font-medium flex items-center gap-1.5 mt-0.5 text-on-surface-variant">
                {isOnline ? (
                  <>
                    <span className="w-2 h-2 rounded-full bg-primary animate-pulse shrink-0" />
                    <span className="truncate">{t(lang, 'dispatchListeningStatus')}</span>
                  </>
                ) : (
                  <>
                    <WifiOff className="w-3 h-3 text-tertiary shrink-0" />
                    <span className="truncate text-tertiary">{t(lang, 'dispatchOfflinePaused')}</span>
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
            <span>{t(lang, 'refresh')}</span>
          </button>
        </div>

        {/* Metrics Strip */}
        <div className="grid grid-cols-3 gap-2">
          <div className="rounded-xl bg-surface-container border border-outline-variant/25 p-2.5 text-center">
            <p className="text-[10px] font-semibold text-on-surface-variant">
              {t(lang, 'activeRouteStopsCount')}
            </p>
            <p className="font-telemetry text-lg font-extrabold text-on-surface tabular-nums mt-0.5">
              {route.totalStops}
            </p>
          </div>
          <div className="rounded-xl bg-surface-container border border-outline-variant/25 p-2.5 text-center">
            <p className="text-[10px] font-semibold text-on-surface-variant">
              {t(lang, 'activeRouteRemainingStops')}
            </p>
            <p className="font-telemetry text-lg font-extrabold text-secondary tabular-nums mt-0.5">
              {route.remainingStops}
            </p>
          </div>
          <div className="rounded-xl bg-primary/10 border border-primary/25 p-2.5 text-center">
            <p className="text-[10px] font-semibold text-on-surface-variant">
              {t(lang, 'activeRouteTotalCod')}
            </p>
            <p className="font-telemetry text-base font-extrabold text-primary tabular-nums mt-0.5 truncate">
              {route.totalCod.toLocaleString()} {displayCurrency}
            </p>
          </div>
        </div>
      </section>

      {/* Loading Skeleton */}
      {loading && route.stops.length === 0 ? (
        <div className="space-y-3">
          {[1, 2, 3].map((n) => (
            <div
              key={n}
              className="rounded-2xl bg-surface-container-low border border-outline-variant/30 p-4 space-y-3 animate-pulse"
            >
              <div className="flex items-center gap-3">
                <div className="w-8 h-8 rounded-full bg-surface-container-high" />
                <div className="h-4 w-40 rounded bg-surface-container-high" />
              </div>
              <div className="h-3 w-full rounded bg-surface-container-high" />
              <div className="h-10 w-full rounded-xl bg-surface-container-high" />
            </div>
          ))}
        </div>
      ) : route.stops.length === 0 ? (
        /* Empty State */
        <section className="rounded-3xl bg-surface-container-low border border-dashed border-outline-variant/45 p-8 text-center space-y-3">
          <div className="w-14 h-14 mx-auto rounded-2xl bg-primary/10 text-primary flex items-center justify-center">
            <Route className="w-7 h-7" />
          </div>
          <h3 className="text-base font-extrabold text-on-surface">
            {t(lang, 'activeRouteEmptyTitle')}
          </h3>
          <p className="text-xs text-on-surface-variant max-w-xs mx-auto leading-relaxed">
            {t(lang, 'activeRouteEmptyDesc')}
          </p>
        </section>
      ) : (
        /* Ordered Stops Timeline (1, 2, 3...) */
        <div className="relative space-y-3">
          {route.stops.map((stop, index) => {
            const isCurrent = index === firstPendingIndex;
            const isLast = index === route.stops.length - 1;
            const acc = getAccuracyMeta(stop.locationAccuracy, lang);
            const stopCurr = stop.currencySymbol || displayCurrency;
            const isPickedUp =
              stop.isCompleted ||
              stop.isPickedUpFromMerchant ||
              Boolean(pickedUpStopIds?.has(stop.id)) ||
              Boolean(pickedUpStopIds?.has(stop.shipmentId));
            const isConfirmingPickup = confirmingPickupStopId === stop.id;
            const hasCustomerCoords =
              typeof stop.lat === 'number' &&
              typeof stop.lng === 'number' &&
              Number.isFinite(stop.lat) &&
              Number.isFinite(stop.lng);
            const hasMerchantCoords =
              typeof stop.merchantLat === 'number' &&
              typeof stop.merchantLng === 'number' &&
              Number.isFinite(stop.merchantLat) &&
              Number.isFinite(stop.merchantLng);

            return (
              <div key={stop.id} className="relative flex gap-3">
                {/* Timeline Column */}
                <div className="flex flex-col items-center shrink-0 pt-2">
                  <div
                    className={`w-8 h-8 rounded-full flex items-center justify-center font-telemetry text-sm font-extrabold tabular-nums transition-all ${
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

                {/* Stop Card */}
                <article
                  className={`flex-1 min-w-0 rounded-2xl border p-4 space-y-3 transition-colors ${
                    stop.isCompleted
                      ? 'bg-surface-container-low/65 border-outline-variant/25 opacity-75'
                      : isCurrent
                        ? isPickedUp
                          ? 'bg-surface-container-low border-primary/50 shadow-md shadow-primary/10'
                          : 'bg-surface-container-low border-secondary/50 shadow-md shadow-secondary/10'
                        : 'bg-surface-container-low border-outline-variant/35'
                  }`}
                >
                  {stop.isCompleted ? (
                    /* Completed Stop */
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <h3 className="text-sm font-extrabold text-on-surface truncate">
                          {stop.customerName}
                        </h3>
                        {stop.trackingNumber && (
                          <p
                            className="font-telemetry text-[11px] font-semibold text-on-surface-variant tabular-nums"
                            dir="ltr"
                          >
                            #{stop.trackingNumber}
                          </p>
                        )}
                      </div>
                      <span className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-primary/12 text-primary text-xs font-extrabold">
                        <CheckCircle2 className="w-4 h-4" />
                        <span>{stop.statusLabel || t(lang, 'activeRouteCompletedBadge')}</span>
                      </span>
                    </div>
                  ) : !isPickedUp ? (
                    /* PHASE 1: Head to Merchant to Pick Up (customer address & phone remain hidden!) */
                    <>
                      <div className="flex items-start justify-between gap-2">
                        <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-secondary/15 text-secondary border border-secondary/35 text-[11px] font-extrabold">
                          <Store className="w-3.5 h-3.5 shrink-0" />
                          <span>{t(lang, 'deliveryStageGoToMerchant')}</span>
                        </div>
                        {stop.trackingNumber && (
                          <span
                            className="font-telemetry text-[11px] font-bold text-on-surface-variant tabular-nums shrink-0"
                            dir="ltr"
                          >
                            #{stop.trackingNumber}
                          </span>
                        )}
                      </div>

                      {/* Merchant Card */}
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
                            <span>{t(lang, 'dispatchGeneralArea')}:</span>
                            <strong className="text-on-surface">
                              {formatAreaWithNeighborhood(stop.district, stop.neighborhoodName)}
                            </strong>
                          </div>
                        )}
                      </div>

                      {/* Order Contents */}
                      {stop.itemsSummary && (
                        <div className="rounded-xl bg-surface-container border border-outline-variant/25 p-2.5 space-y-1">
                          <p className="text-[10px] font-bold text-on-surface-variant">
                            {t(lang, 'activeRouteOrderContents')}
                          </p>
                          <p className="text-xs font-semibold text-on-surface leading-relaxed">
                            {stop.itemsSummary}
                          </p>
                        </div>
                      )}

                      {/* COD + Accuracy */}
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <div className="inline-flex items-center gap-1.5 text-xs font-bold">
                          <Wallet className="w-3.5 h-3.5 text-primary shrink-0" />
                          {stop.isPrepaid ? (
                            <span className="text-primary">{t(lang, 'prepaid')}</span>
                          ) : (
                            <span className="font-telemetry text-sm font-extrabold text-on-surface tabular-nums">
                              {stop.codAmount.toLocaleString()} {stopCurr}
                            </span>
                          )}
                        </div>
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border text-[10px] font-extrabold ${acc.className}`}
                        >
                          <MapPin className="w-3 h-3" />
                          <span>{acc.label}</span>
                        </span>
                      </div>

                      {/* Privacy Notice */}
                      <div className="flex items-center gap-1.5 text-[11px] text-on-surface-variant">
                        <Lock className="w-3.5 h-3.5 shrink-0 text-outline" />
                        <span>{t(lang, 'dispatchPrivacyNote')}</span>
                      </div>

                      {/* Phase 1 Actions: Merchant Map + Big "تم الاستلام من التاجر" */}
                      <div className="flex flex-col gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => onOpenMerchantOnMap(stop)}
                          className="w-full min-h-[44px] px-3 rounded-xl bg-surface-container-high hover:bg-surface-bright text-on-surface border border-outline-variant/40 text-xs font-bold inline-flex items-center justify-center gap-2 cursor-pointer"
                        >
                          <Compass className="w-4 h-4 text-secondary shrink-0" />
                          <span>{t(lang, 'deliveryOpenMerchantMap')}</span>
                        </button>

                        {!hasMerchantCoords && stop.merchantAddress && (
                          <a
                            href={buildGoogleMapsUrl(null, null, stop.merchantAddress)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="w-full min-h-[40px] px-3 rounded-xl bg-surface-container border border-outline-variant/30 text-on-surface-variant text-xs font-bold inline-flex items-center justify-center gap-1.5"
                          >
                            <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                            <span>{t(lang, 'deliveryExternalGpsBtn')}</span>
                          </a>
                        )}

                        <button
                          type="button"
                          disabled={Boolean(confirmingPickupStopId)}
                          onClick={() => onConfirmMerchantPickup(stop)}
                          className="w-full min-h-[52px] px-4 rounded-2xl bg-primary hover:bg-primary-fixed text-on-primary text-sm font-extrabold inline-flex items-center justify-center gap-2 shadow-lg shadow-primary/25 transition-all active:scale-[0.98] disabled:opacity-60 disabled:cursor-not-allowed cursor-pointer"
                        >
                          {isConfirmingPickup ? (
                            <>
                              <Loader2 className="w-5 h-5 animate-spin shrink-0" />
                              <span>{t(lang, 'deliveryConfirmingPickup')}</span>
                            </>
                          ) : (
                            <>
                              <PackageCheck className="w-5 h-5 shrink-0" />
                              <span>{t(lang, 'deliveryConfirmMerchantPickup')}</span>
                            </>
                          )}
                        </button>
                      </div>
                    </>
                  ) : (
                    /* PHASE 2: Picked Up -> Immediate Direct Delivery to Customer (Map + Detailed Address + Mobile + Call + Delivered) */
                    <>
                      <div className="flex items-start justify-between gap-2">
                        <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-primary/15 text-primary border border-primary/35 text-[11px] font-extrabold">
                          <Package className="w-3.5 h-3.5 shrink-0" />
                          <span>{t(lang, 'deliveryStageDeliverToCustomer')}</span>
                        </div>
                        <span
                          className={`shrink-0 inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[10px] font-extrabold whitespace-nowrap ${acc.className}`}
                        >
                          <MapPin className="w-3 h-3" />
                          <span>{acc.label}</span>
                        </span>
                      </div>

                      {/* Embedded Live Customer Map */}
                      {hasCustomerCoords && (
                        <StopMiniMap
                          lat={stop.lat as number}
                          lng={stop.lng as number}
                          courierLat={courierLocation?.lat}
                          courierLng={courierLocation?.lng}
                          theme={theme}
                          label={stop.customerName}
                        />
                      )}

                      {/* Customer Name, Detailed Address & Mobile Number */}
                      <div className="rounded-xl bg-surface-container border border-primary/25 p-3 space-y-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <User className="w-4 h-4 text-primary shrink-0" />
                            <h3 className="text-sm font-extrabold text-on-surface truncate">
                              {stop.customerName}
                            </h3>
                          </div>
                          {stop.trackingNumber && (
                            <span
                              className="font-telemetry text-[11px] font-bold text-on-surface-variant tabular-nums shrink-0"
                              dir="ltr"
                            >
                              #{stop.trackingNumber}
                            </span>
                          )}
                        </div>

                        {stop.address && (
                          <div className="space-y-0.5">
                            <p className="text-[10px] font-bold text-on-surface-variant">
                              {t(lang, 'deliveryCustomerAddressLabel')}
                            </p>
                            <p className="text-xs font-semibold text-on-surface flex items-start gap-1.5 leading-relaxed">
                              <MapPin className="w-3.5 h-3.5 shrink-0 mt-0.5 text-primary" />
                              <span>{stop.address}</span>
                            </p>
                          </div>
                        )}

                        {stop.customerPhone && (
                          <div className="flex items-center justify-between gap-2 pt-2 border-t border-outline-variant/25">
                            <div className="min-w-0">
                              <p className="text-[10px] font-bold text-on-surface-variant">
                                {t(lang, 'deliveryCustomerPhoneLabel')}
                              </p>
                              <p
                                className="font-telemetry text-sm font-extrabold text-on-surface tabular-nums select-all mt-0.5"
                                dir="ltr"
                              >
                                {stop.customerPhone}
                              </p>
                            </div>
                            <a
                              href={`tel:${stop.customerPhone}`}
                              className="min-h-[42px] px-4 rounded-xl bg-primary/15 hover:bg-primary/25 text-primary border border-primary/35 text-xs font-extrabold inline-flex items-center gap-1.5 shrink-0"
                            >
                              <Phone className="w-4 h-4" />
                              <span>{t(lang, 'call')}</span>
                            </a>
                          </div>
                        )}
                      </div>

                      {/* Order Contents */}
                      {stop.itemsSummary && (
                        <div className="rounded-xl bg-surface-container border border-outline-variant/25 p-2.5 space-y-1">
                          <p className="text-[10px] font-bold text-on-surface-variant">
                            {t(lang, 'activeRouteOrderContents')}
                          </p>
                          <p className="text-xs font-semibold text-on-surface leading-relaxed">
                            {stop.itemsSummary}
                          </p>
                        </div>
                      )}

                      {/* COD + Distance from Previous Stop */}
                      <div className="flex items-center justify-between gap-2 flex-wrap pt-0.5">
                        <div className="inline-flex items-center gap-1.5 text-xs font-bold">
                          <Wallet className="w-3.5 h-3.5 text-primary shrink-0" />
                          {stop.isPrepaid ? (
                            <span className="text-primary">{t(lang, 'prepaid')}</span>
                          ) : (
                            <span className="font-telemetry text-sm font-extrabold text-on-surface tabular-nums">
                              {stop.codAmount.toLocaleString()} {stopCurr}
                            </span>
                          )}
                        </div>

                        {stop.distanceFromPrevKm !== null && (
                          <div className="inline-flex items-center gap-1 text-[11px] font-semibold text-on-surface-variant">
                            <Route className="w-3.5 h-3.5 text-outline shrink-0" />
                            <span>
                              {stop.stopOrder === 1
                                ? t(lang, 'activeRouteFromYou')
                                : t(lang, 'activeRoutePrevDistance')}
                              :{' '}
                              <strong className="font-telemetry text-on-surface tabular-nums">
                                {formatDistance(stop.distanceFromPrevKm, lang)}
                              </strong>
                            </span>
                          </div>
                        )}
                      </div>

                      {/* Phase 2 Actions: Open Customer Map + Google Maps + Big "تم التسليم" */}
                      <div className="flex flex-col gap-2 pt-1">
                        <div className="grid grid-cols-2 gap-2">
                          <button
                            type="button"
                            onClick={() => onOpenOnMap(stop)}
                            className="min-h-[44px] px-3 rounded-xl bg-surface-container-high hover:bg-surface-bright text-on-surface border border-outline-variant/40 text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                          >
                            <Compass className="w-4 h-4 text-primary shrink-0" />
                            <span className="truncate">{t(lang, 'deliveryFullMapNav')}</span>
                          </button>

                          <a
                            href={buildGoogleMapsUrl(stop.lat, stop.lng, stop.address)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="min-h-[44px] px-3 rounded-xl bg-surface-container-high hover:bg-surface-bright text-on-surface border border-outline-variant/40 text-xs font-bold inline-flex items-center justify-center gap-1.5"
                          >
                            <ExternalLink className="w-4 h-4 text-secondary shrink-0" />
                            <span className="truncate">{t(lang, 'deliveryExternalGpsBtn')}</span>
                          </a>
                        </div>

                        <button
                          type="button"
                          onClick={() => onUpdateStatus(stop.shipmentTask, stop)}
                          className="w-full min-h-[54px] px-4 rounded-2xl bg-primary hover:bg-primary-fixed text-on-primary text-base font-extrabold inline-flex items-center justify-center gap-2 shadow-lg shadow-primary/25 transition-all active:scale-[0.98] cursor-pointer"
                        >
                          <CheckCircle2 className="w-5 h-5 shrink-0" />
                          <span>{t(lang, 'deliveryMarkDeliveredBtn')}</span>
                        </button>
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
