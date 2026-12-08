import { describe, it, expect } from 'vitest'
import { parseBranchGeofence, checkClockLocation, NO_CLOCK_LOCATION_ERROR } from './geofence'

describe('parseBranchGeofence', () => {
  it('all three blank: clears the geofence (nobody can clock in there)', () => {
    expect(parseBranchGeofence('', '', '')).toEqual({
      ok: true, latitude: null, longitude: null, radius_meters: null,
    })
  })

  it('whitespace counts as blank', () => {
    expect(parseBranchGeofence('  ', '\t', ' ')).toEqual({
      ok: true, latitude: null, longitude: null, radius_meters: null,
    })
  })

  it('accepts Kepong normal values', () => {
    expect(parseBranchGeofence('3.2173718', '101.6406565', '100')).toEqual({
      ok: true, latitude: 3.2173718, longitude: 101.6406565, radius_meters: 100,
    })
  })

  it('splits a "lat,lng" pair pasted into the latitude field alone', () => {
    expect(parseBranchGeofence('3.2173718,101.6406565', '', '100')).toEqual({
      ok: true, latitude: 3.2173718, longitude: 101.6406565, radius_meters: 100,
    })
  })

  it('tolerates spaces around a pasted pair', () => {
    expect(parseBranchGeofence(' 3.2173718, 101.6406565 ', '', '')).toEqual({
      ok: true, latitude: 3.2173718, longitude: 101.6406565, radius_meters: null,
    })
  })

  it('does not split a pasted pair when longitude is already filled', () => {
    const res = parseBranchGeofence('3.2173718,101.6406565', '101.6406565', '100')
    expect(res).toEqual({ ok: false, error: 'Latitude and longitude must be numbers.' })
  })

  it('rejects latitude without longitude', () => {
    expect(parseBranchGeofence('3.2173718', '', '')).toEqual({
      ok: false, error: 'Enter both latitude and longitude, or leave both blank.',
    })
  })

  it('rejects longitude without latitude', () => {
    expect(parseBranchGeofence('', '101.6406565', '')).toEqual({
      ok: false, error: 'Enter both latitude and longitude, or leave both blank.',
    })
  })

  it('rejects a radius with no coordinates to centre it on', () => {
    expect(parseBranchGeofence('', '', '100')).toEqual({
      ok: false, error: 'Set a latitude and longitude before setting a radius.',
    })
  })

  it('rejects non-numeric coordinates', () => {
    expect(parseBranchGeofence('three', '101.6406565', '')).toEqual({
      ok: false, error: 'Latitude and longitude must be numbers.',
    })
  })

  it('rejects latitude out of range', () => {
    expect(parseBranchGeofence('91', '101.6406565', '')).toEqual({
      ok: false, error: 'Latitude must be between -90 and 90.',
    })
  })

  it('rejects longitude out of range', () => {
    expect(parseBranchGeofence('3.2173718', '181', '')).toEqual({
      ok: false, error: 'Longitude must be between -180 and 180.',
    })
  })

  it('accepts negative coordinates (southern/western hemispheres)', () => {
    expect(parseBranchGeofence('-33.8688', '-70.6693', '100')).toEqual({
      ok: true, latitude: -33.8688, longitude: -70.6693, radius_meters: 100,
    })
  })

  it('blank radius with coordinates set leaves the app default to apply', () => {
    expect(parseBranchGeofence('3.2173718', '101.6406565', '')).toEqual({
      ok: true, latitude: 3.2173718, longitude: 101.6406565, radius_meters: null,
    })
  })

  it('rejects a radius below 20m — it would lock everyone out', () => {
    expect(parseBranchGeofence('3.2173718', '101.6406565', '1')).toEqual({
      ok: false, error: 'Radius must be a whole number between 20 and 2000 meters.',
    })
  })

  it('rejects a radius above 2000m', () => {
    expect(parseBranchGeofence('3.2173718', '101.6406565', '5000')).toEqual({
      ok: false, error: 'Radius must be a whole number between 20 and 2000 meters.',
    })
  })

  it('rejects a fractional radius', () => {
    expect(parseBranchGeofence('3.2173718', '101.6406565', '100.5')).toEqual({
      ok: false, error: 'Radius must be a whole number between 20 and 2000 meters.',
    })
  })

  it('rejects a non-numeric radius', () => {
    expect(parseBranchGeofence('3.2173718', '101.6406565', 'wide')).toEqual({
      ok: false, error: 'Radius must be a whole number between 20 and 2000 meters.',
    })
  })
})

describe('checkClockLocation', () => {
  const cheras = { id: 'c', name: 'Cheras', latitude: 3.0808, longitude: 101.73335, radius_meters: 100 }
  const kepong = { id: 'k', name: 'Kepong', latitude: 3.21745, longitude: 101.6432, radius_meters: 100 }
  const puchong = { id: 'p', name: 'Puchong', latitude: 3.01758, longitude: 101.61347, radius_meters: 100 }
  const all = [cheras, kepong, puchong]
  const at = (b: { latitude: number; longitude: number }, northM = 0) =>
    ({ lat: b.latitude + northM / 111_195, lng: b.longitude })

  it('passes inside the home outlet and reports the distance', () => {
    const r = checkClockLocation(at(cheras, 40), 'Cheras (Taman Connaught)', all, [])
    expect(r).toMatchObject({ ok: true, branchName: 'Cheras' })
    if (r.ok) expect(Math.round(r.distanceM)).toBe(40)
  })

  it('rejects 150m from the home outlet', () => {
    const r = checkClockLocation(at(cheras, 150), 'Cheras (Taman Connaught)', all, [])
    expect(r).toEqual({
      ok: false,
      error: 'You are 150m away from Cheras. You must be within 100m to clock in.',
    })
  })

  it('rejects a Cheras staff member standing inside Kepong', () => {
    const r = checkClockLocation(at(kepong), 'Cheras (Taman Connaught)', all, [])
    expect(r.ok).toBe(false)
  })

  it('lets a staff member with Kepong as an extra outlet clock in at Kepong', () => {
    const r = checkClockLocation(at(kepong, 20), 'Cheras (Taman Connaught)', all, ['k'])
    expect(r).toMatchObject({ ok: true, branchName: 'Kepong' })
  })

  it('still lets that staff member clock in at the home outlet', () => {
    const r = checkClockLocation(at(cheras, 20), 'Cheras (Taman Connaught)', all, ['k'])
    expect(r).toMatchObject({ ok: true, branchName: 'Cheras' })
  })

  it('an extra outlet does not open the others', () => {
    const r = checkClockLocation(at(puchong), 'Cheras (Taman Connaught)', all, ['k'])
    expect(r.ok).toBe(false)
  })

  it('names the nearest allowed outlet when there is more than one', () => {
    const r = checkClockLocation(at(kepong, 250), 'Cheras (Taman Connaught)', all, ['k'])
    expect(r).toEqual({
      ok: false,
      error: 'You are 250m away from Kepong, the nearest outlet you can clock in at. You must be within 100m.',
    })
  })

  it('falls back to 100m when the outlet has coordinates but no radius', () => {
    const noRadius = [{ ...cheras, radius_meters: null }]
    expect(checkClockLocation(at(cheras, 90), 'Cheras', noRadius, []).ok).toBe(true)
    expect(checkClockLocation(at(cheras, 110), 'Cheras', noRadius, []).ok).toBe(false)
  })

  it('reads numeric columns that arrive as strings', () => {
    const asText = [{ ...cheras, latitude: '3.0808', longitude: '101.73335' }]
    expect(checkClockLocation(at(cheras, 10), 'Cheras', asText, []).ok).toBe(true)
  })

  it('outlet with no coordinates: refused', () => {
    const blank = [{ ...cheras, latitude: null, longitude: null, radius_meters: null }]
    expect(checkClockLocation({ lat: 25.04, lng: 121.53 }, 'Cheras (Taman Connaught)', blank, []))
      .toEqual({ ok: false, error: NO_CLOCK_LOCATION_ERROR })
  })

  it('no matching outlet row: refused', () => {
    expect(checkClockLocation(at(cheras), 'Other', all, []))
      .toEqual({ ok: false, error: NO_CLOCK_LOCATION_ERROR })
  })

  it('empty outlet list: refused', () => {
    expect(checkClockLocation(at(cheras), 'Cheras (Taman Connaught)', [], []))
      .toEqual({ ok: false, error: NO_CLOCK_LOCATION_ERROR })
  })

  it('home outlet without coordinates, extra outlet with: the extra one still works', () => {
    const blankHome = [{ ...cheras, latitude: null, longitude: null }, kepong]
    expect(checkClockLocation(at(kepong, 10), 'Cheras (Taman Connaught)', blankHome, ['k']))
      .toMatchObject({ ok: true, branchName: 'Kepong' })
  })
})
