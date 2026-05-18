import Link from 'next/link';
import { HealthBadge } from './HealthBadge';
import { Globe, MapPin, Activity } from 'lucide-react';

export function Header() {
  return (
    <header className="sticky top-0 z-50 border-b border-ink-700 bg-ink-800/80 backdrop-blur-md shadow-sm">
      <div className="mx-auto flex max-w-[1600px] items-center justify-between gap-4 px-4 py-3">
        <Link href="/" className="flex items-center gap-3 group">
          <div className="grid h-9 w-9 place-items-center rounded-lg bg-gradient-to-br from-indigo-500 to-purple-600 text-white shadow-md transition-transform duration-300 group-hover:scale-105">
            <Activity className="h-5 w-5" />
          </div>
          <div>
            <div className="text-sm font-bold tracking-wide text-ink-50 transition-colors duration-300 group-hover:text-white">
              Kansha Quake Monitor
            </div>
            <div className="text-[11px] font-medium text-ink-400">
              USGS · live · per-location risk
            </div>
          </div>
        </Link>

        <nav className="flex items-center gap-2 sm:gap-6 text-sm font-medium">
          <Link 
            href="/" 
            className="flex items-center gap-2 rounded-md px-3 py-2 text-ink-300 transition-all duration-200 hover:bg-ink-700/50 hover:text-ink-50 active:scale-95"
          >
            <Globe className="h-4 w-4" />
            <span className="hidden sm:inline">Global</span>
          </Link>
          <Link 
            href="/locations" 
            className="flex items-center gap-2 rounded-md px-3 py-2 text-ink-300 transition-all duration-200 hover:bg-ink-700/50 hover:text-ink-50 active:scale-95"
          >
            <MapPin className="h-4 w-4" />
            <span className="hidden sm:inline">Locations</span>
          </Link>
          <div className="ml-2 hidden sm:block h-5 w-px bg-ink-700"></div>
          <HealthBadge />
        </nav>
      </div>
    </header>
  );
}
