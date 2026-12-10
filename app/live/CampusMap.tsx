'use client';

import { useEffect, useRef } from 'react';
import 'leaflet/dist/leaflet.css';

export interface CampusVenue {
  id: string;
  name: string;
  role: string;
  details: string;
  lat: number;
  lng: number;
}

export const CAMPUS_VENUES: CampusVenue[] = [
  {
    id: 'dodd',
    name: 'Dodd Hall',
    role: 'Testing & Ceremonies',
    details: 'Primary competition hall for testing blocks, opening ceremony, and awards.',
    lat: 34.0729,
    lng: -118.4393,
  },
  {
    id: 'dickson',
    name: 'Dickson Court North',
    role: 'Check-In, Lunch & Info Desk',
    details: 'Central outdoor quad for check-in tables, lunch distribution, and tournament info desk.',
    lat: 34.0725,
    lng: -118.4408,
  },
  {
    id: 'ps2',
    name: 'Parking Structure 2',
    role: 'Visitor & Bus Drop-Off',
    details: 'Closest visitor parking garage on Westholme Ave & Hilgard Ave for teams and parents.',
    lat: 34.0695,
    lng: -118.4409,
  },
];

export function buildVenueMapsUrl(venue: CampusVenue, isIos: boolean): string {
  const label = encodeURIComponent(`${venue.name}, UCLA`);
  if (isIos) {
    return `maps://?q=${label}&ll=${venue.lat},${venue.lng}`;
  }
  return `https://www.google.com/maps/search/?api=1&query=${venue.lat},${venue.lng}`;
}

export default function CampusMap({
  dark,
  selectedVenueId,
  onSelectVenue,
  heightClass = 'h-64 sm:h-80',
}: {
  dark: boolean;
  selectedVenueId: string;
  onSelectVenue?: (id: string) => void;
  heightClass?: string;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<import('leaflet').Map | null>(null);
  const lightLayerRef = useRef<import('leaflet').TileLayer | null>(null);
  const darkLayerRef = useRef<import('leaflet').TileLayer | null>(null);
  const lightLabelsRef = useRef<import('leaflet').TileLayer | null>(null);
  const darkLabelsRef = useRef<import('leaflet').TileLayer | null>(null);
  const markersRef = useRef<Record<string, import('leaflet').Marker>>({});
  const darkRef = useRef(dark);

  useEffect(() => {
    let cancelled = false;
    let resizeTimer: number | undefined;

    async function initMap() {
      const container = containerRef.current;
      if (!container || mapRef.current) return;

      const L = (await import('leaflet')).default;
      if (cancelled || !containerRef.current) return;

      const map = L.map(containerRef.current, {
        center: [34.0719, -118.4403],
        zoom: 16,
        minZoom: 14,
        maxZoom: 18,
        zoomControl: true,
        attributionControl: true,
      });

      map.attributionControl.setPrefix(false);

      const isDark = darkRef.current;
      const lightBase = L.tileLayer(
        'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}',
        {
          attribution: '&copy; Esri',
          maxNativeZoom: 16,
          maxZoom: 18,
          opacity: isDark ? 0 : 1,
        },
      ).addTo(map);

      const lightLabels = L.tileLayer(
        'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Reference/MapServer/tile/{z}/{y}/{x}',
        {
          maxNativeZoom: 16,
          maxZoom: 18,
          opacity: isDark ? 0 : 0.9,
        },
      ).addTo(map);

      const darkBase = L.tileLayer(
        'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}',
        {
          attribution: '&copy; Esri',
          maxNativeZoom: 16,
          maxZoom: 18,
          opacity: isDark ? 1 : 0,
        },
      ).addTo(map);

      const darkLabels = L.tileLayer(
        'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}',
        {
          maxNativeZoom: 16,
          maxZoom: 18,
          opacity: isDark ? 0.9 : 0,
        },
      ).addTo(map);

      const makePin = (active: boolean) =>
        L.divIcon({
          className: 'lamt-map-pin',
          iconSize: [24, 24],
          iconAnchor: [12, 12],
          popupAnchor: [0, -14],
          html: `<div style="width:24px;height:24px;background:${active ? '#FFD100' : '#226FA8'};border:3px solid ${
            active ? '#0F2439' : '#FFD100'
          };"></div>`,
        });

      for (const venue of CAMPUS_VENUES) {
        const marker = L.marker([venue.lat, venue.lng], {
          icon: makePin(venue.id === selectedVenueId),
          title: venue.name,
        }).addTo(map);

        marker.bindPopup(
          `<div style="font-family:'Plus Jakarta Sans',sans-serif;min-width:170px;">
            <div style="font-weight:800;font-size:13px;color:#0F2439;">${venue.name}</div>
            <div style="font-weight:700;font-size:11px;color:#226FA8;margin-top:2px;">${venue.role}</div>
          </div>`,
        );

        marker.on('click', () => {
          onSelectVenue?.(venue.id);
        });

        markersRef.current[venue.id] = marker;
      }

      mapRef.current = map;
      lightLayerRef.current = lightBase;
      darkLayerRef.current = darkBase;
      lightLabelsRef.current = lightLabels;
      darkLabelsRef.current = darkLabels;

      resizeTimer = window.setTimeout(() => {
        mapRef.current?.invalidateSize();
      }, 180);
    }

    initMap();

    return () => {
      cancelled = true;
      if (resizeTimer) window.clearTimeout(resizeTimer);
      if (mapRef.current) {
        mapRef.current.remove();
        mapRef.current = null;
        lightLayerRef.current = null;
        darkLayerRef.current = null;
        lightLabelsRef.current = null;
        darkLabelsRef.current = null;
        markersRef.current = {};
      }
    };
    // Initialize map once; dark/light opacities & selected marker sync in effects below
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    darkRef.current = dark;
    lightLayerRef.current?.setOpacity(dark ? 0 : 1);
    lightLabelsRef.current?.setOpacity(dark ? 0 : 0.9);
    darkLayerRef.current?.setOpacity(dark ? 1 : 0);
    darkLabelsRef.current?.setOpacity(dark ? 0.9 : 0);
  }, [dark]);

  useEffect(() => {
    const map = mapRef.current;
    const venue = CAMPUS_VENUES.find((v) => v.id === selectedVenueId);
    if (!map || !venue) return;

    let alive = true;
    import('leaflet').then(({ default: L }) => {
      if (!alive || !mapRef.current) return;
      for (const v of CAMPUS_VENUES) {
        const marker = markersRef.current[v.id];
        if (!marker) continue;
        const active = v.id === selectedVenueId;
        marker.setIcon(
          L.divIcon({
            className: 'lamt-map-pin',
            iconSize: [24, 24],
            iconAnchor: [12, 12],
            popupAnchor: [0, -14],
            html: `<div style="width:24px;height:24px;background:${active ? '#FFD100' : '#226FA8'};border:3px solid ${
              active ? '#0F2439' : '#FFD100'
            };"></div>`,
          }),
        );
      }
      mapRef.current.flyTo([venue.lat, venue.lng], 17, { duration: 0.4 });
      markersRef.current[venue.id]?.openPopup();
    });

    return () => {
      alive = false;
    };
  }, [selectedVenueId]);

  return (
    <div
      ref={containerRef}
      aria-label="Interactive UCLA campus venue map"
      className={`${heightClass} w-full bg-[#EEF3F8]`}
    />
  );
}
