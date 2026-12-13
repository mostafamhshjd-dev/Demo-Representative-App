import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import {
  ArrowUp,
  ArrowUpLeft,
  ArrowUpRight,
  Banknote,
  CheckCircle2,
  CornerUpLeft,
  CornerUpRight,
  Crosshair,
  ExternalLink,
  Flag,
  Hand,
  Loader2,
  MapPin,
  MessageCircle,
  Navigation,
  Package,
  Phone,
  RefreshCw,
  RotateCw,
  Sparkles,
  Undo2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  BranchTarget,
  GeoPoint,
  Language,
  MerchantReturnBatch,
  ShipmentTask,
  ThemeMode,
  TransferHandoff,
} from '../types/courier';
import { t } from '../i18n/translations';
import {
  buildGoogleMapsUrl,
  calculateHaversineKm,
  estimateMinutes,
  formatDistance,
  formatWhatsAppUrl,
  isSolarDaytime,
} from '../utils/geo';
import {
  analyzeRouteProgress,
  NavManeuverKind,
  NavStep,
  parseOsrmSteps,
  resolveActiveTurn,
  speakNavInstruction,
  stopNavSpeech,
} from '../utils/navigation';

interface SmartMapScreenProps {
  tasks: ShipmentTask[];
  merchantReturnBatches?: MerchantReturnBatch[];
  transferHandoffs?: TransferHandoff[];
  branchTarget?: BranchTarget | null;
  shouldReturnToBranch?: boolean;
  nearBranchSuggestion?: boolean;
  currencySymbol?: string;
  courierLocation: GeoPoint;
  loading?: boolean;
  refreshCooldown?: boolean;
  onRefresh?: () => void;
  lang: Language;
  theme?: ThemeMode;
  focusedTaskId?: string | null;
  confirmingHandoffId?: string | null;
  onClearFocusedTask?: () => void;
  onOpenShipmentDetails: (shipment: ShipmentTask) => void;
  onOpenOutcomeDirect: (shipment: ShipmentTask) => void;
  onConfirmTransferHandoff?: (handoff: TransferHandoff) => Promise<void> | void;
  onNotify: (message: string, variant?: 'success' | 'info' | 'error') => void;
}

type SelectionMode = 'auto' | 'manual';

type MapEntryKind =
  | 'delivery'
  | 'pickup'
  | 'return'
  | 'handoff'
  | 'branch';

interface MapEntry {
  id: string;
  kind: MapEntryKind;
  lat: number;
  lng: number;
  distanceKm: number;
  isNearestFlag: boolean;
  isApproxLocation: boolean;
  rank: number;
  title: string;
  subtitle: string;
  trackingNumber: string;
  phone: string;
  address: string;
  codAmount: number;
  isPrepaid: boolean;
  shipmentsCount: number;
  currencySymbol?: string;
  shipment?: ShipmentTask;
  handoff?: TransferHandoff;
  branch?: BranchTarget;
}

interface OSRMRouteState {
  coords: Array<[number, number]>;
  distanceKm: number;
  durationMin: number;
  steps: NavStep[];
  isFallback: boolean;
}

const ESRI_STREET_URL =
  'https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}';
const OSM_FALLBACK_URL = 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';

function computeBearingDeg(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const toDeg = (r: number) => (r * 180) / Math.PI;
  const y = Math.sin(toRad(lng2 - lng1)) * Math.cos(toRad(lat2));
  const x =
    Math.cos(toRad(lat1)) * Math.sin(toRad(lat2)) -
    Math.sin(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.cos(toRad(lng2 - lng1));
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

function escapeHtml(text: string): string {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getKindEmoji(kind: MapEntryKind): string {
  switch (kind) {
    case 'pickup':
      return '🏪';
    case 'delivery':
      return '🚚';
    case 'return':
      return '↩️';
    case 'branch':
      return '🏢';
    case 'handoff':
      return '🤝';
  }
}

function getEntryEmoji(entry: MapEntry): string {
  if (entry.kind === 'handoff' && entry.handoff?.phase === 1) {
    return '🏢';
  }
  return getKindEmoji(entry.kind);
}

function renderManeuverIcon(kind: NavManeuverKind, className = 'w-6 h-6'): React.ReactNode {
  switch (kind) {
    case 'right':
    case 'sharp_right':
      return <CornerUpRight className={className} />;
    case 'slight_right':
      return <ArrowUpRight className={className} />;
    case 'left':
    case 'sharp_left':
      return <CornerUpLeft className={className} />;
    case 'slight_left':
      return <ArrowUpLeft className={className} />;
    case 'uturn':
      return <Undo2 className={className} />;
    case 'roundabout':
      return <RotateCw className={className} />;
    case 'arrive':
      return <Flag className={className} />;
    case 'straight':
    default:
      return <ArrowUp className={className} />;
  }
}

function buildEntryDivIcon(
  entry: MapEntry,
  isSelected: boolean,
  lang: Language,
  overrideDistanceKm?: number
): L.DivIcon {
  const emoji = getEntryEmoji(entry);
  const ringScale = isSelected ? 'scale(1.12)' : 'scale(1)';
  const effectiveDistanceKm =
    typeof overrideDistanceKm === 'number' && Number.isFinite(overrideDistanceKm)
      ? overrideDistanceKm
      : entry.distanceKm;

  // 1. Branch Target / Phase-1 Transfer Destination Branch -> Navy Rounded Square + Gold Border + 🏢
  if (entry.kind === 'branch' || (entry.kind === 'handoff' && entry.handoff?.phase === 1)) {
    const shortName = escapeHtml(entry.title).slice(0, 22);
    const branchDistSuffix =
      isSelected && typeof overrideDistanceKm === 'number' && Number.isFinite(overrideDistanceKm)
        ? ` • ${escapeHtml(formatDistance(effectiveDistanceKm, lang))}`
        : '';
    return L.divIcon({
      className: 'ws-branch-pin-wrapper',
      iconSize: [0, 0],
      iconAnchor: [0, 0],
      html: `
        <div style="display:flex;flex-direction:column;align-items:center;transform:translate(-50%,-85%) ${ringScale};transition:transform 0.2s ease;">
          <div style="position:relative;display:flex;align-items:center;justify-content:center;">
            ${isSelected ? '<div class="ws-pulse-ring" style="position:absolute;width:54px;height:54px;border-radius:16px;background:rgba(245,158,11,0.38);"></div>' : ''}
            <div style="position:relative;width:${isSelected ? 42 : 38}px;height:${isSelected ? 42 : 38}px;border-radius:12px;background:#0F172A;border:2.5px solid #F59E0B;box-shadow:0 8px 20px rgba(0,0,0,0.5);display:flex;align-items:center;justify-content:center;font-size:20px;line-height:1;">
              <span>🏢</span>
            </div>
          </div>
          <div style="margin-top:4px;padding:2px 8px;border-radius:9999px;background:rgba(15,23,42,0.95);border:1.5px solid #F59E0B;color:#FDE68A;font-family:Cairo,sans-serif;font-size:10px;font-weight:800;white-space:nowrap;box-shadow:0 4px 12px rgba(0,0,0,0.45);">
            🏢 ${shortName}${branchDistSuffix}
          </div>
        </div>
      `,
    });
  }

  // 2. Counterpart Courier in Branch Transfer (Phase 2) -> Green/Gold Pulsing Circle + 🤝 + Name & Distance
  if (entry.kind === 'handoff') {
    const distLabel = formatDistance(effectiveDistanceKm, lang);
    const shortName = escapeHtml(entry.handoff?.counterpartName || entry.title).slice(0, 18);
    return L.divIcon({
      className: 'ws-handoff-pin-wrapper',
      iconSize: [0, 0],
      iconAnchor: [0, 0],
      html: `
        <div style="display:flex;flex-direction:column;align-items:center;transform:translate(-50%,-50%) ${ringScale};transition:transform 0.2s ease;">
          <div style="position:relative;width:46px;height:46px;display:flex;align-items:center;justify-content:center;">
            <div class="ws-pulse-ring" style="position:absolute;width:46px;height:46px;border-radius:9999px;background:rgba(16,185,129,0.34);border:2px solid rgba(245,158,11,0.75);"></div>
            <div style="position:relative;width:36px;height:36px;border-radius:9999px;background:linear-gradient(135deg,#10B981,#F59E0B);border:2.5px solid #FFFFFF;box-shadow:0 4px 16px rgba(16,185,129,0.55);display:flex;align-items:center;justify-content:center;font-size:18px;line-height:1;">
              <span>🤝</span>
            </div>
          </div>
          <div style="margin-top:3px;padding:2px 8px;border-radius:9999px;background:rgba(15,23,42,0.95);border:1px solid #10B981;color:#A7F3D0;font-family:Cairo,sans-serif;font-size:10px;font-weight:800;white-space:nowrap;box-shadow:0 4px 12px rgba(0,0,0,0.45);">
            ${shortName} • ${escapeHtml(distLabel)}
          </div>
        </div>
      `,
    });
  }

  // 3. Teardrop Pins for Pickup (#F59E0B 🏪), Delivery (#2563EB 🚚), Return (#8B5CF6 ↩️)
  const bgColor =
    entry.kind === 'pickup'
      ? '#F59E0B'
      : entry.kind === 'return'
        ? '#8B5CF6'
        : '#2563EB';
  const glowColor =
    entry.kind === 'pickup'
      ? 'rgba(245,158,11,0.45)'
      : entry.kind === 'return'
        ? 'rgba(139,92,246,0.45)'
        : 'rgba(37,99,235,0.45)';
  const size = isSelected ? 40 : 34;
  const distText = formatDistance(effectiveDistanceKm, lang);
  const badgeVal =
    entry.kind === 'pickup' && entry.shipmentsCount > 1 ? entry.shipmentsCount : entry.rank;

  return L.divIcon({
    className: 'ws-shipment-pin-wrapper',
    iconSize: [0, 0],
    iconAnchor: [0, 0],
    html: `
      <div style="display:flex;flex-direction:column;align-items:center;transform:translate(-50%,-92%) ${ringScale};transition:transform 0.2s ease;">
        <div style="position:relative;display:flex;align-items:center;justify-content:center;">
          ${isSelected ? `<div class="ws-pulse-ring" style="position:absolute;width:54px;height:54px;border-radius:9999px;background:${glowColor};"></div>` : ''}
          <div style="position:relative;width:${size}px;height:${size}px;border-radius:50% 50% 50% 0;transform:rotate(-45deg);background:${bgColor};border:2.5px solid #FFFFFF;box-shadow:0 6px 16px rgba(0,0,0,0.42);display:flex;align-items:center;justify-content:center;">
            <span style="transform:rotate(45deg);font-size:${isSelected ? 18 : 15}px;line-height:1;">${emoji}</span>
          </div>
          <span style="position:absolute;top:-6px;right:-8px;min-width:19px;height:19px;padding:0 4px;border-radius:9999px;background:#0F172A;color:#FFFFFF;border:2px solid #FFFFFF;font-family:Outfit,Cairo,sans-serif;font-size:10px;font-weight:800;display:flex;align-items:center;justify-content:center;box-shadow:0 2px 6px rgba(0,0,0,0.35);">
            ${badgeVal}
          </span>
        </div>
        ${
          isSelected
            ? `<div style="margin-top:6px;padding:2px 8px;border-radius:9999px;background:rgba(15,23,42,0.95);border:1px solid ${bgColor};color:#F8FAFC;font-family:Cairo,sans-serif;font-size:10px;font-weight:700;white-space:nowrap;box-shadow:0 4px 12px rgba(0,0,0,0.45);">${escapeHtml(distText)}</div>`
            : ''
        }
      </div>
    `,
  });
}

export const SmartMapScreen: React.FC<SmartMapScreenProps> = ({
  tasks,
  merchantReturnBatches = [],
  transferHandoffs = [],
  branchTarget = null,
  shouldReturnToBranch = false,
  nearBranchSuggestion = false,
  currencySymbol: globalCurrencySymbol,
  courierLocation,
  loading = false,
  refreshCooldown = false,
  onRefresh,
  lang,
  focusedTaskId = null,
  confirmingHandoffId = null,
  onClearFocusedTask,
  onOpenShipmentDetails,
  onOpenOutcomeDirect,
  onConfirmTransferHandoff,
  onNotify,
}) => {
  const [selectionMode, setSelectionMode] = useState<SelectionMode>('auto');
  const [manualEntryId, setManualEntryId] = useState<string | null>(null);
  const [navigatingEntryId, setNavigatingEntryId] = useState<string | null>(null);
  const [routeLoading, setRouteLoading] = useState(false);
  const [isRerouting, setIsRerouting] = useState(false);
  const [osrmRoute, setOsrmRoute] = useState<OSRMRouteState | null>(null);
  const [liveHeading, setLiveHeading] = useState<number>(0);
  const [voiceEnabled, setVoiceEnabled] = useState<boolean>(true);
  const [cameraFollowEnabled, setCameraFollowEnabled] = useState<boolean>(true);
  const [navGpsPoint, setNavGpsPoint] = useState<GeoPoint | null>(null);
  const [tileSource, setTileSource] = useState<'esri' | 'osm'>('esri');
  const [solarTick, setSolarTick] = useState<number>(0);
  const [nearSuggestionDismissed, setNearSuggestionDismissed] = useState(false);
  const [spiderfiedClusterKey, setSpiderfiedClusterKey] = useState<string | null>(null);
  const [clusterVersion, setClusterVersion] = useState<number>(0);

  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapInstanceRef = useRef<L.Map | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const courierMarkerRef = useRef<L.Marker | null>(null);
  const markersLayerGroupRef = useRef<L.LayerGroup | null>(null);
  const spiderfyLayerGroupRef = useRef<L.LayerGroup | null>(null);
  const branchMarkerRef = useRef<L.Marker | null>(null);
  const entryMarkersRef = useRef<Map<string, L.Marker>>(new Map());
  const routeGlowLayerRef = useRef<L.Polyline | null>(null);
  const routeMainLayerRef = useRef<L.Polyline | null>(null);
  const prevGpsRef = useRef<{ lat: number; lng: number } | null>(null);
  const initialFitDoneRef = useRef<boolean>(false);
  const autoReturnFocusedRef = useRef<boolean>(false);
  const isNavigatingRef = useRef<boolean>(false);
  const cameraFollowRef = useRef<boolean>(true);
  const liveHeadingRef = useRef<number>(0);
  const navFitGraceUntilRef = useRef<number>(0);
  const lastFollowedPosRef = useRef<{ lat: number; lng: number } | null>(null);
  const lastRerouteAtRef = useRef<number>(0);
  const reroutingInFlightRef = useRef<boolean>(false);
  const lastSpokenKeyRef = useRef<string>('');
  const wakeLockRef = useRef<{ release: () => Promise<void> } | null>(null);
  const cardRefs = useRef<Map<string, HTMLDivElement>>(new Map());

  const activeCourierPos = navGpsPoint || courierLocation;
  const isNavigating = navigatingEntryId !== null;

  // Periodic 60-second check for automatic solar Day / Night transition (100% independent of app theme)
  useEffect(() => {
    const timer = window.setInterval(() => {
      setSolarTick((n) => n + 1);
    }, 60_000);
    return () => window.clearInterval(timer);
  }, []);

  const isDaytime = useMemo(() => {
    void solarTick;
    return isSolarDaytime(activeCourierPos.lat, activeCourierPos.lng);
  }, [activeCourierPos.lat, activeCourierPos.lng, solarTick]);

  // Helper to resolve currency symbol
  const resolveCurrency = useCallback(
    (itemCurrency?: string) => itemCurrency || globalCurrencySymbol || t(lang, 'currency'),
    [globalCurrencySymbol, lang]
  );

  // 1. Build 100% of map entries (Deliveries 7 + Pickups 4/5 + Returns/Merchant Returns 15 + Transfer Handoffs)
  const rankedEntries = useMemo<MapEntry[]>(() => {
    const entries: MapEntry[] = [];
    const seenIds = new Set<string>();

    // A. Standard active field tasks (delivery 7, pickup 4/5, merchant_returns 15)
    tasks.forEach((item) => {
      const s = (item.status || '').toLowerCase();
      // Hide completed deliveries (status 8), warehouse-received pickups (status 6), and custody-only regular returns
      if (item.category === 'delivery' && (s === 'delivered' || item.statusId === 8)) return;
      if (item.category === 'pickup' && (s === 'received_at_warehouse' || item.statusId === 6)) return;
      if (item.category === 'returns' && item.statusId !== 15) return;
      if (typeof item.lat !== 'number' || typeof item.lng !== 'number' || Number.isNaN(item.lat) || Number.isNaN(item.lng)) {
        return;
      }

      const kind: MapEntryKind =
        item.category === 'pickup'
          ? 'pickup'
          : item.category === 'merchant_returns' || item.statusId === 15
            ? 'return'
            : 'delivery';

      const distKm =
        typeof item.distanceKm === 'number' && !Number.isNaN(item.distanceKm)
          ? item.distanceKm
          : calculateHaversineKm(activeCourierPos.lat, activeCourierPos.lng, item.lat, item.lng);

      const isMerchantKind = kind === 'pickup' || kind === 'return';
      const shipmentsCount =
        item.shipmentsCount ?? item.batchShipments?.length ?? item.itemsCount ?? 1;

      seenIds.add(item.id);
      entries.push({
        id: item.id,
        kind,
        lat: item.lat,
        lng: item.lng,
        distanceKm: distKm,
        isNearestFlag: Boolean(item.isNearest),
        isApproxLocation: Boolean(item.isApproxLocation),
        rank: 0,
        title: isMerchantKind ? item.merchantName || item.customerName : item.customerName,
        subtitle: item.district || item.merchantName || '',
        trackingNumber: item.batchCode || item.trackingNumber,
        phone: item.customerPhone,
        address: item.address,
        codAmount: item.codAmount,
        isPrepaid: item.isPrepaid,
        shipmentsCount,
        currencySymbol: item.currencySymbol,
        shipment: item,
      });
    });

    // B. Merchant return batches (status 15)
    merchantReturnBatches.forEach((batch) => {
      if (seenIds.has(batch.id)) return;
      if (typeof batch.lat !== 'number' || typeof batch.lng !== 'number' || Number.isNaN(batch.lat) || Number.isNaN(batch.lng)) {
        return;
      }

      const distKm =
        typeof batch.distanceKm === 'number' && !Number.isNaN(batch.distanceKm)
          ? batch.distanceKm
          : calculateHaversineKm(activeCourierPos.lat, activeCourierPos.lng, batch.lat, batch.lng);

      const syntheticShipment: ShipmentTask = {
        id: batch.id,
        trackingNumber: batch.batchCode,
        category: 'merchant_returns',
        status: batch.status,
        statusId: batch.statusId ?? 15,
        isPickupBatch: true,
        batchId: batch.batchId,
        batchCode: batch.batchCode,
        shipmentsCount: batch.shipmentsCount,
        customerName: batch.merchantName,
        customerPhone: batch.merchantPhone,
        address: batch.address,
        district: '',
        lat: batch.lat,
        lng: batch.lng,
        distanceKm: distKm,
        isNearest: batch.isNearest,
        isApproxLocation: batch.isApproxLocation,
        currencySymbol: batch.currencySymbol,
        codAmount: batch.cashToMerchant,
        isPrepaid: batch.cashToMerchant <= 0,
        merchantName: batch.merchantName,
        itemsSummary: `${batch.shipmentsCount}`,
        itemsCount: batch.totalPieces,
      };

      seenIds.add(batch.id);
      entries.push({
        id: batch.id,
        kind: 'return',
        lat: batch.lat,
        lng: batch.lng,
        distanceKm: distKm,
        isNearestFlag: Boolean(batch.isNearest),
        isApproxLocation: Boolean(batch.isApproxLocation),
        rank: 0,
        title: batch.merchantName,
        subtitle: t(lang, 'merchantReturnPinLabel'),
        trackingNumber: batch.batchCode,
        phone: batch.merchantPhone,
        address: batch.address,
        codAmount: batch.cashToMerchant,
        isPrepaid: batch.cashToMerchant <= 0,
        shipmentsCount: batch.shipmentsCount,
        currencySymbol: batch.currencySymbol,
        shipment: syntheticShipment,
      });
    });

    // C. Branch-to-branch Transfer Handoffs (Phase 1 Branch / Phase 2 Live Counterpart Courier)
    transferHandoffs.forEach((h) => {
      if (seenIds.has(h.id)) return;
      const hasCounterpartCoords =
        typeof h.counterpartLat === 'number' &&
        typeof h.counterpartLng === 'number' &&
        !Number.isNaN(h.counterpartLat) &&
        !Number.isNaN(h.counterpartLng);
      const hasBranchCoords =
        typeof h.targetBranchLat === 'number' &&
        typeof h.targetBranchLng === 'number' &&
        !Number.isNaN(h.targetBranchLat) &&
        !Number.isNaN(h.targetBranchLng);

      if (!hasCounterpartCoords && !hasBranchCoords) return;

      const lat = hasCounterpartCoords ? (h.counterpartLat as number) : (h.targetBranchLat as number);
      const lng = hasCounterpartCoords ? (h.counterpartLng as number) : (h.targetBranchLng as number);
      const liveDistKm = calculateHaversineKm(activeCourierPos.lat, activeCourierPos.lng, lat, lng);
      const distKm = hasCounterpartCoords
        ? liveDistKm
        : typeof h.distanceKm === 'number' && !Number.isNaN(h.distanceKm)
          ? h.distanceKm
          : typeof h.distanceMeters === 'number' && !Number.isNaN(h.distanceMeters)
            ? h.distanceMeters / 1000
            : liveDistKm;

      const effectivePhase: 1 | 2 = hasCounterpartCoords ? 2 : 1;
      const hasCounterpartAssigned = Boolean(
        hasCounterpartCoords || h.phase === 2 || h.counterpartName || h.counterpartCourierId
      );
      const isMeeting =
        hasCounterpartAssigned && (Boolean(h.isMeetingPoint) || liveDistKm <= 0.3 || distKm <= 0.3);

      const enrichedHandoff: TransferHandoff = {
        ...h,
        phase: effectivePhase,
        distanceKm: distKm,
        isMeetingPoint: isMeeting,
      };

      const shipmentsCount = Math.max(h.shipmentsCount || 0, h.shipments?.length || 0, 1);

      seenIds.add(h.id);
      entries.push({
        id: h.id,
        kind: 'handoff',
        lat,
        lng,
        distanceKm: distKm,
        isNearestFlag: Boolean(h.isNearest),
        isApproxLocation: Boolean(h.isApproxLocation),
        rank: 0,
        title:
          effectivePhase === 2
            ? h.counterpartName || t(lang, 'transferPhaseCourierLabel')
            : h.targetBranchName || t(lang, 'transferPhaseBranchLabel'),
        subtitle:
          effectivePhase === 2
            ? h.counterpartBranchName || h.targetBranchName || t(lang, 'transferPhaseCourierLabel')
            : t(lang, 'transferPhaseBranchLabel'),
        trackingNumber: h.trackingNumber,
        phone: h.counterpartPhone || h.targetBranchPhone || '',
        address: h.targetBranchAddress || h.targetBranchName || '',
        codAmount: 0,
        isPrepaid: true,
        shipmentsCount,
        currencySymbol: h.currencySymbol,
        handoff: enrichedHandoff,
      });
    });

    // Sort nearest-to-farthest (honor explicit is_nearest if equal/provided)
    entries.sort((a, b) => {
      if (a.isNearestFlag !== b.isNearestFlag) {
        return a.isNearestFlag ? -1 : 1;
      }
      return a.distanceKm - b.distanceKm;
    });

    return entries.map((entry, idx) => ({
      ...entry,
      rank: idx + 1,
    }));
  }, [tasks, merchantReturnBatches, transferHandoffs, activeCourierPos.lat, activeCourierPos.lng, lang]);

  // Active meeting-point handoff alert (<= 300m)
  const activeMeetingHandoff = useMemo(() => {
    return rankedEntries.find((e) => e.kind === 'handoff' && e.handoff?.isMeetingPoint)?.handoff || null;
  }, [rankedEntries]);

  // Receiver handoffs awaiting final receipt confirmation (awaiting_my_receive_confirm === true)
  const awaitingReceiveHandoffs = useMemo(() => {
    return transferHandoffs.filter((h) => h.role === 'receiver' && h.awaitingMyReceiveConfirm);
  }, [transferHandoffs]);

  const branchTargetDistKm = useMemo(() => {
    if (!branchTarget) return null;
    if (typeof branchTarget.distanceKm === 'number' && Number.isFinite(branchTarget.distanceKm)) {
      return branchTarget.distanceKm;
    }
    if (
      typeof branchTarget.lat === 'number' &&
      typeof branchTarget.lng === 'number' &&
      !Number.isNaN(branchTarget.lat) &&
      !Number.isNaN(branchTarget.lng)
    ) {
      return calculateHaversineKm(
        activeCourierPos.lat,
        activeCourierPos.lng,
        branchTarget.lat,
        branchTarget.lng
      );
    }
    return null;
  }, [branchTarget, activeCourierPos.lat, activeCourierPos.lng]);

  // Resolve currently focused entry
  const selectedEntry = useMemo(() => {
    if (rankedEntries.length === 0) return null;
    if (navigatingEntryId) {
      const navMatch = rankedEntries.find((r) => r.id === navigatingEntryId);
      if (navMatch) return navMatch;
    }
    if (selectionMode === 'manual' && manualEntryId) {
      const manualMatch = rankedEntries.find((r) => r.id === manualEntryId);
      if (manualMatch) return manualMatch;
    }
    return rankedEntries[0];
  }, [rankedEntries, selectionMode, manualEntryId, navigatingEntryId]);

  const selectEntry = useCallback((entry: MapEntry, flyToPin = true) => {
    setSelectionMode('manual');
    setManualEntryId(entry.id);
    if (flyToPin && mapInstanceRef.current) {
      mapInstanceRef.current.flyTo([entry.lat, entry.lng], Math.max(mapInstanceRef.current.getZoom(), 15), {
        duration: 0.65,
      });
    }
    const cardEl = cardRefs.current.get(entry.id);
    if (cardEl) {
      cardEl.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
    }
  }, []);

  // Honor external focus request from Tasks / Pickup / Branch Transfer / Merchant Returns
  useEffect(() => {
    if (!focusedTaskId) return;
    const target = rankedEntries.find((r) => r.id === focusedTaskId);
    if (target) {
      setSelectionMode('manual');
      setManualEntryId(target.id);
      if (mapInstanceRef.current) {
        mapInstanceRef.current.flyTo([target.lat, target.lng], 16, {
          duration: 0.7,
        });
      }
      window.setTimeout(() => {
        cardRefs.current
          .get(target.id)
          ?.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
      }, 120);
    }
    onClearFocusedTask?.();
  }, [focusedTaskId, rankedEntries, onClearFocusedTask]);

  // Clear active navigation or manual selection if the target entry is removed (e.g., confirmed transfer receipt)
  useEffect(() => {
    if (navigatingEntryId && !rankedEntries.some((r) => r.id === navigatingEntryId)) {
      setNavigatingEntryId(null);
      setOsrmRoute(null);
      stopNavSpeech();
    }
    if (manualEntryId && !rankedEntries.some((r) => r.id === manualEntryId)) {
      setManualEntryId(null);
      setSelectionMode('auto');
    }
  }, [rankedEntries, navigatingEntryId, manualEntryId]);

  // Auto-focus map onto branch_target when should_return_to_branch becomes true
  useEffect(() => {
    if (
      shouldReturnToBranch &&
      branchTarget &&
      typeof branchTarget.lat === 'number' &&
      typeof branchTarget.lng === 'number' &&
      !autoReturnFocusedRef.current &&
      mapInstanceRef.current &&
      !isNavigating
    ) {
      autoReturnFocusedRef.current = true;
      mapInstanceRef.current.flyTo([branchTarget.lat, branchTarget.lng], 14, {
        duration: 0.8,
      });
    } else if (!shouldReturnToBranch) {
      autoReturnFocusedRef.current = false;
    }
  }, [shouldReturnToBranch, branchTarget, isNavigating]);

  // Track heading changes from courierLocation
  useEffect(() => {
    if (typeof activeCourierPos.heading === 'number' && !Number.isNaN(activeCourierPos.heading)) {
      setLiveHeading(activeCourierPos.heading);
    } else if (prevGpsRef.current) {
      const movedKm = calculateHaversineKm(
        prevGpsRef.current.lat,
        prevGpsRef.current.lng,
        activeCourierPos.lat,
        activeCourierPos.lng
      );
      if (movedKm > 0.008) {
        setLiveHeading(
          computeBearingDeg(
            prevGpsRef.current.lat,
            prevGpsRef.current.lng,
            activeCourierPos.lat,
            activeCourierPos.lng
          )
        );
      }
    }
    prevGpsRef.current = { lat: activeCourierPos.lat, lng: activeCourierPos.lng };
  }, [activeCourierPos.lat, activeCourierPos.lng, activeCourierPos.heading]);

  // 2. Initialize Leaflet Map once (attributionControl: false)
  useEffect(() => {
    if (!mapContainerRef.current || mapInstanceRef.current) return;

    const map = L.map(mapContainerRef.current, {
      center: [activeCourierPos.lat, activeCourierPos.lng],
      zoom: 13,
      zoomControl: false,
      attributionControl: false,
    });

    const markersGroup = L.layerGroup().addTo(map);
    const spiderfyGroup = L.layerGroup().addTo(map);

    markersLayerGroupRef.current = markersGroup;
    spiderfyLayerGroupRef.current = spiderfyGroup;
    mapInstanceRef.current = map;

    const handleZoomOrMove = () => {
      setClusterVersion((v) => v + 1);
    };
    const handleMapClick = () => {
      setSpiderfiedClusterKey(null);
    };
    const handleDragStart = () => {
      if (isNavigatingRef.current) {
        setCameraFollowEnabled(false);
      }
    };

    map.on('zoomend', () => {
      setSpiderfiedClusterKey(null);
      handleZoomOrMove();
    });
    map.on('click', handleMapClick);
    map.on('dragstart', handleDragStart);

    return () => {
      map.off('zoomend');
      map.off('click', handleMapClick);
      map.off('dragstart', handleDragStart);
      map.remove();
      mapInstanceRef.current = null;
      tileLayerRef.current = null;
      courierMarkerRef.current = null;
      branchMarkerRef.current = null;
      markersLayerGroupRef.current = null;
      spiderfyLayerGroupRef.current = null;
      entryMarkersRef.current.clear();
      routeGlowLayerRef.current = null;
      routeMainLayerRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 3. Esri ArcGIS World Street Map + automatic OSM fallback on tileerror
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map) return;

    if (tileLayerRef.current) {
      map.removeLayer(tileLayerRef.current);
      tileLayerRef.current = null;
    }

    const url = tileSource === 'esri' ? ESRI_STREET_URL : OSM_FALLBACK_URL;
    const layer = L.tileLayer(url, {
      maxZoom: 19,
      subdomains: tileSource === 'osm' ? ['a', 'b', 'c'] : [],
    });

    let errorHits = 0;
    layer.on('tileerror', () => {
      errorHits += 1;
      if (tileSource === 'esri' && errorHits >= 2) {
        setTileSource('osm');
      }
    });

    layer.addTo(map);
    tileLayerRef.current = layer;
  }, [tileSource]);

  // 4. Apply Midnight Navy filter ONLY to .leaflet-tile-pane via ws-map-night-tiles during solar night
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map) return;
    const tilePane = map.getPane('tilePane');
    if (!tilePane) return;
    if (isDaytime) {
      tilePane.classList.remove('ws-map-night-tiles');
    } else {
      tilePane.classList.add('ws-map-night-tiles');
    }
  }, [isDaytime, tileSource]);

  // Keep mutable navigation refs in sync for Leaflet event handlers & Wake Lock
  useEffect(() => {
    isNavigatingRef.current = isNavigating;
  }, [isNavigating]);

  useEffect(() => {
    cameraFollowRef.current = cameraFollowEnabled;
  }, [cameraFollowEnabled]);

  useEffect(() => {
    liveHeadingRef.current = liveHeading;
  }, [liveHeading]);

  // Stop speech cleanly if screen unmounts
  useEffect(() => {
    return () => {
      stopNavSpeech();
    };
  }, []);

  // Screen Wake Lock API: keep screen awake while navigating, release immediately on exit/unmount
  useEffect(() => {
    if (!isNavigating) {
      if (wakeLockRef.current) {
        wakeLockRef.current.release().catch(() => {});
        wakeLockRef.current = null;
      }
      return;
    }

    let cancelled = false;
    const acquireWakeLock = async () => {
      try {
        const navAny = navigator as Navigator & {
          wakeLock?: { request?: (type: 'screen') => Promise<{ release: () => Promise<void> }> };
        };
        if (navAny?.wakeLock?.request && !cancelled) {
          const sentinel = await navAny.wakeLock.request('screen');
          if (cancelled) {
            sentinel.release().catch(() => {});
          } else {
            wakeLockRef.current = sentinel;
          }
        }
      } catch {
        // Wake Lock API unsupported or blocked by battery saver — fail silently
      }
    };

    acquireWakeLock();

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible' && isNavigatingRef.current) {
        acquireWakeLock();
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      if (wakeLockRef.current) {
        wakeLockRef.current.release().catch(() => {});
        wakeLockRef.current = null;
      }
    };
  }, [isNavigating]);

  // 5. High-accuracy GPS watchPosition during Live Navigation Mode
  useEffect(() => {
    if (!isNavigating) {
      setNavGpsPoint(null);
      return;
    }

    if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
      return;
    }

    const watchId = navigator.geolocation.watchPosition(
      (position) => {
        const nextPt: GeoPoint = {
          lat: position.coords.latitude,
          lng: position.coords.longitude,
          accuracy: position.coords.accuracy,
          heading: position.coords.heading,
          speed: position.coords.speed,
          timestamp: position.timestamp,
        };
        setNavGpsPoint(nextPt);

        if (
          mapInstanceRef.current &&
          cameraFollowRef.current &&
          Date.now() > navFitGraceUntilRef.current
        ) {
          mapInstanceRef.current.panTo([nextPt.lat, nextPt.lng], {
            animate: true,
            duration: 0.55,
          });
          lastFollowedPosRef.current = { lat: nextPt.lat, lng: nextPt.lng };
        }
      },
      () => {},
      {
        enableHighAccuracy: true,
        maximumAge: 2000,
        timeout: 12000,
      }
    );

    return () => {
      navigator.geolocation.clearWatch(watchId);
    };
  }, [isNavigating]);

  // Smoothly pan camera with parent-provided courierLocation updates while following
  useEffect(() => {
    if (!isNavigating || !cameraFollowEnabled || !mapInstanceRef.current) return;
    const prev = lastFollowedPosRef.current;
    if (prev) {
      const movedKm = calculateHaversineKm(
        prev.lat,
        prev.lng,
        activeCourierPos.lat,
        activeCourierPos.lng
      );
      if (movedKm < 0.005) return;
    } else if (Date.now() <= navFitGraceUntilRef.current) {
      lastFollowedPosRef.current = { lat: activeCourierPos.lat, lng: activeCourierPos.lng };
      return;
    }

    lastFollowedPosRef.current = { lat: activeCourierPos.lat, lng: activeCourierPos.lng };
    if (Date.now() <= navFitGraceUntilRef.current) return;

    mapInstanceRef.current.panTo([activeCourierPos.lat, activeCourierPos.lng], {
      animate: true,
      duration: 0.55,
    });
  }, [isNavigating, cameraFollowEnabled, activeCourierPos.lat, activeCourierPos.lng]);

  // 6. Fetch real OSRM driving route + turn-by-turn steps when entering Live Navigation Mode
  const fetchOsrmRoute = useCallback(
    async (
      fromLat: number,
      fromLng: number,
      targetLat: number,
      targetLng: number,
      options?: { fitBounds?: boolean; isReroute?: boolean }
    ) => {
      const shouldFit = options?.fitBounds !== false;
      const isRerouteCall = Boolean(options?.isReroute);

      if (isRerouteCall) {
        setIsRerouting(true);
      } else {
        setRouteLoading(true);
      }

      if (liveHeadingRef.current === 0) {
        setLiveHeading(computeBearingDeg(fromLat, fromLng, targetLat, targetLng));
      }

      try {
        const url = `https://router.project-osrm.org/route/v1/driving/${fromLng},${fromLat};${targetLng},${targetLat}?overview=full&geometries=geojson&steps=true`;
        const res = await fetch(url);
        if (!res.ok) throw new Error('OSRM failed');
        const json = await res.json();
        const route = json?.routes?.[0];
        const rawCoords: Array<[number, number]> = route?.geometry?.coordinates || [];
        if (rawCoords.length < 2) throw new Error('No geometry');

        const leafletCoords: Array<[number, number]> = rawCoords.map(([lng, lat]) => [lat, lng]);
        const distanceKm = (route.distance || 0) / 1000;
        const durationMin = Math.max(1, Math.round((route.duration || 0) / 60));
        const steps = parseOsrmSteps(route);

        setOsrmRoute({
          coords: leafletCoords,
          distanceKm,
          durationMin,
          steps,
          isFallback: false,
        });

        if (shouldFit && mapInstanceRef.current) {
          navFitGraceUntilRef.current = Date.now() + 2500;
          mapInstanceRef.current.fitBounds(L.latLngBounds(leafletCoords), {
            paddingTopLeft: [44, 165],
            paddingBottomRight: [44, 195],
            maxZoom: 16,
            animate: true,
          });
        }
      } catch {
        const distKm = calculateHaversineKm(fromLat, fromLng, targetLat, targetLng);
        setOsrmRoute({
          coords: [
            [fromLat, fromLng],
            [targetLat, targetLng],
          ],
          distanceKm: distKm,
          durationMin: estimateMinutes(distKm),
          steps: [],
          isFallback: true,
        });

        if (shouldFit && mapInstanceRef.current) {
          navFitGraceUntilRef.current = Date.now() + 2500;
          mapInstanceRef.current.fitBounds(
            L.latLngBounds([
              [fromLat, fromLng],
              [targetLat, targetLng],
            ]),
            {
              paddingTopLeft: [44, 165],
              paddingBottomRight: [44, 195],
              maxZoom: 15,
              animate: true,
            }
          );
        }
      } finally {
        setRouteLoading(false);
        setIsRerouting(false);
        reroutingInFlightRef.current = false;
      }
    },
    []
  );

  const handleStartNavigation = (entry: MapEntry) => {
    stopNavSpeech();
    lastSpokenKeyRef.current = '';
    lastRerouteAtRef.current = Date.now();
    navFitGraceUntilRef.current = Date.now() + 3000;
    lastFollowedPosRef.current = { lat: activeCourierPos.lat, lng: activeCourierPos.lng };
    reroutingInFlightRef.current = false;
    setCameraFollowEnabled(true);
    setNavigatingEntryId(entry.id);
    setSpiderfiedClusterKey(null);
    fetchOsrmRoute(activeCourierPos.lat, activeCourierPos.lng, entry.lat, entry.lng, {
      fitBounds: true,
      isReroute: false,
    });
  };

  const handleEndNavigation = () => {
    stopNavSpeech();
    lastSpokenKeyRef.current = '';
    reroutingInFlightRef.current = false;
    lastFollowedPosRef.current = null;
    setIsRerouting(false);
    setCameraFollowEnabled(true);
    setNavigatingEntryId(null);
    setOsrmRoute(null);
    if (mapInstanceRef.current && rankedEntries.length > 0) {
      const pts: Array<[number, number]> = [
        [activeCourierPos.lat, activeCourierPos.lng],
        ...rankedEntries.map((r) => [r.lat, r.lng] as [number, number]),
      ];
      mapInstanceRef.current.fitBounds(L.latLngBounds(pts), {
        paddingTopLeft: [40, 100],
        paddingBottomRight: [40, 230],
        maxZoom: 14,
        animate: true,
      });
    }
  };

  // Unified live navigation telemetry (shared between top green banner & destination pin badge)
  const navTelemetry = useMemo(() => {
    if (!isNavigating || !selectedEntry) {
      return {
        offRouteMeters: 0,
        remainingKm: selectedEntry?.distanceKm ?? 0,
        etaMin: estimateMinutes(selectedEntry?.distanceKm ?? 0),
        activeTurn: null,
      };
    }

    const directKm = calculateHaversineKm(
      activeCourierPos.lat,
      activeCourierPos.lng,
      selectedEntry.lat,
      selectedEntry.lng
    );

    if (osrmRoute && !osrmRoute.isFallback && osrmRoute.coords.length >= 2) {
      const progress = analyzeRouteProgress(
        activeCourierPos.lat,
        activeCourierPos.lng,
        osrmRoute.coords
      );
      const remainingKm = Math.max(0, progress.remainingKm);
      const etaMin =
        osrmRoute.durationMin > 0
          ? Math.max(1, Math.round(osrmRoute.durationMin * (1 - progress.progressFraction)))
          : estimateMinutes(remainingKm);
      const activeTurn = resolveActiveTurn(osrmRoute.steps, remainingKm * 1000, lang);
      return {
        offRouteMeters: progress.offRouteMeters,
        remainingKm,
        etaMin,
        activeTurn,
      };
    }

    const activeTurn = resolveActiveTurn([], directKm * 1000, lang);
    return {
      offRouteMeters: 0,
      remainingKm: directKm,
      etaMin: estimateMinutes(directKm),
      activeTurn,
    };
  }, [isNavigating, selectedEntry, osrmRoute, activeCourierPos.lat, activeCourierPos.lng, lang]);

  const liveNavDistanceKm = navTelemetry.remainingKm;
  const liveNavEtaMin = navTelemetry.etaMin;
  const activeTurn = navTelemetry.activeTurn;
  // Quantized distance key so destination marker badge stays unified without excessive redraws
  const navBadgeDistKey = isNavigating ? Math.round(liveNavDistanceKm * 20) / 20 : null;

  // Smart throttled auto-reroute: ONLY if courier deviates > 60m AND >= 15s since last reroute
  useEffect(() => {
    if (
      !isNavigating ||
      !selectedEntry ||
      !osrmRoute ||
      osrmRoute.isFallback ||
      osrmRoute.coords.length < 2
    ) {
      return;
    }

    if (navTelemetry.offRouteMeters > 60) {
      const now = Date.now();
      if (!reroutingInFlightRef.current && now - lastRerouteAtRef.current >= 15_000) {
        lastRerouteAtRef.current = now;
        reroutingInFlightRef.current = true;
        fetchOsrmRoute(
          activeCourierPos.lat,
          activeCourierPos.lng,
          selectedEntry.lat,
          selectedEntry.lng,
          { fitBounds: false, isReroute: true }
        );
      }
    }
  }, [
    isNavigating,
    selectedEntry,
    osrmRoute,
    navTelemetry.offRouteMeters,
    activeCourierPos.lat,
    activeCourierPos.lng,
    fetchOsrmRoute,
  ]);

  // Optional Arabic / English voice guidance via Web Speech API when approaching each maneuver
  useEffect(() => {
    if (!isNavigating || !voiceEnabled || !activeTurn || routeLoading) return;
    if (lastSpokenKeyRef.current === activeTurn.announcementKey) return;
    lastSpokenKeyRef.current = activeTurn.announcementKey;
    speakNavInstruction(activeTurn.instruction, lang);
  }, [isNavigating, voiceEnabled, activeTurn, routeLoading, lang]);

  // 7. Courier Marker: Pulse ring #0EA5E9 + Rotating Directional Cone + upright 🛵 emoji; moved cleanly via setLatLng
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map) return;

    if (!courierMarkerRef.current) {
      const courierIcon = L.divIcon({
        className: 'ws-courier-pin-wrapper',
        iconSize: [72, 72],
        iconAnchor: [36, 36],
        html: `
          <div style="position:relative;width:72px;height:72px;display:flex;align-items:center;justify-content:center;">
            <div class="ws-pulse-ring" style="position:absolute;width:48px;height:48px;border-radius:9999px;background:rgba(14,165,233,0.32);border:2px solid rgba(14,165,233,0.55);"></div>
            <div class="ws-courier-heading-ring" style="position:absolute;inset:0;transform:rotate(0deg);transition:transform 0.35s ease;pointer-events:none;">
              <div style="position:absolute;top:2px;left:50%;transform:translateX(-50%);width:0;height:0;border-left:14px solid transparent;border-right:14px solid transparent;border-bottom:24px solid rgba(56,189,248,0.34);filter:blur(0.5px);"></div>
              <div style="position:absolute;top:1px;left:50%;transform:translateX(-50%);width:0;height:0;border-left:7px solid transparent;border-right:7px solid transparent;border-bottom:12px solid #0284C7;filter:drop-shadow(0 0 2px #FFFFFF);"></div>
            </div>
            <div style="position:relative;z-index:2;width:36px;height:36px;border-radius:9999px;background:#0EA5E9;border:3px solid #FFFFFF;box-shadow:0 4px 18px rgba(14,165,233,0.8);display:flex;align-items:center;justify-content:center;font-size:19px;line-height:1;transform:rotate(0deg);">
              <span>🛵</span>
              <span style="position:absolute;top:-3px;right:-3px;width:11px;height:11px;border-radius:9999px;background:#10B981;border:2px solid #FFFFFF;box-shadow:0 0 6px #10B981;"></span>
            </div>
          </div>
        `,
      });

      courierMarkerRef.current = L.marker([activeCourierPos.lat, activeCourierPos.lng], {
        icon: courierIcon,
        zIndexOffset: 1200,
      }).addTo(map);
    } else {
      courierMarkerRef.current.setLatLng([activeCourierPos.lat, activeCourierPos.lng]);
    }
  }, [activeCourierPos.lat, activeCourierPos.lng]);

  // Rotate ONLY the courier directional cone smoothly while keeping the map & 🛵 upright
  useEffect(() => {
    const markerEl = courierMarkerRef.current?.getElement();
    if (!markerEl) return;
    const headingRing = markerEl.querySelector('.ws-courier-heading-ring') as HTMLElement | null;
    if (!headingRing) return;
    headingRing.style.transform = `rotate(${Math.round(liveHeading)}deg)`;
    headingRing.style.opacity = isNavigating ? '1' : '0.82';
  }, [liveHeading, isNavigating]);

  // 8. Branch Target Marker (🏢 Navy square with gold border) + Phase 1 transfer branch markers
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map) return;

    if (branchMarkerRef.current) {
      map.removeLayer(branchMarkerRef.current);
      branchMarkerRef.current = null;
    }

    if (
      branchTarget &&
      typeof branchTarget.lat === 'number' &&
      typeof branchTarget.lng === 'number' &&
      !Number.isNaN(branchTarget.lat) &&
      !Number.isNaN(branchTarget.lng)
    ) {
      const branchEntry: MapEntry = {
        id: 'branch-target',
        kind: 'branch',
        lat: branchTarget.lat,
        lng: branchTarget.lng,
        distanceKm:
          typeof branchTarget.distanceKm === 'number'
            ? branchTarget.distanceKm
            : calculateHaversineKm(
                activeCourierPos.lat,
                activeCourierPos.lng,
                branchTarget.lat,
                branchTarget.lng
              ),
        isNearestFlag: false,
        isApproxLocation: false,
        rank: 0,
        title: branchTarget.name,
        subtitle: branchTarget.address || '',
        trackingNumber: branchTarget.name,
        phone: branchTarget.phone || '',
        address: branchTarget.address || '',
        codAmount: 0,
        isPrepaid: true,
        shipmentsCount: 0,
        branch: branchTarget,
      };

      const marker = L.marker([branchTarget.lat, branchTarget.lng], {
        icon: buildEntryDivIcon(branchEntry, shouldReturnToBranch, lang),
        zIndexOffset: shouldReturnToBranch ? 950 : 600,
      }).addTo(map);

      const gMapsHref = buildGoogleMapsUrl(branchTarget.lat, branchTarget.lng, branchTarget.address);
      marker.bindPopup(
        `<div dir="${lang === 'ar' ? 'rtl' : 'ltr'}" style="min-width:190px;font-family:Cairo,system-ui,sans-serif;color:#0F172A;padding:2px 0;">
          <div style="font-size:13px;font-weight:800;margin-bottom:4px;">🏢 ${escapeHtml(
            t(lang, 'yourBranchPrefix', { name: branchTarget.name })
          )}</div>
          ${
            branchTarget.address
              ? `<div style="font-size:11px;color:#475569;margin-bottom:8px;">${escapeHtml(branchTarget.address)}</div>`
              : ''
          }
          <a href="${escapeHtml(gMapsHref)}" target="_blank" rel="noopener noreferrer" style="display:block;text-align:center;padding:7px 10px;border-radius:10px;background:#0F172A;color:#FDE68A;border:1px solid #F59E0B;font-size:11px;font-weight:800;text-decoration:none;">
            ${escapeHtml(t(lang, 'goToBranchShortBtn'))}
          </a>
        </div>`,
        { offset: [0, -32] }
      );

      branchMarkerRef.current = marker;
    }
  }, [branchTarget, shouldReturnToBranch, lang, activeCourierPos.lat, activeCourierPos.lng]);

  // 9. Render Clustered + Spiderfied Task Pins (100% of tasks)
  useEffect(() => {
    const map = mapInstanceRef.current;
    const markersGroup = markersLayerGroupRef.current;
    const spiderfyGroup = spiderfyLayerGroupRef.current;
    if (!map || !markersGroup || !spiderfyGroup) return;

    markersGroup.clearLayers();
    spiderfyGroup.clearLayers();
    entryMarkersRef.current.clear();

    const visibleEntries = isNavigating && selectedEntry ? [selectedEntry] : rankedEntries;

    // Also render Phase-1 target branch pins for any Phase-2 transfer handoffs that have both branch & counterpart coords
    if (!isNavigating) {
      transferHandoffs.forEach((h) => {
        if (
          typeof h.targetBranchLat === 'number' &&
          typeof h.targetBranchLng === 'number' &&
          typeof h.counterpartLat === 'number' &&
          typeof h.counterpartLng === 'number'
        ) {
          const branchPinEntry: MapEntry = {
            id: `${h.id}-branch`,
            kind: 'branch',
            lat: h.targetBranchLat,
            lng: h.targetBranchLng,
            distanceKm: calculateHaversineKm(
              activeCourierPos.lat,
              activeCourierPos.lng,
              h.targetBranchLat,
              h.targetBranchLng
            ),
            isNearestFlag: false,
            isApproxLocation: false,
            rank: 0,
            title: h.targetBranchName || t(lang, 'transferPhaseBranchLabel'),
            subtitle: h.targetBranchAddress || '',
            trackingNumber: h.trackingNumber,
            phone: h.targetBranchPhone || '',
            address: h.targetBranchAddress || '',
            codAmount: 0,
            isPrepaid: true,
            shipmentsCount: 1,
          };
          L.marker([h.targetBranchLat, h.targetBranchLng], {
            icon: buildEntryDivIcon(branchPinEntry, false, lang),
            zIndexOffset: 420,
          }).addTo(markersGroup);
        }
      });
    }

    // Pixel clustering
    const CLUSTER_RADIUS_PX = 46;
    interface ClusterBucket {
      key: string;
      entries: MapEntry[];
      centerLat: number;
      centerLng: number;
      point: L.Point;
    }

    const clusters: ClusterBucket[] = [];

    if (isNavigating) {
      visibleEntries.forEach((entry) => {
        clusters.push({
          key: entry.id,
          entries: [entry],
          centerLat: entry.lat,
          centerLng: entry.lng,
          point: map.latLngToLayerPoint([entry.lat, entry.lng]),
        });
      });
    } else {
      visibleEntries.forEach((entry) => {
        const pt = map.latLngToLayerPoint([entry.lat, entry.lng]);
        let matchedBucket: ClusterBucket | null = null;
        for (const bucket of clusters) {
          const distPx = pt.distanceTo(bucket.point);
          if (distPx <= CLUSTER_RADIUS_PX) {
            matchedBucket = bucket;
            break;
          }
        }
        if (matchedBucket) {
          matchedBucket.entries.push(entry);
          const len = matchedBucket.entries.length;
          matchedBucket.centerLat =
            matchedBucket.entries.reduce((acc, e) => acc + e.lat, 0) / len;
          matchedBucket.centerLng =
            matchedBucket.entries.reduce((acc, e) => acc + e.lng, 0) / len;
          matchedBucket.point = map.latLngToLayerPoint([
            matchedBucket.centerLat,
            matchedBucket.centerLng,
          ]);
        } else {
          clusters.push({
            key: `cl-${entry.id}`,
            entries: [entry],
            centerLat: entry.lat,
            centerLng: entry.lng,
            point: pt,
          });
        }
      });
    }

    const renderSingleMarker = (
      entry: MapEntry,
      lat: number,
      lng: number,
      targetGroup: L.LayerGroup,
      zBoost = 0
    ) => {
      const isSelected = selectedEntry?.id === entry.id;
      const unifiedOverride = isNavigating && isSelected ? liveNavDistanceKm : undefined;
      const marker = L.marker([lat, lng], {
        icon: buildEntryDivIcon(entry, isSelected, lang, unifiedOverride),
        zIndexOffset: (isSelected ? 800 : 400 - entry.rank) + zBoost,
      }).addTo(targetGroup);

      marker.on('click', (ev) => {
        L.DomEvent.stopPropagation(ev);
        if (isNavigating) return;
        selectEntry(entry, true);
      });

      entryMarkersRef.current.set(entry.id, marker);
    };

    clusters.forEach((bucket) => {
      if (bucket.entries.length === 1) {
        const entry = bucket.entries[0];
        renderSingleMarker(entry, entry.lat, entry.lng, markersGroup);
        return;
      }

      const stableKey = bucket.entries
        .map((e) => e.id)
        .sort()
        .join('|');
      const isSpiderfied = spiderfiedClusterKey === stableKey;

      if (isSpiderfied) {
        const centerPt = map.latLngToLayerPoint([bucket.centerLat, bucket.centerLng]);
        const count = bucket.entries.length;
        const radiusPx = Math.min(92, Math.max(52, 34 + count * 6));

        // Center hub dot
        L.circleMarker([bucket.centerLat, bucket.centerLng], {
          radius: 5,
          color: '#FFFFFF',
          weight: 2,
          fillColor: '#0EA5E9',
          fillOpacity: 1,
        }).addTo(spiderfyGroup);

        bucket.entries.forEach((entry, idx) => {
          const angle = (2 * Math.PI * idx) / count - Math.PI / 2;
          const legPt = L.point(
            centerPt.x + radiusPx * Math.cos(angle),
            centerPt.y + radiusPx * Math.sin(angle)
          );
          const legLatLng = map.layerPointToLatLng(legPt);

          L.polyline(
            [
              [bucket.centerLat, bucket.centerLng],
              [legLatLng.lat, legLatLng.lng],
            ],
            {
              color: '#38BDF8',
              weight: 2,
              opacity: 0.85,
              dashArray: '4, 5',
            }
          ).addTo(spiderfyGroup);

          renderSingleMarker(entry, legLatLng.lat, legLatLng.lng, spiderfyGroup, 350);
        });
        return;
      }

      // Render Gradient Cluster Capsule (e.g. 📦 4)
      const count = bucket.entries.length;
      const containsSelected = bucket.entries.some((e) => e.id === selectedEntry?.id);
      const clusterIcon = L.divIcon({
        className: 'ws-cluster-pin-wrapper',
        iconSize: [0, 0],
        iconAnchor: [0, 0],
        html: `
          <div style="display:flex;align-items:center;justify-content:center;transform:translate(-50%,-50%);cursor:pointer;">
            <div style="padding:5px 12px;border-radius:9999px;background:linear-gradient(135deg,#0EA5E9 0%,#2563EB 52%,#7C3AED 100%);border:2.5px solid ${containsSelected ? '#FDE047' : '#FFFFFF'};box-shadow:0 8px 22px rgba(15,23,42,0.55);color:#FFFFFF;font-family:Outfit,Cairo,sans-serif;font-size:13px;font-weight:800;display:inline-flex;align-items:center;gap:5px;white-space:nowrap;">
              <span style="font-size:14px;line-height:1;">📦</span>
              <span>${count}</span>
            </div>
          </div>
        `,
      });

      const clusterMarker = L.marker([bucket.centerLat, bucket.centerLng], {
        icon: clusterIcon,
        zIndexOffset: containsSelected ? 750 : 500,
      }).addTo(markersGroup);

      clusterMarker.on('click', (ev) => {
        L.DomEvent.stopPropagation(ev);
        // Check geographic spread; if tightly packed or zoomed in, spiderfy immediately
        const bounds = L.latLngBounds(bucket.entries.map((e) => [e.lat, e.lng] as [number, number]));
        const sw = bounds.getSouthWest();
        const ne = bounds.getNorthEast();
        const spreadKm = calculateHaversineKm(sw.lat, sw.lng, ne.lat, ne.lng);
        if (spreadKm <= 0.45 || map.getZoom() >= 14) {
          setSpiderfiedClusterKey(stableKey);
        } else {
          map.fitBounds(bounds, {
            paddingTopLeft: [50, 110],
            paddingBottomRight: [50, 220],
            maxZoom: 16,
            animate: true,
          });
        }
      });
    });

    // Fit map once on first load
    if (
      !initialFitDoneRef.current &&
      !isNavigating &&
      (rankedEntries.length > 0 ||
        (branchTarget &&
          typeof branchTarget.lat === 'number' &&
          typeof branchTarget.lng === 'number'))
    ) {
      initialFitDoneRef.current = true;
      const pts: Array<[number, number]> = [
        [activeCourierPos.lat, activeCourierPos.lng],
        ...rankedEntries.map((r) => [r.lat, r.lng] as [number, number]),
      ];
      if (
        branchTarget &&
        typeof branchTarget.lat === 'number' &&
        typeof branchTarget.lng === 'number'
      ) {
        pts.push([branchTarget.lat, branchTarget.lng]);
      }
      map.fitBounds(L.latLngBounds(pts), {
        paddingTopLeft: [40, 100],
        paddingBottomRight: [40, 240],
        maxZoom: 14,
      });
    }
  }, [
    rankedEntries,
    selectedEntry,
    isNavigating,
    navBadgeDistKey,
    lang,
    activeCourierPos.lat,
    activeCourierPos.lng,
    transferHandoffs,
    branchTarget,
    spiderfiedClusterKey,
    clusterVersion,
    selectEntry,
  ]);

  // 10. Draw Route Polyline (OSRM during Active Nav OR dashed guide line in selection mode)
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map) return;

    if (routeGlowLayerRef.current) {
      map.removeLayer(routeGlowLayerRef.current);
      routeGlowLayerRef.current = null;
    }
    if (routeMainLayerRef.current) {
      map.removeLayer(routeMainLayerRef.current);
      routeMainLayerRef.current = null;
    }

    if (!selectedEntry) {
      if (
        shouldReturnToBranch &&
        branchTarget &&
        typeof branchTarget.lat === 'number' &&
        typeof branchTarget.lng === 'number'
      ) {
        routeMainLayerRef.current = L.polyline(
          [
            [activeCourierPos.lat, activeCourierPos.lng],
            [branchTarget.lat, branchTarget.lng],
          ],
          {
            color: '#F59E0B',
            weight: 3.5,
            opacity: 0.9,
            dashArray: '8, 10',
            lineCap: 'round',
          }
        ).addTo(map);
      }
      return;
    }

    if (isNavigating && osrmRoute && osrmRoute.coords.length >= 2) {
      if (osrmRoute.isFallback) {
        routeMainLayerRef.current = L.polyline(osrmRoute.coords, {
          color: '#10B981',
          weight: 4,
          opacity: 0.9,
          dashArray: '8, 10',
          lineCap: 'round',
        }).addTo(map);
      } else {
        routeGlowLayerRef.current = L.polyline(osrmRoute.coords, {
          color: '#10B981',
          weight: 12,
          opacity: 0.28,
          lineCap: 'round',
          lineJoin: 'round',
        }).addTo(map);

        routeMainLayerRef.current = L.polyline(osrmRoute.coords, {
          color: '#34D399',
          weight: 5,
          opacity: 0.95,
          lineCap: 'round',
          lineJoin: 'round',
        }).addTo(map);
      }
      return;
    }

    routeMainLayerRef.current = L.polyline(
      [
        [activeCourierPos.lat, activeCourierPos.lng],
        [selectedEntry.lat, selectedEntry.lng],
      ],
      {
        color:
          selectedEntry.kind === 'pickup'
            ? '#F59E0B'
            : selectedEntry.kind === 'return'
              ? '#8B5CF6'
              : selectedEntry.kind === 'handoff'
                ? '#10B981'
                : '#2563EB',
        weight: 3.5,
        opacity: 0.85,
        dashArray: '8, 10',
        lineCap: 'round',
      }
    ).addTo(map);
  }, [
    selectedEntry,
    isNavigating,
    osrmRoute,
    activeCourierPos.lat,
    activeCourierPos.lng,
    shouldReturnToBranch,
    branchTarget,
  ]);

  const handleRecenter = () => {
    const map = mapInstanceRef.current;
    if (!map) return;
    if (isNavigating) {
      setCameraFollowEnabled(true);
      navFitGraceUntilRef.current = 0;
    }
    map.flyTo([activeCourierPos.lat, activeCourierPos.lng], isNavigating ? 16 : 14, {
      duration: 0.65,
    });
  };

  return (
    <div className="relative w-full h-[calc(100dvh-8.25rem)] min-h-[520px] max-w-2xl mx-auto overflow-hidden bg-surface-container-lowest">
      {/* Leaflet Map Canvas — Always North-Up (no CSS rotation) */}
      <div className="w-full h-full overflow-hidden relative">
        <div ref={mapContainerRef} className="w-full h-full" />
      </div>

      {/* TOP FLOATING HUD STACK */}
      <div className="absolute top-3 inset-x-3 z-20 flex flex-col gap-2 pointer-events-none">
        {isNavigating && selectedEntry ? (
          /* ACTIVE NAVIGATION TURN-BY-TURN GREEN BANNER */
          <div className="pointer-events-auto rounded-2xl bg-gradient-to-br from-emerald-700 via-emerald-700 to-emerald-800 text-white border border-emerald-300/40 px-3.5 py-3 shadow-[0_14px_34px_rgba(4,47,46,0.55)] space-y-2">
            <div className="flex items-start justify-between gap-2.5">
              {/* Upcoming Maneuver Icon + Remaining Distance to Turn */}
              <div className="flex items-start gap-2.5 min-w-0 flex-1">
                <div className="w-12 h-12 rounded-xl bg-white/15 border border-white/25 text-white flex flex-col items-center justify-center shrink-0 shadow-sm">
                  {routeLoading ? (
                    <Loader2 className="w-5 h-5 animate-spin" />
                  ) : (
                    renderManeuverIcon(activeTurn?.kind || 'straight', 'w-6 h-6')
                  )}
                </div>

                <div className="flex flex-col min-w-0 flex-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-telemetry text-lg font-black text-white tabular-nums leading-tight">
                      {activeTurn ? activeTurn.shortDistanceLabel : formatDistance(liveNavDistanceKm, lang)}
                    </span>
                    {isRerouting && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-white/15 text-[10px] font-bold text-emerald-50">
                        <Loader2 className="w-3 h-3 animate-spin" />
                        <span>{lang === 'ar' ? 'إعادة توجيه...' : 'Rerouting...'}</span>
                      </span>
                    )}
                  </div>
                  <p className="text-xs sm:text-sm font-extrabold text-emerald-50 leading-snug line-clamp-2 mt-0.5">
                    {routeLoading
                      ? lang === 'ar'
                        ? 'جاري حساب أفضل مسار للشوارع...'
                        : 'Calculating best street route...'
                      : activeTurn?.instruction ||
                        (lang === 'ar'
                          ? `اتجه نحو ${selectedEntry.title}`
                          : `Head toward ${selectedEntry.title}`)}
                  </p>
                </div>
              </div>

              {/* Arabic / English Voice Guidance Mute Toggle */}
              <button
                type="button"
                onClick={() => {
                  setVoiceEnabled((prev) => {
                    const next = !prev;
                    if (!next) {
                      stopNavSpeech();
                    } else if (activeTurn?.instruction) {
                      lastSpokenKeyRef.current = activeTurn.announcementKey;
                      speakNavInstruction(activeTurn.instruction, lang);
                    }
                    onNotify(
                      next
                        ? lang === 'ar'
                          ? 'تم تشغيل التوجيه الصوتي بالعربية'
                          : 'Voice guidance enabled'
                        : lang === 'ar'
                          ? 'تم كتم التوجيه الصوتي'
                          : 'Voice guidance muted',
                      'info'
                    );
                    return next;
                  });
                }}
                aria-label={
                  voiceEnabled
                    ? lang === 'ar'
                      ? 'كتم التوجيه الصوتي'
                      : 'Mute voice guidance'
                    : lang === 'ar'
                      ? 'تشغيل التوجيه الصوتي'
                      : 'Enable voice guidance'
                }
                className={`w-10 h-10 rounded-full border flex items-center justify-center transition cursor-pointer shrink-0 active:scale-95 ${
                  voiceEnabled
                    ? 'bg-white/20 border-white/40 text-white'
                    : 'bg-black/25 border-white/20 text-emerald-200/80'
                }`}
              >
                {voiceEnabled ? <Volume2 className="w-5 h-5" /> : <VolumeX className="w-5 h-5" />}
              </button>
            </div>

            {/* Unified Total Distance + ETA + Target Strip */}
            <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-white/15 text-[11px] font-bold text-emerald-50/95">
              <div className="flex items-center gap-2 shrink-0 tabular-nums">
                <span className="font-telemetry text-xs font-extrabold text-white">
                  {formatDistance(liveNavDistanceKm, lang)}
                </span>
                <span className="opacity-70">•</span>
                <span>
                  {liveNavEtaMin} {lang === 'ar' ? 'دقيقة' : 'min'}
                </span>
              </div>
              <span className="truncate text-emerald-100/95">
                {getEntryEmoji(selectedEntry)} {selectedEntry.title}
              </span>
            </div>
          </div>
        ) : (
          /* MODE SWITCHER + AUTO SOLAR BADGE + MY LOCATION */
          <div className="flex items-center justify-between gap-1.5">
            <div className="pointer-events-auto flex items-center bg-surface-container-low/95 backdrop-blur-xl p-1 rounded-full border border-outline-variant/35 shadow-[0_8px_24px_rgba(0,0,0,0.45)] min-w-0">
              <button
                type="button"
                onClick={() => {
                  setSelectionMode('auto');
                  setManualEntryId(null);
                  if (rankedEntries[0]) {
                    mapInstanceRef.current?.flyTo(
                      [rankedEntries[0].lat, rankedEntries[0].lng],
                      14,
                      { duration: 0.65 }
                    );
                    cardRefs.current
                      .get(rankedEntries[0].id)
                      ?.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
                  }
                }}
                className={`flex items-center gap-1 px-2.5 sm:px-3 min-h-[34px] rounded-full text-[11px] sm:text-xs font-bold transition-all cursor-pointer whitespace-nowrap ${
                  selectionMode === 'auto'
                    ? 'bg-primary text-on-primary shadow-sm'
                    : 'text-on-surface-variant hover:text-on-surface'
                }`}
              >
                <Sparkles className="w-3.5 h-3.5 shrink-0" />
                <span>{t(lang, 'modeAutoNearest')}</span>
              </button>

              <button
                type="button"
                onClick={() => setSelectionMode('manual')}
                className={`flex items-center gap-1 px-2.5 sm:px-3 min-h-[34px] rounded-full text-[11px] sm:text-xs font-bold transition-all cursor-pointer whitespace-nowrap ${
                  selectionMode === 'manual'
                    ? 'bg-secondary text-on-secondary shadow-sm'
                    : 'text-on-surface-variant hover:text-on-surface'
                }`}
              >
                <Hand className="w-3.5 h-3.5 shrink-0" />
                <span>{t(lang, 'modeManualSelect')}</span>
              </button>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {/* Auto Solar Day / Night Corner Pill (independent of app theme) */}
              <div
                className={`pointer-events-auto px-2.5 min-h-[34px] rounded-full backdrop-blur-xl border text-[11px] font-bold flex items-center gap-1 shadow-md whitespace-nowrap ${
                  isDaytime
                    ? 'bg-amber-50/95 border-amber-300/80 text-amber-900'
                    : 'bg-slate-900/95 border-sky-400/40 text-sky-200'
                }`}
              >
                <span>{isDaytime ? t(lang, 'solarDayAuto') : t(lang, 'solarNightAuto')}</span>
              </div>

              {/* Floating "موقعي" My Location Button */}
              <button
                type="button"
                onClick={handleRecenter}
                aria-label={t(lang, 'myLocation')}
                title={t(lang, 'myLocation')}
                className="pointer-events-auto px-2.5 sm:px-3 min-h-[38px] rounded-full bg-surface-container-low/95 backdrop-blur-xl text-primary border border-outline-variant/35 flex items-center justify-center gap-1.5 shadow-lg active:scale-95 transition hover:bg-surface-container-high cursor-pointer shrink-0"
              >
                <Crosshair className="w-4 h-4" />
                <span className="text-xs font-bold hidden sm:inline">{t(lang, 'myLocation')}</span>
              </button>
            </div>
          </div>
        )}

        {/* Manual Refresh Now Floating Button (3s cooldown protected) */}
        {!isNavigating && onRefresh && (
          <div className="flex items-center justify-end">
            <button
              type="button"
              onClick={onRefresh}
              disabled={loading || refreshCooldown}
              aria-label={t(lang, 'refreshNow')}
              className="pointer-events-auto inline-flex items-center gap-1.5 px-3 min-h-[36px] rounded-full bg-surface-container-low/95 backdrop-blur-xl border border-outline-variant/35 text-xs font-bold text-primary shadow-[0_8px_20px_rgba(0,0,0,0.35)] hover:bg-surface-container-high active:scale-95 transition cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
            >
              <RefreshCw className={`w-3.5 h-3.5 shrink-0 ${loading ? 'animate-spin' : ''}`} />
              <span>{t(lang, 'refreshNow')}</span>
            </button>
          </div>
        )}

        {/* AUTO RETURN TO BRANCH PROMINENT BANNER (should_return_to_branch === true) */}
        {!isNavigating && shouldReturnToBranch && branchTarget && (
          <div className="pointer-events-auto rounded-2xl bg-slate-900/95 backdrop-blur-xl border-2 border-amber-400/80 p-3 shadow-[0_12px_32px_rgba(0,0,0,0.55)] space-y-2">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <div className="font-display text-sm font-extrabold text-amber-300 truncate">
                    {t(lang, 'yourBranchPrefix', { name: branchTarget.name })}
                  </div>
                  {branchTargetDistKm !== null && (
                    <span className="px-2 py-0.5 rounded-full bg-amber-400/20 text-amber-200 font-telemetry text-[10px] font-bold tabular-nums shrink-0">
                      {t(lang, 'distanceAwayLabel', {
                        dist: formatDistance(branchTargetDistKm, lang),
                      })}
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-slate-200 leading-snug mt-0.5">
                  {branchTarget.reason || t(lang, 'returnToBranchBannerDesc')}
                </p>
              </div>
              {typeof branchTarget.lat === 'number' && typeof branchTarget.lng === 'number' && (
                <button
                  type="button"
                  onClick={() => {
                    mapInstanceRef.current?.flyTo(
                      [branchTarget.lat as number, branchTarget.lng as number],
                      15,
                      { duration: 0.65 }
                    );
                    branchMarkerRef.current?.openPopup();
                  }}
                  className="px-2.5 py-1 rounded-full bg-amber-400/20 border border-amber-400/50 text-amber-200 text-[10px] font-bold shrink-0 cursor-pointer"
                >
                  🏢
                </button>
              )}
            </div>

            <a
              href={buildGoogleMapsUrl(branchTarget.lat, branchTarget.lng, branchTarget.address)}
              target="_blank"
              rel="noopener noreferrer"
              className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-display text-xs font-extrabold flex items-center justify-center gap-1.5 shadow-md active:scale-[0.98] transition text-center"
            >
              <ExternalLink className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">{t(lang, 'goToBranchHandoverBtn')}</span>
            </a>
          </div>
        )}

        {/* CALM DISMISSIBLE NEAR-BRANCH SUGGESTION BAR (near_branch_suggestion === true) */}
        {!isNavigating &&
          !shouldReturnToBranch &&
          nearBranchSuggestion &&
          branchTarget &&
          !nearSuggestionDismissed && (
            <div className="pointer-events-auto rounded-2xl bg-surface-container-high/95 backdrop-blur-xl border border-secondary/45 px-3 py-2.5 shadow-lg flex flex-col gap-2">
              <div className="flex items-start justify-between gap-2">
                <p className="text-xs font-semibold text-on-surface leading-snug">
                  🏢 {t(lang, 'nearBranchSuggestionText', { name: branchTarget.name })}
                  {branchTargetDistKm !== null
                    ? ` (${formatDistance(branchTargetDistKm, lang)})`
                    : ''}
                </p>
                <button
                  type="button"
                  onClick={() => setNearSuggestionDismissed(true)}
                  aria-label={t(lang, 'close')}
                  className="w-6 h-6 rounded-full bg-surface-container flex items-center justify-center text-on-surface-variant shrink-0 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="flex items-center gap-2">
                <a
                  href={buildGoogleMapsUrl(branchTarget.lat, branchTarget.lng, branchTarget.address)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex-1 min-h-[36px] px-3 rounded-xl bg-secondary text-on-secondary text-xs font-bold flex items-center justify-center gap-1"
                >
                  <span>{t(lang, 'goToBranchShortBtn')}</span>
                </a>
                <button
                  type="button"
                  onClick={() => setNearSuggestionDismissed(true)}
                  className="min-h-[36px] px-3 rounded-xl bg-surface-container text-on-surface-variant text-xs font-bold cursor-pointer"
                >
                  {t(lang, 'continueRouteBtn')}
                </button>
              </div>
            </div>
          )}

        {/* PROMINENT RECEIVER CONFIRMATION ALERT BANNER (awaiting_my_receive_confirm === true) */}
        {awaitingReceiveHandoffs.length > 0 &&
          awaitingReceiveHandoffs.map((h) => {
            const isConfirming = confirmingHandoffId === h.id;
            return (
              <div
                key={`map-receive-alert-${h.id}`}
                role="alert"
                className="pointer-events-auto rounded-2xl bg-emerald-950/95 backdrop-blur-xl border-2 border-emerald-400 p-3.5 shadow-[0_14px_34px_rgba(16,185,129,0.42)] space-y-2.5"
              >
                <p className="text-xs sm:text-sm font-extrabold text-emerald-100 leading-snug">
                  {t(lang, 'receiverConfirmBannerText', {
                    code: h.trackingNumber,
                    count: h.shipmentsCount,
                  })}
                </p>
                {onConfirmTransferHandoff && (
                  <button
                    type="button"
                    disabled={isConfirming}
                    onClick={() => onConfirmTransferHandoff(h)}
                    className="w-full min-h-[44px] px-3 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-slate-950 font-display text-xs sm:text-sm font-extrabold flex items-center justify-center gap-1.5 shadow-md active:scale-[0.98] transition cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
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
                )}
              </div>
            );
          })}

        {/* TRANSFER HANDOFF 300m MEETING POINT PROMINENT ALERT */}
        {!isNavigating && activeMeetingHandoff && !activeMeetingHandoff.awaitingMyReceiveConfirm && (
          <div className="pointer-events-auto rounded-2xl bg-emerald-950/95 backdrop-blur-xl border-2 border-emerald-400 p-3 shadow-[0_12px_32px_rgba(16,185,129,0.35)] space-y-2">
            <p className="text-xs font-extrabold text-emerald-200 leading-snug">
              {t(lang, 'meetingPointAlertText')}
            </p>
            <div className="flex items-center justify-between gap-2 text-[11px] text-emerald-100/90">
              <span className="truncate font-bold">
                {activeMeetingHandoff.counterpartName || t(lang, 'transferHandoffPinLabel')} · #
                {activeMeetingHandoff.trackingNumber}
              </span>
              {activeMeetingHandoff.distanceKm !== null &&
                activeMeetingHandoff.distanceKm !== undefined && (
                  <span className="font-telemetry font-bold shrink-0 tabular-nums">
                    {formatDistance(activeMeetingHandoff.distanceKm, lang)}
                  </span>
                )}
            </div>
            <div className="flex items-center gap-2">
              {onConfirmTransferHandoff && (() => {
                const isReceiver = activeMeetingHandoff.role === 'receiver';
                const isAwaitingReceiver =
                  !isReceiver && activeMeetingHandoff.handoffStage === 'awaiting_receiver_confirm';
                const isConfirming = confirmingHandoffId === activeMeetingHandoff.id;

                if (isAwaitingReceiver) {
                  return (
                    <button
                      type="button"
                      disabled
                      className="flex-1 min-h-[40px] px-3 rounded-xl bg-amber-500/20 border border-amber-400/50 text-amber-200 font-display text-[11px] sm:text-xs font-bold flex items-center justify-center gap-1.5 cursor-not-allowed opacity-90"
                    >
                      <span className="truncate">{t(lang, 'awaitingReceiverConfirmState')}</span>
                    </button>
                  );
                }

                return (
                  <button
                    type="button"
                    disabled={isConfirming}
                    onClick={() => onConfirmTransferHandoff(activeMeetingHandoff)}
                    className="flex-1 min-h-[40px] px-3 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-slate-950 font-display text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
                  >
                    {isConfirming ? (
                      <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                    ) : (
                      <CheckCircle2 className="w-4 h-4 shrink-0" />
                    )}
                    <span className="truncate">
                      {isConfirming
                        ? t(lang, 'confirmingHandoff')
                        : isReceiver
                          ? t(lang, 'confirmTransferReceiveBtn')
                          : t(lang, 'confirmTransferDeliverBtn')}
                    </span>
                  </button>
                );
              })()}
              {activeMeetingHandoff.counterpartPhone && (
                <>
                  <a
                    href={`tel:${activeMeetingHandoff.counterpartPhone}`}
                    className="w-10 h-10 rounded-xl bg-white/15 text-white flex items-center justify-center shrink-0"
                    aria-label={t(lang, 'call')}
                  >
                    <Phone className="w-4 h-4" />
                  </a>
                  <a
                    href={formatWhatsAppUrl(activeMeetingHandoff.counterpartPhone)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="w-10 h-10 rounded-xl bg-white/15 text-emerald-300 flex items-center justify-center shrink-0"
                    aria-label={t(lang, 'whatsapp')}
                  >
                    <MessageCircle className="w-4 h-4" />
                  </a>
                </>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Re-center / Resume Camera Follow Button during Active Navigation */}
      {isNavigating && (
        <div className="absolute inset-x-3 bottom-[168px] z-20 flex items-center justify-end pointer-events-none">
          {!cameraFollowEnabled ? (
            <button
              type="button"
              onClick={handleRecenter}
              className="pointer-events-auto mx-auto px-4 min-h-[42px] rounded-full bg-emerald-700 hover:bg-emerald-600 text-white border-2 border-emerald-300/70 font-display text-xs sm:text-sm font-extrabold flex items-center justify-center gap-2 shadow-[0_10px_28px_rgba(4,47,46,0.55)] active:scale-95 transition cursor-pointer"
            >
              <span>🎯</span>
              <span>{lang === 'ar' ? 'إعادة التمركز على موقعي' : 'Recenter on My Location'}</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={handleRecenter}
              aria-label={t(lang, 'myLocation')}
              className="pointer-events-auto w-11 h-11 rounded-full bg-surface-container-high/95 backdrop-blur-xl border border-primary/40 text-primary flex items-center justify-center shadow-lg active:scale-95 cursor-pointer"
            >
              <Crosshair className="w-5 h-5" />
            </button>
          )}
        </div>
      )}

      {/* BOTTOM DOCK: ACTIVE NAV BAR OR SWIPEABLE NEAREST-TO-FARTHEST CARDS STRIP */}
      <div className="absolute bottom-2.5 inset-x-0 z-20 pointer-events-auto">
        {rankedEntries.length === 0 ? (
          shouldReturnToBranch && branchTarget ? (
            <div className="mx-3 rounded-2xl bg-slate-900/95 backdrop-blur-2xl p-4 border-2 border-amber-400/70 shadow-xl space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-[11px] font-bold text-amber-300">
                    {t(lang, 'returnToBranchMapCardTitle')}
                  </div>
                  <div className="font-display text-base font-extrabold text-white truncate">
                    🏢 {branchTarget.name}
                  </div>
                  {branchTarget.address && (
                    <p className="text-xs text-slate-300 truncate mt-0.5">{branchTarget.address}</p>
                  )}
                </div>
                {branchTargetDistKm !== null && (
                  <span className="px-2.5 py-1 rounded-full bg-amber-400/20 text-amber-200 font-telemetry text-xs font-bold tabular-nums shrink-0">
                    {t(lang, 'distanceAwayLabel', {
                      dist: formatDistance(branchTargetDistKm, lang),
                    })}
                  </span>
                )}
              </div>
              <a
                href={buildGoogleMapsUrl(branchTarget.lat, branchTarget.lng, branchTarget.address)}
                target="_blank"
                rel="noopener noreferrer"
                className="w-full min-h-[44px] px-3 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-display text-xs sm:text-sm font-extrabold flex items-center justify-center gap-1.5 shadow-md active:scale-[0.98] transition"
              >
                <ExternalLink className="w-4 h-4 shrink-0" />
                <span>{t(lang, 'goToBranchShortBtn')}</span>
              </a>
            </div>
          ) : (
            <div className="mx-3 rounded-2xl bg-surface-container-high/95 backdrop-blur-2xl p-4 border border-outline-variant/35 text-center text-sm text-on-surface-variant shadow-xl">
              {t(lang, 'noCoordsShipments')}
            </div>
          )
        ) : isNavigating && selectedEntry ? (
          /* ACTIVE NAVIGATION QUICK ACTION BAR */
          <div className="mx-3 rounded-2xl bg-surface-container-high/95 backdrop-blur-2xl p-3.5 shadow-[0_16px_40px_rgba(0,0,0,0.55)] border border-primary/35 space-y-2.5">
            <div className="flex items-center justify-between gap-2 text-xs text-on-surface-variant px-0.5">
              <span className="truncate flex items-center gap-1.5">
                <MapPin className="w-3.5 h-3.5 text-secondary shrink-0" />
                <span className="truncate">{selectedEntry.address}</span>
              </span>
              {selectedEntry.codAmount > 0 && !selectedEntry.isPrepaid && (
                <span className="font-telemetry font-bold text-secondary shrink-0 tabular-nums">
                  {selectedEntry.codAmount} {resolveCurrency(selectedEntry.currencySymbol)}
                </span>
              )}
            </div>

            <div className="flex items-center gap-2">
              {selectedEntry.shipment && (
                <button
                  type="button"
                  onClick={() => onOpenOutcomeDirect(selectedEntry.shipment!)}
                  className="flex-1 min-h-[48px] px-3 rounded-xl bg-primary hover:bg-primary-fixed text-on-primary font-display text-xs sm:text-sm font-bold flex items-center justify-center gap-1.5 shadow-[0_6px_20px_rgba(16,185,129,0.35)] active:scale-[0.98] transition cursor-pointer"
                >
                  <CheckCircle2 className="w-5 h-5 shrink-0" />
                  <span className="truncate">
                    {lang === 'ar' ? 'وصلت / تسجيل التسليم' : 'Arrived / Record Delivery'}
                  </span>
                </button>
              )}

              {selectedEntry.handoff && onConfirmTransferHandoff && (() => {
                const handoff = selectedEntry.handoff!;
                const isReceiver = handoff.role === 'receiver';
                const isAwaitingReceiver =
                  !isReceiver && handoff.handoffStage === 'awaiting_receiver_confirm';
                const isConfirming = confirmingHandoffId === handoff.id;

                if (isAwaitingReceiver) {
                  return (
                    <button
                      type="button"
                      disabled
                      className="flex-1 min-h-[48px] px-3 rounded-xl bg-amber-500/20 border border-amber-400/50 text-amber-300 font-display text-[11px] sm:text-xs font-bold flex items-center justify-center gap-1.5 cursor-not-allowed opacity-90"
                    >
                      <span className="truncate">{t(lang, 'awaitingReceiverConfirmState')}</span>
                    </button>
                  );
                }

                return (
                  <button
                    type="button"
                    disabled={isConfirming}
                    onClick={() => onConfirmTransferHandoff(handoff)}
                    className="flex-1 min-h-[48px] px-3 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-slate-950 font-display text-xs sm:text-sm font-extrabold flex items-center justify-center gap-1.5 shadow-[0_6px_20px_rgba(16,185,129,0.35)] active:scale-[0.98] transition cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
                  >
                    {isConfirming ? (
                      <Loader2 className="w-5 h-5 animate-spin shrink-0" />
                    ) : (
                      <CheckCircle2 className="w-5 h-5 shrink-0" />
                    )}
                    <span className="truncate">
                      {isConfirming
                        ? t(lang, 'confirmingHandoff')
                        : isReceiver
                          ? t(lang, 'confirmTransferReceiveBtn')
                          : t(lang, 'confirmTransferDeliverBtn')}
                    </span>
                  </button>
                );
              })()}

              <button
                type="button"
                onClick={handleEndNavigation}
                className="min-h-[48px] px-3.5 rounded-xl bg-surface-container-low hover:bg-surface-bright border border-outline-variant/35 text-error font-bold text-xs flex items-center justify-center gap-1 active:scale-95 transition cursor-pointer shrink-0"
              >
                <X className="w-4 h-4 shrink-0" />
                <span>{lang === 'ar' ? 'إنهاء' : 'End'}</span>
              </button>

              <a
                href={buildGoogleMapsUrl(
                  selectedEntry.lat,
                  selectedEntry.lng,
                  selectedEntry.address
                )}
                target="_blank"
                rel="noopener noreferrer"
                title={t(lang, 'navigateGoogleMaps')}
                aria-label={t(lang, 'navigateGoogleMaps')}
                className="w-12 h-[48px] rounded-xl bg-surface-container-low hover:bg-surface-bright border border-outline-variant/35 text-primary flex items-center justify-center active:scale-95 transition shrink-0"
              >
                <ExternalLink className="w-5 h-5" />
              </a>
            </div>
          </div>
        ) : (
          /* SWIPEABLE BOTTOM CARD STRIP ORDERED NEAREST -> FARTHEST */
          <div className="flex gap-2.5 overflow-x-auto snap-x snap-mandatory px-3 pb-0.5">
            {rankedEntries.map((entry) => {
              const isSelected = selectedEntry?.id === entry.id;
              const isNearestCard = entry.rank === 1 || entry.isNearestFlag;
              const curr = resolveCurrency(entry.currencySymbol);
              const mapsUrl = buildGoogleMapsUrl(entry.lat, entry.lng, entry.address);
              const waUrl = entry.phone ? formatWhatsAppUrl(entry.phone) : '';

              return (
                <div
                  key={entry.id}
                  ref={(el) => {
                    if (el) cardRefs.current.set(entry.id, el);
                    else cardRefs.current.delete(entry.id);
                  }}
                  onClick={() => selectEntry(entry, true)}
                  className={`snap-center shrink-0 w-[88%] sm:w-[78%] rounded-2xl backdrop-blur-2xl p-3.5 shadow-[0_14px_34px_rgba(0,0,0,0.48)] border transition-all cursor-pointer ${
                    isSelected
                      ? 'bg-surface-container-high/95 border-primary/70 ring-1 ring-primary/35'
                      : 'bg-surface-container-low/92 border-outline-variant/35 opacity-95'
                  }`}
                >
                  {/* Card Top Header: Nearest Badge / Distance + Emoji + Tracking */}
                  <div className="flex items-center justify-between gap-2 pb-2 border-b border-outline-variant/20">
                    <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
                      {isNearestCard ? (
                        <span className="px-2 py-0.5 rounded-full bg-primary/20 border border-primary/40 text-primary text-[10px] sm:text-[11px] font-extrabold whitespace-nowrap">
                          {t(lang, 'nearestNowBadge')}
                        </span>
                      ) : (
                        <span className="w-5 h-5 rounded-full bg-surface-container-highest text-on-surface font-telemetry text-[11px] font-extrabold flex items-center justify-center shrink-0">
                          {entry.rank}
                        </span>
                      )}
                      <span className="text-[11px] font-bold text-secondary tabular-nums whitespace-nowrap">
                        {t(lang, 'distanceAwayLabel', {
                          dist: formatDistance(entry.distanceKm, lang),
                        })}
                      </span>
                    </div>

                    <span
                      className="font-telemetry text-[11px] font-bold text-on-surface-variant bg-surface-container-low px-2 py-0.5 rounded-md tabular-nums shrink-0"
                      dir="ltr"
                    >
                      {getEntryEmoji(entry)} #{entry.trackingNumber}
                    </span>
                  </div>

                  {/* Card Middle: Name + Address + COD/Count */}
                  <div className="flex items-start justify-between gap-2.5 py-2.5">
                    <div className="flex flex-col min-w-0 flex-1">
                      <h2 className="font-display text-sm sm:text-base font-bold text-on-surface truncate">
                        {entry.title}
                      </h2>
                      {entry.address && (
                        <p className="text-[11px] sm:text-xs text-on-surface-variant mt-0.5 leading-snug line-clamp-1">
                          {entry.address}
                        </p>
                      )}
                      {entry.kind === 'handoff' && entry.handoff && (
                        <span className="mt-1 inline-flex items-center gap-1 text-[10px] font-bold text-sky-400">
                          <span>
                            {entry.handoff.role === 'receiver'
                              ? t(lang, 'transferRoleReceive')
                              : t(lang, 'transferRoleDeliver')}
                          </span>
                        </span>
                      )}
                      {entry.isApproxLocation && (
                        <span className="mt-1 inline-flex items-center gap-1 text-[10px] font-bold text-amber-400">
                          <MapPin className="w-3 h-3 shrink-0" />
                          <span>{t(lang, 'approxLocationNote')}</span>
                        </span>
                      )}
                    </div>

                    {entry.kind === 'pickup' || entry.kind === 'return' ? (
                      <div className="flex flex-col items-end shrink-0 bg-secondary/15 border border-secondary/35 px-2.5 py-1 rounded-xl">
                        <span className="text-[10px] font-bold text-secondary">
                          {entry.kind === 'pickup'
                            ? t(lang, 'merchantPinLabel')
                            : t(lang, 'merchantReturnPinLabel')}
                        </span>
                        <span className="font-telemetry text-sm font-extrabold text-secondary tabular-nums">
                          {entry.shipmentsCount} {t(lang, 'shipmentUnit')}
                        </span>
                      </div>
                    ) : entry.kind === 'handoff' ? (
                      <div className="flex flex-col items-end shrink-0 bg-primary/15 border border-primary/35 px-2.5 py-1 rounded-xl">
                        <span className="text-[10px] font-bold text-primary">
                          {entry.handoff?.phase === 2
                            ? t(lang, 'transferPhaseCourierLabel')
                            : t(lang, 'transferPhaseBranchLabel')}
                        </span>
                        <span className="font-telemetry text-xs font-extrabold text-on-surface tabular-nums">
                          {entry.shipmentsCount} {t(lang, 'shipmentUnit')}
                        </span>
                      </div>
                    ) : entry.isPrepaid || entry.codAmount <= 0 ? (
                      <div className="flex items-center gap-1 shrink-0 bg-primary/15 border border-primary/30 px-2.5 py-1 rounded-xl text-[10px] font-bold text-primary">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>{t(lang, 'prepaid')}</span>
                      </div>
                    ) : (
                      <div className="flex flex-col items-end shrink-0 bg-secondary/15 border border-secondary/35 px-2.5 py-1 rounded-xl">
                        <div className="flex items-center gap-1 text-secondary">
                          <Banknote className="w-3 h-3" />
                          <span className="text-[9px] font-bold">COD</span>
                        </div>
                        <span className="font-telemetry text-sm font-extrabold text-secondary tabular-nums">
                          {entry.codAmount} {curr}
                        </span>
                      </div>
                    )}
                  </div>

                  {/* Card Actions Row: Google Maps + Call + WhatsApp + Details / Route / Confirm */}
                  <div
                    className="flex items-center gap-1.5 pt-0.5 w-full"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <a
                      href={mapsUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex-1 min-w-0 min-h-[42px] px-2.5 rounded-xl bg-primary hover:bg-primary-fixed text-on-primary font-display text-[11px] sm:text-xs font-bold flex items-center justify-center gap-1 shadow-sm active:scale-[0.98] transition"
                    >
                      <span>🧭</span>
                      <span className="truncate">{t(lang, 'navigateGoogleMaps')}</span>
                    </a>

                    {(entry.kind === 'delivery' || entry.kind === 'handoff') && (
                      <button
                        type="button"
                        onClick={() => handleStartNavigation(entry)}
                        title={t(lang, 'startNavigation')}
                        aria-label={t(lang, 'startNavigation')}
                        className="w-10 h-[42px] rounded-xl bg-surface-container-low hover:bg-surface-bright border border-outline-variant/35 text-primary flex items-center justify-center active:scale-95 transition shrink-0 cursor-pointer"
                      >
                        <Navigation className="w-4 h-4" />
                      </button>
                    )}

                    {entry.shipment && (
                      <button
                        type="button"
                        onClick={() => onOpenShipmentDetails(entry.shipment!)}
                        title={
                          entry.kind === 'pickup'
                            ? t(lang, 'reviewAndReceiveBatch')
                            : t(lang, 'shipmentDetailsBtn')
                        }
                        aria-label={t(lang, 'shipmentDetailsBtn')}
                        className="w-10 h-[42px] rounded-xl bg-surface-container-low hover:bg-surface-bright border border-outline-variant/35 text-on-surface flex items-center justify-center active:scale-95 transition shrink-0 cursor-pointer"
                      >
                        <Package className="w-4 h-4 text-secondary" />
                      </button>
                    )}

                    {entry.kind === 'handoff' && entry.handoff && onConfirmTransferHandoff && (() => {
                      const handoff = entry.handoff!;
                      const isReceiver = handoff.role === 'receiver';
                      const isAwaitingReceiver =
                        !isReceiver && handoff.handoffStage === 'awaiting_receiver_confirm';
                      const isConfirming = confirmingHandoffId === handoff.id;

                      if (isAwaitingReceiver) {
                        return (
                          <button
                            type="button"
                            disabled
                            title={t(lang, 'awaitingReceiverConfirmState')}
                            className="min-h-[42px] px-2.5 rounded-xl bg-amber-500/20 border border-amber-400/50 text-amber-300 text-[10px] sm:text-[11px] font-bold flex items-center justify-center gap-1 shrink-0 cursor-not-allowed opacity-90"
                          >
                            <span className="truncate max-w-[130px]">
                              {lang === 'ar' ? 'بانتظار التأكيد' : 'Awaiting Receipt'}
                            </span>
                          </button>
                        );
                      }

                      return (
                        <button
                          type="button"
                          disabled={isConfirming}
                          onClick={() => onConfirmTransferHandoff(handoff)}
                          title={
                            isReceiver
                              ? t(lang, 'confirmReceiveNowBtn')
                              : t(lang, 'confirmTransferDeliverBtn')
                          }
                          className="min-h-[42px] px-2.5 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-slate-950 text-[11px] font-extrabold flex items-center justify-center gap-1 active:scale-95 transition shrink-0 cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
                        >
                          {isConfirming ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <>
                              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                              <span>
                                {isReceiver
                                  ? t(lang, 'confirmReceiveNowBtn')
                                  : lang === 'ar'
                                    ? 'تأكيد التسليم'
                                    : 'Hand Over'}
                              </span>
                            </>
                          )}
                        </button>
                      );
                    })()}

                    {entry.phone && (
                      <>
                        <a
                          href={`tel:${entry.phone}`}
                          aria-label={t(lang, 'call')}
                          className="w-10 h-[42px] rounded-xl bg-surface-container-low hover:bg-surface-bright border border-outline-variant/35 text-primary flex items-center justify-center active:scale-95 transition shrink-0"
                        >
                          <Phone className="w-4 h-4" />
                        </a>
                        <a
                          href={waUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label={t(lang, 'whatsapp')}
                          className="w-10 h-[42px] rounded-xl bg-surface-container-low hover:bg-surface-bright border border-outline-variant/35 text-emerald-500 flex items-center justify-center active:scale-95 transition shrink-0"
                        >
                          <MessageCircle className="w-4 h-4" />
                        </a>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
