-- Public holidays, Christmas 2026 to 2027-12-31, for Kuala Lumpur and Selangor outlets.
-- Source: "Public Holidays in Malaysia for Year 2027 – National and State", announced by
-- the Cabinet, Constitution and Inter-Governmental Relations Division, Prime Minister's
-- Department, as circulated by FMM (GI/15/2026, 27 Aug 2026), read 2026-12-08:
-- https://www.fmm.org.my/uploads/files/fmm/20260828_144306_GI15%20-%202027%20Public%20Holiday%20National%20&%20State%20-%2027%20Aug.pdf
-- Christmas 2026 is the fixed 25 December date.
--
-- scope: ALL = every active outlet; KL = Kuala Lumpur outlets; SEL = Selangor outlets.
-- Dates the announcement marks "subject to change": Hari Raya Puasa, Hari Raya Qurban,
-- Deepavali. Correct them in Settings → Public Holidays if they move.
-- No "following day" substitute rows: a holiday on someone's Rest Day already earns
-- that person a PH credit.
-- Idempotent: a date already entered is left alone.
with src (date, name, scope) as (
  values
    ('2026-12-25'::date, 'Christmas',                          'ALL'),
    ('2027-01-01'::date, 'New Year',                           'ALL'),
    ('2027-01-22'::date, 'Thaipusam',                          'ALL'),
    ('2027-02-01'::date, 'Federal Territory Day',              'KL'),
    ('2027-02-06'::date, 'Chinese New Year',                   'ALL'),
    ('2027-02-07'::date, 'Chinese New Year (2nd day)',         'ALL'),
    ('2027-02-24'::date, 'Nuzul Al-Quran',                     'ALL'),
    ('2027-03-10'::date, 'Hari Raya Puasa',                    'ALL'),
    ('2027-03-11'::date, 'Hari Raya Puasa (2nd day)',          'ALL'),
    ('2027-05-01'::date, 'Workers'' Day',                      'ALL'),
    ('2027-05-17'::date, 'Hari Raya Qurban',                   'ALL'),
    ('2027-05-20'::date, 'Wesak Day',                          'ALL'),
    ('2027-06-06'::date, 'Awal Muharam (Maal Hijrah)',         'ALL'),
    ('2027-06-07'::date, 'Yang di-Pertuan Agong''s Birthday',  'ALL'),
    ('2027-08-15'::date, 'Prophet Muhammad''s Birthday',       'ALL'),
    ('2027-08-31'::date, 'National Day',                       'ALL'),
    ('2027-09-16'::date, 'Malaysia Day',                       'ALL'),
    ('2027-10-28'::date, 'Deepavali',                          'ALL'),
    ('2027-12-11'::date, 'Sultan of Selangor''s Birthday',     'SEL'),
    ('2027-12-25'::date, 'Christmas',                          'ALL')
), ins as (
  insert into public_holidays (date, name)
  select date, name from src
  on conflict (date) do nothing
  returning id, date
)
insert into public_holiday_branches (public_holiday_id, branch_id)
select i.id, b.id
  from ins i
  join src s on s.date = i.date
  join branches b on b.is_active
   and (s.scope = 'ALL'
     or (s.scope = 'KL'  and b.name = any (array['Cheras','Kepong']))
     or (s.scope = 'SEL' and b.name = any (array['Puchong'])))
on conflict do nothing;
