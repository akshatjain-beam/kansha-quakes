# USGS field strategy — what we surface vs. ignore, and why

The USGS GeoJSON exposes 26 properties per event. Triaging them is the core product judgment the assignment is testing. This file is the audit trail.

## Surfaced fields (used in UI, alerting, or risk scoring)

| Field | Where it appears | Why we surface it |
|---|---|---|
| `mag` | Map circle size, table column, alert text, all magnitude-band aggregations, risk score | The primary axis. Logarithmic in energy. |
| `magType` | Table chip ("Mw", "Md", "mb", "Ml") | Different methods have different uncertainty; surfaces confidence to the reader without filtering. |
| `time` | Table "When" column, time-window filter, time-decay term in risk score | Recency drives relevance. |
| `updated` | Internal — drives revision detection; not displayed | Critical: the dedup/revision watermark. Without it we'd either spam on every revision or miss real upgrades. |
| `place` | Table row primary text, alert message header | Human-readable location. Pure UX. Also the input to our region bucketing for "Top 3 active regions". |
| `geometry.coordinates` (lon, lat, depth) | Map markers, all radius/spatial queries (PostGIS geography) | Non-negotiable. |
| `depth_km` | Table sub-line, popup, alert text | Deep quakes are felt very differently than shallow ones at the same magnitude. |
| `alert` (PAGER level) | Map marker color (override), table sub-line, alert severity | USGS's expert impact estimate. When present it's a much better severity signal than raw magnitude. |
| `sig` (significance, 0–1000) | Table sort tiebreaker, sub-line | USGS's composite of magnitude + felt + impact — useful for "what to show first". |
| `tsunami` | Map popup icon, table sub-line, alert text | Critical safety signal. |
| `mmi` (Modified Mercalli Intensity) | Map popup, location detail | Instrumented shaking severity — useful per-location ("how hard would this have shaken you"). |
| `cdi` (Community Decimal Intensity) | Map popup | Crowdsourced "Did You Feel It" intensity. Surfaced when present; signals public attention. |
| `felt` | Alert message, popup | Number of DYFI reports — proxy for how widely felt. |
| `url` | Every alert and table row links here | Source of truth for the curious user. |
| `status` (`automatic`/`reviewed`) | Internal — could be a chip; currently not displayed prominently | We do NOT delay alerts for human review (defeats the point). |

## Ignored fields and why

| Field | Why we ignore it |
|---|---|
| `tz` | Deprecated by USGS, often null. We compute timezone from coordinates if needed. |
| `net`, `code`, `ids`, `sources`, `types` | Internal USGS network/contributor metadata. Useful for forensics; stored in `raw` jsonb but not surfaced. |
| `detail` | Points to a per-event detail JSON (focal mechanisms, ShakeMap). Out of scope for v1; a seismologist UI would surface this. |
| `nst` (number of stations), `dmin`, `rms`, `gap` | Quality-of-solution metrics. Important for a researcher; noise for an end user. We could use `gap < 180°` as a confidence filter later. |
| `type` | Almost always `"earthquake"`; occasionally `"explosion"` or `"quarry blast"`. We DO filter to `type == 'earthquake'` for risk-score and alerting (don't alert on a quarry), but we don't surface the field in the UI. |

## The product judgment

An end user — a family member of an elder, in our actual target product — cares about exactly four questions:

1. Is something dangerous happening near me? → **mag**, **place**, **alert**, **distance** from a saved location.
2. How bad? → **mag**, **alert**, **mmi**, **tsunami**.
3. How recent? → **time**.
4. How confident? → **status**, **magType**, **sig** (and we display PAGER `alert` because it explicitly factors confidence into impact).

Every surfaced field maps to one of those questions. Every ignored field is either redundant, low-quality, or only meaningful to a domain expert. That filter is the reason for every choice above.

## Risk score uses

Of the surfaced set, the risk score itself uses only **mag**, **time**, and **distance** (computed from `geometry`). Every other surfaced field is for the human reader. This is intentional: a number a user has to act on must be explainable in one sentence ("recent close big quakes raise it; old / far / small ones don't"), and three inputs is the most we can defend without either over-fitting or losing trust.
