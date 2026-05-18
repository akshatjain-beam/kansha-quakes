import { z } from 'zod';

/**
 * USGS GeoJSON summary feed schema.
 * Reference: https://earthquake.usgs.gov/earthquakes/feed/v1.0/geojson.php
 *
 * Many fields are nullable in practice (USGS does not always populate them);
 * we treat them as nullable rather than required-but-optional to fail loudly
 * only on truly malformed payloads.
 */

export const UsgsPropertiesSchema = z.object({
  mag: z.number().nullable(),
  place: z.string().nullable(),
  time: z.number(),
  updated: z.number(),
  tz: z.number().nullable().optional(),
  url: z.string().nullable(),
  detail: z.string().nullable().optional(),
  felt: z.number().nullable().optional(),
  cdi: z.number().nullable().optional(),
  mmi: z.number().nullable().optional(),
  alert: z.string().nullable().optional(),
  status: z.string(),
  tsunami: z.number().int(),
  sig: z.number().int(),
  net: z.string().nullable().optional(),
  code: z.string().nullable().optional(),
  ids: z.string().nullable().optional(),
  sources: z.string().nullable().optional(),
  types: z.string().nullable().optional(),
  nst: z.number().nullable().optional(),
  dmin: z.number().nullable().optional(),
  rms: z.number().nullable().optional(),
  gap: z.number().nullable().optional(),
  magType: z.string().nullable().optional(),
  type: z.string(),
  title: z.string().optional(),
});

export const UsgsGeometrySchema = z.object({
  type: z.literal('Point'),
  // [lon, lat, depth]
  coordinates: z.tuple([z.number(), z.number(), z.number().nullable()]),
});

export const UsgsFeatureSchema = z.object({
  type: z.literal('Feature'),
  id: z.string(),
  properties: UsgsPropertiesSchema,
  geometry: UsgsGeometrySchema.nullable(),
});

export const UsgsMetadataSchema = z.object({
  generated: z.number(),
  url: z.string(),
  title: z.string(),
  api: z.string().optional(),
  count: z.number().int(),
  status: z.number().int(),
});

export const UsgsFeatureCollectionSchema = z.object({
  type: z.literal('FeatureCollection'),
  metadata: UsgsMetadataSchema,
  bbox: z.array(z.number()).optional(),
  features: z.array(UsgsFeatureSchema),
});

export type UsgsFeature = z.infer<typeof UsgsFeatureSchema>;
export type UsgsFeatureCollection = z.infer<typeof UsgsFeatureCollectionSchema>;
export type UsgsProperties = z.infer<typeof UsgsPropertiesSchema>;

export interface NormalizedQuake {
  id: string;
  mag: number | null;
  place: string | null;
  time: Date;
  updated: Date;
  felt: number | null;
  cdi: number | null;
  mmi: number | null;
  alert: string | null;
  status: string;
  tsunami: boolean;
  sig: number;
  magType: string | null;
  type: string;
  url: string | null;
  detailUrl: string | null;
  lon: number;
  lat: number;
  depthKm: number | null;
  raw: unknown;
}

/**
 * Normalize a USGS Feature to our internal shape.
 * Skips features without geometry (we cannot place them on a map).
 */
export function normalizeFeature(feature: UsgsFeature): NormalizedQuake | null {
  if (!feature.geometry) return null;
  const [lon, lat, depth] = feature.geometry.coordinates;
  const p = feature.properties;
  return {
    id: feature.id,
    mag: p.mag,
    place: p.place,
    time: new Date(p.time),
    updated: new Date(p.updated),
    felt: p.felt ?? null,
    cdi: p.cdi ?? null,
    mmi: p.mmi ?? null,
    alert: p.alert ?? null,
    status: p.status,
    tsunami: p.tsunami === 1,
    sig: p.sig,
    magType: p.magType ?? null,
    type: p.type,
    url: p.url,
    detailUrl: p.detail ?? null,
    lon,
    lat,
    depthKm: depth ?? null,
    raw: feature,
  };
}
