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
  consecutiveFailures: number;
  totalEarthquakes: number;
}

const dotColor = {
  green: 'bg-emerald-500',
  amber: 'bg-amber-500',
  red: 'bg-rose-500',
} as const;

function LivePollAge({ dateStr }: { dateStr: string | null }) {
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

  if (ageSec == null) return <span>–</span>;
  if (ageSec < 60) return <span>{ageSec}s</span>;
  return <span>{Math.round(ageSec / 60)}m</span>;
}

export function HealthBadge() {
  const { data } = useQuery<HealthResponse>({
    queryKey: ['health'],
    queryFn: async () => {
      const res = await fetch('/api/health', { cache: 'no-store' });
      if (!res.ok) {
        return {
          ok: false,
          status: 'red',
          backfill: 'unknown',
          lastSuccessfulPoll: null,
          lastSuccessfulPollAgeSec: null,
          successRateLastHour: null,
          consecutiveFailures: 0,
          totalEarthquakes: 0,
        } as HealthResponse;
      }
      return res.json();
    },
    refetchInterval: 15_000,
  });

  const status = data?.status ?? 'amber';
  const rate = data?.successRateLastHour;
  const rateStr = rate == null ? '–' : `${(rate * 100).toFixed(0)}%`;

  return (
    <div
      className="flex items-center gap-2 rounded-full border border-ink-700 bg-ink-800/80 px-3 py-1.5 text-xs font-medium shadow-sm transition-colors hover:bg-ink-700"
      title={
        data
          ? `Backfill: ${data.backfill} · ${data.totalEarthquakes.toLocaleString()} events stored · ${data.consecutiveFailures} consecutive failures`
          : 'loading'
      }
    >
      <span className="relative flex h-2 w-2">
        {status === 'green' && (
          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75"></span>
        )}
        <span className={`relative inline-flex h-2 w-2 rounded-full ${dotColor[status]}`} />
      </span>
      <span className="text-ink-50 hidden sm:inline">System</span>
      <span className="text-ink-400 hidden sm:inline">last poll</span>
      <span className="font-mono text-ink-100">
        <LivePollAge dateStr={data?.lastSuccessfulPoll ?? null} />
      </span>
      <span className="text-ink-500">·</span>
      <span className="font-mono text-ink-100">{rateStr}</span>
      <span className="text-ink-400 hidden sm:inline">/1h</span>
    </div>
  );
}
