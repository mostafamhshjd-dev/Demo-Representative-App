import React, { useEffect, useRef } from 'react';
import L from 'leaflet';
import { ThemeMode } from '../types/courier';

interface StopMiniMapProps {
  lat: number;
  lng: number;
  courierLat?: number | null;
  courierLng?: number | null;
  theme?: ThemeMode;
  label?: string;
}

export const StopMiniMap: React.FC<StopMiniMapProps> = ({
  lat,
  lng,
  courierLat,
  courierLng,
  theme = 'dark',
  label,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || !Number.isFinite(lat) || !Number.isFinite(lng)) return;

    const map = L.map(el, {
      center: [lat, lng],
      zoom: 15,
      zoomControl: false,
      attributionControl: false,
      dragging: true,
      scrollWheelZoom: false,
      doubleClickZoom: true,
    });
    mapRef.current = map;

    const tileLayer = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
    });
    tileLayer.addTo(map);

    const tilePane = map.getPane('tilePane');
    if (tilePane) {
      tilePane.classList.toggle('ws-map-night-tiles', theme === 'dark');
    }

    const customerIcon = L.divIcon({
      className: 'ws-shipment-pin-wrapper',
      html: `<div style="width:28px;height:28px;border-radius:9999px;background:#10B981;border:3px solid #FFFFFF;box-shadow:0 4px 14px rgba(16,185,129,0.55);display:flex;align-items:center;justify-content:center;">
        <div style="width:8px;height:8px;border-radius:9999px;background:#022C22;"></div>
      </div>`,
      iconSize: [28, 28],
      iconAnchor: [14, 14],
    });

    const marker = L.marker([lat, lng], { icon: customerIcon }).addTo(map);
    if (label) {
      marker.bindTooltip(label, { direction: 'top', offset: [0, -14] });
    }

    if (
      typeof courierLat === 'number' &&
      typeof courierLng === 'number' &&
      Number.isFinite(courierLat) &&
      Number.isFinite(courierLng)
    ) {
      const courierIcon = L.divIcon({
        className: 'ws-courier-pin-wrapper',
        html: `<div style="width:18px;height:18px;border-radius:9999px;background:#38BDF8;border:3px solid #FFFFFF;box-shadow:0 2px 10px rgba(56,189,248,0.6);"></div>`,
        iconSize: [18, 18],
        iconAnchor: [9, 9],
      });
      L.marker([courierLat, courierLng], { icon: courierIcon }).addTo(map);
      const bounds = L.latLngBounds([
        [lat, lng],
        [courierLat, courierLng],
      ]);
      map.fitBounds(bounds, { padding: [26, 26], maxZoom: 16 });
    }

    const resizeTimer = window.setTimeout(() => {
      map.invalidateSize();
    }, 150);

    return () => {
      window.clearTimeout(resizeTimer);
      map.remove();
      mapRef.current = null;
    };
  }, [lat, lng, courierLat, courierLng, theme, label]);

  return (
    <div
      ref={containerRef}
      className="w-full h-40 rounded-xl overflow-hidden border border-outline-variant/35 bg-surface-container"
    />
  );
};
