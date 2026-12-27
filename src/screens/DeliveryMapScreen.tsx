import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import {
  AlertTriangle,
  ArrowLeftRight,
  Banknote,
  CheckCircle2,
  Crosshair,
  ExternalLink,
  Layers,
  Loader2,
  MapPin,
  MessageCircle,
  Navigation,
  PackageCheck,
  Phone,
  RefreshCw,
  Store,
  User,
  XCircle,
} from 'lucide-react';
import {
  ActiveRouteStop,
  ActiveRouteSummary,
  DeliveryOutcome,
  GeoPoint,
  Language,
  ShipmentTask,
} from '../types/courier';
import {
  buildGoogleMapsUrl,
  calculateHaversineKm,
  estimateMinutes,
  formatDistance,
  formatWhatsAppUrl,
} from '../utils/geo';
import { formatMoney } from '../utils/formatMoney';
import {
  isValidCoordPair,
  mergeActiveRouteAndDirectTasks,
} from '../utils/dispatchAdapters';

const OSM_TILE_URL = 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';
const ESRI_SATELLITE_URL =
  'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';

interface OsrmRouteResult {
  coords: Array<[number, number]>; // Leaflet [lat, lng]
  distanceKm: number;
  durationMin: number;
}

const osrmRouteCache = new Map<string, OsrmRouteResult>();

function makeRouteCacheKey(from: GeoPoint, toLat: number, toLng: number): string {
  return `${from.lat.toFixed(3)},${from.lng.toFixed(3)}->${toLat.toFixed(4)},${toLng.toFixed(4)}`;
}

function createCourierIcon(): L.DivIcon {
  return L.divIcon({
    className: 'ws-delivery-courier-pin',
    html:
      '<div class="relative flex items-center justify-center w-6 h-6">' +
      '<span class="absolute w-7 h-7 rounded-full bg-sky-500/30 animate-ping"></span>' +
      '<span class="relative w-4 h-4 rounded-full bg-sky-500 border-2 border-white shadow-lg"></span>' +
      '</div>',
    iconSize: [24, 24],
    iconAnchor: [12, 12],
  });
}

function createTargetIcon(
  kind: 'merchant' | 'customer',
  labelText: string,
  isSelected: boolean
): L.DivIcon {
  const bg = kind === 'merchant' ? 'bg-amber-500' : 'bg-emerald-500';
  const ring = isSelected
    ? kind === 'merchant'
      ? 'scale-110 ring-4 ring-amber-400/45'
      : 'scale-110 ring-4 ring-emerald-400/45'
    : '';
  return L.divIcon({
    className: 'ws-delivery-target-pin',
    html: `<div class="flex items-center justify-center w-10 h-10 rounded-full border-2 border-white shadow-lg font-extrabold text-xs text-white transition-transform ${bg} ${ring}">${labelText}</div>`,
    iconSize: [40, 40],
    iconAnchor: [20, 20],
  });
}

interface DeliveryMapScreenProps {
  route: ActiveRouteSummary;
  directTasks?: ShipmentTask[];
  courierLocation: GeoPoint;
  currencySymbol: string;
  lang: Language;
  focusedStopId?: string | null;
  pickedUpStopIds?: Set<string>;
  confirmingPickupStopId?: string | null;
  deliveringStopId?: string | null;
  onClearFocusedStop?: () => void;
  onRefresh?: () => void;
  onConfirmMerchantPickup?: (stop: ActiveRouteStop, paidOutOfPocketAmount?: number) => void;
  onQuickFullDelivery?: (stop: ActiveRouteStop) => void;
  onOpenOutcomeSheet?: (shipment: ShipmentTask, initialOutcome: DeliveryOutcome) => void;
}

interface MapPinTarget {
  key: string;
  stop: ActiveRouteStop;
  kind: 'merchant' | 'customer';
  lat: number | null;
  lng: number | null;
  hasCoords: boolean;
  label: string;
  address: string;
  phone: string;
}

export const DeliveryMapScreen: React.FC<DeliveryMapScreenProps> = ({
  route,
  directTasks,
  courierLocation,
  currencySymbol,
  lang,
  focusedStopId = null,
  pickedUpStopIds,
  confirmingPickupStopId = null,
  deliveringStopId = null,
  onClearFocusedStop,
  onRefresh,
  onConfirmMerchantPickup,
  onQuickFullDelivery,
  onOpenOutcomeSheet,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const streetLayerRef = useRef<L.TileLayer | null>(null);
  const satelliteLayerRef = useRef<L.TileLayer | null>(null);
  const courierMarkerRef = useRef<L.Marker | null>(null);
  const stopMarkersRef = useRef<Map<string, L.Marker>>(new Map());
  const routeLineRef = useRef<L.Polyline | null>(null);
  const routeAbortRef = useRef<AbortController | null>(null);
  const courierLocRef = useRef<GeoPoint>(courierLocation);
  courierLocRef.current = courierLocation;

  const [mapReady, setMapReady] = useState(false);
  const [satelliteMode, setSatelliteMode] = useState(false);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [routeLoading, setRouteLoading] = useState(false);
  const [outOfPocketChecked, setOutOfPocketChecked] = useState<Record<string, boolean>>({});
  const [outOfPocketAmount, setOutOfPocketAmount] = useState<Record<string, string>>({});
  const [activeRouteInfo, setActiveRouteInfo] = useState<{
    distanceKm: number;
    durationMin: number;
  } | null>(null);

  // Unified active non-completed stops (route + unbatched direct tasks)
  const activeStops = useMemo(() => {
    const merged = mergeActiveRouteAndDirectTasks(route.stops, directTasks);
    return merged.filter((s) => !s.isCompleted);
  }, [route.stops, directTasks]);

  const isStopPickedUp = useCallback(
    (stop: ActiveRouteStop) =>
      stop.isPickedUpFromMerchant ||
      Boolean(pickedUpStopIds?.has(stop.id)) ||
      Boolean(pickedUpStopIds?.has(stop.shipmentId)),
    [pickedUpStopIds]
  );

  // Strict Two-Stage State Machine:
  // Stage 1: Before merchant pickup => target ONLY the merchant pickup point; HIDE all customer pins.
  // Stage 2: After pickup => remove merchant pin & route; target ONLY customer delivery stop(s).
  const { stage, stageTargets } = useMemo<{
    stage: 'pickup' | 'delivery' | 'idle';
    stageTargets: MapPinTarget[];
  }>(() => {
    const pendingPickups = activeStops.filter((s) => !isStopPickedUp(s));
    if (pendingPickups.length > 0) {
      const stop = pendingPickups[0];
      const hasCoords = isValidCoordPair(stop.merchantLat, stop.merchantLng);
      return {
        stage: 'pickup',
        stageTargets: [
          {
            key: `route-merchant-${stop.id}`,
            stop,
            kind: 'merchant',
            lat: hasCoords ? stop.merchantLat! : null,
            lng: hasCoords ? stop.merchantLng! : null,
            hasCoords,
            label: stop.merchantName || (lang === 'ar' ? 'التاجر' : 'Merchant'),
            address: stop.merchantAddress || stop.district || '',
            phone: stop.merchantPhone || '',
          },
        ],
      };
    }

    const pendingDeliveries = activeStops.filter((s) => isStopPickedUp(s));
    if (pendingDeliveries.length > 0) {
      return {
        stage: 'delivery',
        stageTargets: pendingDeliveries.map((stop) => {
          const hasCoords = isValidCoordPair(stop.lat, stop.lng);
          return {
            key: stop.shipmentTask.id,
            stop,
            kind: 'customer',
            lat: hasCoords ? stop.lat! : null,
            lng: hasCoords ? stop.lng! : null,
            hasCoords,
            label: stop.customerName,
            address: stop.address || stop.district || '',
            phone: stop.customerPhone || '',
          };
        }),
      };
    }

    return { stage: 'idle', stageTargets: [] };
  }, [activeStops, isStopPickedUp, lang]);

  // Pins actually plotted on the map (ONLY valid coordinates — NEVER random pins)
  const mapPins = useMemo(
    () => stageTargets.filter((t) => t.hasCoords && t.lat !== null && t.lng !== null),
    [stageTargets]
  );

  // Auto-select focused stop or first stop in the current stage
  useEffect(() => {
    if (focusedStopId) {
      const matched = stageTargets.find(
        (p) =>
          p.key === focusedStopId ||
          p.stop.id === focusedStopId ||
          p.stop.shipmentId === focusedStopId
      );
      if (matched) {
        setSelectedKey(matched.key);
        onClearFocusedStop?.();
        return;
      }
      onClearFocusedStop?.();
    }
    if (!selectedKey || !stageTargets.some((p) => p.key === selectedKey)) {
      setSelectedKey(stageTargets[0]?.key || null);
    }
  }, [focusedStopId, stageTargets, selectedKey, onClearFocusedStop]);

  const selectedTarget = useMemo(
    () => stageTargets.find((p) => p.key === selectedKey) || stageTargets[0] || null,
    [stageTargets, selectedKey]
  );

  const drawRoutePolyline = useCallback(
    (coords: Array<[number, number]> | null, kind: 'merchant' | 'customer' = 'customer') => {
      const map = mapRef.current;
      if (!map) return;

      if (!coords || coords.length < 2) {
        if (routeLineRef.current) {
          routeLineRef.current.remove();
          routeLineRef.current = null;
        }
        return;
      }

      const color = kind === 'merchant' ? '#F59E0B' : '#10B981';
      if (routeLineRef.current) {
        routeLineRef.current.setLatLngs(coords);
        routeLineRef.current.setStyle({ color, weight: 5, opacity: 0.92 });
        return;
      }

      routeLineRef.current = L.polyline(coords, {
        color,
        weight: 5,
        opacity: 0.92,
        lineJoin: 'round',
        lineCap: 'round',
      }).addTo(map);
    },
    []
  );

  // Initialize lightweight Leaflet map ONCE (< 1s startup)
  useEffect(() => {
    const el = containerRef.current;
    if (!el || mapRef.current) return;

    const map = L.map(el, {
      center: [courierLocRef.current.lat, courierLocRef.current.lng],
      zoom: 14,
      maxZoom: 19,
      zoomControl: false,
      attributionControl: false,
      preferCanvas: true,
    });
    mapRef.current = map;

    const streetLayer = L.tileLayer(OSM_TILE_URL, {
      maxZoom: 19,
      subdomains: ['a', 'b', 'c'],
      crossOrigin: true,
    });
    const satelliteLayer = L.tileLayer(ESRI_SATELLITE_URL, {
      maxNativeZoom: 17,
      maxZoom: 19,
      crossOrigin: true,
    });

    streetLayerRef.current = streetLayer;
    satelliteLayerRef.current = satelliteLayer;
    streetLayer.addTo(map);

    courierMarkerRef.current = L.marker(
      [courierLocRef.current.lat, courierLocRef.current.lng],
      { icon: createCourierIcon(), zIndexOffset: 500 }
    ).addTo(map);

    setMapReady(true);

    const resizeTimer = window.setTimeout(() => {
      map.invalidateSize();
    }, 120);

    return () => {
      window.clearTimeout(resizeTimer);
      routeAbortRef.current?.abort();
      if (routeLineRef.current) {
        routeLineRef.current.remove();
        routeLineRef.current = null;
      }
      stopMarkersRef.current.forEach((m) => m.remove());
      stopMarkersRef.current.clear();
      courierMarkerRef.current?.remove();
      courierMarkerRef.current = null;
      streetLayerRef.current = null;
      satelliteLayerRef.current = null;
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // Update courier marker smoothly in-place via setLatLng()
  useEffect(() => {
    if (!courierMarkerRef.current) return;
    courierMarkerRef.current.setLatLng([courierLocation.lat, courierLocation.lng]);
  }, [courierLocation.lat, courierLocation.lng]);

  // One-tap instant toggle between Street (OSM) and Satellite (Esri World Imagery)
  const handleToggleSatellite = () => {
    const map = mapRef.current;
    const street = streetLayerRef.current;
    const sat = satelliteLayerRef.current;
    if (!map || !street || !sat) return;

    const next = !satelliteMode;
    setSatelliteMode(next);
    if (next) {
      if (map.hasLayer(street)) map.removeLayer(street);
      if (!map.hasLayer(sat)) sat.addTo(map);
      sat.bringToBack();
    } else {
      if (map.hasLayer(sat)) map.removeLayer(sat);
      if (!map.hasLayer(street)) street.addTo(map);
      street.bringToBack();
    }
  };

  // Sync stop markers strictly matching the active stage (Stage 1 = merchant ONLY, Stage 2 = customer ONLY)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;

    const currentKeys = new Set(mapPins.map((p) => p.key));
    stopMarkersRef.current.forEach((marker, key) => {
      if (!currentKeys.has(key)) {
        marker.remove();
        stopMarkersRef.current.delete(key);
      }
    });

    mapPins.forEach((pin) => {
      if (pin.lat === null || pin.lng === null) return;
      const isSelected = pin.key === selectedTarget?.key;
      const labelText = pin.kind === 'merchant' ? 'م' : String(pin.stop.stopOrder);
      const icon = createTargetIcon(pin.kind, labelText, isSelected);
      const existing = stopMarkersRef.current.get(pin.key);

      if (existing) {
        existing.setLatLng([pin.lat, pin.lng]);
        existing.setIcon(icon);
        return;
      }

      const marker = L.marker([pin.lat, pin.lng], {
        icon,
        zIndexOffset: isSelected ? 400 : 250,
      }).addTo(map);
      marker.on('click', () => {
        setSelectedKey(pin.key);
      });
      stopMarkersRef.current.set(pin.key, marker);
    });
  }, [mapPins, mapReady, selectedTarget?.key]);

  // Fetch & draw cached OSRM route line strictly for the active stage target
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;

    if (
      !selectedTarget ||
      !selectedTarget.hasCoords ||
      selectedTarget.lat === null ||
      selectedTarget.lng === null
    ) {
      routeAbortRef.current?.abort();
      drawRoutePolyline(null);
      setActiveRouteInfo(null);
      setRouteLoading(false);
      return;
    }

    const toLat = selectedTarget.lat;
    const toLng = selectedTarget.lng;
    const targetKind = selectedTarget.kind;
    const from = courierLocRef.current;
    const cacheKey = makeRouteCacheKey(from, toLat, toLng);
    const cached = osrmRouteCache.get(cacheKey);

    const fitToTarget = () => {
      try {
        const bounds = L.latLngBounds([
          [from.lat, from.lng],
          [toLat, toLng],
        ]);
        map.fitBounds(bounds, {
          paddingTopLeft: [44, 86],
          paddingBottomRight: [44, 290],
          maxZoom: 16,
          animate: true,
        });
      } catch {
        // ignore
      }
    };

    if (cached) {
      drawRoutePolyline(cached.coords, targetKind);
      setActiveRouteInfo({
        distanceKm: cached.distanceKm,
        durationMin: cached.durationMin,
      });
      fitToTarget();
      return;
    }

    drawRoutePolyline(null, targetKind);
    routeAbortRef.current?.abort();
    const controller = new AbortController();
    routeAbortRef.current = controller;
    setRouteLoading(true);

    const osrmUrl = `https://router.project-osrm.org/route/v1/driving/${from.lng},${from.lat};${toLng},${toLat}?overview=full&geometries=geojson`;

    fetch(osrmUrl, { signal: controller.signal })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        const first = data?.routes?.[0];
        const rawCoords = first?.geometry?.coordinates as Array<[number, number]> | undefined;
        if (!rawCoords || rawCoords.length < 2) throw new Error('no route');
        const leafletCoords: Array<[number, number]> = rawCoords.map(([lng, lat]) => [lat, lng]);
        const result: OsrmRouteResult = {
          coords: leafletCoords,
          distanceKm: (Number(first.distance) || 0) / 1000,
          durationMin: Math.max(1, Math.round((Number(first.duration) || 0) / 60)),
        };
        osrmRouteCache.set(cacheKey, result);
        drawRoutePolyline(result.coords, targetKind);
        setActiveRouteInfo({
          distanceKm: result.distanceKm,
          durationMin: result.durationMin,
        });
      })
      .catch((err) => {
        if ((err as { name?: string })?.name === 'AbortError') return;
        const straightKm = calculateHaversineKm(from.lat, from.lng, toLat, toLng);
        drawRoutePolyline(
          [
            [from.lat, from.lng],
            [toLat, toLng],
          ],
          targetKind
        );
        setActiveRouteInfo({
          distanceKm: straightKm,
          durationMin: estimateMinutes(straightKm),
        });
      })
      .finally(() => {
        if (!controller.signal.aborted) setRouteLoading(false);
      });

    fitToTarget();
  }, [
    mapReady,
    selectedTarget?.key,
    selectedTarget?.kind,
    selectedTarget?.hasCoords,
    selectedTarget?.lat,
    selectedTarget?.lng,
    drawRoutePolyline,
  ]);

  const handleRecenter = () => {
    const map = mapRef.current;
    if (!map) return;
    map.setView([courierLocRef.current.lat, courierLocRef.current.lng], 15, {
      animate: true,
    });
  };

  const handlePickupConfirm = (stop: ActiveRouteStop) => {
    if (!onConfirmMerchantPickup) return;
    const useCash = Boolean(outOfPocketChecked[stop.id]);
    const parsed = useCash ? Number(outOfPocketAmount[stop.id] || 0) : 0;
    const validAmount = useCash && Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
    onConfirmMerchantPickup(stop, validAmount);
  };

  const displayCurrency = selectedTarget?.stop.currencySymbol || currencySymbol;
  const isConfirmingThisPickup = Boolean(
    selectedTarget && confirmingPickupStopId === selectedTarget.stop.id
  );
  const isDeliveringThisStop = Boolean(
    selectedTarget && deliveringStopId === selectedTarget.stop.id
  );

  return (
    <div className="relative w-full h-[calc(100dvh-60px-68px)] min-h-[460px] bg-surface overflow-hidden">
      {/* Lightweight Leaflet Canvas */}
      <div ref={containerRef} className="w-full h-full z-0" />

      {/* Top Floating Controls + Stage Status Pill */}
      <div className="absolute top-3 inset-x-3 z-[400] flex flex-wrap items-center justify-between gap-2 pointer-events-none">
        <div
          className={`pointer-events-auto inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 sm:py-2 rounded-2xl backdrop-blur-md border shadow-lg text-[11px] sm:text-xs font-extrabold leading-tight ${
            stage === 'pickup'
              ? 'bg-amber-500/95 text-white border-amber-300/60'
              : stage === 'delivery'
                ? 'bg-emerald-600/95 text-white border-emerald-300/60'
                : 'bg-surface-container-low/95 text-on-surface border-outline-variant/40'
          }`}
        >
          {stage === 'pickup' ? (
            <Store className="w-4 h-4 shrink-0" />
          ) : (
            <Navigation className="w-4 h-4 shrink-0" />
          )}
          <span>
            {stage === 'pickup'
              ? lang === 'ar'
                ? 'المرحلة 1: التوجه للتاجر'
                : 'Stage 1: To Merchant'
              : stage === 'delivery'
                ? lang === 'ar'
                  ? `المرحلة 2: التوجه للعميل (${stageTargets.length})`
                  : `Stage 2: To Customer (${stageTargets.length})`
                : lang === 'ar'
                  ? 'لا توجد رحلات نشطة'
                  : 'No active trips'}
          </span>
          {routeLoading && <Loader2 className="w-3.5 h-3.5 animate-spin ms-1" />}
        </div>

        <div className="pointer-events-auto flex items-center gap-2">
          <button
            type="button"
            onClick={handleToggleSatellite}
            className={`min-h-[40px] px-3 rounded-2xl backdrop-blur-md border shadow-lg text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer transition ${
              satelliteMode
                ? 'bg-primary text-on-primary border-primary'
                : 'bg-surface-container-low/95 text-on-surface border-outline-variant/40'
            }`}
          >
            <Layers className="w-4 h-4 shrink-0" />
            <span>
              {satelliteMode
                ? lang === 'ar'
                  ? 'خريطة'
                  : 'Street'
                : lang === 'ar'
                  ? 'قمر صناعي'
                  : 'Satellite'}
            </span>
          </button>

          <button
            type="button"
            onClick={handleRecenter}
            aria-label={lang === 'ar' ? 'موقعي' : 'My Location'}
            className="w-10 h-10 rounded-2xl bg-surface-container-low/95 backdrop-blur-md border border-outline-variant/40 shadow-lg flex items-center justify-center text-primary cursor-pointer"
          >
            <Crosshair className="w-4.5 h-4.5" />
          </button>

          {onRefresh && (
            <button
              type="button"
              onClick={onRefresh}
              aria-label={lang === 'ar' ? 'تحديث' : 'Refresh'}
              className="w-10 h-10 rounded-2xl bg-surface-container-low/95 backdrop-blur-md border border-outline-variant/40 shadow-lg flex items-center justify-center text-on-surface cursor-pointer"
            >
              <RefreshCw className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {/* Stage Target Bottom Action Card */}
      {selectedTarget && (
        <div className="absolute bottom-3 inset-x-3 z-[400] max-w-xl mx-auto">
          <div className="rounded-3xl bg-surface-container-low/96 backdrop-blur-xl border border-outline-variant/45 shadow-2xl p-4 space-y-3">
            {/* Header row */}
            <div className="flex items-start justify-between gap-2.5">
              <div className="flex items-start gap-2.5 min-w-0">
                <div
                  className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                    selectedTarget.kind === 'merchant'
                      ? 'bg-secondary/15 text-secondary'
                      : 'bg-primary/15 text-primary'
                  }`}
                >
                  {selectedTarget.kind === 'merchant' ? (
                    <Store className="w-5 h-5" />
                  ) : (
                    <User className="w-5 h-5" />
                  )}
                </div>
                <div className="min-w-0">
                  <p className="text-[11px] font-bold text-on-surface-variant">
                    {selectedTarget.kind === 'merchant'
                      ? lang === 'ar'
                        ? 'الاستلام من التاجر'
                        : 'Pickup from Merchant'
                      : lang === 'ar'
                        ? `التسليم للعميل #${selectedTarget.stop.trackingNumber}`
                        : `Deliver #${selectedTarget.stop.trackingNumber}`}
                  </p>
                  <h3 className="text-sm font-extrabold text-on-surface break-words">
                    {selectedTarget.label}
                  </h3>
                  {selectedTarget.address && (
                    <p className="text-[11px] text-on-surface-variant flex items-start gap-1 mt-0.5 line-clamp-2">
                      <MapPin className="w-3 h-3 shrink-0 mt-0.5" />
                      <span>{selectedTarget.address}</span>
                    </p>
                  )}
                  {selectedTarget.kind === 'customer' && selectedTarget.stop.notes && (
                    <p className="text-[11px] font-semibold text-secondary mt-0.5 line-clamp-2">
                      {selectedTarget.stop.notes}
                    </p>
                  )}
                </div>
              </div>

              <div className="text-end shrink-0">
                {activeRouteInfo && selectedTarget.hasCoords && (
                  <>
                    <p className="font-telemetry text-sm font-extrabold text-primary tabular-nums">
                      {formatDistance(activeRouteInfo.distanceKm, lang)}
                    </p>
                    <p className="text-[10px] font-bold text-on-surface-variant tabular-nums">
                      {lang === 'ar'
                        ? `~${activeRouteInfo.durationMin} د`
                        : `~${activeRouteInfo.durationMin} min`}
                    </p>
                  </>
                )}
                {selectedTarget.kind === 'customer' && !selectedTarget.stop.isPrepaid && (
                  <p className="font-telemetry text-[11px] font-extrabold text-secondary tabular-nums mt-0.5">
                    {formatMoney(selectedTarget.stop.codAmount)} {displayCurrency}
                  </p>
                )}
              </div>
            </div>

            {/* Explicit warning if coordinates are missing — NEVER show a random pin */}
            {!selectedTarget.hasCoords && (
              <div className="rounded-xl bg-amber-500/12 border border-amber-500/35 px-3 py-2 flex items-center gap-2 text-xs font-bold text-amber-500">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>
                  {selectedTarget.kind === 'merchant'
                    ? lang === 'ar'
                      ? 'موقع التاجر غير مسجّل — تواصل مع التاجر'
                      : 'Merchant location not saved — call merchant'
                    : lang === 'ar'
                      ? 'موقع العميل غير مسجّل — تواصل مع العميل'
                      : 'Customer location not saved — call customer'}
                </span>
              </div>
            )}

            {/* Stage 1: Merchant Pickup Actions */}
            {selectedTarget.kind === 'merchant' ? (
              <div className="space-y-2.5">
                <div className="grid grid-cols-2 gap-1.5 sm:gap-2">
                  {selectedTarget.phone ? (
                    <a
                      href={`tel:${selectedTarget.phone}`}
                      className="min-h-[50px] sm:min-h-[42px] px-2 py-1.5 rounded-xl bg-primary/14 hover:bg-primary/22 text-primary border border-primary/30 text-[11px] sm:text-xs font-extrabold inline-flex flex-col sm:flex-row items-center justify-center gap-1 sm:gap-1.5 text-center leading-tight"
                    >
                      <Phone className="w-4 h-4 shrink-0" />
                      <span>{lang === 'ar' ? 'اتصال بالتاجر' : 'Call Merchant'}</span>
                    </a>
                  ) : (
                    <div className="min-h-[50px] sm:min-h-[42px] px-2 py-1.5 rounded-xl bg-surface-container text-on-surface-variant/65 text-[11px] sm:text-xs font-bold inline-flex items-center justify-center text-center leading-tight">
                      {lang === 'ar' ? 'بدون رقم للتاجر' : 'No Phone'}
                    </div>
                  )}

                  {selectedTarget.hasCoords ? (
                    <a
                      href={buildGoogleMapsUrl(
                        selectedTarget.lat,
                        selectedTarget.lng,
                        selectedTarget.address
                      )}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="min-h-[50px] sm:min-h-[42px] px-2 py-1.5 rounded-xl bg-secondary text-white text-[11px] sm:text-xs font-extrabold inline-flex flex-col sm:flex-row items-center justify-center gap-1 sm:gap-1.5 text-center leading-tight shadow-md"
                    >
                      <ExternalLink className="w-4 h-4 shrink-0" />
                      <span>{lang === 'ar' ? 'التوجيه للتاجر' : 'Navigate'}</span>
                    </a>
                  ) : (
                    <div className="min-h-[50px] sm:min-h-[42px] px-2 py-1.5 rounded-xl bg-surface-container text-on-surface-variant/65 text-[11px] sm:text-xs font-bold inline-flex items-center justify-center text-center leading-tight">
                      {lang === 'ar' ? 'بدون إحداثيات' : 'No GPS'}
                    </div>
                  )}
                </div>

                {onConfirmMerchantPickup && (
                  <>
                    <div className="rounded-xl bg-surface-container border border-outline-variant/30 px-3 py-2 space-y-2">
                      <label className="flex items-center gap-2 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={Boolean(outOfPocketChecked[selectedTarget.stop.id])}
                          onChange={(e) =>
                            setOutOfPocketChecked((prev) => ({
                              ...prev,
                              [selectedTarget.stop.id]: e.target.checked,
                            }))
                          }
                          className="w-4 h-4 accent-primary rounded cursor-pointer"
                        />
                        <Banknote className="w-3.5 h-3.5 text-primary shrink-0" />
                        <span className="text-[11px] font-bold text-on-surface">
                          {lang === 'ar'
                            ? 'دفعت للتاجر كاش من جيبي'
                            : 'Paid merchant cash out of pocket'}
                        </span>
                      </label>

                      {outOfPocketChecked[selectedTarget.stop.id] && (
                        <div className="flex items-center gap-2 bg-surface-container-high border border-primary/40 rounded-lg px-2.5 h-9">
                          <input
                            type="number"
                            inputMode="decimal"
                            min={0}
                            step="any"
                            value={outOfPocketAmount[selectedTarget.stop.id] || ''}
                            onChange={(e) =>
                              setOutOfPocketAmount((prev) => ({
                                ...prev,
                                [selectedTarget.stop.id]: e.target.value,
                              }))
                            }
                            placeholder={lang === 'ar' ? 'المبلغ المدفوع' : 'Amount'}
                            className="w-full bg-transparent text-xs font-telemetry font-bold text-primary focus:outline-none tabular-nums"
                            dir="ltr"
                          />
                          <span className="text-[11px] font-bold text-primary shrink-0">
                            {displayCurrency}
                          </span>
                        </div>
                      )}
                    </div>

                    <button
                      type="button"
                      disabled={Boolean(confirmingPickupStopId)}
                      onClick={() => handlePickupConfirm(selectedTarget.stop)}
                      className="w-full min-h-[48px] px-4 rounded-2xl bg-primary hover:bg-primary-fixed text-on-primary text-sm font-extrabold inline-flex items-center justify-center gap-2 shadow-lg shadow-primary/25 cursor-pointer disabled:opacity-60"
                    >
                      {isConfirmingThisPickup ? (
                        <Loader2 className="w-4.5 h-4.5 animate-spin" />
                      ) : (
                        <PackageCheck className="w-4.5 h-4.5" />
                      )}
                      <span>
                        {lang === 'ar' ? 'تأكيد الاستلام من التاجر' : 'Confirm Merchant Pickup'}
                      </span>
                    </button>
                  </>
                )}
              </div>
            ) : (
              /* Stage 2: Customer Delivery Actions */
              <div className="space-y-2">
                <div className="grid grid-cols-3 gap-1.5 sm:gap-2">
                  {selectedTarget.phone ? (
                    <a
                      href={`tel:${selectedTarget.phone}`}
                      className="min-h-[50px] sm:min-h-[40px] px-1.5 sm:px-2 py-1.5 rounded-xl bg-primary/14 hover:bg-primary/22 text-primary border border-primary/30 text-[11px] sm:text-xs font-extrabold inline-flex flex-col sm:flex-row items-center justify-center gap-1 whitespace-nowrap"
                    >
                      <Phone className="w-4 h-4 shrink-0" />
                      <span>{lang === 'ar' ? 'اتصال' : 'Call'}</span>
                    </a>
                  ) : (
                    <div className="min-h-[50px] sm:min-h-[40px] px-1.5 sm:px-2 py-1.5 rounded-xl bg-surface-container text-on-surface-variant/60 text-[11px] sm:text-xs font-bold inline-flex items-center justify-center text-center leading-tight">
                      {lang === 'ar' ? 'بدون رقم' : 'No Phone'}
                    </div>
                  )}

                  {selectedTarget.phone ? (
                    <a
                      href={formatWhatsAppUrl(
                        selectedTarget.phone,
                        lang === 'ar'
                          ? `السلام عليكم، أنا مندوب التوصيل بخصوص طلبكم رقم #${selectedTarget.stop.trackingNumber}.`
                          : `Hello, I am your courier for order #${selectedTarget.stop.trackingNumber}.`
                      )}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="min-h-[50px] sm:min-h-[40px] px-1.5 sm:px-2 py-1.5 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-500 border border-emerald-500/35 text-[11px] sm:text-xs font-extrabold inline-flex flex-col sm:flex-row items-center justify-center gap-1 whitespace-nowrap"
                    >
                      <MessageCircle className="w-4 h-4 shrink-0" />
                      <span>{lang === 'ar' ? 'واتساب' : 'WhatsApp'}</span>
                    </a>
                  ) : (
                    <div className="min-h-[50px] sm:min-h-[40px] px-1.5 sm:px-2 py-1.5 rounded-xl bg-surface-container text-on-surface-variant/60 text-[11px] sm:text-xs font-bold inline-flex items-center justify-center">
                      #{selectedTarget.stop.trackingNumber}
                    </div>
                  )}

                  {selectedTarget.hasCoords ? (
                    <a
                      href={buildGoogleMapsUrl(
                        selectedTarget.lat,
                        selectedTarget.lng,
                        selectedTarget.address
                      )}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="min-h-[50px] sm:min-h-[40px] px-1.5 sm:px-2 py-1.5 rounded-xl bg-primary text-on-primary text-[11px] sm:text-xs font-extrabold inline-flex flex-col sm:flex-row items-center justify-center gap-1 text-center leading-tight shadow-md"
                    >
                      <ExternalLink className="w-4 h-4 shrink-0" />
                      <span>{lang === 'ar' ? 'التوجيه للعميل' : 'Navigate'}</span>
                    </a>
                  ) : (
                    <div className="min-h-[50px] sm:min-h-[40px] px-1.5 sm:px-2 py-1.5 rounded-xl bg-surface-container text-on-surface-variant/60 text-[11px] sm:text-xs font-bold inline-flex items-center justify-center text-center leading-tight">
                      {lang === 'ar' ? 'بدون GPS' : 'No GPS'}
                    </div>
                  )}
                </div>

                {onQuickFullDelivery && onOpenOutcomeSheet && (
                  <div className="space-y-1.5 pt-0.5">
                    <button
                      type="button"
                      disabled={Boolean(deliveringStopId)}
                      onClick={() => onQuickFullDelivery(selectedTarget.stop)}
                      className="w-full min-h-[46px] px-4 rounded-2xl bg-primary hover:bg-primary-fixed text-on-primary text-sm font-extrabold inline-flex items-center justify-center gap-2 shadow-lg shadow-primary/25 cursor-pointer disabled:opacity-60"
                    >
                      {isDeliveringThisStop ? (
                        <Loader2 className="w-4.5 h-4.5 animate-spin" />
                      ) : (
                        <CheckCircle2 className="w-4.5 h-4.5" />
                      )}
                      <span>{lang === 'ar' ? 'تم التسليم بالكامل' : 'Delivered in Full'}</span>
                    </button>

                    <div className="grid grid-cols-2 gap-1.5 sm:gap-2">
                      <button
                        type="button"
                        disabled={Boolean(deliveringStopId)}
                        onClick={() =>
                          onOpenOutcomeSheet(selectedTarget.stop.shipmentTask, 'partial_return')
                        }
                        className="min-h-[48px] sm:min-h-[40px] px-2 py-1.5 rounded-xl bg-secondary/14 hover:bg-secondary/22 text-secondary border border-secondary/35 text-[11px] sm:text-xs font-extrabold inline-flex flex-col sm:flex-row items-center justify-center gap-1 sm:gap-1.5 text-center leading-tight cursor-pointer disabled:opacity-50"
                      >
                        <ArrowLeftRight className="w-3.5 h-3.5 shrink-0" />
                        <span>{lang === 'ar' ? 'تسليم جزئي' : 'Partial Delivery'}</span>
                      </button>

                      <button
                        type="button"
                        disabled={Boolean(deliveringStopId)}
                        onClick={() =>
                          onOpenOutcomeSheet(selectedTarget.stop.shipmentTask, 'full_return')
                        }
                        className="min-h-[48px] sm:min-h-[40px] px-2 py-1.5 rounded-xl bg-tertiary/12 hover:bg-tertiary/20 text-tertiary border border-tertiary/35 text-[11px] sm:text-xs font-extrabold inline-flex flex-col sm:flex-row items-center justify-center gap-1 sm:gap-1.5 text-center leading-tight cursor-pointer disabled:opacity-50"
                      >
                        <XCircle className="w-3.5 h-3.5 shrink-0" />
                        <span>{lang === 'ar' ? 'رفض الاستلام' : 'Refused'}</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export default DeliveryMapScreen;
