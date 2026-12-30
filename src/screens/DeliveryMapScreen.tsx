import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import {
  AlertTriangle,
  ArrowLeftRight,
  ArrowUpDown,
  Banknote,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Crosshair,
  ExternalLink,
  Layers,
  List,
  Loader2,
  MapPin,
  MessageCircle,
  Navigation,
  Package,
  PackageCheck,
  Phone,
  Receipt,
  RefreshCw,
  RotateCcw,
  Route,
  Store,
  User,
  Volume2,
  VolumeX,
  X,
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
import { getCachedLastGps } from '../services/backgroundLocation';
import {
  formatOsrmStepPrompt,
  OsrmVoiceStep,
  speakVoicePrompt,
} from '../services/voiceAlerts';

const OSM_TILE_URL = 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';
const ESRI_SATELLITE_URL =
  'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';

interface OsrmRouteResult {
  coords: Array<[number, number]>; // Leaflet [lat, lng]
  distanceKm: number;
  durationMin: number;
  steps: OsrmVoiceStep[];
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

const STORE_SVG_ICON =
  '<svg xmlns="http://www.w3.org/2000/svg" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">' +
  '<path d="m2 7 4.41-4.41A2 2 0 0 1 7.83 2h8.34a2 2 0 0 1 1.42.59L22 7"/>' +
  '<path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8"/>' +
  '<path d="M15 22v-4a2 2 0 0 0-2-2h-2a2 2 0 0 0-2 2v4"/>' +
  '<path d="M2 7h20"/>' +
  '<path d="M22 7v3a2 2 0 0 1-2 2v0a2.7 2.7 0 0 1-1.59-.63.7.7 0 0 0-.82 0A2.7 2.7 0 0 1 16 12a2.7 2.7 0 0 1-1.59-.63.7.7 0 0 0-.82 0A2.7 2.7 0 0 1 12 12a2.7 2.7 0 0 1-1.59-.63.7.7 0 0 0-.82 0A2.7 2.7 0 0 1 8 12a2.7 2.7 0 0 1-1.59-.63.7.7 0 0 0-.82 0A2.7 2.7 0 0 1 4 12v0a2 2 0 0 1-2-2V7"/>' +
  '</svg>';

function createTargetIcon(
  kind: 'merchant' | 'customer',
  labelText: string,
  isSelected: boolean
): L.DivIcon {
  const innerHtml = kind === 'merchant' ? STORE_SVG_ICON : labelText;
  if (isSelected) {
    const bg = kind === 'merchant' ? 'bg-orange-500' : 'bg-emerald-500';
    const ring =
      kind === 'merchant'
        ? 'ring-4 ring-orange-300/80 shadow-lg'
        : 'ring-4 ring-emerald-300/80 shadow-lg';
    return L.divIcon({
      className: 'ws-delivery-target-pin',
      html: `<div class="flex items-center justify-center w-11 h-11 rounded-full border-[3px] border-white font-extrabold text-sm text-white ${bg} ${ring}">${innerHtml}</div>`,
      iconSize: [44, 44],
      iconAnchor: [22, 22],
    });
  }

  const mutedBg = kind === 'merchant' ? 'bg-orange-500/95' : 'bg-slate-700/95';
  return L.divIcon({
    className: 'ws-delivery-target-pin',
    html: `<div class="flex items-center justify-center w-[34px] h-[34px] rounded-full border-2 border-white shadow-md font-extrabold text-xs text-white ${mutedBg}">${innerHtml}</div>`,
    iconSize: [34, 34],
    iconAnchor: [17, 17],
  });
}

interface DeliveryMapScreenProps {
  route: ActiveRouteSummary;
  directTasks?: ShipmentTask[];
  courierLocation: GeoPoint;
  currencySymbol: string;
  lang: Language;
  soundEnabled?: boolean;
  focusedStopId?: string | null;
  pickedUpStopIds?: Set<string>;
  confirmingPickupStopId?: string | null;
  deliveringStopId?: string | null;
  onToggleSound?: () => void;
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
  soundEnabled = true,
  focusedStopId = null,
  pickedUpStopIds,
  confirmingPickupStopId = null,
  deliveringStopId = null,
  onToggleSound,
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
  const sequenceLineRef = useRef<L.Polyline | null>(null);
  const routeAbortRef = useRef<AbortController | null>(null);
  const announcedStepIdsRef = useRef<Set<string>>(new Set());
  const initialCenterRef = useRef<GeoPoint>(getCachedLastGps() || courierLocation);
  const courierLocRef = useRef<GeoPoint>(courierLocation);
  courierLocRef.current = courierLocation;
  const soundEnabledRef = useRef<boolean>(soundEnabled);
  soundEnabledRef.current = soundEnabled;

  const [mapReady, setMapReady] = useState(false);
  const [satelliteMode, setSatelliteMode] = useState(false);
  const [manualSelectedKey, setManualSelectedKey] = useState<string | null>(null);
  const [sortedOrderKeys, setSortedOrderKeys] = useState<string[] | null>(null);
  const [isSortedByNearest, setIsSortedByNearest] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [routeLoading, setRouteLoading] = useState(false);
  const [isSheetExpanded, setIsSheetExpanded] = useState(false);
  const [routeTrigger, setRouteTrigger] = useState(0);
  const [inAppRoutingActive, setInAppRoutingActive] = useState(false);
  const [routeSteps, setRouteSteps] = useState<OsrmVoiceStep[]>([]);
  const [nextVoiceHint, setNextVoiceHint] = useState<string>('');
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

  // Show ALL active orders as numbered customer pins (1, 2, 3...) AND show distinct orange merchant pins
  // for every store that still needs pickup along the route. Auto-selection preserves Stage 1 -> Stage 2 flow.
  const { stage, stageTargets, merchantTargets, customerTargets } = useMemo<{
    stage: 'pickup' | 'delivery' | 'idle';
    stageTargets: MapPinTarget[];
    merchantTargets: MapPinTarget[];
    customerTargets: MapPinTarget[];
  }>(() => {
    if (activeStops.length === 0) {
      return { stage: 'idle', stageTargets: [], merchantTargets: [], customerTargets: [] };
    }

    const pendingPickups = activeStops.filter((s) => !isStopPickedUp(s));
    const seenMerchantKeys = new Set<string>();
    const merchants: MapPinTarget[] = [];
    pendingPickups.forEach((stop) => {
      const hasCoords = isValidCoordPair(stop.merchantLat, stop.merchantLng);
      const dedupeKey = `${(stop.merchantName || '').trim().toLowerCase()}|${
        hasCoords ? `${stop.merchantLat!.toFixed(4)},${stop.merchantLng!.toFixed(4)}` : stop.id
      }`;
      if (seenMerchantKeys.has(dedupeKey)) return;
      seenMerchantKeys.add(dedupeKey);
      merchants.push({
        key: `route-merchant-${stop.id}`,
        stop,
        kind: 'merchant',
        lat: hasCoords ? stop.merchantLat! : null,
        lng: hasCoords ? stop.merchantLng! : null,
        hasCoords,
        label: stop.merchantName || (lang === 'ar' ? 'التاجر' : 'Merchant'),
        address: stop.merchantAddress || stop.district || '',
        phone: stop.merchantPhone || '',
      });
    });

    const customers: MapPinTarget[] = activeStops.map((stop) => {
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
    });

    return {
      stage: merchants.length > 0 ? 'pickup' : 'delivery',
      stageTargets: [...merchants, ...customers],
      merchantTargets: merchants,
      customerTargets: customers,
    };
  }, [activeStops, isStopPickedUp, lang]);

  // Apply optional local "sort by nearest" order to customer pins while preserving merchant pins up front
  const orderedStageTargets = useMemo(() => {
    if (!sortedOrderKeys || sortedOrderKeys.length === 0) return stageTargets;
    const rank = new Map<string, number>();
    sortedOrderKeys.forEach((k, idx) => rank.set(k, idx));
    return [...stageTargets].sort((a, b) => {
      const ra = rank.has(a.key) ? rank.get(a.key)! : Number.MAX_SAFE_INTEGER;
      const rb = rank.has(b.key) ? rank.get(b.key)! : Number.MAX_SAFE_INTEGER;
      return ra - rb;
    });
  }, [stageTargets, sortedOrderKeys]);

  // Pins actually plotted on the map (ONLY valid coordinates — NEVER random pins)
  const mapPins = useMemo(
    () => orderedStageTargets.filter((t) => t.hasCoords && t.lat !== null && t.lng !== null),
    [orderedStageTargets]
  );

  // Sync external focus request (e.g., from DeliveryOrdersScreen) and clear manual selection when stop is completed
  useEffect(() => {
    if (focusedStopId) {
      const matched = orderedStageTargets.find(
        (p) =>
          p.key === focusedStopId ||
          p.stop.id === focusedStopId ||
          p.stop.shipmentId === focusedStopId
      );
      if (matched) {
        const isFirst = orderedStageTargets[0]?.key === matched.key;
        setManualSelectedKey(isFirst ? null : matched.key);
        onClearFocusedStop?.();
        return;
      }
      onClearFocusedStop?.();
    }
    if (manualSelectedKey && !orderedStageTargets.some((p) => p.key === manualSelectedKey)) {
      setManualSelectedKey(null);
    }
  }, [focusedStopId, orderedStageTargets, manualSelectedKey, onClearFocusedStop]);

  // Clear local sort & drawer when switching stages or when no active stops remain
  useEffect(() => {
    setSortedOrderKeys(null);
    setIsSortedByNearest(false);
    setDrawerOpen(false);
    setManualSelectedKey(null);
  }, [stage]);

  const isManualMode = Boolean(
    manualSelectedKey &&
      orderedStageTargets.length > 1 &&
      orderedStageTargets.some((p) => p.key === manualSelectedKey) &&
      orderedStageTargets[0]?.key !== manualSelectedKey
  );

  const selectedTarget = useMemo(() => {
    if (manualSelectedKey) {
      const found = orderedStageTargets.find((p) => p.key === manualSelectedKey);
      if (found) return found;
    }
    return orderedStageTargets[0] || null;
  }, [orderedStageTargets, manualSelectedKey]);

  const orderedCustomerTargets = useMemo(
    () => orderedStageTargets.filter((item) => item.kind === 'customer'),
    [orderedStageTargets]
  );

  const selectedIndex = useMemo(() => {
    if (!selectedTarget) return -1;
    if (selectedTarget.kind === 'merchant') return -1;
    return orderedCustomerTargets.findIndex((p) => p.key === selectedTarget.key);
  }, [orderedCustomerTargets, selectedTarget]);

  const handleSelectStop = useCallback(
    (key: string) => {
      const isFirst = orderedStageTargets[0]?.key === key;
      setManualSelectedKey(isFirst ? null : key);
      setDrawerOpen(false);
    },
    [orderedStageTargets]
  );
  const handleSelectStopRef = useRef(handleSelectStop);
  handleSelectStopRef.current = handleSelectStop;

  const handleReturnToAutoRoute = useCallback(() => {
    setManualSelectedKey(null);
    setDrawerOpen(false);
  }, []);

  const handleSortByNearest = useCallback(() => {
    const loc = courierLocRef.current;
    const distanceOf = (item: (typeof stageTargets)[number]) =>
      item.hasCoords && item.lat !== null && item.lng !== null
        ? calculateHaversineKm(loc.lat, loc.lng, item.lat, item.lng)
        : Number.POSITIVE_INFINITY;
    const merchants = stageTargets
      .filter((item) => item.kind === 'merchant')
      .sort((a, b) => distanceOf(a) - distanceOf(b));
    const customers = stageTargets
      .filter((item) => item.kind === 'customer')
      .sort((a, b) => distanceOf(a) - distanceOf(b));
    setSortedOrderKeys([...merchants, ...customers].map((item) => item.key));
    setIsSortedByNearest(true);
    setManualSelectedKey(null); // Auto-focus the newly nearest #1 stop
  }, [stageTargets]);

  const handleResetDefaultOrder = useCallback(() => {
    setSortedOrderKeys(null);
    setIsSortedByNearest(false);
    setManualSelectedKey(null);
  }, []);

  // Reset sheet & voice step progress when switching targets
  useEffect(() => {
    setIsSheetExpanded(false);
    announcedStepIdsRef.current.clear();
    setNextVoiceHint('');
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

  // Initialize lightweight Leaflet map ONCE (< 1s startup) using cached last GPS or default center
  useEffect(() => {
    const el = containerRef.current;
    if (!el || mapRef.current) return;

    const startPt = initialCenterRef.current;
    const map = L.map(el, {
      center: [startPt.lat, startPt.lng],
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
      updateWhenIdle: true,
      updateWhenZooming: false,
      keepBuffer: 2,
      crossOrigin: true,
    });
    const satelliteLayer = L.tileLayer(ESRI_SATELLITE_URL, {
      maxNativeZoom: 17,
      maxZoom: 19,
      updateWhenIdle: true,
      updateWhenZooming: false,
      keepBuffer: 2,
      crossOrigin: true,
    });

    streetLayerRef.current = streetLayer;
    satelliteLayerRef.current = satelliteLayer;
    streetLayer.addTo(map);

    courierMarkerRef.current = L.marker([startPt.lat, startPt.lng], {
      icon: createCourierIcon(),
      zIndexOffset: 500,
    }).addTo(map);

    setMapReady(true);

    const resizeTimer = window.setTimeout(() => {
      try {
        map.invalidateSize();
      } catch {
        // Ignore if unmounted
      }
    }, 100);

    return () => {
      window.clearTimeout(resizeTimer);
      routeAbortRef.current?.abort();
      if (routeLineRef.current) {
        routeLineRef.current.remove();
        routeLineRef.current = null;
      }
      if (sequenceLineRef.current) {
        sequenceLineRef.current.remove();
        sequenceLineRef.current = null;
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

  // Sync ALL active stop markers in-place without re-initializing Leaflet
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

    let customerNumber = 0;
    orderedStageTargets.forEach((pin) => {
      const labelText = pin.kind === 'merchant' ? '' : String(++customerNumber);
      if (!pin.hasCoords || pin.lat === null || pin.lng === null) return;
      const isSelected = pin.key === selectedTarget?.key;
      const icon = createTargetIcon(pin.kind, labelText, isSelected);
      const existing = stopMarkersRef.current.get(pin.key);

      if (existing) {
        existing.setLatLng([pin.lat, pin.lng]);
        existing.setIcon(icon);
        existing.setZIndexOffset(isSelected ? 450 : pin.kind === 'merchant' ? 320 : 250);
        return;
      }

      const marker = L.marker([pin.lat, pin.lng], {
        icon,
        zIndexOffset: isSelected ? 450 : pin.kind === 'merchant' ? 320 : 250,
      }).addTo(map);
      marker.on('click', () => {
        handleSelectStopRef.current(pin.key);
      });
      stopMarkersRef.current.set(pin.key, marker);
    });

    // Subtle dashed preview line showing the customer route sequence order without clutter
    const seqPoints: Array<[number, number]> = [];
    orderedCustomerTargets.forEach((pin) => {
      if (!pin.hasCoords || pin.lat === null || pin.lng === null) return;
      seqPoints.push([pin.lat, pin.lng]);
    });

    if (seqPoints.length >= 2) {
      if (sequenceLineRef.current) {
        sequenceLineRef.current.setLatLngs(seqPoints);
      } else {
        sequenceLineRef.current = L.polyline(seqPoints, {
          color: '#64748B',
          weight: 2.5,
          opacity: 0.45,
          dashArray: '6, 8',
          lineJoin: 'round',
          lineCap: 'round',
          interactive: false,
        }).addTo(map);
      }
      sequenceLineRef.current.bringToBack();
    } else if (sequenceLineRef.current) {
      sequenceLineRef.current.remove();
      sequenceLineRef.current = null;
    }
  }, [
    mapPins,
    orderedStageTargets,
    orderedCustomerTargets,
    mapReady,
    selectedTarget?.key,
    stage,
  ]);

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
      setRouteSteps(cached.steps);
      fitToTarget();
      return;
    }

    drawRoutePolyline(null, targetKind);
    setRouteSteps([]);
    routeAbortRef.current?.abort();
    const controller = new AbortController();
    routeAbortRef.current = controller;
    setRouteLoading(true);

    const osrmUrl = `https://router.project-osrm.org/route/v1/driving/${from.lng},${from.lat};${toLng},${toLat}?overview=full&geometries=geojson&steps=true`;

    fetch(osrmUrl, { signal: controller.signal })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        const first = data?.routes?.[0];
        const rawCoords = first?.geometry?.coordinates as Array<[number, number]> | undefined;
        if (!rawCoords || rawCoords.length < 2) throw new Error('no route');
        const leafletCoords: Array<[number, number]> = rawCoords.map(([lng, lat]) => [lat, lng]);
        const rawSteps = (first?.legs?.[0]?.steps || []) as Array<{
          name?: string;
          distance?: number;
          maneuver?: { type?: string; modifier?: string; location?: [number, number] };
        }>;
        const parsedSteps: OsrmVoiceStep[] = rawSteps
          .map((st, idx) => {
            const loc = st.maneuver?.location;
            if (!Array.isArray(loc) || loc.length < 2) return null;
            return {
              id: `${cacheKey}-${idx}-${st.maneuver?.type || 'step'}`,
              type: String(st.maneuver?.type || ''),
              modifier: String(st.maneuver?.modifier || ''),
              name: String(st.name || ''),
              distanceMeters: Number(st.distance) || 0,
              lng: Number(loc[0]),
              lat: Number(loc[1]),
            };
          })
          .filter((item): item is OsrmVoiceStep => Boolean(item && Number.isFinite(item.lat) && Number.isFinite(item.lng)));

        const result: OsrmRouteResult = {
          coords: leafletCoords,
          distanceKm: (Number(first.distance) || 0) / 1000,
          durationMin: Math.max(1, Math.round((Number(first.duration) || 0) / 60)),
          steps: parsedSteps,
        };
        osrmRouteCache.set(cacheKey, result);
        drawRoutePolyline(result.coords, targetKind);
        setRouteSteps(parsedSteps);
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
        setRouteSteps([]);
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

  // Arabic turn-by-turn voice prompts as the courier approaches each OSRM maneuver while in-app routing is active
  useEffect(() => {
    if (!inAppRoutingActive || !selectedTarget || routeSteps.length === 0) return;

    const nextStep = routeSteps.find((step) => !announcedStepIdsRef.current.has(step.id));
    if (!nextStep) return;

    const distMeters =
      calculateHaversineKm(courierLocation.lat, courierLocation.lng, nextStep.lat, nextStep.lng) *
      1000;
    const isArrive = nextStep.type.toLowerCase() === 'arrive';
    const triggerMeters = isArrive ? 50 : 220;

    const hint = formatOsrmStepPrompt(nextStep, distMeters, lang, selectedTarget.kind);
    setNextVoiceHint(hint);

    if (distMeters <= triggerMeters) {
      announcedStepIdsRef.current.add(nextStep.id);
      if (soundEnabledRef.current) {
        void speakVoicePrompt(hint, lang, { dedupeMs: 4000 });
      }
    }
  }, [
    inAppRoutingActive,
    selectedTarget,
    routeSteps,
    courierLocation.lat,
    courierLocation.lng,
    lang,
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
    setInAppRoutingActive(true);
    announcedStepIdsRef.current.clear();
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

      {/* Minimal Floating Top Controls (uncluttered so Pin #1 stays clearly visible) */}
      <div className="absolute top-2 inset-x-2 z-[400] flex items-center justify-between gap-1.5 pointer-events-none">
        <button
          type="button"
          onClick={() => {
            if (orderedStageTargets.length > 0) setDrawerOpen((prev) => !prev);
          }}
          disabled={orderedStageTargets.length === 0}
          aria-expanded={drawerOpen}
          className={`pointer-events-auto inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border shadow-md text-[11px] font-extrabold leading-none transition active:scale-[0.98] shrink-0 ${
            orderedStageTargets.length > 0 ? 'cursor-pointer' : 'cursor-default'
          } ${
            stage === 'pickup'
              ? 'bg-orange-500 text-white border-orange-300/70'
              : stage === 'delivery'
                ? 'bg-emerald-600 text-white border-emerald-300/70'
                : 'bg-surface-container-low text-on-surface border-outline-variant/50'
          }`}
        >
          {stage === 'pickup' ? (
            <Store className="w-3.5 h-3.5 shrink-0" />
          ) : (
            <Navigation className="w-3.5 h-3.5 shrink-0" />
          )}
          <span className="whitespace-nowrap">
            {merchantTargets.length > 0 && customerTargets.length > 0
              ? lang === 'ar'
                ? `${merchantTargets.length} متجر · ${customerTargets.length} طلب`
                : `${merchantTargets.length} Store · ${customerTargets.length}`
              : stage === 'pickup'
                ? lang === 'ar'
                  ? `استلام (${merchantTargets.length})`
                  : `Pickup (${merchantTargets.length})`
                : stage === 'delivery'
                  ? lang === 'ar'
                    ? `توصيل (${customerTargets.length})`
                    : `Orders (${customerTargets.length})`
                  : lang === 'ar'
                    ? 'لا طلبات'
                    : 'Idle'}
          </span>
          {orderedStageTargets.length > 0 && <List className="w-3.5 h-3.5 shrink-0 opacity-90" />}
          {routeLoading && <Loader2 className="w-3 h-3 animate-spin" />}
        </button>

        <div className="pointer-events-auto flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={handleToggleSatellite}
            className={`h-9 px-2.5 rounded-xl border shadow-md text-[11px] font-extrabold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap ${
              satelliteMode
                ? 'bg-primary text-on-primary border-primary'
                : 'bg-surface-container-low text-on-surface border-outline-variant/50'
            }`}
          >
            <Layers className="w-3.5 h-3.5 shrink-0" />
            <span>
              {satelliteMode
                ? lang === 'ar'
                  ? 'خريطة'
                  : 'Map'
                : lang === 'ar'
                  ? 'قمر'
                  : 'Sat'}
            </span>
          </button>

          {onToggleSound && (
            <button
              type="button"
              onClick={onToggleSound}
              aria-label={
                soundEnabled
                  ? lang === 'ar'
                    ? 'كتم الصوت'
                    : 'Mute Audio'
                  : lang === 'ar'
                    ? 'تفعيل الصوت'
                    : 'Enable Audio'
              }
              className={`w-9 h-9 rounded-xl border shadow-md flex items-center justify-center cursor-pointer ${
                soundEnabled
                  ? 'bg-surface-container-low text-primary border-outline-variant/50'
                  : 'bg-surface-container-low text-on-surface-variant border-outline-variant/50'
              }`}
            >
              {soundEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
            </button>
          )}

          <button
            type="button"
            onClick={handleRecenter}
            aria-label={lang === 'ar' ? 'موقعي' : 'My Location'}
            className="w-9 h-9 rounded-xl bg-surface-container-low border border-outline-variant/50 shadow-md flex items-center justify-center text-primary cursor-pointer"
          >
            <Crosshair className="w-4 h-4" />
          </button>

          {onRefresh && (
            <button
              type="button"
              onClick={onRefresh}
              aria-label={lang === 'ar' ? 'تحديث' : 'Refresh'}
              className="w-9 h-9 rounded-xl bg-surface-container-low border border-outline-variant/50 shadow-md flex items-center justify-center text-on-surface cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Interactive Route Stops Drawer (opened from top stage badge) */}
      {drawerOpen && orderedStageTargets.length > 0 && (
        <div
          className="absolute inset-0 z-[450] bg-black/50 flex items-start justify-center pt-14 px-2.5 pb-4"
          onClick={() => setDrawerOpen(false)}
        >
          <div
            className="w-full max-w-md max-h-[calc(100%-16px)] flex flex-col rounded-3xl bg-surface-container-low border border-outline-variant/45 shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Drawer Header */}
            <div className="px-3.5 py-3 border-b border-outline-variant/30 space-y-2.5 shrink-0">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <div className="w-8 h-8 rounded-xl bg-primary/15 text-primary flex items-center justify-center shrink-0">
                    <List className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <h3 className="text-sm font-extrabold text-on-surface truncate">
                      {lang === 'ar'
                        ? `نقاط خط السير (${orderedStageTargets.length})`
                        : `Route Stops (${orderedStageTargets.length})`}
                    </h3>
                    <p className="text-[10.5px] font-semibold text-on-surface-variant truncate">
                      {isManualMode
                        ? lang === 'ar'
                          ? 'الوضع الحالي: اختيار يدوي'
                          : 'Mode: Manual selection'
                        : lang === 'ar'
                          ? 'الوضع الحالي: تلقائي (خط السير)'
                          : 'Mode: Auto (route order)'}
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setDrawerOpen(false)}
                  aria-label={lang === 'ar' ? 'إغلاق' : 'Close'}
                  className="w-8 h-8 rounded-xl bg-surface-container-high text-on-surface inline-flex items-center justify-center cursor-pointer shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Sort & Auto-route controls */}
              <div className="flex items-center gap-2 flex-wrap">
                {stage === 'delivery' && orderedStageTargets.length > 1 && (
                  <button
                    type="button"
                    onClick={handleSortByNearest}
                    className={`min-h-[34px] px-3 rounded-xl border text-[11px] font-extrabold inline-flex items-center gap-1.5 cursor-pointer transition ${
                      isSortedByNearest
                        ? 'bg-primary/15 text-primary border-primary/40'
                        : 'bg-surface-container-high text-on-surface border-outline-variant/40 hover:bg-surface-bright'
                    }`}
                  >
                    <ArrowUpDown className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      {lang === 'ar' ? 'ترتيب حسب الأقرب لي' : 'Sort by Nearest'}
                    </span>
                  </button>
                )}

                {isSortedByNearest && (
                  <button
                    type="button"
                    onClick={handleResetDefaultOrder}
                    className="min-h-[34px] px-2.5 rounded-xl bg-surface-container text-on-surface-variant border border-outline-variant/35 text-[10.5px] font-bold inline-flex items-center gap-1 cursor-pointer"
                  >
                    <RotateCcw className="w-3 h-3 shrink-0" />
                    <span>{lang === 'ar' ? 'الترتيب الأصلي' : 'Default Order'}</span>
                  </button>
                )}

                {isManualMode && (
                  <button
                    type="button"
                    onClick={handleReturnToAutoRoute}
                    className="min-h-[34px] px-2.5 rounded-xl bg-emerald-500/15 text-emerald-500 border border-emerald-500/35 text-[10.5px] font-extrabold inline-flex items-center gap-1 cursor-pointer"
                  >
                    <RotateCcw className="w-3 h-3 shrink-0" />
                    <span>{lang === 'ar' ? 'العودة لخط السير' : 'Back to Route'}</span>
                  </button>
                )}
              </div>
            </div>

            {/* Stops List */}
            <div className="overflow-y-auto p-2.5 space-y-2">
              {orderedStageTargets.map((item, idx) => {
                const isActive = item.key === selectedTarget?.key;
                const distKm =
                  item.hasCoords && item.lat !== null && item.lng !== null
                    ? calculateHaversineKm(
                        courierLocation.lat,
                        courierLocation.lng,
                        item.lat,
                        item.lng
                      )
                    : null;
                const areaLabel = formatAreaWithNeighborhood(
                  item.stop.district,
                  item.stop.neighborhoodName
                );
                const itemCodRaw = !item.stop.isPrepaid ? item.stop.codAmount : 0;
                const itemCurrency = item.stop.currencySymbol || currencySymbol;
                const itemMapsUrl = item.hasCoords
                  ? buildGoogleMapsUrl(item.lat, item.lng, item.address)
                  : '';

                return (
                  <div
                    key={item.key}
                    className={`rounded-2xl border p-2.5 space-y-2 transition ${
                      isActive
                        ? 'bg-primary/10 border-primary/50 shadow-sm'
                        : 'bg-surface-container border-outline-variant/30'
                    }`}
                  >
                    <div className="flex items-start gap-2.5">
                      <span
                        className={`w-7 h-7 rounded-full flex items-center justify-center font-telemetry text-xs font-extrabold shrink-0 mt-0.5 ${
                          isActive
                            ? item.kind === 'merchant'
                              ? 'bg-amber-500 text-white'
                              : 'bg-emerald-500 text-white'
                            : 'bg-surface-container-highest text-on-surface border border-outline-variant/40'
                        }`}
                      >
                        {item.kind === 'merchant' ? 'م' : idx + 1}
                      </span>

                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex items-center justify-between gap-2">
                          <h4 className="text-xs sm:text-[13px] font-extrabold text-on-surface truncate">
                            {item.label}
                          </h4>
                          {isActive && (
                            <span className="shrink-0 px-1.5 py-0.5 rounded-md bg-primary text-on-primary text-[9.5px] font-extrabold whitespace-nowrap">
                              {lang === 'ar' ? 'النشط' : 'Active'}
                            </span>
                          )}
                        </div>

                        {areaLabel && (
                          <p className="text-[11px] text-on-surface-variant flex items-center gap-1 truncate">
                            <MapPin className="w-3 h-3 shrink-0 text-outline" />
                            <span className="truncate">{areaLabel}</span>
                          </p>
                        )}

                        <div className="flex items-center gap-2 flex-wrap pt-0.5 text-[10.5px] font-bold">
                          {item.kind === 'customer' && (
                            <span
                              className={`font-telemetry tabular-nums px-1.5 py-0.5 rounded-md ${
                                item.stop.isPrepaid
                                  ? 'bg-primary/12 text-primary'
                                  : 'bg-secondary/15 text-secondary'
                              }`}
                            >
                              {item.stop.isPrepaid
                                ? lang === 'ar'
                                  ? 'مدفوع'
                                  : 'Prepaid'
                                : `${formatMoney(itemCodRaw)} ${itemCurrency}`}
                            </span>
                          )}

                          <span className="font-telemetry tabular-nums text-on-surface-variant">
                            {distKm !== null
                              ? formatDistance(distKm, lang)
                              : lang === 'ar'
                                ? 'بدون GPS'
                                : 'No GPS'}
                          </span>

                          <span
                            className="font-telemetry text-[10px] text-on-surface-variant/80"
                            dir="ltr"
                          >
                            #{item.stop.trackingNumber}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleSelectStop(item.key)}
                        className={`min-h-[36px] px-2.5 rounded-xl text-[11px] font-extrabold inline-flex items-center justify-center gap-1 cursor-pointer ${
                          isActive
                            ? 'bg-primary text-on-primary'
                            : 'bg-sky-500/14 hover:bg-sky-500/22 text-sky-400 border border-sky-500/35'
                        }`}
                      >
                        <Navigation className="w-3.5 h-3.5 shrink-0" />
                        <span>{lang === 'ar' ? 'توجيه' : 'Navigate'}</span>
                      </button>

                      {item.hasCoords ? (
                        <a
                          href={itemMapsUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="min-h-[36px] px-2.5 rounded-xl bg-secondary text-white text-[11px] font-extrabold inline-flex items-center justify-center gap-1"
                        >
                          <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                          <span>{lang === 'ar' ? 'خرائط Google' : 'Google Maps'}</span>
                        </a>
                      ) : (
                        <div className="min-h-[36px] px-2.5 rounded-xl bg-surface-container-high text-on-surface-variant/60 text-[10.5px] font-bold inline-flex items-center justify-center">
                          {lang === 'ar' ? 'بدون GPS' : 'No GPS'}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Collapsible Uber/Talabat-style Bottom Sheet (no heavy blur for smooth FPS on low-end devices) */}
      {selectedTarget && (
        <div className="absolute bottom-2 inset-x-2.5 sm:inset-x-3 z-[400] max-w-xl mx-auto">
          <div className="rounded-3xl bg-surface-container-low border border-outline-variant/50 shadow-xl overflow-hidden">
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
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <p className="text-[10px] font-bold text-on-surface-variant leading-tight truncate">
                          {selectedTarget.kind === 'merchant'
                            ? lang === 'ar'
                              ? 'المرحلة 1 · التاجر'
                              : 'Stage 1 · Merchant'
                            : lang === 'ar'
                              ? `المرحلة 2 · محطة ${selectedIndex >= 0 ? selectedIndex + 1 : 1} · #${selectedTarget.stop.trackingNumber}`
                              : `Stage 2 · Stop ${selectedIndex >= 0 ? selectedIndex + 1 : 1} · #${selectedTarget.stop.trackingNumber}`}
                          {activeRouteInfo && selectedTarget.hasCoords
                            ? ` · ${formatDistance(activeRouteInfo.distanceKm, lang)} (~${activeRouteInfo.durationMin}${lang === 'ar' ? 'د' : 'm'})`
                            : ''}
                        </p>
                      </div>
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

              {/* Live turn-by-turn hint when in-app routing is active */}
              {inAppRoutingActive && nextVoiceHint && (
                <div className="mt-1.5 flex items-center justify-between gap-2 rounded-xl bg-emerald-500/12 border border-emerald-500/35 px-2.5 py-1">
                  <span className="text-[10.5px] font-extrabold text-emerald-500 inline-flex items-center gap-1 min-w-0">
                    <Navigation className="w-3 h-3 shrink-0" />
                    <span className="truncate">{nextVoiceHint}</span>
                  </span>
                </div>
              )}

              {/* Compact Manual Mode badge + Return to auto route button */}
              {isManualMode && (
                <div className="mt-1.5 flex items-center justify-between gap-2 rounded-xl bg-sky-500/12 border border-sky-500/35 px-2.5 py-1">
                  <span className="text-[10.5px] font-extrabold text-sky-400 inline-flex items-center gap-1 whitespace-nowrap">
                    <MapPin className="w-3 h-3 shrink-0" />
                    <span>{lang === 'ar' ? 'اختيار يدوي' : 'Manual selection'}</span>
                  </span>
                  <button
                    type="button"
                    onClick={handleReturnToAutoRoute}
                    className="text-[10.5px] font-extrabold text-emerald-500 hover:underline inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <RotateCcw className="w-3 h-3 shrink-0" />
                    <span>{lang === 'ar' ? 'العودة لخط السير' : 'Back to Route'}</span>
                  </button>
                </div>
              )}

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
