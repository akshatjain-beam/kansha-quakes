'use client';

import { useEffect, useRef } from 'react';
import maplibregl, { type Map as MapLibreMap, type LngLatLike } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import type { QuakeFeature } from './GlobalView';
import { magColor, magRadius } from '@/lib/visual';

interface Props {
  items: QuakeFeature[];
  focusId: string | null;
  onFocusChange: (id: string | null) => void;
  loading: boolean;
}

// Free, no-token vector style. OpenFreeMap is community-hosted; if it ever
// goes down, swap to MapTiler (requires free key) or Carto-light raster.
const STYLE_URL = 'https://tiles.openfreemap.org/styles/dark';

export function QuakeMap({ items, focusId, onFocusChange }: Props) {
  const elRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<MapLibreMap | null>(null);

  // Initialize once
  useEffect(() => {
    if (!elRef.current) return;
    const map = new maplibregl.Map({
      container: elRef.current,
      style: STYLE_URL,
      center: [0, 20],
      zoom: 1.4,
      attributionControl: { compact: true },
    });
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
    mapRef.current = map;

    map.on('load', () => {
      map.addSource('quakes', { type: 'geojson', data: emptyFC() });
      map.addLayer({
        id: 'quakes-shadow',
        type: 'circle',
        source: 'quakes',
        paint: {
          'circle-radius': ['get', 'r'],
          'circle-color': ['get', 'c'],
          'circle-opacity': 0.15,
          'circle-blur': 0.6,
        },
      });
      map.addLayer({
        id: 'quakes-core',
        type: 'circle',
        source: 'quakes',
        paint: {
          'circle-radius': ['*', ['get', 'r'], 0.55],
          'circle-color': ['get', 'c'],
          'circle-opacity': 0.85,
          'circle-stroke-color': '#fff',
          'circle-stroke-width': 0.5,
        },
      });
      map.on('click', 'quakes-core', (e) => {
        const f = e.features?.[0];
        if (!f) return;
        const id = (f.properties as { id?: string })?.id ?? null;
        onFocusChange(id);
      });
      map.on('mouseenter', 'quakes-core', () => (map.getCanvas().style.cursor = 'pointer'));
      map.on('mouseleave', 'quakes-core', () => (map.getCanvas().style.cursor = ''));
    });

    return () => {
      mapRef.current = null;
      map.remove();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Update data
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const apply = () => {
      const src = map.getSource('quakes') as maplibregl.GeoJSONSource | undefined;
      if (!src) return;
      src.setData({
        type: 'FeatureCollection',
        features: items.map((q) => ({
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [q.lon, q.lat] },
          properties: {
            id: q.id,
            r: magRadius(q.mag),
            c: magColor(q.mag, q.alert),
          },
        })),
      });
    };
    if (map.isStyleLoaded()) apply();
    else map.once('load', apply);
  }, [items]);

  // Fly to focused event
  useEffect(() => {
    if (!focusId) return;
    const target = items.find((q) => q.id === focusId);
    const map = mapRef.current;
    if (!map || !target) return;
    map.flyTo({
      center: [target.lon, target.lat] as LngLatLike,
      zoom: Math.max(map.getZoom(), 4),
      speed: 1.4,
    });
    new maplibregl.Popup({ closeOnClick: true, offset: 12 })
      .setLngLat([target.lon, target.lat])
      .setHTML(popupHtml(target))
      .addTo(map);
  }, [focusId, items]);

  return <div ref={elRef} className="h-[60vh] w-full" />;
}

function popupHtml(q: QuakeFeature): string {
  const time = new Date(q.time).toUTCString();
  return `
    <div style="min-width:200px">
      <div style="font-weight:600">M${q.mag?.toFixed(1) ?? 'N/A'}${q.alert ? ` · ${q.alert}` : ''}${q.tsunami ? ' · 🌊' : ''}</div>
      <div style="font-size:11px;opacity:.85">${escapeHtml(q.place ?? '—')}</div>
      <div style="font-size:11px;margin-top:4px;opacity:.7">${time}</div>
      ${q.depth_km != null ? `<div style="font-size:11px;opacity:.7">depth ${q.depth_km.toFixed(0)} km</div>` : ''}
      ${q.url ? `<a href="${q.url}" target="_blank" rel="noreferrer" style="font-size:11px;color:#9ec5ff">USGS event →</a>` : ''}
    </div>
  `;
}

function escapeHtml(s: string): string {
  return s
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function emptyFC(): GeoJSON.FeatureCollection {
  return { type: 'FeatureCollection', features: [] };
}
