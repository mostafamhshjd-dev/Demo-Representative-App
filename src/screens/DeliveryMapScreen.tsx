import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as maplibregl from 'maplibre-gl';
import type { GeoJSONSource, Map as MapLibreMap, Marker, StyleSpecification } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import {
  Crosshair,
  ExternalLink,
  Layers,
  Loader2,
  MapPin,
  MessageCircle,
  Navigation,
  Phone,
  RefreshCw,
  Store,
  User,
} from 'lucide-react';
import { ActiveRouteStop, ActiveRouteSummary, GeoPoint, Language } from '../types/courier';
import {
  buildGoogleMapsUrl,
  calculateHaversineKm,
  estimateMinutes,
  formatDistance,
  formatWhatsAppUrl,
} from '../utils/geo';
import { formatMoney } from '../utils/formatMoney';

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
  // Round to ~100m precision to prevent spamming OSRM on tiny GPS jitter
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
  courierLocation: GeoPoint;
  currencySymbol: string;
  lang: Language;
  focusedStopId?: string | null;
  pickedUpStopIds?: Set<string>;
  onClearFocusedStop?: () => void;
  onRefresh?: () => void;
}

interface MapPinTarget {
  key: string;
  stop: ActiveRouteStop;
  kind: 'merchant' | 'customer';
  lat: number;
  lng: number;
  label: string;
  address: string;
  phone: string;
}

export const DeliveryMapScreen: React.FC<DeliveryMapScreenProps> = ({
  route,
  courierLocation,
  currencySymbol,
  lang,
  focusedStopId = null,
  pickedUpStopIds,
  onClearFocusedStop,
  onRefresh,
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
  const [satelliteMode, setSatelliteMode] = useState(false);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [routeLoading, setRouteLoading] = useState(false);
  const [activeRouteInfo, setActiveRouteInfo] = useState<{
    distanceKm: number;
    durationMin: number;
  } | null>(null);

  // Build active map pins strictly respecting privacy:
  // before merchant pickup => merchant pin only; after pickup => customer pin.
  const pinTargets = useMemo<MapPinTarget[]>(() => {
    const list: MapPinTarget[] = [];
    route.stops.forEach((stop) => {
      if (stop.isCompleted) return;
      const isPickedUp =
        stop.isPickedUpFromMerchant ||
        Boolean(pickedUpStopIds?.has(stop.id)) ||
        Boolean(pickedUpStopIds?.has(stop.shipmentId));

      if (!isPickedUp) {
        if (
          typeof stop.merchantLat === 'number' &&
          typeof stop.merchantLng === 'number' &&
          Number.isFinite(stop.merchantLat) &&
          Number.isFinite(stop.merchantLng)
        ) {
          list.push({
            key: `route-merchant-${stop.id}`,
            stop,
            kind: 'merchant',
            lat: stop.merchantLat,
            lng: stop.merchantLng,
            label: stop.merchantName || (lang === 'ar' ? 'التاجر' : 'Merchant'),
            address: stop.merchantAddress || stop.district || '',
            phone: stop.merchantPhone || '',
          });
        }
      } else if (
        typeof stop.lat === 'number' &&
        typeof stop.lng === 'number' &&
        Number.isFinite(stop.lat) &&
        Number.isFinite(stop.lng)
      ) {
        list.push({
          key: stop.shipmentTask.id,
          stop,
          kind: 'customer',
          lat: stop.lat,
          lng: stop.lng,
          label: stop.customerName,
          address: stop.address || stop.district || '',
          phone: stop.customerPhone || '',
        });
      }
    });
    return list;
  }, [route.stops, pickedUpStopIds, lang]);

  // Select focused stop or first pending pin automatically
  useEffect(() => {
    if (focusedStopId) {
      const matched = pinTargets.find(
        (p) => p.key === focusedStopId || p.stop.id === focusedStopId || p.stop.shipmentId === focusedStopId
      );
      if (matched) {
        setSelectedKey(matched.key);
        onClearFocusedStop?.();
        return;
      }
    }
    if (!selectedKey || !pinTargets.some((p) => p.key === selectedKey)) {
      setSelectedKey(pinTargets[0]?.key || null);
    }
  }, [focusedStopId, pinTargets, selectedKey, onClearFocusedStop]);

  const selectedTarget = useMemo(
    () => pinTargets.find((p) => p.key === selectedKey) || null,
    [pinTargets, selectedKey]
  );

  const drawRouteGeoJson = useCallback((geometry: GeoJSON.LineString | null) => {
    const map = mapRef.current;
    if (!map || !map.isStyleLoaded()) return;

    const emptyData: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] };
    const nextData: GeoJSON.FeatureCollection = geometry
      ? {
          type: 'FeatureCollection',
          features: [{ type: 'Feature', properties: {}, geometry }],
        }
      : emptyData;

    const existing = map.getSource(ROUTE_SOURCE_ID) as GeoJSONSource | undefined;
    if (existing) {
      existing.setData(nextData);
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
        'line-color': '#10B981',
        'line-width': 5,
        'line-opacity': 0.9,
      },
    });
  }, []);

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
    });

    map.on('style.load', () => {
      setMapReady(true);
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

  // Sync stop markers incrementally (never destroy unchanged markers)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const currentKeys = new Set(pinTargets.map((p) => p.key));
    stopMarkersRef.current.forEach((marker, key) => {
      if (!currentKeys.has(key)) {
        marker.remove();
        stopMarkersRef.current.delete(key);
      }
    });

    pinTargets.forEach((pin) => {
      const isSelected = pin.key === selectedKey;
      const existing = stopMarkersRef.current.get(pin.key);
      if (existing) {
        existing.setLngLat([pin.lng, pin.lat]);
        const el = existing.getElement();
        const badge = el.querySelector('[data-pin-circle]') as HTMLElement | null;
        if (badge) {
          badge.className = `flex items-center justify-center w-9 h-9 rounded-full border-2 border-white shadow-lg font-bold text-xs text-white transition-transform ${
            pin.kind === 'merchant' ? 'bg-amber-500' : 'bg-emerald-500'
          } ${isSelected ? 'scale-125 ring-4 ring-emerald-400/40' : ''}`;
        }
        return;
      }

      const wrapper = document.createElement('button');
      wrapper.type = 'button';
      wrapper.className = 'cursor-pointer border-0 bg-transparent p-0';
      const circle = document.createElement('div');
      circle.setAttribute('data-pin-circle', '1');
      circle.className = `flex items-center justify-center w-9 h-9 rounded-full border-2 border-white shadow-lg font-bold text-xs text-white transition-transform ${
        pin.kind === 'merchant' ? 'bg-amber-500' : 'bg-emerald-500'
      } ${isSelected ? 'scale-125 ring-4 ring-emerald-400/40' : ''}`;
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
  }, [pinTargets, selectedKey]);

  // Fetch OSRM route ONLY for the currently selected stop (with in-memory cache)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;

    if (!selectedTarget) {
      drawRouteGeoJson(null);
      setActiveRouteInfo(null);
      return;
    }

    const from = courierLocRef.current;
    const cacheKey = makeRouteCacheKey(from, selectedTarget.lat, selectedTarget.lng);
    const cached = osrmRouteCache.get(cacheKey);

    if (cached) {
      drawRouteGeoJson(cached.geometry);
      setActiveRouteInfo({
        distanceKm: cached.distanceKm,
        durationMin: cached.durationMin,
      });
      return;
    }

    routeAbortRef.current?.abort();
    const controller = new AbortController();
    routeAbortRef.current = controller;
    setRouteLoading(true);

    const osrmUrl = `https://router.project-osrm.org/route/v1/driving/${from.lng},${from.lat};${selectedTarget.lng},${selectedTarget.lat}?overview=full&geometries=geojson`;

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
        drawRouteGeoJson(result.geometry);
        setActiveRouteInfo({
          distanceKm: result.distanceKm,
          durationMin: result.durationMin,
        });
      })
      .catch((err) => {
        if ((err as { name?: string })?.name === 'AbortError') return;
        const straightKm = calculateHaversineKm(
          from.lat,
          from.lng,
          selectedTarget.lat,
          selectedTarget.lng
        );
        drawRouteGeoJson({
          type: 'LineString',
          coordinates: [
            [from.lng, from.lat],
            [selectedTarget.lng, selectedTarget.lat],
          ],
        });
        setActiveRouteInfo({
          distanceKm: straightKm,
          durationMin: estimateMinutes(straightKm),
        });
      })
      .finally(() => {
        if (!controller.signal.aborted) setRouteLoading(false);
      });

    // Fit bounds softly to courier + selected stop
    try {
      const bounds = new maplibregl.LngLatBounds()
        .extend([from.lng, from.lat])
        .extend([selectedTarget.lng, selectedTarget.lat]);
      map.fitBounds(bounds, { padding: { top: 80, bottom: 210, left: 50, right: 50 }, maxZoom: 15, duration: 350 });
    } catch {
      // ignore
    }
  }, [mapReady, selectedTarget, satelliteMode, drawRouteGeoJson]);

  const handleRecenter = () => {
    const map = mapRef.current;
    if (!map) return;
    map.easeTo({
      center: [courierLocRef.current.lng, courierLocRef.current.lat],
      zoom: 14.5,
      duration: 280,
    });
  };

  const displayCurrency = selectedTarget?.stop.currencySymbol || currencySymbol;

  return (
    <div className="relative w-full h-[calc(100dvh-60px-68px)] min-h-[420px] bg-surface overflow-hidden">
      {/* MapLibre Canvas */}
      <div ref={containerRef} className="w-full h-full" />

      {/* Top Floating Controls */}
      <div className="absolute top-3 inset-x-3 z-20 flex items-center justify-between gap-2 pointer-events-none">
        <div className="pointer-events-auto inline-flex items-center gap-1.5 px-3 py-2 rounded-2xl bg-surface-container-low/95 backdrop-blur-md border border-outline-variant/40 shadow-lg text-xs font-extrabold text-on-surface">
          <Navigation className="w-4 h-4 text-primary shrink-0" />
          <span>
            {pinTargets.length > 0
              ? lang === 'ar'
                ? `${pinTargets.length} محطة نشطة`
                : `${pinTargets.length} active stops`
              : lang === 'ar'
                ? 'لا توجد محطات نشطة'
                : 'No active stops'}
          </span>
          {routeLoading && <Loader2 className="w-3.5 h-3.5 animate-spin text-primary ms-1" />}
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
            <span>{satelliteMode ? (lang === 'ar' ? 'خريطة' : 'Street') : lang === 'ar' ? 'قمر صناعي' : 'Satellite'}</span>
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

      {/* Selected Stop Bottom Card */}
      {selectedTarget && (
        <div className="absolute bottom-3 inset-x-3 z-20 max-w-xl mx-auto">
          <div className="rounded-3xl bg-surface-container-low/96 backdrop-blur-xl border border-outline-variant/45 shadow-2xl p-4 space-y-3">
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
                        ? 'محطة استلام من التاجر'
                        : 'Merchant Pickup'
                      : lang === 'ar'
                        ? 'محطة تسليم للعميل'
                        : 'Customer Delivery'}
                  </p>
                  <h3 className="text-sm font-extrabold text-on-surface truncate">
                    {selectedTarget.label}
                  </h3>
                  {selectedTarget.address && (
                    <p className="text-[11px] text-on-surface-variant flex items-start gap-1 mt-0.5 line-clamp-1">
                      <MapPin className="w-3 h-3 shrink-0 mt-0.5" />
                      <span>{selectedTarget.address}</span>
                    </p>
                  )}
                </div>
              </div>

              <div className="text-end shrink-0">
                {activeRouteInfo && (
                  <p className="font-telemetry text-sm font-extrabold text-primary tabular-nums">
                    {formatDistance(activeRouteInfo.distanceKm, lang)}
                  </p>
                )}
                {activeRouteInfo && (
                  <p className="text-[10px] font-bold text-on-surface-variant tabular-nums">
                    {lang === 'ar' ? `~${activeRouteInfo.durationMin} د` : `~${activeRouteInfo.durationMin} min`}
                  </p>
                )}
                {selectedTarget.kind === 'customer' && !selectedTarget.stop.isPrepaid && (
                  <p className="font-telemetry text-[11px] font-extrabold text-secondary tabular-nums mt-0.5">
                    {formatMoney(selectedTarget.stop.codAmount)} {displayCurrency}
                  </p>
                )}
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2">
              {selectedTarget.phone ? (
                <a
                  href={`tel:${selectedTarget.phone}`}
                  className="min-h-[42px] px-2 rounded-xl bg-primary/14 hover:bg-primary/22 text-primary border border-primary/30 text-xs font-extrabold inline-flex items-center justify-center gap-1"
                >
                  <Phone className="w-4 h-4 shrink-0" />
                  <span>{lang === 'ar' ? 'اتصال' : 'Call'}</span>
                </a>
              ) : (
                <div className="min-h-[42px] px-2 rounded-xl bg-surface-container text-on-surface-variant/60 text-xs font-bold inline-flex items-center justify-center">
                  {lang === 'ar' ? 'بدون رقم' : 'No Phone'}
                </div>
              )}

              {selectedTarget.phone && selectedTarget.kind === 'customer' ? (
                <a
                  href={formatWhatsAppUrl(
                    selectedTarget.phone,
                    lang === 'ar'
                      ? `السلام عليكم، أنا مندوب التوصيل بخصوص طلبكم رقم #${selectedTarget.stop.trackingNumber}.`
                      : `Hello, I am your courier for order #${selectedTarget.stop.trackingNumber}.`
                  )}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="min-h-[42px] px-2 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-500 border border-emerald-500/35 text-xs font-extrabold inline-flex items-center justify-center gap-1"
                >
                  <MessageCircle className="w-4 h-4 shrink-0" />
                  <span>{lang === 'ar' ? 'واتساب' : 'WhatsApp'}</span>
                </a>
              ) : (
                <div className="min-h-[42px] px-2 rounded-xl bg-surface-container text-on-surface-variant/60 text-xs font-bold inline-flex items-center justify-center">
                  #{selectedTarget.stop.trackingNumber}
                </div>
              )}

              <a
                href={buildGoogleMapsUrl(
                  selectedTarget.lat,
                  selectedTarget.lng,
                  selectedTarget.address
                )}
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-[42px] px-2 rounded-xl bg-primary text-on-primary text-xs font-extrabold inline-flex items-center justify-center gap-1 shadow-md shadow-primary/25"
              >
                <ExternalLink className="w-4 h-4 shrink-0" />
                <span className="truncate">{lang === 'ar' ? 'ملاحة' : 'Navigate'}</span>
              </a>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default DeliveryMapScreen;
