'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { LocationCard } from './LocationCard';
import { MapPin, Plus, AlertCircle, Search, Loader2, Sparkles } from 'lucide-react';

interface Location {
  id: string;
  name: string;
  lat: number;
  lon: number;
  radius_km: number;
  min_alert_mag: number;
}

const PRESETS: Array<{ name: string; lat: number; lon: number }> = [
  { name: 'Mumbai', lat: 19.076, lon: 72.8777 },
  { name: 'Tokyo', lat: 35.6762, lon: 139.6503 },
  { name: 'San Francisco', lat: 37.7749, lon: -122.4194 },
  { name: 'Istanbul', lat: 41.0082, lon: 28.9784 },
  { name: 'Mexico City', lat: 19.4326, lon: -99.1332 },
  { name: 'Jakarta', lat: -6.2088, lon: 106.8456 },
];

export function LocationsView() {
  const qc = useQueryClient();
  const { data } = useQuery<{ items: Location[] }>({
    queryKey: ['locations'],
    queryFn: async () => {
      const res = await fetch('/api/locations', { cache: 'no-store' });
      if (!res.ok) throw new Error('failed');
      return res.json();
    },
    refetchInterval: 60_000,
  });

  const items = data?.items ?? [];
  const canAdd = items.length < 3;

  return (
    <div className="mx-auto max-w-[1600px] px-4 py-6 animate-in fade-in duration-500">
      <div className="mb-6 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <div className="flex items-center gap-3 mb-1">
            <div className="rounded-lg bg-indigo-500/10 p-2 text-indigo-400">
              <MapPin className="h-6 w-6" />
            </div>
            <h1 className="text-2xl font-bold tracking-tight text-ink-50">Your locations</h1>
          </div>
          <p className="text-sm font-medium text-ink-400 max-w-xl">
            Up to 3 locations. Each location drives per-place risk scoring and targeted Telegram alerts.
          </p>
        </div>
        <div className="flex items-center gap-2 rounded-full bg-ink-800 px-4 py-1.5 text-sm font-medium border border-ink-700 shadow-sm">
          <span className={items.length >= 3 ? 'text-rose-400' : 'text-indigo-400'}>{items.length}</span>
          <span className="text-ink-400">/ 3</span>
        </div>
      </div>

      {canAdd ? (
        <AddLocationPanel
          onAdded={() => qc.invalidateQueries({ queryKey: ['locations'] })}
        />
      ) : (
        <div className="mb-6 flex items-center gap-2 rounded-xl border border-rose-500/20 bg-rose-500/10 p-4 text-sm font-medium text-rose-300">
          <AlertCircle className="h-5 w-5" />
          Maximum locations reached. Remove one to add another.
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2 xl:grid-cols-3">
        {items.map((loc) => (
          <LocationCard
            key={loc.id}
            id={loc.id}
            onChanged={() => qc.invalidateQueries({ queryKey: ['locations'] })}
          />
        ))}
      </div>
    </div>
  );
}

interface GeocodeHit {
  lat: number;
  lon: number;
  name: string;
  displayName: string;
}

async function geocode(params: { q?: string; lat?: number; lon?: number }, signal?: AbortSignal): Promise<GeocodeHit | null> {
  const url = new URL('/api/geocode', window.location.origin);
  if (params.q) url.searchParams.set('q', params.q);
  if (params.lat != null) url.searchParams.set('lat', String(params.lat));
  if (params.lon != null) url.searchParams.set('lon', String(params.lon));
  const res = await fetch(url.toString(), { signal });
  if (!res.ok) return null;
  return res.json();
}

function AddLocationPanel({ onAdded }: { onAdded: () => void }) {
  const [name, setName] = useState('');
  const [lat, setLat] = useState('');
  const [lon, setLon] = useState('');
  const [radiusKm, setRadiusKm] = useState(500);
  const [minAlertMag, setMinAlertMag] = useState(4.0);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  // Geocoding state.
  const [geocodingByName, setGeocodingByName] = useState(false);
  const [geocodingByCoord, setGeocodingByCoord] = useState(false);
  const [nameSuggestion, setNameSuggestion] = useState<{ name: string; full: string } | null>(null);
  const [coordSource, setCoordSource] = useState<'manual' | 'name' | 'preset' | null>(null);

  // Refs to track last-edited field so we don't fight the user.
  const lastEditedRef = useRef<'name' | 'coords' | null>(null);
  const acceptedSuggestionRef = useRef(false);

  // --- Debounced forward geocode (name → lat/lon) ---
  useEffect(() => {
    if (lastEditedRef.current !== 'name') return;
    const trimmed = name.trim();
    if (trimmed.length < 2) return;
    // If the user has already manually entered coordinates, don't overwrite.
    if (coordSource === 'manual' && lat && lon) return;

    const ctrl = new AbortController();
    const t = setTimeout(async () => {
      setGeocodingByName(true);
      setErr(null);
      try {
        const hit = await geocode({ q: trimmed }, ctrl.signal);
        if (!hit) {
          setGeocodingByName(false);
          return;
        }
        setLat(hit.lat.toFixed(4));
        setLon(hit.lon.toFixed(4));
        setCoordSource('name');
        // Don't clobber the user's typed name. Only fill if empty.
        // (They typed "Mom's house in Delhi" → coords from "Delhi"; keep their label.)
      } catch {
        // ignore — likely an abort
      } finally {
        setGeocodingByName(false);
      }
    }, 600);
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [name]);

  // --- Debounced reverse geocode (lat/lon → suggested name) ---
  useEffect(() => {
    if (lastEditedRef.current !== 'coords') return;
    const latN = Number(lat);
    const lonN = Number(lon);
    if (!Number.isFinite(latN) || !Number.isFinite(lonN)) return;
    if (latN === 0 && lonN === 0) return; // empty / 0,0 → don't query
    if (Math.abs(latN) > 90 || Math.abs(lonN) > 180) return;

    const ctrl = new AbortController();
    const t = setTimeout(async () => {
      setGeocodingByCoord(true);
      try {
        const hit = await geocode({ lat: latN, lon: lonN }, ctrl.signal);
        if (!hit) {
          setNameSuggestion(null);
          return;
        }
        setNameSuggestion({ name: hit.name, full: hit.displayName });
      } catch {
        // ignore
      } finally {
        setGeocodingByCoord(false);
      }
    }, 600);
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lat, lon]);

  const acceptNameSuggestion = () => {
    if (!nameSuggestion) return;
    setName(nameSuggestion.name);
    acceptedSuggestionRef.current = true;
    // Switch lastEdited so the forward-geocode effect won't immediately fire on
    // the name we just set from coords.
    lastEditedRef.current = 'coords';
  };

  const submit = async () => {
    setErr(null);
    const latN = Number(lat);
    const lonN = Number(lon);
    const trimmedName = name.trim();
    if (!trimmedName) {
      setErr('Give the location a name.');
      return;
    }
    if (!lat || !lon || !Number.isFinite(latN) || !Number.isFinite(lonN)) {
      setErr('Set lat/lon — type a place name to auto-fill, or enter coordinates.');
      return;
    }
    if (latN === 0 && lonN === 0) {
      setErr('Coordinates of (0, 0) are in the Atlantic Ocean. Did the geocoder fail?');
      return;
    }
    if (Math.abs(latN) > 90 || Math.abs(lonN) > 180) {
      setErr('Latitude must be -90..90 and longitude -180..180.');
      return;
    }
    setBusy(true);
    try {
      const res = await fetch('/api/locations', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: trimmedName, lat: latN, lon: lonN, radiusKm, minAlertMag }),
      });
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        throw new Error(j.error ?? `HTTP ${res.status}`);
      }
      setName('');
      setLat('');
      setLon('');
      setNameSuggestion(null);
      setCoordSource(null);
      lastEditedRef.current = null;
      onAdded();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mb-8 rounded-xl border border-ink-700 bg-ink-800/50 p-5 shadow-sm backdrop-blur-sm">
      <div className="mb-4 flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-ink-300">
        <Plus className="h-4 w-4" /> Add a location
      </div>
      <div className="flex flex-wrap items-end gap-4">
        <div className="flex-1 min-w-[220px]">
          <label className="mb-1.5 block text-[11px] font-semibold uppercase tracking-wider text-ink-400">
            Name <span className="font-normal text-ink-500">(type a place — we'll find coordinates)</span>
          </label>
          <div className="relative">
            <input
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                lastEditedRef.current = 'name';
                acceptedSuggestionRef.current = false;
                if (coordSource !== 'manual') setCoordSource('name');
              }}
              className="w-full rounded-lg border border-ink-600 bg-ink-900 px-3 py-2 pr-9 text-sm text-ink-50 placeholder:text-ink-500 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500 transition-all"
              placeholder="Delhi, Tokyo, Mom's place…"
            />
            {geocodingByName ? (
              <Loader2 className="pointer-events-none absolute right-2.5 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-indigo-400" />
            ) : (
              <Search className="pointer-events-none absolute right-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-500" />
            )}
          </div>
        </div>
        <div>
          <label className="mb-1.5 block text-[11px] font-semibold uppercase tracking-wider text-ink-400">
            Lat
          </label>
          <input
            value={lat}
            onChange={(e) => {
              setLat(e.target.value);
              lastEditedRef.current = 'coords';
              setCoordSource('manual');
            }}
            className="w-24 rounded-lg border border-ink-600 bg-ink-900 px-3 py-2 font-mono text-sm text-ink-50 placeholder:text-ink-500 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500 transition-all"
            placeholder="19.076"
          />
        </div>
        <div>
          <label className="mb-1.5 block text-[11px] font-semibold uppercase tracking-wider text-ink-400">
            Lon
          </label>
          <input
            value={lon}
            onChange={(e) => {
              setLon(e.target.value);
              lastEditedRef.current = 'coords';
              setCoordSource('manual');
            }}
            className="w-24 rounded-lg border border-ink-600 bg-ink-900 px-3 py-2 font-mono text-sm text-ink-50 placeholder:text-ink-500 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500 transition-all"
            placeholder="72.8777"
          />
        </div>
        <div>
          <label className="mb-1.5 block text-[11px] font-semibold uppercase tracking-wider text-ink-400">
            Radius (km)
          </label>
          <input
            type="number"
            min={10}
            max={2000}
            value={radiusKm}
            onChange={(e) => setRadiusKm(Number(e.target.value))}
            className="w-24 rounded-lg border border-ink-600 bg-ink-900 px-3 py-2 text-sm text-ink-50 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500 transition-all"
          />
        </div>
        <div>
          <label className="mb-1.5 block text-[11px] font-semibold uppercase tracking-wider text-ink-400">
            Alert ≥ M
          </label>
          <input
            type="number"
            min={0}
            max={10}
            step={0.1}
            value={minAlertMag}
            onChange={(e) => setMinAlertMag(Number(e.target.value))}
            className="w-24 rounded-lg border border-ink-600 bg-ink-900 px-3 py-2 text-sm text-ink-50 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500 transition-all"
          />
        </div>
        <button
          onClick={submit}
          disabled={busy}
          className="flex h-[38px] items-center gap-2 rounded-lg bg-indigo-500 px-5 text-sm font-medium text-white shadow-sm hover:bg-indigo-600 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2 focus:ring-offset-ink-900 disabled:opacity-50 transition-all"
        >
          {busy ? 'Adding…' : 'Add'}
        </button>
      </div>

      {/* Geocode feedback strip */}
      <div className="mt-3 min-h-[24px] text-xs">
        {coordSource === 'name' && lat && lon && !geocodingByName ? (
          <div className="flex items-center gap-1.5 text-emerald-400">
            <Sparkles className="h-3.5 w-3.5" />
            <span className="font-medium">Found coordinates ({lat}, {lon}) for "{name}". You can override.</span>
          </div>
        ) : geocodingByCoord ? (
          <div className="flex items-center gap-1.5 text-ink-400">
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
            Looking up place name for those coordinates…
          </div>
        ) : nameSuggestion && coordSource === 'manual' && !acceptedSuggestionRef.current ? (
          <div className="flex flex-wrap items-center gap-2 text-ink-300">
            <Sparkles className="h-3.5 w-3.5 text-indigo-400" />
            <span className="font-medium">Suggested name:</span>
            <button
              onClick={acceptNameSuggestion}
              className="rounded-md bg-indigo-500/15 px-2 py-0.5 font-medium text-indigo-300 ring-1 ring-indigo-500/30 hover:bg-indigo-500/25 transition-colors"
              title={nameSuggestion.full}
            >
              {nameSuggestion.name}
            </button>
            <span className="text-ink-500 truncate max-w-md">— {nameSuggestion.full}</span>
          </div>
        ) : null}
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2 text-xs font-medium text-ink-400">
        <span>Quick preset:</span>
        {PRESETS.map((p) => (
          <button
            key={p.name}
            onClick={() => {
              setName(p.name);
              setLat(String(p.lat));
              setLon(String(p.lon));
              setCoordSource('preset');
              setNameSuggestion(null);
              lastEditedRef.current = null;
            }}
            className="rounded-md bg-ink-700 px-2.5 py-1 text-ink-100 hover:bg-ink-600 hover:text-white transition-colors"
          >
            {p.name}
          </button>
        ))}
      </div>

      {err ? <div className="mt-3 flex items-center gap-1.5 text-xs font-medium text-rose-400"><AlertCircle className="h-4 w-4" /> {err}</div> : null}
    </div>
  );
}
