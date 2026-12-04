-- ============================================================================
-- Clock-in geofence, part B: outlet coordinates (2026-12-04)
--
-- Run AFTER part A and AFTER the front end with checkClockLocation is live.
-- This is the statement that switches the distance check on: until an outlet
-- has coordinates, clock-in from anywhere is allowed.
--
-- Coordinates are the median of each outlet's own staff clock-in positions
-- over 2026-11-04 .. 2026-12-04 (Cheras 732, Puchong 280, Kepong 227 clock-ins).
-- The Kepong point in migration-2026-10-12-branch-kepong.sql (3.2173718,
-- 101.6406565) sits about 290 m west of where staff actually stand, so it is
-- not used.
--
-- Radius 100 m at every outlet (owner's rule). Demo is left without
-- coordinates; no staff are assigned to it.
-- ============================================================================

update branches set latitude = 3.08080, longitude = 101.73335, radius_meters = 100 where name = 'Cheras';
update branches set latitude = 3.21745, longitude = 101.64320, radius_meters = 100 where name = 'Kepong';
update branches set latitude = 3.01758, longitude = 101.61347, radius_meters = 100 where name = 'Puchong';

-- == Verify ==================================================================
select name, latitude, longitude, radius_meters from branches order by name;

-- Rollback (back to clock-in from anywhere):
-- update branches set latitude = null, longitude = null, radius_meters = null
--  where name in ('Cheras','Kepong','Puchong');
