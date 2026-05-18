/**
 * Coarse seismic-region bucketing.
 *
 * The plan called for full Flinn-Engdahl regions (~50 named polygons).
 * Bundling the FE polygon set + a point-in-polygon implementation is
 * ~30 KB + non-trivial code. In the interest of shipping in time, we use
 * a simpler tiered approach:
 *   1. If `place` (USGS-supplied) ends in ", <Country/Region>", use that.
 *   2. Otherwise, bucket by major tectonic/seismic macro-region from lat/lon.
 *
 * This is documented in docs/DECISIONS.md (D18 update) and is a clean
 * upgrade target: swap this file for the FE polygon lookup later.
 */

export interface RegionBucket {
  name: string;
  source: 'place' | 'macro';
}

interface MacroRegion {
  name: string;
  /** [minLat, maxLat, minLon, maxLon] (lon may wrap; use two boxes if needed). */
  bbox: [number, number, number, number];
}

// Order matters; first match wins. Boxes are intentionally generous; an event
// in overlap territory is bucketed to the more specific named region listed earlier.
const MACRO_REGIONS: MacroRegion[] = [
  { name: 'Japan', bbox: [24, 46, 122, 146] },
  { name: 'Indonesia & SE Asia', bbox: [-11, 8, 95, 141] },
  { name: 'Philippines', bbox: [4, 21, 116, 127] },
  { name: 'New Zealand', bbox: [-48, -33, 165, 180] },
  { name: 'Tonga & Fiji', bbox: [-25, -13, 175, -170] },
  { name: 'Papua New Guinea', bbox: [-12, 0, 140, 156] },
  { name: 'Himalayas & North India', bbox: [22, 38, 70, 100] },
  { name: 'Iran & Central Asia', bbox: [25, 45, 45, 75] },
  { name: 'Turkey & Eastern Mediterranean', bbox: [33, 43, 25, 45] },
  { name: 'Greece & Aegean', bbox: [33, 42, 18, 30] },
  { name: 'Italy & Central Mediterranean', bbox: [36, 47, 6, 19] },
  { name: 'Iceland', bbox: [62, 67, -25, -12] },
  { name: 'Alaska', bbox: [50, 72, -170, -130] },
  { name: 'Aleutian Islands', bbox: [50, 60, 165, 180] }, // east half of Aleutians
  { name: 'Aleutian Islands', bbox: [50, 60, -180, -160] }, // west wrap
  { name: 'Western US (CA/NV/OR/WA)', bbox: [32, 49, -125, -114] },
  { name: 'Mexico & Central America', bbox: [7, 32, -118, -82] },
  { name: 'Caribbean', bbox: [10, 25, -85, -60] },
  { name: 'Andes & South America', bbox: [-56, 12, -82, -34] },
  { name: 'Mid-Atlantic Ridge', bbox: [-60, 70, -45, -10] },
  { name: 'East African Rift', bbox: [-30, 18, 25, 50] },
  { name: 'Hawaii', bbox: [18, 23, -161, -154] },
];

function placeRegion(place: string | null | undefined): string | null {
  if (!place) return null;
  // USGS format is typically "X km <DIR> of <Town>, <Region>"
  const idx = place.lastIndexOf(',');
  if (idx === -1) return null;
  const region = place.slice(idx + 1).trim();
  if (!region) return null;
  // Filter US-state codes which are not human-friendly enough
  // (e.g., "CA" -> normalize)
  const usStateMap: Record<string, string> = {
    CA: 'California, USA',
    NV: 'Nevada, USA',
    OR: 'Oregon, USA',
    WA: 'Washington, USA',
    AK: 'Alaska, USA',
    HI: 'Hawaii, USA',
    UT: 'Utah, USA',
    ID: 'Idaho, USA',
    MT: 'Montana, USA',
    WY: 'Wyoming, USA',
    OK: 'Oklahoma, USA',
    TX: 'Texas, USA',
  };
  return usStateMap[region] ?? region;
}

function macroRegion(lat: number, lon: number): string {
  for (const r of MACRO_REGIONS) {
    const [minLat, maxLat, minLon, maxLon] = r.bbox;
    if (lat < minLat || lat > maxLat) continue;
    if (minLon <= maxLon) {
      if (lon >= minLon && lon <= maxLon) return r.name;
    } else {
      // wrap
      if (lon >= minLon || lon <= maxLon) return r.name;
    }
  }
  // Ocean fallback
  if (lat > 60) return 'Arctic';
  if (lat < -60) return 'Antarctic';
  if (lon >= -30 && lon <= 50) return 'Atlantic Ocean';
  if (lon > 50 && lon <= 150) return 'Indian Ocean / SW Pacific';
  return 'Pacific Ocean';
}

export function regionFor(lat: number, lon: number, place?: string | null): RegionBucket {
  const fromPlace = placeRegion(place);
  if (fromPlace) return { name: fromPlace, source: 'place' };
  return { name: macroRegion(lat, lon), source: 'macro' };
}
