import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import {
  AlertTriangle,
  ArrowLeftRight,
  Banknote,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Crosshair,
  ExternalLink,
  Layers,
  Loader2,
  MapPin,
  MessageCircle,
  Navigation,
  Package,
  PackageCheck,
  Phone,
  Receipt,
  RefreshCw,
  Route,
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
import { formatAreaWithNeighborhood } from '../utils/apiAdapters';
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
  const [isSheetExpanded, setIsSheetExpanded] = useState(false);
  const [routeTrigger, setRouteTrigger] = useState(0);
  const [outOfPocketChecked, setOutOfPocketChecked] = useState<Record<string, boolean>>({});
  const [outOfPocketAmount, setOutOfPocketAmount] = useState<Record<string, string>>({});
  const [activeRouteInfo, setActiveRouteInfo] = useState<{
    distanceKm: number;
    durationMin: number;
  } | null>(null);
  const sheetScrollRef = useRef<HTMLDivElement | null>(null);
  const isSheetExpandedRef = useRef(false);
  isSheetExpandedRef.current = isSheetExpanded;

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

  // Reset sheet back to compact mode when switching stages or selecting a different stop
  useEffect(() => {
    setIsSheetExpanded(false);
  }, [stage, selectedTarget?.key]);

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
          paddingTopLeft: [40, 82],
          paddingBottomRight: [40, isSheetExpandedRef.current ? 340 : 200],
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
    routeTrigger,
    drawRoutePolyline,
  ]);

  const handleRecenter = () => {
    const map = mapRef.current;
    if (!map) return;
    map.setView([courierLocRef.current.lat, courierLocRef.current.lng], 15, {
      animate: true,
    });
  };

  const handleInAppRoute = () => {
    if (!selectedTarget?.hasCoords) return;
    // Collapse the sheet so ~70%+ of the map & full route polyline are visible immediately
    setIsSheetExpanded(false);
    isSheetExpandedRef.current = false;
    setRouteTrigger((n) => n + 1);
  };

  const handleOpenDeliveryActions = () => {
    setIsSheetExpanded(true);
    window.setTimeout(() => {
      if (sheetScrollRef.current) {
        sheetScrollRef.current.scrollTo({
          top: sheetScrollRef.current.scrollHeight,
          behavior: 'smooth',
        });
      }
    }, 80);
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

  // Real financial breakdown for Stage 2 (Customer Delivery) without fabricating numbers
  const stopShippingFee =
    selectedTarget && typeof selectedTarget.stop.shippingFee === 'number' && selectedTarget.stop.shippingFee > 0
      ? selectedTarget.stop.shippingFee
      : 0;
  const stopCodRaw = selectedTarget && !selectedTarget.stop.isPrepaid ? selectedTarget.stop.codAmount : 0;
  const stopExplicitOrderValue =
    selectedTarget &&
    typeof selectedTarget.stop.orderValue === 'number' &&
    selectedTarget.stop.orderValue > 0
      ? selectedTarget.stop.orderValue
      : null;
  const stopOrderValueDisplay =
    selectedTarget && !selectedTarget.stop.isPrepaid
      ? stopExplicitOrderValue !== null
        ? stopExplicitOrderValue
        : stopShippingFee > 0 && stopCodRaw >= stopShippingFee
          ? stopCodRaw - stopShippingFee
          : null
      : null;
  const stopTotalDueDisplay =
    selectedTarget && !selectedTarget.stop.isPrepaid
      ? stopExplicitOrderValue !== null && stopShippingFee > 0 && stopCodRaw < stopExplicitOrderValue
        ? stopExplicitOrderValue + stopShippingFee
        : stopCodRaw
      : 0;
  const customerAltPhone = selectedTarget?.stop.customerAltPhone || '';
  const hasCustomerNotes = Boolean(
    selectedTarget?.kind === 'customer' && selectedTarget.stop.notes && selectedTarget.stop.notes.trim()
  );
  const hasItemsSummary = Boolean(
    selectedTarget?.kind === 'customer' &&
      selectedTarget.stop.itemsSummary &&
      selectedTarget.stop.itemsSummary.trim()
  );
  const googleMapsUrl =
    selectedTarget && selectedTarget.hasCoords
      ? buildGoogleMapsUrl(selectedTarget.lat, selectedTarget.lng, selectedTarget.address)
      : '';
  const whatsAppUrl =
    selectedTarget && selectedTarget.kind === 'customer' && selectedTarget.phone
      ? formatWhatsAppUrl(
          selectedTarget.phone,
          lang === 'ar'
            ? `السلام عليكم، أنا مندوب التوصيل بخصوص طلبكم رقم #${selectedTarget.stop.trackingNumber}.`
            : `Hello, I am your courier for order #${selectedTarget.stop.trackingNumber}.`
        )
      : '';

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

      {/* Collapsible Uber/Talabat-style Bottom Sheet (default compact so ~70%+ of map stays visible) */}
      {selectedTarget && (
        <div className="absolute bottom-2 inset-x-2.5 sm:inset-x-3 z-[400] max-w-xl mx-auto">
          <div className="rounded-3xl bg-surface-container-low/96 backdrop-blur-xl border border-outline-variant/45 shadow-2xl overflow-hidden transition-all">
            {/* Grab Handle & Compact Header (one-tap toggle) */}
            <div className="px-3 pt-2 pb-2">
              <button
                type="button"
                aria-expanded={isSheetExpanded}
                onClick={() => setIsSheetExpanded((prev) => !prev)}
                className="w-full flex flex-col items-center cursor-pointer focus:outline-none"
              >
                <span className="w-10 h-1 rounded-full bg-outline-variant/60 mb-2" />
                <div className="w-full flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0 text-start">
                    <div
                      className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${
                        selectedTarget.kind === 'merchant'
                          ? 'bg-amber-500/15 text-amber-500'
                          : 'bg-primary/15 text-primary'
                      }`}
                    >
                      {selectedTarget.kind === 'merchant' ? (
                        <Store className="w-4 h-4" />
                      ) : (
                        <User className="w-4 h-4" />
                      )}
                    </div>
                    <div className="min-w-0">
                      <p className="text-[10px] font-bold text-on-surface-variant leading-tight truncate">
                        {selectedTarget.kind === 'merchant'
                          ? lang === 'ar'
                            ? 'المرحلة 1 · التاجر'
                            : 'Stage 1 · Merchant'
                          : lang === 'ar'
                            ? `المرحلة 2 · #${selectedTarget.stop.trackingNumber}`
                            : `Stage 2 · #${selectedTarget.stop.trackingNumber}`}
                        {activeRouteInfo && selectedTarget.hasCoords
                          ? ` · ${formatDistance(activeRouteInfo.distanceKm, lang)} (~${activeRouteInfo.durationMin}${lang === 'ar' ? 'د' : 'm'})`
                          : ''}
                      </p>
                      <div className="flex items-center gap-1.5 min-w-0">
                        <h3 className="text-xs sm:text-sm font-extrabold text-on-surface truncate leading-snug">
                          {selectedTarget.label}
                        </h3>
                        {selectedTarget.kind === 'customer' && (
                          <span
                            className={`shrink-0 font-telemetry text-[10px] sm:text-[11px] font-extrabold px-1.5 py-0.5 rounded-lg tabular-nums ${
                              selectedTarget.stop.isPrepaid
                                ? 'bg-primary/12 text-primary'
                                : 'bg-secondary/15 text-secondary'
                            }`}
                          >
                            {selectedTarget.stop.isPrepaid
                              ? lang === 'ar'
                                ? 'مدفوع'
                                : 'Prepaid'
                              : `${formatMoney(stopTotalDueDisplay)} ${displayCurrency}`}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  <span className="shrink-0 inline-flex items-center gap-1 px-2 py-1 rounded-xl bg-surface-container-high border border-outline-variant/40 text-[10px] sm:text-[11px] font-extrabold text-on-surface whitespace-nowrap">
                    <span>
                      {isSheetExpanded
                        ? lang === 'ar'
                          ? 'إخفاء'
                          : 'Hide'
                        : lang === 'ar'
                          ? 'التفاصيل'
                          : 'Details'}
                    </span>
                    {isSheetExpanded ? (
                      <ChevronDown className="w-3.5 h-3.5" />
                    ) : (
                      <ChevronUp className="w-3.5 h-3.5" />
                    )}
                  </span>
                </div>
              </button>

              {/* Slim single-line warning when coordinates are missing */}
              {!selectedTarget.hasCoords && (
                <div className="mt-1.5 rounded-lg bg-amber-500/12 border border-amber-500/35 px-2.5 py-1 flex items-center gap-1.5 text-[10.5px] font-bold text-amber-500">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">
                    {selectedTarget.kind === 'merchant'
                      ? lang === 'ar'
                        ? 'إحداثيات التاجر غير مسجّلة — تواصل عبر زر الاتصال'
                        : 'Merchant GPS missing — use Call button'
                      : lang === 'ar'
                        ? 'إحداثيات العميل غير مسجّلة — تواصل عبر زر الاتصال'
                        : 'Customer GPS missing — use Call button'}
                  </span>
                </div>
              )}
            </div>

            {/* COMPACT MODE BODY (default collapsed — keeps ~70%+ map visible) */}
            {!isSheetExpanded && (
              <div className="px-3 pb-2.5 space-y-2">
                {/* Action Row: Call | WhatsApp (Stage 2) | In-App Route | Google Maps */}
                <div
                  className={`grid gap-1.5 ${
                    selectedTarget.kind === 'merchant' ? 'grid-cols-3' : 'grid-cols-4'
                  }`}
                >
                  {selectedTarget.phone ? (
                    <a
                      href={`tel:${selectedTarget.phone}`}
                      className="min-h-[42px] px-1 py-1.5 rounded-xl bg-primary/14 hover:bg-primary/22 text-primary border border-primary/30 text-[10px] sm:text-[11px] font-extrabold inline-flex flex-col items-center justify-center gap-0.5 text-center leading-[1.15]"
                    >
                      <Phone className="w-3.5 h-3.5 shrink-0" />
                      <span>{lang === 'ar' ? 'اتصال' : 'Call'}</span>
                    </a>
                  ) : (
                    <div className="min-h-[42px] px-1 py-1.5 rounded-xl bg-surface-container text-on-surface-variant/60 text-[10px] font-bold inline-flex flex-col items-center justify-center gap-0.5 text-center leading-[1.15]">
                      <Phone className="w-3.5 h-3.5 shrink-0 opacity-50" />
                      <span>{lang === 'ar' ? 'بدون رقم' : 'No #'}</span>
                    </div>
                  )}

                  {selectedTarget.kind === 'customer' &&
                    (whatsAppUrl ? (
                      <a
                        href={whatsAppUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="min-h-[42px] px-1 py-1.5 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-500 border border-emerald-500/35 text-[10px] sm:text-[11px] font-extrabold inline-flex flex-col items-center justify-center gap-0.5 text-center leading-[1.15]"
                      >
                        <MessageCircle className="w-3.5 h-3.5 shrink-0" />
                        <span>{lang === 'ar' ? 'واتساب' : 'WhatsApp'}</span>
                      </a>
                    ) : (
                      <div className="min-h-[42px] px-1 py-1.5 rounded-xl bg-surface-container text-on-surface-variant/60 text-[10px] font-bold inline-flex flex-col items-center justify-center gap-0.5 text-center leading-[1.15]">
                        <MessageCircle className="w-3.5 h-3.5 shrink-0 opacity-50" />
                        <span>{lang === 'ar' ? 'واتساب' : 'WhatsApp'}</span>
                      </div>
                    ))}

                  <button
                    type="button"
                    disabled={!selectedTarget.hasCoords}
                    onClick={handleInAppRoute}
                    className={`min-h-[42px] px-1 py-1.5 rounded-xl border text-[9.5px] sm:text-[11px] font-extrabold inline-flex flex-col items-center justify-center gap-0.5 text-center leading-[1.15] cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                      selectedTarget.kind === 'merchant'
                        ? 'bg-amber-500/14 hover:bg-amber-500/22 text-amber-500 border-amber-500/35'
                        : 'bg-sky-500/14 hover:bg-sky-500/22 text-sky-400 border-sky-500/35'
                    }`}
                  >
                    <Route className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      {lang === 'ar' ? 'مسار داخل التطبيق' : 'In-App Route'}
                    </span>
                  </button>

                  {selectedTarget.hasCoords ? (
                    <a
                      href={googleMapsUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="min-h-[42px] px-1 py-1.5 rounded-xl bg-secondary text-white text-[9.5px] sm:text-[11px] font-extrabold inline-flex flex-col items-center justify-center gap-0.5 text-center leading-[1.15] shadow-sm"
                    >
                      <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                      <span>{lang === 'ar' ? 'خرائط Google' : 'Google Maps'}</span>
                    </a>
                  ) : (
                    <div className="min-h-[42px] px-1 py-1.5 rounded-xl bg-surface-container text-on-surface-variant/60 text-[9.5px] font-bold inline-flex flex-col items-center justify-center gap-0.5 text-center leading-[1.15]">
                      <ExternalLink className="w-3.5 h-3.5 shrink-0 opacity-50" />
                      <span>{lang === 'ar' ? 'بدون GPS' : 'No GPS'}</span>
                    </div>
                  )}
                </div>

                {/* Single slim primary action button */}
                {selectedTarget.kind === 'merchant'
                  ? onConfirmMerchantPickup && (
                      <button
                        type="button"
                        disabled={Boolean(confirmingPickupStopId)}
                        onClick={() => handlePickupConfirm(selectedTarget.stop)}
                        className="w-full min-h-[42px] px-4 rounded-2xl bg-primary hover:bg-primary-fixed text-on-primary text-xs sm:text-sm font-extrabold inline-flex items-center justify-center gap-2 shadow-md shadow-primary/25 cursor-pointer disabled:opacity-60"
                      >
                        {isConfirmingThisPickup ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : (
                          <PackageCheck className="w-4 h-4" />
                        )}
                        <span>
                          {lang === 'ar'
                            ? 'تأكيد الاستلام من التاجر'
                            : 'Confirm Merchant Pickup'}
                        </span>
                      </button>
                    )
                  : (onQuickFullDelivery || onOpenOutcomeSheet) && (
                      <button
                        type="button"
                        onClick={handleOpenDeliveryActions}
                        className="w-full min-h-[42px] px-4 rounded-2xl bg-primary hover:bg-primary-fixed text-on-primary text-xs sm:text-sm font-extrabold inline-flex items-center justify-center gap-2 shadow-md shadow-primary/25 cursor-pointer"
                      >
                        <CheckCircle2 className="w-4 h-4" />
                        <span>{lang === 'ar' ? 'تسجيل التسليم' : 'Record Delivery'}</span>
                      </button>
                    )}
              </div>
            )}

            {/* EXPANDED MODE BODY */}
            {isSheetExpanded && (
              <div
                ref={sheetScrollRef}
                className="max-h-[54dvh] overflow-y-auto px-3 pb-3 pt-1 space-y-2.5 border-t border-outline-variant/25"
              >
                {selectedTarget.kind === 'merchant' ? (
                  /* Stage 1 Expanded: Full Merchant Pickup Details */
                  <>
                    <div className="rounded-2xl bg-surface-container border border-outline-variant/30 p-3 space-y-2 text-xs">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-[10px] font-bold text-on-surface-variant">
                            {lang === 'ar' ? 'اسم المتجر / التاجر' : 'Store / Merchant'}
                          </p>
                          <p className="text-sm font-extrabold text-on-surface break-words">
                            {selectedTarget.label}
                          </p>
                        </div>
                        {activeRouteInfo && selectedTarget.hasCoords && (
                          <span className="shrink-0 font-telemetry text-[11px] font-extrabold text-primary tabular-nums bg-primary/10 px-2 py-1 rounded-xl">
                            {formatDistance(activeRouteInfo.distanceKm, lang)}
                          </span>
                        )}
                      </div>

                      {selectedTarget.address && (
                        <div className="flex items-start gap-2 text-on-surface-variant">
                          <MapPin className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-500" />
                          <span className="leading-snug">{selectedTarget.address}</span>
                        </div>
                      )}

                      {selectedTarget.stop.neighborhoodName &&
                        !selectedTarget.address.includes(selectedTarget.stop.neighborhoodName) && (
                          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-on-surface-variant">
                            <Navigation className="w-3 h-3 shrink-0 text-outline" />
                            <span>
                              {formatAreaWithNeighborhood(
                                selectedTarget.stop.district,
                                selectedTarget.stop.neighborhoodName
                              )}
                            </span>
                          </div>
                        )}

                      <div className="flex items-center justify-between gap-2 pt-1 border-t border-outline-variant/25">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <Phone className="w-3.5 h-3.5 text-primary shrink-0" />
                          {selectedTarget.phone ? (
                            <span
                              className="font-telemetry text-xs font-bold text-on-surface truncate"
                              dir="ltr"
                            >
                              {selectedTarget.phone}
                            </span>
                          ) : (
                            <span className="text-[11px] font-semibold text-on-surface-variant/70">
                              {lang === 'ar' ? 'غير مسجّل' : 'Not saved'}
                            </span>
                          )}
                        </div>
                        {selectedTarget.phone && (
                          <a
                            href={`tel:${selectedTarget.phone}`}
                            className="shrink-0 px-3 py-1.5 rounded-xl bg-primary/14 text-primary border border-primary/30 text-[11px] font-extrabold inline-flex items-center gap-1"
                          >
                            <Phone className="w-3 h-3" />
                            <span>{lang === 'ar' ? 'اتصال' : 'Call'}</span>
                          </a>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5 text-[11px] text-on-surface-variant pt-1 border-t border-outline-variant/25">
                        <Crosshair className="w-3.5 h-3.5 shrink-0" />
                        {selectedTarget.hasCoords &&
                        selectedTarget.lat !== null &&
                        selectedTarget.lng !== null ? (
                          <span className="font-telemetry tabular-nums" dir="ltr">
                            {selectedTarget.lat.toFixed(5)}, {selectedTarget.lng.toFixed(5)}
                          </span>
                        ) : (
                          <span className="text-amber-500 font-bold">
                            {lang === 'ar' ? 'بدون إحداثيات مسجّلة' : 'No saved GPS coordinates'}
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Out-of-pocket cash option */}
                    {onConfirmMerchantPickup && (
                      <div className="rounded-2xl bg-surface-container border border-outline-variant/30 px-3 py-2.5 space-y-2">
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
                          <Banknote className="w-4 h-4 text-primary shrink-0" />
                          <span className="text-xs font-bold text-on-surface">
                            {lang === 'ar'
                              ? 'دفعت للتاجر كاش من جيبي'
                              : 'Paid merchant cash out of pocket'}
                          </span>
                        </label>

                        {outOfPocketChecked[selectedTarget.stop.id] && (
                          <div className="flex items-center gap-2 bg-surface-container-high border border-primary/40 rounded-xl px-3 h-10">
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
                              placeholder={lang === 'ar' ? 'المبلغ المدفوع' : 'Amount paid'}
                              className="w-full bg-transparent text-xs font-telemetry font-bold text-primary focus:outline-none tabular-nums"
                              dir="ltr"
                            />
                            <span className="text-xs font-bold text-primary shrink-0">
                              {displayCurrency}
                            </span>
                          </div>
                        )}
                      </div>
                    )}

                    {/* Two Routing Buttons */}
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        disabled={!selectedTarget.hasCoords}
                        onClick={handleInAppRoute}
                        className="min-h-[42px] px-2.5 py-2 rounded-xl bg-amber-500/14 hover:bg-amber-500/22 text-amber-500 border border-amber-500/35 text-[11px] sm:text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-45"
                      >
                        <Route className="w-4 h-4 shrink-0" />
                        <span>{lang === 'ar' ? 'مسار داخل التطبيق' : 'In-App Route'}</span>
                      </button>

                      {selectedTarget.hasCoords ? (
                        <a
                          href={googleMapsUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="min-h-[42px] px-2.5 py-2 rounded-xl bg-secondary text-white text-[11px] sm:text-xs font-extrabold inline-flex items-center justify-center gap-1.5 shadow-sm"
                        >
                          <ExternalLink className="w-4 h-4 shrink-0" />
                          <span>{lang === 'ar' ? 'خرائط Google' : 'Google Maps'}</span>
                        </a>
                      ) : (
                        <div className="min-h-[42px] px-2.5 py-2 rounded-xl bg-surface-container text-on-surface-variant/60 text-[11px] font-bold inline-flex items-center justify-center">
                          {lang === 'ar' ? 'بدون GPS' : 'No GPS'}
                        </div>
                      )}
                    </div>

                    {onConfirmMerchantPickup && (
                      <button
                        type="button"
                        disabled={Boolean(confirmingPickupStopId)}
                        onClick={() => handlePickupConfirm(selectedTarget.stop)}
                        className="w-full min-h-[46px] px-4 rounded-2xl bg-primary hover:bg-primary-fixed text-on-primary text-sm font-extrabold inline-flex items-center justify-center gap-2 shadow-lg shadow-primary/25 cursor-pointer disabled:opacity-60"
                      >
                        {isConfirmingThisPickup ? (
                          <Loader2 className="w-4.5 h-4.5 animate-spin" />
                        ) : (
                          <PackageCheck className="w-4.5 h-4.5" />
                        )}
                        <span>
                          {lang === 'ar'
                            ? 'تأكيد الاستلام من التاجر'
                            : 'Confirm Merchant Pickup'}
                        </span>
                      </button>
                    )}
                  </>
                ) : (
                  /* Stage 2 Expanded: Full Customer Delivery Details */
                  <>
                    {/* Customer Contact & Address Card */}
                    <div className="rounded-2xl bg-surface-container border border-outline-variant/30 p-3 space-y-2 text-xs">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-[10px] font-bold text-on-surface-variant">
                            {lang === 'ar'
                              ? `بيانات العميل · #${selectedTarget.stop.trackingNumber}`
                              : `Customer · #${selectedTarget.stop.trackingNumber}`}
                          </p>
                          <p className="text-sm font-extrabold text-on-surface break-words">
                            {selectedTarget.label}
                          </p>
                        </div>
                        {selectedTarget.stop.merchantName && (
                          <span className="shrink-0 text-[10px] font-bold text-on-surface-variant bg-surface-container-high px-2 py-0.5 rounded-lg truncate max-w-[120px]">
                            {selectedTarget.stop.merchantName}
                          </span>
                        )}
                      </div>

                      {selectedTarget.address && (
                        <div className="flex items-start gap-2 text-on-surface-variant">
                          <MapPin className="w-3.5 h-3.5 shrink-0 mt-0.5 text-primary" />
                          <span className="leading-snug">
                            {selectedTarget.address}
                            {(() => {
                              const d = selectedTarget.stop.district?.trim() || '';
                              const nb = selectedTarget.stop.neighborhoodName?.trim() || '';
                              const hasD = Boolean(d && selectedTarget.address.includes(d));
                              const hasNb = Boolean(nb && selectedTarget.address.includes(nb));
                              if (nb && !hasNb) {
                                return hasD
                                  ? ` — ${nb}`
                                  : ` — ${formatAreaWithNeighborhood(d, nb)}`;
                              }
                              if (d && !hasD) {
                                return ` — ${d}`;
                              }
                              return '';
                            })()}
                          </span>
                        </div>
                      )}

                      <div className="space-y-1.5 pt-1.5 border-t border-outline-variant/25">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <Phone className="w-3.5 h-3.5 text-primary shrink-0" />
                            <span
                              className="font-telemetry text-xs font-bold text-on-surface truncate"
                              dir="ltr"
                            >
                              {selectedTarget.phone || (lang === 'ar' ? 'غير مسجّل' : 'Not saved')}
                            </span>
                          </div>
                          {selectedTarget.phone && (
                            <span className="text-[10px] font-bold text-on-surface-variant shrink-0">
                              {lang === 'ar' ? 'الأساسي' : 'Primary'}
                            </span>
                          )}
                        </div>

                        {customerAltPhone && (
                          <div className="flex items-center justify-between gap-2">
                            <a
                              href={`tel:${customerAltPhone}`}
                              className="flex items-center gap-1.5 min-w-0 text-secondary hover:underline"
                            >
                              <Phone className="w-3.5 h-3.5 shrink-0" />
                              <span className="font-telemetry text-xs font-bold truncate" dir="ltr">
                                {customerAltPhone}
                              </span>
                            </a>
                            <a
                              href={`tel:${customerAltPhone}`}
                              className="shrink-0 px-2 py-0.5 rounded-lg bg-secondary/12 text-secondary text-[10px] font-bold"
                            >
                              {lang === 'ar' ? 'اتصال بديل' : 'Alt Call'}
                            </a>
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Items Summary, Count & Notes */}
                    {(hasItemsSummary || hasCustomerNotes || selectedTarget.stop.itemsCount > 0) && (
                      <div className="rounded-2xl bg-surface-container border border-outline-variant/30 p-3 space-y-1.5 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 font-extrabold text-on-surface">
                            <Package className="w-3.5 h-3.5 text-primary shrink-0" />
                            <span>{lang === 'ar' ? 'محتوى الشحنة' : 'Package Details'}</span>
                          </span>
                          <span className="font-telemetry text-[10.5px] font-extrabold px-2 py-0.5 rounded-lg bg-surface-container-high text-on-surface tabular-nums">
                            {selectedTarget.stop.itemsCount}{' '}
                            {lang === 'ar' ? 'قطعة' : 'pc(s)'}
                          </span>
                        </div>
                        {hasItemsSummary && (
                          <p className="text-on-surface-variant leading-snug">
                            {selectedTarget.stop.itemsSummary}
                          </p>
                        )}
                        {hasCustomerNotes && (
                          <p className="text-[11px] font-semibold text-secondary bg-secondary/10 border border-secondary/25 rounded-xl px-2.5 py-1.5 leading-snug">
                            {selectedTarget.stop.notes}
                          </p>
                        )}
                      </div>
                    )}

                    {/* Money Breakdown Card */}
                    <div className="rounded-2xl bg-surface-container border border-outline-variant/30 p-3 space-y-1.5 text-xs">
                      <div className="flex items-center gap-1.5 font-extrabold text-on-surface mb-1">
                        <Receipt className="w-3.5 h-3.5 text-secondary shrink-0" />
                        <span>{lang === 'ar' ? 'تفصيل الفلوس' : 'Payment Breakdown'}</span>
                      </div>

                      {selectedTarget.stop.isPrepaid ? (
                        <div className="flex items-center justify-between font-bold text-primary">
                          <span>{lang === 'ar' ? 'حالة الدفع' : 'Payment Status'}</span>
                          <span className="font-telemetry tabular-nums">
                            {lang === 'ar'
                              ? `مدفوع مسبقاً (0 ${displayCurrency})`
                              : `Prepaid (0 ${displayCurrency})`}
                          </span>
                        </div>
                      ) : (
                        <>
                          {stopOrderValueDisplay !== null && (
                            <div className="flex items-center justify-between text-on-surface-variant font-semibold">
                              <span>{lang === 'ar' ? 'قيمة الأوردر' : 'Order Value'}</span>
                              <span className="font-telemetry tabular-nums">
                                {formatMoney(stopOrderValueDisplay)} {displayCurrency}
                              </span>
                            </div>
                          )}
                          {stopShippingFee > 0 && (
                            <div className="flex items-center justify-between text-on-surface-variant font-semibold">
                              <span>{lang === 'ar' ? 'التوصيل' : 'Delivery Fee'}</span>
                              <span className="font-telemetry tabular-nums">
                                {formatMoney(stopShippingFee)} {displayCurrency}
                              </span>
                            </div>
                          )}
                          <div className="flex items-center justify-between pt-1.5 border-t border-outline-variant/25 text-sm font-extrabold text-secondary">
                            <span>
                              {lang === 'ar' ? 'الإجمالي المطلوب' : 'Total to Collect'}
                            </span>
                            <span className="font-telemetry tabular-nums">
                              {formatMoney(stopTotalDueDisplay)} {displayCurrency}
                            </span>
                          </div>
                        </>
                      )}
                    </div>

                    {/* Call & WhatsApp Row */}
                    <div className="grid grid-cols-2 gap-2">
                      {selectedTarget.phone ? (
                        <a
                          href={`tel:${selectedTarget.phone}`}
                          className="min-h-[42px] px-2.5 py-2 rounded-xl bg-primary/14 hover:bg-primary/22 text-primary border border-primary/30 text-xs font-extrabold inline-flex items-center justify-center gap-1.5"
                        >
                          <Phone className="w-4 h-4 shrink-0" />
                          <span>{lang === 'ar' ? 'اتصال بالعميل' : 'Call Customer'}</span>
                        </a>
                      ) : (
                        <div className="min-h-[42px] px-2.5 py-2 rounded-xl bg-surface-container text-on-surface-variant/60 text-xs font-bold inline-flex items-center justify-center">
                          {lang === 'ar' ? 'بدون رقم' : 'No Phone'}
                        </div>
                      )}

                      {whatsAppUrl ? (
                        <a
                          href={whatsAppUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="min-h-[42px] px-2.5 py-2 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-500 border border-emerald-500/35 text-xs font-extrabold inline-flex items-center justify-center gap-1.5"
                        >
                          <MessageCircle className="w-4 h-4 shrink-0" />
                          <span>{lang === 'ar' ? 'واتساب' : 'WhatsApp'}</span>
                        </a>
                      ) : (
                        <div className="min-h-[42px] px-2.5 py-2 rounded-xl bg-surface-container text-on-surface-variant/60 text-xs font-bold inline-flex items-center justify-center">
                          {lang === 'ar' ? 'بدون واتساب' : 'No WhatsApp'}
                        </div>
                      )}
                    </div>

                    {/* Two Routing Buttons */}
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        disabled={!selectedTarget.hasCoords}
                        onClick={handleInAppRoute}
                        className="min-h-[42px] px-2.5 py-2 rounded-xl bg-sky-500/14 hover:bg-sky-500/22 text-sky-400 border border-sky-500/35 text-[11px] sm:text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-45"
                      >
                        <Route className="w-4 h-4 shrink-0" />
                        <span>{lang === 'ar' ? 'مسار داخل التطبيق' : 'In-App Route'}</span>
                      </button>

                      {selectedTarget.hasCoords ? (
                        <a
                          href={googleMapsUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="min-h-[42px] px-2.5 py-2 rounded-xl bg-secondary text-white text-[11px] sm:text-xs font-extrabold inline-flex items-center justify-center gap-1.5 shadow-sm"
                        >
                          <ExternalLink className="w-4 h-4 shrink-0" />
                          <span>{lang === 'ar' ? 'خرائط Google' : 'Google Maps'}</span>
                        </a>
                      ) : (
                        <div className="min-h-[42px] px-2.5 py-2 rounded-xl bg-surface-container text-on-surface-variant/60 text-[11px] font-bold inline-flex items-center justify-center">
                          {lang === 'ar' ? 'بدون GPS' : 'No GPS'}
                        </div>
                      )}
                    </div>

                    {/* Delivery Outcome Buttons */}
                    {onQuickFullDelivery && onOpenOutcomeSheet && (
                      <div className="space-y-1.5 pt-1 border-t border-outline-variant/25">
                        <button
                          type="button"
                          disabled={Boolean(deliveringStopId)}
                          onClick={() => onQuickFullDelivery(selectedTarget.stop)}
                          className="w-full min-h-[44px] px-4 rounded-2xl bg-primary hover:bg-primary-fixed text-on-primary text-sm font-extrabold inline-flex items-center justify-center gap-2 shadow-lg shadow-primary/25 cursor-pointer disabled:opacity-60"
                        >
                          {isDeliveringThisStop ? (
                            <Loader2 className="w-4.5 h-4.5 animate-spin" />
                          ) : (
                            <CheckCircle2 className="w-4.5 h-4.5" />
                          )}
                          <span>{lang === 'ar' ? 'تسليم كامل' : 'Full Delivery'}</span>
                        </button>

                        <div className="grid grid-cols-2 gap-2">
                          <button
                            type="button"
                            disabled={Boolean(deliveringStopId)}
                            onClick={() =>
                              onOpenOutcomeSheet(selectedTarget.stop.shipmentTask, 'partial_return')
                            }
                            className="min-h-[42px] px-2 py-1.5 rounded-xl bg-secondary/14 hover:bg-secondary/22 text-secondary border border-secondary/35 text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                          >
                            <ArrowLeftRight className="w-3.5 h-3.5 shrink-0" />
                            <span>{lang === 'ar' ? 'جزئي' : 'Partial'}</span>
                          </button>

                          <button
                            type="button"
                            disabled={Boolean(deliveringStopId)}
                            onClick={() =>
                              onOpenOutcomeSheet(selectedTarget.stop.shipmentTask, 'full_return')
                            }
                            className="min-h-[42px] px-2 py-1.5 rounded-xl bg-tertiary/12 hover:bg-tertiary/20 text-tertiary border border-tertiary/35 text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                          >
                            <XCircle className="w-3.5 h-3.5 shrink-0" />
                            <span>{lang === 'ar' ? 'رفض' : 'Refused'}</span>
                          </button>
                        </div>
                      </div>
                    )}
                  </>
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
