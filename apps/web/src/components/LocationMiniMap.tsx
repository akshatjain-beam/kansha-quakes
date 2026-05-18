'use client';

import { useEffect, useRef } from 'react';
import maplibregl, { type Map as MapLibreMap } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { magColor, magRadius } from '@/lib/visual';

interface Props {
  centerLat: number;
  centerLon: number;
  radiusKm: number;
  quakes: Array<{
    id: string;
    mag: number | null;
    place: string | null;
    time: string;
    alert: string | null;
    lat: number;
    lon: number;
  }>;
}

const STYLE_URL = 'https://tiles.openfreemap.org/styles/dark';

export function LocationMiniMap({ centerLat, centerLon, radiusKm, quakes }: Props) {
  const elRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<MapLibreMap | null>(null);

  useEffect(() => {
    if (!elRef.current) return;
    const map = new maplibregl.Map({
      container: elRef.current,
      style: STYLE_URL,
      center: [centerLon, centerLat],
      zoom: zoomForRadius(radiusKm),
      attributionControl: false,
      interactive: true,
    });
    mapRef.current = map;

    map.on('load', () => {
      // Center marker
      new maplibregl.Marker({ color: '#9ec5ff' })
        .setLngLat([centerLon, centerLat])
        .addTo(map);

      map.addSource('ring', {
        type: 'geojson',
        data: ringGeoJson(centerLat, centerLon, radiusKm),
      });
      map.addLayer({
        id: 'ring-line',
        type: 'line',
        source: 'ring',
        paint: { 'line-color': '#9ec5ff', 'line-width': 1, 'line-opacity': 0.6 },
      });

      map.addSource('quakes', { type: 'geojson', data: quakesFC(quakes) });
      map.addLayer({
        id: 'quakes-mini',
        type: 'circle',
        source: 'quakes',
        paint: {
          'circle-radius': ['get', 'r'],
          'circle-color': ['get', 'c'],
          'circle-opacity': 0.85,
          'circle-stroke-color': '#fff',
          'circle-stroke-width': 0.4,
        },
      });
    });

    return () => {
      mapRef.current = null;
      map.remove();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [centerLat, centerLon, radiusKm]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const apply = () => {
      const src = map.getSource('quakes') as maplibregl.GeoJSONSource | undefined;
      if (!src) return;
      src.setData(quakesFC(quakes));
    };
    if (map.isStyleLoaded()) apply();
    else map.once('load', apply);
  }, [quakes]);

  return <div ref={elRef} className="h-48 w-full" />;
}

function quakesFC(qs: Props['quakes']): GeoJSON.FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: qs.map((q) => ({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [q.lon, q.lat] },
      properties: {
        r: Math.max(2, magRadius(q.mag) * 0.5),
        c: magColor(q.mag, q.alert),
      },
    })),
  };
}

function zoomForRadius(km: number): number {
  // Empirical scale: smaller radius -> higher zoom.
  if (km <= 100) return 7;
  if (km <= 250) return 6;
  if (km <= 500) return 5;
  if (km <= 1000) return 4;
  return 3;
}

function ringGeoJson(lat: number, lon: number, radiusKm: number): GeoJSON.FeatureCollection {
  const N = 64;
  const coords: [number, number][] = [];
  const R = 6371.0088;
  const d = radiusKm / R;
  const lat1 = (lat * Math.PI) / 180;
  const lon1 = (lon * Math.PI) / 180;
  for (let i = 0; i <= N; i++) {
    const brng = (i * 2 * Math.PI) / N;
    const lat2 = Math.asin(
      Math.sin(lat1) * Math.cos(d) + Math.cos(lat1) * Math.sin(d) * Math.cos(brng),
    );
    const lon2 =
      lon1 +
      Math.atan2(
        Math.sin(brng) * Math.sin(d) * Math.cos(lat1),
        Math.cos(d) - Math.sin(lat1) * Math.sin(lat2),
      );
    coords.push([(lon2 * 180) / Math.PI, (lat2 * 180) / Math.PI]);
  }
  return {
    type: 'FeatureCollection',
    features: [
      { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: coords } },
    ],
  };
}
