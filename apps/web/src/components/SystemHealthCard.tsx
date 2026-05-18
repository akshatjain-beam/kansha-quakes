'use client';

import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';

interface HealthResponse {
  ok: boolean;
  status: 'green' | 'amber' | 'red';
  backfill: string;
  lastSuccessfulPoll: string | null;
  lastSuccessfulPollAgeSec: number | null;
  successRateLastHour: number | null;
  pollsLastHour: number;
  failuresLastHour: number;
  consecutiveFailures: number;
  totalEarthquakes: number;
}

const headerBg = {
  green: 'bg-emerald-500/10 text-emerald-200 border-emerald-500/30',
  amber: 'bg-amber-500/10 text-amber-200 border-amber-500/30',
  red: 'bg-rose-500/10 text-rose-200 border-rose-500/30',
} as const;

function LiveRelativeTime({ dateStr }: { dateStr: string | null }) {
  const [ageSec, setAgeSec] = useState<number | null>(null);

  useEffect(() => {
    if (!dateStr) {
      setAgeSec(null);
      return;
    }
    const update = () => {
      setAgeSec(Math.round((Date.now() - new Date(dateStr).getTime()) / 1000));
    };
    update();
    const interval = setInterval(update, 1000);
    return () => clearInterval(interval);
  }, [dateStr]);

  if (ageSec == null) return <span>never</span>;
  if (ageSec < 90) return <span>{ageSec}s ago</span>;
  return <span>{Math.round(ageSec / 60)} min ago</span>;
}

export function SystemHealthCard() {
  const { data, isLoading } = useQuery<HealthResponse>({
    queryKey: ['health-card'],
    queryFn: async () => {
      const res = await fetch('/api/health', { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.json();
    },
    refetchInterval: 15_000,
  });

  const status = data?.status ?? 'amber';

  return (
    <div className="overflow-hidden rounded-lg border border-ink-700 bg-ink-800 shadow-sm transition-all duration-300 hover:border-ink-600">
      <div
        className={`border-b ${headerBg[status]} flex items-center justify-between px-3 py-2 text-xs uppercase tracking-wide transition-colors duration-500`}
      >
        <div className="flex items-center gap-2">
          <span className="relative flex h-2 w-2">
            {status === 'green' && (
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75"></span>
            )}
            <span
              className={`relative inline-flex h-2 w-2 rounded-full ${
                status === 'green'
                  ? 'bg-emerald-500'
                  : status === 'amber'
                    ? 'bg-amber-500'
                    : 'bg-rose-500'
              }`}
            ></span>
          </span>
          System health
        </div>
      </div>
      <div className="p-4 text-xs">
        {isLoading || !data ? (
          <div className="flex animate-pulse space-x-4">
            <div className="flex-1 space-y-4 py-1">
              <div className="grid grid-cols-2 gap-4">
                <div className="h-2 rounded bg-ink-700"></div>
                <div className="h-2 rounded bg-ink-700"></div>
                <div className="h-2 rounded bg-ink-700"></div>
                <div className="h-2 rounded bg-ink-700"></div>
              </div>
            </div>
          </div>
        ) : (
          <dl className="grid grid-cols-2 gap-y-4 gap-x-2">
            <Item label="Last poll" value={<LiveRelativeTime dateStr={data.lastSuccessfulPoll} />} />
            <Item
              label="Success last hour"
              value={
                data.successRateLastHour != null
                  ? `${(data.successRateLastHour * 100).toFixed(1)}% (${data.pollsLastHour})`
                  : '—'
              }
            />
            <Item
              label="Backfill"
              value={
                <span
                  className={
                    data.backfill === 'done'
                      ? 'text-emerald-400 font-medium'
                      : data.backfill === 'running'
                        ? 'text-amber-400 font-medium animate-pulse'
                        : 'text-rose-400 font-medium'
                  }
                >
                  {data.backfill}
                </span>
              }
            />
            <Item
              label="Consecutive failures"
              value={
                <span
                  className={
                    data.consecutiveFailures > 0 ? 'text-rose-400 font-medium' : 'text-ink-100'
                  }
                >
                  {data.consecutiveFailures}
                </span>
              }
            />
            <Item
              label="Events stored"
              value={data.totalEarthquakes.toLocaleString()}
            />
            <Item label="Failures last hour" value={data.failuresLastHour} />
          </dl>
        )}
      </div>
    </div>
  );
}

function Item({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <dt className="text-[10px] uppercase tracking-wider text-ink-400">{label}</dt>
      <dd className="text-sm font-medium text-ink-100">{value}</dd>
    </div>
  );
}
