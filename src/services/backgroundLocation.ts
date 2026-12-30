import { Capacitor, registerPlugin } from '@capacitor/core';
import type {
  BackgroundGeolocationPlugin,
  CallbackError,
  Location as BgLocation,
} from '@capacitor-community/background-geolocation';
import { webstackApi } from '../config/api.js';
import { GeoPoint } from '../types/courier';
import { calculateHaversineKm } from '../utils/geo';

const BackgroundGeolocation = registerPlugin<BackgroundGeolocationPlugin>(
  'BackgroundGeolocation'
);

const MIN_INTERVAL_MS = 30_000; // 30 seconds
const MIN_DISTANCE_METERS = 50; // 50 meters

export interface SilentLocationHandle {
  stop: () => void;
}

export interface SilentLocationOptions {
  intervalMs?: number;
  minDistanceMeters?: number;
  enabled?: boolean;
  courierUserId?: string;
}

const DEFAULT_FALLBACK_COORDS = { lat: 30.0444, lng: 31.2357 };
const LAST_REAL_GPS_KEY = 'ws_last_real_gps';

export function saveLastRealGps(pt: GeoPoint): void {
  if (typeof window === 'undefined') return;
  if (!Number.isFinite(pt.lat) || !Number.isFinite(pt.lng)) return;
  if (Math.abs(pt.lat) < 0.0001 && Math.abs(pt.lng) < 0.0001) return;
  try {
    localStorage.setItem(
      LAST_REAL_GPS_KEY,
      JSON.stringify({
        lat: pt.lat,
        lng: pt.lng,
        accuracy: pt.accuracy,
        heading: pt.heading ?? null,
        speed: pt.speed ?? null,
        timestamp: pt.timestamp || Date.now(),
      })
    );
  } catch {
    // Ignore storage quota errors
  }
}

export function getCachedLastGps(): GeoPoint | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(LAST_REAL_GPS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<GeoPoint>;
    if (
      typeof parsed?.lat !== 'number' ||
      typeof parsed?.lng !== 'number' ||
      !Number.isFinite(parsed.lat) ||
      !Number.isFinite(parsed.lng) ||
      (Math.abs(parsed.lat) < 0.0001 && Math.abs(parsed.lng) < 0.0001)
    ) {
      return null;
    }
    return {
      lat: parsed.lat,
      lng: parsed.lng,
      accuracy: typeof parsed.accuracy === 'number' ? parsed.accuracy : undefined,
      heading: typeof parsed.heading === 'number' ? parsed.heading : null,
      speed: typeof parsed.speed === 'number' ? parsed.speed : null,
      timestamp: typeof parsed.timestamp === 'number' ? parsed.timestamp : Date.now(),
    };
  } catch {
    return null;
  }
}

function isDefaultFallbackPoint(pt?: GeoPoint | null): boolean {
  if (!pt) return true;
  if (!Number.isFinite(pt.lat) || !Number.isFinite(pt.lng)) return true;
  if (Math.abs(pt.lat) < 0.0001 && Math.abs(pt.lng) < 0.0001) return true;
  return (
    Math.abs(pt.lat - DEFAULT_FALLBACK_COORDS.lat) < 0.00001 &&
    Math.abs(pt.lng - DEFAULT_FALLBACK_COORDS.lng) < 0.00001 &&
    pt.accuracy === undefined
  );
}

/**
 * Attempt a fresh high-accuracy GPS coordinate without substituting a fake fallback coordinate.
 * Returns null if geolocation is unavailable, denied, or times out.
 */
export async function tryCaptureFreshGps(timeoutMs = 3500): Promise<GeoPoint | null> {
  if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
    return null;
  }
  return new Promise((resolve) => {
    let settled = false;
    const finish = (pt: GeoPoint | null) => {
      if (settled) return;
      settled = true;
      resolve(pt);
    };
    const timer = window.setTimeout(() => {
      finish(null);
    }, timeoutMs);
    try {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          window.clearTimeout(timer);
          if (
            !Number.isFinite(pos.coords.latitude) ||
            !Number.isFinite(pos.coords.longitude) ||
            (Math.abs(pos.coords.latitude) < 0.0001 && Math.abs(pos.coords.longitude) < 0.0001)
          ) {
            finish(null);
            return;
          }
          const pt: GeoPoint = {
            lat: pos.coords.latitude,
            lng: pos.coords.longitude,
            accuracy: pos.coords.accuracy,
            heading: pos.coords.heading,
            speed: pos.coords.speed,
            timestamp: pos.timestamp || Date.now(),
          };
          saveLastRealGps(pt);
          finish(pt);
        },
        () => {
          window.clearTimeout(timer);
          finish(null);
        },
        { enableHighAccuracy: true, maximumAge: 10_000, timeout: Math.max(1500, timeoutMs - 300) }
      );
    } catch {
      window.clearTimeout(timer);
      finish(null);
    }
  });
}

/**
 * Capture a fresh high-accuracy GPS coordinate quickly, falling back cleanly if unavailable.
 */
export async function captureFreshGps(fallback?: GeoPoint): Promise<GeoPoint> {
  const realPt = await tryCaptureFreshGps(3500);
  if (realPt) return realPt;
  return fallback || { ...DEFAULT_FALLBACK_COORDS, timestamp: Date.now() };
}

/**
 * Immediately send a GPS fix to /courier/location.php (e.g., on shift start, online toggle, accept, map open).
 */
export async function pushImmediateLocation(
  pt: GeoPoint,
  meta?: { reason?: string; courierUserId?: string }
): Promise<void> {
  if (!Number.isFinite(pt.lat) || !Number.isFinite(pt.lng)) return;
  if (Math.abs(pt.lat) < 0.0001 && Math.abs(pt.lng) < 0.0001) return;
  try {
    await webstackApi.sendLocation({
      lat: pt.lat,
      lng: pt.lng,
      accuracy: pt.accuracy,
      heading: pt.heading,
      speed: pt.speed,
      reason: meta?.reason,
      courier_user_id: meta?.courierUserId,
      timestamp: new Date(pt.timestamp || Date.now()).toISOString(),
    });
  } catch {
    // Do not block shift end / action if location endpoint has a transient failure
  }
}

/**
 * Capture a fresh GPS point and send it IMMEDIATELY to /courier/location.php without waiting for movement.
 * Falls back to the last real GPS point (never the fake Cairo default) if a fresh fix times out.
 * Returns the captured point (if real) so UI state can stay in sync.
 */
export async function captureAndPushCurrentLocation(
  lastKnown?: GeoPoint | null,
  meta?: { reason?: string; courierUserId?: string; timeoutMs?: number }
): Promise<GeoPoint | null> {
  const freshPt = await tryCaptureFreshGps(meta?.timeoutMs ?? 4500);
  const target = freshPt || (!isDefaultFallbackPoint(lastKnown) ? lastKnown! : null);
  if (!target) return null;
  await pushImmediateLocation(
    { ...target, timestamp: freshPt ? target.timestamp : Date.now() },
    meta
  );
  return target;
}

/**
 * Starts continuous silent location reporting to /courier/location.php.
 * - On native Android (Capacitor): registers @capacitor-community/background-geolocation.
 * - On Web / PWA fallback: uses browser geolocation watchPosition + periodic heartbeat.
 * Default interval is 30s / 50m (preserving single/multi untouched).
 * single_map active shifts can override intervalMs to 9000 (8-10s).
 */
export function startSilentLocationService(
  onPosition: (point: GeoPoint) => void,
  options?: SilentLocationOptions
): SilentLocationHandle {
  const intervalMs = options?.intervalMs ?? MIN_INTERVAL_MS;
  const distanceMeters = options?.minDistanceMeters ?? MIN_DISTANCE_METERS;
  const uploadEnabled = options?.enabled !== false;
  const courierUserId = options?.courierUserId;

  let disposed = false;
  let nativeWatcherId: string | null = null;
  let webWatchId: number | null = null;
  let heartbeatTimer: number | null = null;

  let latestPoint: GeoPoint | null = null;
  let lastSentPoint: GeoPoint | null = null;
  let lastSentAt = 0;
  let locationInFlight = false;

  const pushToServerIfDue = (pt: GeoPoint, force = false) => {
    if (!uploadEnabled || disposed || locationInFlight) return;
    const now = Date.now();
    const elapsedMs = now - lastSentAt;
    const movedMeters = lastSentPoint
      ? calculateHaversineKm(lastSentPoint.lat, lastSentPoint.lng, pt.lat, pt.lng) * 1000
      : Infinity;

    if (!force && lastSentAt > 0 && elapsedMs < intervalMs && movedMeters < distanceMeters) {
      return;
    }

    lastSentAt = now;
    lastSentPoint = pt;
    locationInFlight = true;

    webstackApi
      .sendLocation({
        lat: pt.lat,
        lng: pt.lng,
        accuracy: pt.accuracy,
        heading: pt.heading,
        speed: pt.speed,
        courier_user_id: courierUserId,
        timestamp: new Date(pt.timestamp || now).toISOString(),
      })
      .catch(() => {
        // Silent retry on next cycle
      })
      .finally(() => {
        locationInFlight = false;
      });
  };

  const handleIncomingPoint = (pt: GeoPoint) => {
    if (disposed) return;
    latestPoint = pt;
    saveLastRealGps(pt);
    onPosition(pt);
    pushToServerIfDue(pt, lastSentAt === 0);
  };

  const startWebFallback = () => {
    if (disposed) return;
    if (typeof navigator === 'undefined' || !('geolocation' in navigator)) return;

    try {
      webWatchId = navigator.geolocation.watchPosition(
        (pos) => {
          handleIncomingPoint({
            lat: pos.coords.latitude,
            lng: pos.coords.longitude,
            accuracy: pos.coords.accuracy,
            heading: pos.coords.heading,
            speed: pos.coords.speed,
            timestamp: pos.timestamp || Date.now(),
          });
        },
        () => {
          // Silent failure — never show tracking warnings in UI
        },
        {
          enableHighAccuracy: true,
          maximumAge: 10_000,
          timeout: 20_000,
        }
      );
    } catch {
      // Ignore geolocation errors in restricted contexts
    }
  };

  const startNativeWatcher = async () => {
    try {
      const watcherId = await BackgroundGeolocation.addWatcher(
        {
          backgroundTitle: 'WebStack للمناديب',
          backgroundMessage: 'متصل وجاهز لاستقبال أوامر الشحن',
          requestPermissions: true,
          stale: false,
          distanceFilter: distanceMeters,
        },
        (location?: BgLocation, error?: CallbackError) => {
          if (disposed || error || !location) return;
          handleIncomingPoint({
            lat: location.latitude,
            lng: location.longitude,
            accuracy: location.accuracy,
            heading: location.bearing ?? null,
            speed: location.speed ?? null,
            timestamp: location.time || Date.now(),
          });
        }
      );

      if (disposed) {
        BackgroundGeolocation.removeWatcher({ id: watcherId }).catch(() => {});
        return;
      }
      nativeWatcherId = watcherId;
    } catch {
      // If plugin is unavailable on this runtime, fall back silently to browser geolocation
      startWebFallback();
    }
  };

  // Push the very first real GPS fix IMMEDIATELY on startup (do not wait for movement/distanceFilter)
  const triggerInitialImmediateFix = () => {
    if (disposed || !uploadEnabled) return;
    void tryCaptureFreshGps(5000).then((pt) => {
      if (disposed || !pt) return;
      handleIncomingPoint(pt);
    });
  };

  const isNative = Capacitor.isNativePlatform();
  if (isNative) {
    startNativeWatcher();
    triggerInitialImmediateFix();
  } else {
    startWebFallback();
    triggerInitialImmediateFix();
  }

  const runHeartbeatTick = () => {
    if (disposed) return;
    if (!isNative && typeof document !== 'undefined' && document.hidden) return;
    if (latestPoint) {
      pushToServerIfDue(
        {
          ...latestPoint,
          timestamp: Date.now(),
        },
        false
      );
      return;
    }

    if (
      !isNative &&
      typeof navigator !== 'undefined' &&
      'geolocation' in navigator
    ) {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          handleIncomingPoint({
            lat: pos.coords.latitude,
            lng: pos.coords.longitude,
            accuracy: pos.coords.accuracy,
            heading: pos.coords.heading,
            speed: pos.coords.speed,
            timestamp: pos.timestamp || Date.now(),
          });
        },
        () => {
          // Silent
        },
        {
          enableHighAccuracy: true,
          maximumAge: 15_000,
          timeout: 10_000,
        }
      );
    }
  };

  const startHeartbeat = () => {
    if (disposed || heartbeatTimer !== null) return;
    if (!isNative && typeof document !== 'undefined' && document.hidden) return;
    heartbeatTimer = window.setInterval(runHeartbeatTick, intervalMs);
  };

  const stopHeartbeat = () => {
    if (heartbeatTimer !== null) {
      window.clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
  };

  const handleVisibilityChange = () => {
    if (disposed || isNative) return;
    if (document.hidden) {
      stopHeartbeat();
    } else {
      startHeartbeat();
    }
  };

  // Periodic 30-second silent heartbeat only while app is foregrounded on web (native uses Foreground Service)
  startHeartbeat();
  if (!isNative && typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', handleVisibilityChange);
  }

  return {
    stop: () => {
      disposed = true;
      stopHeartbeat();
      if (!isNative && typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityChange);
      }
      if (webWatchId !== null && typeof navigator !== 'undefined' && 'geolocation' in navigator) {
        navigator.geolocation.clearWatch(webWatchId);
        webWatchId = null;
      }
      if (nativeWatcherId !== null) {
        const idToRemove = nativeWatcherId;
        nativeWatcherId = null;
        BackgroundGeolocation.removeWatcher({ id: idToRemove }).catch(() => {});
      }
    },
  };
}
