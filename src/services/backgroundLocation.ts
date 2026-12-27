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

/**
 * Capture a fresh high-accuracy GPS coordinate quickly, falling back cleanly if unavailable.
 */
export async function captureFreshGps(fallback?: GeoPoint): Promise<GeoPoint> {
  if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
    return fallback || { lat: 30.0444, lng: 31.2357, timestamp: Date.now() };
  }
  return new Promise((resolve) => {
    let settled = false;
    const finish = (pt: GeoPoint) => {
      if (settled) return;
      settled = true;
      resolve(pt);
    };
    const timer = window.setTimeout(() => {
      finish(fallback || { lat: 30.0444, lng: 31.2357, timestamp: Date.now() });
    }, 3500);
    try {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          window.clearTimeout(timer);
          finish({
            lat: pos.coords.latitude,
            lng: pos.coords.longitude,
            accuracy: pos.coords.accuracy,
            heading: pos.coords.heading,
            speed: pos.coords.speed,
            timestamp: pos.timestamp || Date.now(),
          });
        },
        () => {
          window.clearTimeout(timer);
          finish(fallback || { lat: 30.0444, lng: 31.2357, timestamp: Date.now() });
        },
        { enableHighAccuracy: true, maximumAge: 10_000, timeout: 3200 }
      );
    } catch {
      window.clearTimeout(timer);
      finish(fallback || { lat: 30.0444, lng: 31.2357, timestamp: Date.now() });
    }
  });
}

/**
 * Immediately send a GPS fix to /courier/location.php (e.g., on shift start or shift end).
 */
export async function pushImmediateLocation(
  pt: GeoPoint,
  meta?: { reason?: string; courierUserId?: string }
): Promise<void> {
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
          distanceFilter: MIN_DISTANCE_METERS,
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

  const isNative = Capacitor.isNativePlatform();
  if (isNative) {
    startNativeWatcher();
  } else {
    startWebFallback();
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
