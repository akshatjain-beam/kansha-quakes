'use client';

import type { QuakeFeature } from './GlobalView';
import { magBadge, magColor, relativeTime } from '@/lib/visual';
import { Waves, AlertTriangle, ArrowUpRight } from 'lucide-react';
import { useEffect, useState } from 'react';

interface Props {
  items: QuakeFeature[];
  focusId: string | null;
  onFocusChange: (id: string | null) => void;
}

export function QuakeTable({ items, focusId, onFocusChange }: Props) {
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    const interval = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(interval);
  }, []);

  if (items.length === 0) {
    return (
      <div className="grid h-40 place-items-center text-sm text-ink-400">
        <div className="flex flex-col items-center gap-2">
          <AlertTriangle className="h-6 w-6 opacity-50" />
          No events in window.
        </div>
      </div>
    );
  }
  return (
    <table className="w-full text-xs">
      <thead className="sticky top-0 z-10 bg-ink-800/95 backdrop-blur-sm text-left text-ink-400 shadow-sm">
        <tr>
          <th className="px-4 py-3 font-semibold uppercase tracking-wider">M</th>
          <th className="px-4 py-3 font-semibold uppercase tracking-wider">Place</th>
          <th className="px-4 py-3 font-semibold uppercase tracking-wider text-right">When</th>
        </tr>
      </thead>
      <tbody className="divide-y divide-ink-700/50">
        {items.map((q) => {
          const isFocused = focusId === q.id;
          return (
            <tr
              key={q.id}
              onClick={() => onFocusChange(isFocused ? null : q.id)}
              className={`cursor-pointer transition-colors duration-200 hover:bg-ink-700/40 ${
                isFocused ? 'bg-indigo-500/10' : ''
              }`}
            >
              <td className="px-4 py-3 align-top">
                <span
                  className="inline-flex h-7 w-10 items-center justify-center rounded-md font-mono text-[12px] font-bold shadow-sm"
                  style={{ background: magColor(q.mag, q.alert), color: '#0b1020' }}
                >
                  {magBadge(q.mag)}
                </span>
              </td>
              <td className="px-4 py-3">
                <div className={`font-medium transition-colors ${isFocused ? 'text-indigo-300' : 'text-ink-100'}`}>
                  {q.place ?? '—'}
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-2 text-[10px] font-medium text-ink-400">
                  {q.alert && (
                    <span className={`rounded-sm px-1.5 py-0.5 uppercase tracking-wider ${
                      q.alert === 'red' ? 'bg-rose-500/20 text-rose-300' :
                      q.alert === 'orange' ? 'bg-orange-500/20 text-orange-300' :
                      q.alert === 'yellow' ? 'bg-yellow-500/20 text-yellow-300' :
                      'bg-emerald-500/20 text-emerald-300'
                    }`}>
                      PAGER {q.alert}
                    </span>
                  )}
                  {q.tsunami && (
                    <span className="flex items-center gap-1 rounded-sm bg-blue-500/20 px-1.5 py-0.5 text-blue-300">
                      <Waves className="h-3 w-3" /> tsunami
                    </span>
                  )}
                  {q.sig > 0 && <span className="text-ink-500">sig {q.sig}</span>}
                  {q.depth_km != null && <span className="text-ink-500">{q.depth_km.toFixed(0)} km deep</span>}
                </div>
              </td>
              <td className="px-4 py-3 text-right align-top text-ink-400">
                <div className="font-medium whitespace-nowrap" title={new Date(q.time).toUTCString()}>
                  {relativeTime(q.time, now)} ago
                </div>
                {isFocused && q.url && (
                  <a
                    href={q.url}
                    target="_blank"
                    rel="noreferrer"
                    className="mt-1 inline-flex items-center gap-1 text-[10px] font-medium text-indigo-400 hover:text-indigo-300"
                    onClick={(e) => e.stopPropagation()}
                  >
                    USGS <ArrowUpRight className="h-3 w-3" />
                  </a>
                )}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
