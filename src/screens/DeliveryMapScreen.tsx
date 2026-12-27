import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as maplibregl from 'maplibre-gl';
import type { GeoJSONSource, Map as MapLibreMap, Marker, StyleSpecification } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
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

const RTL_PLUGIN_URL =
  'https://cdn.jsdelivr.net/npm/@mapbox/mapbox-gl-rtl-text@0.2.3/mapbox-gl-rtl-text.min.js';
const OPENFREEMAP_BRIGHT_STYLE = 'https://tiles.openfreemap.org/styles/bright';

const OSM_FALLBACK_STYLE: StyleSpecification = {
  version: 8,
  sources: {
    osm: {
      type: 'raster',
      tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
      tileSize: 256,
      maxzoom: 19,
      attribution: '© OpenStreetMap',
    },
  },
  layers: [{ id: 'osm-tiles', type: 'raster', source: 'osm', minzoom: 0, maxzoom: 19 }],
};

const ESRI_SATELLITE_STYLE: StyleSpecification = {
  version: 8,
  sources: {
    esri: {
      type: 'raster',
      tiles: [
        'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
      ],
      tileSize: 256,
      maxzoom: 17,
      attribution: '© Esri',
    },
  },
  layers: [{ id: 'esri-tiles', type: 'raster', source: 'esri', minzoom: 0, maxzoom: 17 }],
};

const ROUTE_SOURCE_ID = 'active-osrm-route-source';
const ROUTE_LAYER_ID = 'active-osrm-route-layer';

interface OsrmRouteResult {
  geometry: GeoJSON.LineString;
  distanceKm: number;
  durationMin: number;
}

const osrmRouteCache = new Map<string, OsrmRouteResult>();

function makeRouteCacheKey(from: GeoPoint, toLat: number, toLng: number): string {
  return `${from.lat.toFixed(3)},${from.lng.toFixed(3)}->${toLat.toFixed(4)},${toLng.toFixed(4)}`;
}

function ensureRtlPluginInitialized() {
  try {
    if (maplibregl.getRTLTextPluginStatus() === 'unavailable') {
      void maplibregl.setRTLTextPlugin(RTL_PLUGIN_URL, true).catch(() => {
        // Silently ignore if CDN is blocked offline
      });
    }
  } catch {
    // Ignore duplicate registration errors
  }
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
  const mapRef = useRef<MapLibreMap | null>(null);
  const courierMarkerRef = useRef<Marker | null>(null);
  const stopMarkersRef = useRef<globalThis.Map<string, Marker>>(new globalThis.Map());
  const usedOsmFallbackRef = useRef<boolean>(false);
  const currentStyleModeRef = useRef<'street' | 'satellite'>('street');
  const routeAbortRef = useRef<AbortController | null>(null);
  const courierLocRef = useRef<GeoPoint>(courierLocation);
  courierLocRef.current = courierLocation;

  const [mapReady, setMapReady] = useState(false);
  const [styleEpoch, setStyleEpoch] = useState(0);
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

  // Strict Two-Stage State Machine (Talabat / DoorDash):
  // Stage 1: If ANY active stop is not yet picked up => target ONLY the merchant pickup point; HIDE all customer pins.
  // Stage 2: Once picked up => remove merchant pin & route; target ONLY customer delivery stop(s).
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

  // Pins actually plotted on the map (ONLY targets with valid coordinates — NEVER random pins)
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

  const drawRouteGeoJson = useCallback(
    (geometry: GeoJSON.LineString | null, kind: 'merchant' | 'customer' = 'customer') => {
      const map = mapRef.current;
      if (!map || !map.isStyleLoaded()) return;

      const emptyData: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] };
      const nextData: GeoJSON.FeatureCollection = geometry
        ? {
            type: 'FeatureCollection',
            features: [{ type: 'Feature', properties: {}, geometry }],
          }
        : emptyData;

      const color = kind === 'merchant' ? '#F59E0B' : '#10B981';
      const existing = map.getSource(ROUTE_SOURCE_ID) as GeoJSONSource | undefined;
      if (existing) {
        existing.setData(nextData);
        try {
          if (map.getLayer(ROUTE_LAYER_ID)) {
            map.setPaintProperty(ROUTE_LAYER_ID, 'line-color', color);
          }
        } catch {
          // ignore
        }
        return;
      }

      map.addSource(ROUTE_SOURCE_ID, {
        type: 'geojson',
        data: nextData,
      });

      map.addLayer({
        id: ROUTE_LAYER_ID,
        type: 'line',
        source: ROUTE_SOURCE_ID,
        layout: {
          'line-join': 'round',
          'line-cap': 'round',
        },
        paint: {
          'line-color': color,
          'line-width': 5,
          'line-opacity': 0.92,
        },
      });
    },
    []
  );

  // Initialize MapLibre map ONCE (max 2D performance, fadeDuration: 0, maxPitch: 0, RTL plugin first)
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    ensureRtlPluginInitialized();

    const map = new maplibregl.Map({
      container: containerRef.current,
      style: OPENFREEMAP_BRIGHT_STYLE,
      center: [courierLocRef.current.lng, courierLocRef.current.lat],
      zoom: 13.5,
      maxPitch: 0,
      pitchWithRotate: false,
      fadeDuration: 0,
      attributionControl: false,
    });

    mapRef.current = map;

    const applyOsmFallback = () => {
      if (usedOsmFallbackRef.current || currentStyleModeRef.current === 'satellite') return;
      usedOsmFallbackRef.current = true;
      try {
        map.setStyle(OSM_FALLBACK_STYLE);
      } catch {
        // ignore
      }
    };

    const styleTimeout = window.setTimeout(() => {
      if (!map.isStyleLoaded() && currentStyleModeRef.current === 'street') {
        applyOsmFallback();
      }
    }, 6500);

    map.on('load', () => {
      window.clearTimeout(styleTimeout);
      setMapReady(true);
      setStyleEpoch((n) => n + 1);
    });

    map.on('style.load', () => {
      setMapReady(true);
      setStyleEpoch((n) => n + 1);
    });

    map.on('error', (e: { error?: { message?: string } }) => {
      const msg = String(e?.error?.message || '').toLowerCase();
      if (
        currentStyleModeRef.current === 'street' &&
        !usedOsmFallbackRef.current &&
        (msg.includes('openfreemap') || msg.includes('failed to fetch') || msg.includes('style'))
      ) {
        applyOsmFallback();
      }
    });

    // Persistent courier marker (updated in-place with setLngLat)
    const courierEl = document.createElement('div');
    courierEl.className = 'relative flex items-center justify-center w-6 h-6';
    courierEl.innerHTML =
      '<span class="absolute w-7 h-7 rounded-full bg-sky-500/30 animate-ping"></span>' +
      '<span class="relative w-4 h-4 rounded-full bg-sky-500 border-2 border-white shadow-lg"></span>';
    courierMarkerRef.current = new maplibregl.Marker({ element: courierEl, anchor: 'center' })
      .setLngLat([courierLocRef.current.lng, courierLocRef.current.lat])
      .addTo(map);

    return () => {
      window.clearTimeout(styleTimeout);
      routeAbortRef.current?.abort();
      stopMarkersRef.current.forEach((m) => m.remove());
      stopMarkersRef.current.clear();
      courierMarkerRef.current?.remove();
      courierMarkerRef.current = null;
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // Update courier marker position in-place WITHOUT recreating map or markers
  useEffect(() => {
    if (!courierMarkerRef.current) return;
    courierMarkerRef.current.setLngLat([courierLocation.lng, courierLocation.lat]);
  }, [courierLocation.lat, courierLocation.lng]);

  // Toggle Satellite / Street style safely
  const handleToggleSatellite = () => {
    const map = mapRef.current;
    if (!map) return;
    const next = !satelliteMode;
    setSatelliteMode(next);
    currentStyleModeRef.current = next ? 'satellite' : 'street';
    if (next) {
      map.setStyle(ESRI_SATELLITE_STYLE);
    } else {
      usedOsmFallbackRef.current = false;
      map.setStyle(OPENFREEMAP_BRIGHT_STYLE);
    }
  };

  // Sync stop markers strictly matching the active stage (Stage 1 = merchant ONLY, Stage 2 = customer ONLY)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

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
      const existing = stopMarkersRef.current.get(pin.key);
      const pinClasses = `flex items-center justify-center w-10 h-10 rounded-full border-2 border-white shadow-lg font-extrabold text-xs text-white transition-transform ${
        pin.kind === 'merchant' ? 'bg-amber-500' : 'bg-emerald-500'
      } ${
        isSelected
          ? pin.kind === 'merchant'
            ? 'scale-120 ring-4 ring-amber-400/45'
            : 'scale-120 ring-4 ring-emerald-400/45'
          : ''
      }`;

      if (existing) {
        existing.setLngLat([pin.lng, pin.lat]);
        const badge = existing.getElement().querySelector('[data-pin-circle]') as HTMLElement | null;
        if (badge) {
          badge.className = pinClasses;
          badge.textContent = pin.kind === 'merchant' ? 'م' : String(pin.stop.stopOrder);
        }
        return;
      }

      const wrapper = document.createElement('button');
      wrapper.type = 'button';
      wrapper.className = 'cursor-pointer border-0 bg-transparent p-0';
      const circle = document.createElement('div');
      circle.setAttribute('data-pin-circle', '1');
      circle.className = pinClasses;
      circle.textContent = pin.kind === 'merchant' ? 'م' : String(pin.stop.stopOrder);
      wrapper.appendChild(circle);
      wrapper.addEventListener('click', () => {
        setSelectedKey(pin.key);
      });

      const marker = new maplibregl.Marker({ element: wrapper, anchor: 'center' })
        .setLngLat([pin.lng, pin.lat])
        .addTo(map);
      stopMarkersRef.current.set(pin.key, marker);
    });
  }, [mapPins, selectedTarget?.key]);

  // Fetch & draw OSRM route strictly for the active stage target
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;

    // Immediately clear previous route line when target is absent or lacks coords
    if (!selectedTarget || !selectedTarget.hasCoords || selectedTarget.lat === null || selectedTarget.lng === null) {
      routeAbortRef.current?.abort();
      drawRouteGeoJson(null);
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
        const bounds = new maplibregl.LngLatBounds()
          .extend([from.lng, from.lat])
          .extend([toLng, toLat]);
        map.fitBounds(bounds, {
          padding: { top: 88, bottom: 280, left: 50, right: 50 },
          maxZoom: 15.5,
          duration: 380,
        });
      } catch {
        // ignore
      }
    };

    if (cached) {
      drawRouteGeoJson(cached.geometry, targetKind);
      setActiveRouteInfo({
        distanceKm: cached.distanceKm,
        durationMin: cached.durationMin,
      });
      fitToTarget();
      return;
    }

    // Clear stale previous stage route while fetching the new stage route
    drawRouteGeoJson(null, targetKind);
    routeAbortRef.current?.abort();
    const controller = new AbortController();
    routeAbortRef.current = controller;
    setRouteLoading(true);

    const osrmUrl = `https://router.project-osrm.org/route/v1/driving/${from.lng},${from.lat};${toLng},${toLat}?overview=full&geometries=geojson`;

    fetch(osrmUrl, { signal: controller.signal })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        const first = data?.routes?.[0];
        if (!first?.geometry) throw new Error('no route');
        const result: OsrmRouteResult = {
          geometry: first.geometry as GeoJSON.LineString,
          distanceKm: (Number(first.distance) || 0) / 1000,
          durationMin: Math.max(1, Math.round((Number(first.duration) || 0) / 60)),
        };
        osrmRouteCache.set(cacheKey, result);
        drawRouteGeoJson(result.geometry, targetKind);
        setActiveRouteInfo({
          distanceKm: result.distanceKm,
          durationMin: result.durationMin,
        });
      })
      .catch((err) => {
        if ((err as { name?: string })?.name === 'AbortError') return;
        const straightKm = calculateHaversineKm(from.lat, from.lng, toLat, toLng);
        drawRouteGeoJson(
          {
            type: 'LineString',
            coordinates: [
              [from.lng, from.lat],
              [toLng, toLat],
            ],
          },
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
    styleEpoch,
    selectedTarget?.key,
    selectedTarget?.kind,
    selectedTarget?.hasCoords,
    selectedTarget?.lat,
    selectedTarget?.lng,
    drawRouteGeoJson,
  ]);

  const handleRecenter = () => {
    const map = mapRef.current;
    if (!map) return;
    map.easeTo({
      center: [courierLocRef.current.lng, courierLocRef.current.lat],
      zoom: 14.5,
      duration: 280,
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
      {/* MapLibre Canvas */}
      <div ref={containerRef} className="w-full h-full" />

      {/* Top Floating Controls + Stage Status Pill */}
      <div className="absolute top-3 inset-x-3 z-20 flex flex-wrap items-center justify-between gap-2 pointer-events-none">
        <div
          className={`pointer-events-auto inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 sm:py-2 rounded-2xl backdrop-blur-md border shadow-lg text-[11px] sm:text-xs font-extrabold leading-tight ${
            stage === 'pickup'
              ? 'bg-amber-500/90 text-white border-amber-300/60'
              : stage === 'delivery'
                ? 'bg-emerald-600/90 text-white border-emerald-300/60'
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
        <div className="absolute bottom-3 inset-x-3 z-20 max-w-xl mx-auto">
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
                  <h3 className="text-sm font-extrabold text-on-surface truncate">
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
