/**
 * Haversine distance formula in kilometers between two GPS coordinates.
 */
export function calculateHaversineKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const R = 6371; // Earth radius in km
  const toRad = (deg: number) => (deg * Math.PI) / 180;

  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const radLat1 = toRad(lat1);
  const radLat2 = toRad(lat2);

  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(radLat1) * Math.cos(radLat2) * Math.sin(dLng / 2) * Math.sin(dLng / 2);

  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

/**
 * Format distance cleanly for Arabic or English UI.
 */
export function formatDistance(km: number | null | undefined, lang: 'ar' | 'en'): string {
  if (km === null || km === undefined || Number.isNaN(km)) {
    return lang === 'ar' ? '--' : '--';
  }
  if (km < 1) {
    const meters = Math.round(km * 1000);
    return lang === 'ar' ? `${meters} م` : `${meters} m`;
  }
  const rounded = km.toFixed(1);
  return lang === 'ar' ? `${rounded} كم` : `${rounded} km`;
}

/**
 * Estimate urban courier ETA in minutes from distance in km.
 */
export function estimateMinutes(km: number): number {
  const avgUrbanSpeedKmH = 22;
  return Math.max(2, Math.round((km / avgUrbanSpeedKmH) * 60));
}

/**
 * Normalize phone numbers for WhatsApp https://wa.me/ links (defaults Egypt +20 if starting with 01).
 */
export function formatWhatsAppUrl(phone: string, message?: string): string {
  const digits = (phone || '').replace(/[^\d+]/g, '');
  let base = 'https://wa.me/';
  if (digits) {
    if (digits.startsWith('+')) {
      base = `https://wa.me/${digits.slice(1)}`;
    } else if (digits.startsWith('00')) {
      base = `https://wa.me/${digits.slice(2)}`;
    } else if (digits.startsWith('01') && digits.length === 11) {
      base = `https://wa.me/2${digits}`;
    } else {
      base = `https://wa.me/${digits}`;
    }
  }
  if (message && message.trim()) {
    return `${base}?text=${encodeURIComponent(message.trim())}`;
  }
  return base;
}

/**
 * Build Google Maps external navigation link.
 */
export function buildGoogleMapsUrl(
  lat: number | null | undefined,
  lng: number | null | undefined,
  fallbackAddress?: string
): string {
  if (typeof lat === 'number' && typeof lng === 'number' && !Number.isNaN(lat) && !Number.isNaN(lng)) {
    return `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}&travelmode=driving`;
  }
  const query = encodeURIComponent(fallbackAddress || 'Cairo, Egypt');
  return `https://www.google.com/maps/search/?api=1&query=${query}`;
}

/**
 * Determine if it is currently daytime at (lat, lng) using NOAA solar calculation.
 * Falls back cleanly to 06:00 - 18:00 local time if coordinates are unavailable or extreme.
 */
export function isSolarDaytime(
  lat: number | null | undefined,
  lng: number | null | undefined,
  now: Date = new Date()
): boolean {
  const fallbackDay = () => {
    const h = now.getHours();
    return h >= 6 && h < 18;
  };

  if (
    typeof lat !== 'number' ||
    typeof lng !== 'number' ||
    Number.isNaN(lat) ||
    Number.isNaN(lng) ||
    lat < -89 ||
    lat > 89
  ) {
    return fallbackDay();
  }

  try {
    const startOfYear = new Date(Date.UTC(now.getUTCFullYear(), 0, 0));
    const dayOfYear = Math.floor((now.getTime() - startOfYear.getTime()) / 86_400_000);
    const rad = Math.PI / 180;

    // Approximate solar noon fractional year in radians
    const gamma = ((2 * Math.PI) / 365) * (dayOfYear - 1);
    const eqTime =
      229.18 *
      (0.000075 +
        0.001868 * Math.cos(gamma) -
        0.032077 * Math.sin(gamma) -
        0.014615 * Math.cos(2 * gamma) -
        0.040849 * Math.sin(2 * gamma));

    const decl =
      0.006918 -
      0.399912 * Math.cos(gamma) +
      0.070257 * Math.sin(gamma) -
      0.006758 * Math.cos(2 * gamma) +
      0.000907 * Math.sin(2 * gamma) -
      0.002697 * Math.cos(3 * gamma) +
      0.00148 * Math.sin(3 * gamma);

    const latRad = lat * rad;
    const cosH =
      Math.cos(90.833 * rad) / (Math.cos(latRad) * Math.cos(decl)) -
      Math.tan(latRad) * Math.tan(decl);

    if (cosH > 1) return false; // Polar night
    if (cosH < -1) return true; // Midnight sun

    const haDeg = Math.acos(cosH) / rad;
    const normalizeMin = (m: number) => ((m % 1440) + 1440) % 1440;

    const sunriseUtcMin = normalizeMin(720 - 4 * (lng + haDeg) - eqTime);
    const sunsetUtcMin = normalizeMin(720 - 4 * (lng - haDeg) - eqTime);
    const nowUtcMin = now.getUTCHours() * 60 + now.getUTCMinutes();

    if (sunriseUtcMin < sunsetUtcMin) {
      return nowUtcMin >= sunriseUtcMin && nowUtcMin < sunsetUtcMin;
    }
    return nowUtcMin >= sunriseUtcMin || nowUtcMin < sunsetUtcMin;
  } catch {
    return fallbackDay();
  }
}
