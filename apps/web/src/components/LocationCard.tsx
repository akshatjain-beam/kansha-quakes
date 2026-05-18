'use client';

import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { LocationMiniMap } from './LocationMiniMap';
import { magBadge, magColor } from '@/lib/visual';
import { Trash2, BellRing, Activity, ChevronDown, ChevronUp } from 'lucide-react';

interface ActivityResponse {
  location: {
    id: string;
    name: string;
    lat: number;
    lon: number;
    radius_km: number;
    min_alert_mag: number;
  };
  counts: { '24h': number; '7d': number; '30d': number };
  largest: { '24h': number; '7d': number; '30d': number };
  risk: {
    score: number;
    raw: number;
    eventsConsidered: number;
    topContributors: Array<{
      eqId: string;
      mag: number | null;
      place: string | null;
      time: string;
      distanceKm: number;
      ageDays: number;
      contribution: number;
    }>;
  };
  nearby: Array<{
    id: string;
    mag: number | null;
    place: string | null;
    time: string;
    alert: string | null;
    lat: number;
    lon: number;
    distance_km: number;
  }>;
  thresholds: { minMag: number; radiusKm: number };
}

export function LocationCard({ id, onChanged }: { id: string; onChanged: () => void }) {
  const [showWhy, setShowWhy] = useState(false);
  const { data, isLoading, isError, refetch } = useQuery<ActivityResponse>({
    queryKey: ['loc-activity', id],
    queryFn: async () => {
      const res = await fetch(`/api/locations/${id}/activity`, { cache: 'no-store' });
      if (!res.ok) throw new Error('failed');
      return res.json();
    },
    refetchInterval: 60_000,
  });

  if (isLoading || !data) {
    return (
      <div className="rounded-lg border border-ink-700 bg-ink-800 p-4">
        <div className="text-sm text-ink-300">Loading…</div>
      </div>
    );
  }
  if (isError) {
    return (
      <div className="rounded-lg border border-rose-500/40 bg-ink-800 p-4 text-rose-300">
        Failed to load.
      </div>
    );
  }

  const { location, risk, counts, largest, nearby, thresholds } = data;
  const score = Math.round(risk.score);
  const scoreColor =
    score >= 70 ? 'text-rose-300' : score >= 40 ? 'text-amber-300' : 'text-emerald-300';

  const remove = async () => {
    if (!confirm(`Remove "${location.name}"?`)) return;
    await fetch(`/api/locations/${id}`, { method: 'DELETE' });
    onChanged();
  };

  return (
    <div className="overflow-hidden rounded-xl border border-ink-700 bg-ink-800 shadow-sm transition-all duration-300 hover:border-ink-600 group">
      <div className="flex items-start justify-between gap-3 border-b border-ink-700 bg-ink-800/80 px-4 py-3 backdrop-blur-sm">
        <div className="min-w-0">
          <div className="truncate text-base font-bold text-ink-50">{location.name}</div>
          <div className="text-[11px] font-medium text-ink-400 mt-0.5">
            {location.lat.toFixed(3)}°, {location.lon.toFixed(3)}° · radius{' '}
            {location.radius_km} km
          </div>
        </div>
        <button
          onClick={remove}
          className="rounded-md p-1.5 text-ink-400 opacity-0 transition-all hover:bg-rose-500/10 hover:text-rose-400 group-hover:opacity-100"
          title="Remove location"
        >
          <Trash2 className="h-4 w-4" />
        </button>
      </div>

      <div className="grid grid-cols-[1fr_1.2fr] gap-0">
        <div className="border-r border-ink-700 p-4 flex flex-col">
          <div className="text-[10px] font-bold uppercase tracking-wider text-ink-400">
            Risk score (30d)
          </div>
          <div className={`mt-2 font-mono text-5xl font-black tracking-tighter ${scoreColor}`}>
            {score}
            <span className="text-lg font-medium text-ink-500">/100</span>
          </div>
          <div className="mt-2 text-[11px] font-medium text-ink-400">
            {risk.eventsConsidered} events considered
          </div>
          
          <div className="mt-auto pt-4">
            <button
              onClick={() => setShowWhy((v) => !v)}
              className="flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wider text-indigo-400 hover:text-indigo-300 transition-colors"
            >
              {showWhy ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
              {showWhy ? 'Hide reasoning' : 'Why this score?'}
            </button>

            {showWhy && (
              <div className="mt-3 max-h-40 overflow-y-auto rounded-lg border border-ink-700 bg-ink-900/50 p-3 text-[11px] text-ink-200 shadow-inner">
                {risk.topContributors.length === 0 ? (
                  <div className="text-ink-400 italic">
                    No qualifying events in radius/window.
                  </div>
                ) : (
                  <ul className="space-y-2">
                    {risk.topContributors.map((c, i) => (
                      <li key={i} className="flex items-center gap-2">
                        <span className="inline-flex h-5 items-center rounded bg-ink-800 px-1.5 font-mono text-[10px] font-bold text-ink-100 border border-ink-700">
                          M{c.mag?.toFixed(1) ?? '–'}
                        </span>
                        <span className="text-ink-300">
                          {Math.round(c.distanceKm)} km away <span className="text-ink-600">·</span> {Math.round(c.ageDays)}d ago
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
                <div className="mt-3 border-t border-ink-700/50 pt-2 text-[10px] text-ink-500 leading-relaxed">
                  Score uses energy(M) × distance² × time-decay (10d half-life), saturated to 0–100.
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="p-4 flex flex-col">
          <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-ink-400">
            <Activity className="h-3 w-3" /> Activity
          </div>
          <table className="mt-3 w-full text-xs">
            <thead>
              <tr className="text-ink-400 border-b border-ink-700/50">
                <th className="text-left font-medium pb-2">Window</th>
                <th className="text-right font-medium pb-2">Count</th>
                <th className="text-right font-medium pb-2">Largest</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-ink-700/30">
              {(['24h', '7d', '30d'] as const).map((w) => (
                <tr key={w} className="transition-colors hover:bg-ink-700/20">
                  <td className="py-2 font-medium text-ink-200">{w}</td>
                  <td className="py-2 text-right font-mono text-ink-100">{counts[w]}</td>
                  <td className="py-2 text-right font-mono">
                    {largest[w] > 0 ? (
                      <span className="inline-flex items-center rounded bg-indigo-500/10 px-1.5 py-0.5 text-[10px] font-bold text-indigo-300">
                        M{largest[w].toFixed(1)}
                      </span>
                    ) : (
                      <span className="text-ink-500">—</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="border-t border-ink-700">
        <LocationMiniMap
          centerLat={location.lat}
          centerLon={location.lon}
          radiusKm={location.radius_km}
          quakes={nearby}
        />
      </div>

      <div className="flex items-center gap-2 border-t border-ink-700 bg-indigo-500/5 px-4 py-2.5 text-[11px] font-medium text-indigo-200/80">
        <BellRing className="h-3.5 w-3.5 text-indigo-400" />
        <span>
          Alerts fire when M ≥ <span className="font-bold text-indigo-300">{thresholds.minMag.toFixed(1)}</span> within <span className="font-bold text-indigo-300">{thresholds.radiusKm} km</span>
        </span>
      </div>
    </div>
  );
}
