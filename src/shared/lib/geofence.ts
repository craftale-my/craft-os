/** Parsed geofence values, shaped to drop straight onto a `branches` row.
 *
 *  The columns are nullable, but an outlet without coordinates is one nobody
 *  can clock in at: `checkClockLocation` below refuses when it has nothing to
 *  compare against. */
export type GeofenceParseResult =
  | { ok: true; latitude: number | null; longitude: number | null; radius_meters: number | null }
  | { ok: false; error: string }

/** Google Maps copies a location as "3.2173718,101.6406565" — one string. */
const LAT_LNG_PAIR = /^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/

/** Hard floor on the radius. A branch saved with 1m would reject every
 *  clock-in at that branch, and the staff-facing message ("You are 12m away
 *  from X") gives nobody a reason to suspect the setting. */
const MIN_RADIUS_M = 20
const MAX_RADIUS_M = 2000

export function parseBranchGeofence(lat: string, lng: string, radius: string): GeofenceParseResult {
  let latRaw = lat.trim()
  let lngRaw = lng.trim()
  const radiusRaw = radius.trim()

  // Accept a pasted "lat,lng" pair in the latitude field rather than rejecting
  // the exact thing someone copying from Google Maps will paste first.
  const pair = LAT_LNG_PAIR.exec(latRaw)
  if (pair && !lngRaw) {
    latRaw = pair[1]
    lngRaw = pair[2]
  }

  if (!latRaw && !lngRaw) {
    if (radiusRaw) {
      return { ok: false, error: 'Set a latitude and longitude before setting a radius.' }
    }
    return { ok: true, latitude: null, longitude: null, radius_meters: null }
  }

  if (!latRaw || !lngRaw) {
    return { ok: false, error: 'Enter both latitude and longitude, or leave both blank.' }
  }

  const latNum = Number(latRaw)
  const lngNum = Number(lngRaw)
  if (!Number.isFinite(latNum) || !Number.isFinite(lngNum)) {
    return { ok: false, error: 'Latitude and longitude must be numbers.' }
  }
  if (latNum < -90 || latNum > 90) {
    return { ok: false, error: 'Latitude must be between -90 and 90.' }
  }
  if (lngNum < -180 || lngNum > 180) {
    return { ok: false, error: 'Longitude must be between -180 and 180.' }
  }

  if (!radiusRaw) {
    // Coordinates without a radius: `checkClockLocation` falls back to 100m.
    return { ok: true, latitude: latNum, longitude: lngNum, radius_meters: null }
  }

  const radiusNum = Number(radiusRaw)
  if (!Number.isInteger(radiusNum) || radiusNum < MIN_RADIUS_M || radiusNum > MAX_RADIUS_M) {
    return {
      ok: false,
      error: `Radius must be a whole number between ${MIN_RADIUS_M} and ${MAX_RADIUS_M} meters.`,
    }
  }

  return { ok: true, latitude: latNum, longitude: lngNum, radius_meters: radiusNum }
}

// ─── Clock-in distance rule ──────────────────────────────────────────────────

/** A `branches` row as the clock-in check needs it. Postgres `numeric` can
 *  arrive as a string, so coordinates are read through Number(). */
export interface ClockBranch {
  id: string
  name: string
  latitude: number | string | null
  longitude: number | string | null
  radius_meters: number | null
}

export type ClockLocationResult =
  | { ok: true; branchName: string; distanceM: number }
  | { ok: false; error: string }

/** Shown when none of the person's outlets has coordinates to compare against.
 *  Refusing is deliberate: until 2026-12-08 this case passed with a recorded
 *  distance of 0, which is how the check stayed off for five months. */
export const NO_CLOCK_LOCATION_ERROR =
  'Your outlet has no clock-in location set, so your position cannot be checked. Please contact your manager.'

/** Radius used when an outlet has coordinates but no radius of its own. */
export const DEFAULT_CLOCK_RADIUS_M = 100

export function haversineDistance(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371000
  const toRad = (d: number) => d * Math.PI / 180
  const dLat = toRad(lat2 - lat1)
  const dLng = toRad(lng2 - lng1)
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
}

/** Where may this person clock in from?
 *
 *  Their home outlet is matched the way it always was: the first word of
 *  `staff.branch` ("Cheras (Taman Connaught)" → "Cheras") inside `branches.name`.
 *  `extraBranchIds` (staff.extra_clock_branch_ids) adds further outlets for
 *  people who work across sites. Standing inside the radius of any allowed
 *  outlet passes; the nearest one is the one reported. */
export function checkClockLocation(
  pos: { lat: number; lng: number },
  staffBranch: string,
  branches: ClockBranch[],
  extraBranchIds: string[],
): ClockLocationResult {
  const keyword = staffBranch.split(' ')[0].toLowerCase()
  const home = keyword ? branches.find(b => b.name.toLowerCase().includes(keyword)) : undefined
  const extras = branches.filter(b => extraBranchIds.includes(b.id) && b.id !== home?.id)

  const fenced = [...(home ? [home] : []), ...extras]
    .filter(b => b.latitude != null && b.longitude != null)
    .map(b => ({
      name: b.name,
      radius: b.radius_meters ?? DEFAULT_CLOCK_RADIUS_M,
      dist: haversineDistance(pos.lat, pos.lng, Number(b.latitude), Number(b.longitude)),
    }))
    .sort((a, b) => a.dist - b.dist)

  if (fenced.length === 0) {
    return { ok: false, error: NO_CLOCK_LOCATION_ERROR }
  }

  const inside = fenced.find(b => b.dist <= b.radius)
  if (inside) {
    return { ok: true, branchName: inside.name, distanceM: inside.dist }
  }

  const nearest = fenced[0]
  return {
    ok: false,
    error: fenced.length === 1
      ? `You are ${Math.round(nearest.dist)}m away from ${nearest.name}. You must be within ${nearest.radius}m to clock in.`
      : `You are ${Math.round(nearest.dist)}m away from ${nearest.name}, the nearest outlet you can clock in at. You must be within ${nearest.radius}m.`,
  }
}
