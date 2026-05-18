'use client';

import { useQuery } from '@tanstack/react-query';
import { useState, useMemo } from 'react';
import { QuakeMap } from './QuakeMap';
import { QuakeTable } from './QuakeTable';
import { SystemHealthCard } from './SystemHealthCard';
import { Clock, Filter, ActivitySquare } from 'lucide-react';

const WINDOWS = ['1h', '24h', '7d', '30d'] as const;
type Window = (typeof WINDOWS)[number];

export interface QuakeFeature {
  id: string;
  mag: number | null;
  place: string | null;
  time: string;
  updated: string;
  alert: string | null;
  sig: number;
  tsunami: boolean;
  mag_type: string | null;
  depth_km: number | null;
  url: string | null;
  felt: number | null;
  cdi: number | null;
  mmi: number | null;
  lat: number;
  lon: number;
}

export function GlobalView() {
  const [window, setWindow] = useState<Window>('24h');
  const [minMag, setMinMag] = useState<number>(0);
  const [focusId, setFocusId] = useState<string | null>(null);

  const { data, isLoading, isError } = useQuery<{
    items: QuakeFeature[];
    count: number;
  }>({
    queryKey: ['quakes', window, minMag],
    queryFn: async () => {
      const url = `/api/quakes?window=${window}&minMag=${minMag}&limit=1000`;
      const res = await fetch(url, { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.json();
    },
    refetchInterval: 30_000,
  });

  const items = useMemo(() => data?.items ?? [], [data]);

  return (
    <div className="mx-auto max-w-[1600px] px-4 py-6 animate-in fade-in duration-500">
      <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <div className="rounded-lg bg-indigo-500/10 p-2 text-indigo-400">
            <ActivitySquare className="h-6 w-6" />
          </div>
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-ink-50">Global activity</h1>
            <div className="text-sm font-medium text-ink-400">
              {data ? (
                <span className="flex items-center gap-1.5">
                  <span className="relative flex h-2 w-2">
                    <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75"></span>
                    <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500"></span>
                  </span>
                  {data.count.toLocaleString()} events found
                </span>
              ) : (
                'Loading events...'
              )}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-ink-700 bg-ink-800/50 p-1.5 shadow-sm backdrop-blur-sm">
          <div className="flex items-center gap-1 rounded-lg bg-ink-900/50 p-1">
            <Clock className="ml-2 mr-1 h-4 w-4 text-ink-400" />
            {WINDOWS.map((w) => (
              <button
                key={w}
                onClick={() => setWindow(w)}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition-all duration-200 ${
                  window === w
                    ? 'bg-indigo-500 text-white shadow-sm'
                    : 'text-ink-300 hover:bg-ink-700 hover:text-ink-100'
                }`}
              >
                {w}
              </button>
            ))}
          </div>

          <div className="h-6 w-px bg-ink-700 hidden sm:block"></div>

          <label className="flex items-center gap-2 px-2 text-xs font-medium text-ink-300">
            <Filter className="h-4 w-4 text-ink-400" />
            Min Mag
            <input
              type="number"
              step="0.5"
              min="0"
              max="9"
              value={minMag}
              onChange={(e) => setMinMag(Number(e.target.value))}
              className="w-16 rounded-md border border-ink-600 bg-ink-900 px-2 py-1.5 text-ink-50 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500 transition-all"
            />
          </label>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1fr_420px]">
        <div className="overflow-hidden rounded-xl border border-ink-700 bg-ink-800 shadow-sm transition-all duration-300 hover:border-ink-600">
          {isError ? (
            <div className="grid h-[60vh] place-items-center text-rose-400 font-medium">
              <div className="flex flex-col items-center gap-2">
                <div className="rounded-full bg-rose-500/10 p-3">
                  <ActivitySquare className="h-8 w-8" />
                </div>
                Failed to load events
              </div>
            </div>
          ) : (
            <QuakeMap
              items={items}
              focusId={focusId}
              onFocusChange={setFocusId}
              loading={isLoading}
            />
          )}
        </div>

        <div className="flex flex-col gap-6">
          <SystemHealthCard />
          <div className="flex max-h-[70vh] flex-col overflow-hidden rounded-xl border border-ink-700 bg-ink-800 shadow-sm transition-all duration-300 hover:border-ink-600">
            <div className="border-b border-ink-700 bg-ink-800/80 px-4 py-3 text-xs font-bold uppercase tracking-wider text-ink-300 backdrop-blur-sm">
              Recent events
            </div>
            <div className="scrollbar-thin overflow-y-auto">
              <QuakeTable items={items} focusId={focusId} onFocusChange={setFocusId} />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
