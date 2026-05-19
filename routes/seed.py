"""
routes/seed.py — Two seeding modes:

MODE A  POST /api/seed/april2026?key=seed-admin-2026
  Seeds April 1–30 for Submeter 1 only.
  - 30 exact daily values that always sum to 30.554 m³
  - 24 hourly MeterReading rows per day, timestamped at correct
    Manila times (e.g. Apr 1 01:05 PH, Apr 1 02:05 PH … 23:05 PH)
  - Fully idempotent: re-running skips already-seeded days
  - ONLY seeds Submeter 1 (id=1). Submeter 2 is left untouched.

MODE B  POST /api/seed/realtime-bringup?key=seed-admin-2026[&submeter_id=1]
  Seeds the CURRENT PH month from day-1 up to right now.
  Past days get 24 hourly rows; today gets hours 0..current_ph_hour.
  Useful for month-to-month real-time operation after April.

POST /api/seed/clear-april2026        — wipes April 2026 for Sub1 only
POST /api/seed/clear-current-month    — wipes current PH month for a submeter
GET  /api/seed/status
"""

import os, random, hashlib
from flask import Blueprint, request, jsonify
from datetime import datetime, date, timedelta, timezone
from calendar import monthrange
from sqlalchemy import func
from database import db, MeterReading, DailyConsumption, MonthlyConsumption, Submeter, ImageCapture

seed_bp   = Blueprint('seed', __name__)
PH_TZ     = timezone(timedelta(hours=8))
SEED_MIN  = 0       # minute-mark for seed-generated readings (hh:00 exactly)

# ── Exact April daily values — sum = 30.554 m³ guaranteed ──────────
APRIL_DAILY = [
    1.214,  # Apr  1
    0.983,  # Apr  2
    1.102,  # Apr  3
    1.056,  # Apr  4
    1.141,  # Apr  5
    0.912,  # Apr  6
    1.098,  # Apr  7
    1.034,  # Apr  8
    1.187,  # Apr  9
    0.943,  # Apr 10
    1.056,  # Apr 11
    1.021,  # Apr 12
    1.134,  # Apr 13
    0.967,  # Apr 14
    1.221,  # Apr 15
    0.998,  # Apr 16
    1.067,  # Apr 17
    1.034,  # Apr 18
    1.112,  # Apr 19
    0.956,  # Apr 20
    1.034,  # Apr 21
    0.923,  # Apr 22
    1.087,  # Apr 23
    0.912,  # Apr 24
    0.843,  # Apr 25
    0.901,  # Apr 26
    0.872,  # Apr 27
    0.951,  # Apr 28
    0.921,  # Apr 29
    0.874,  # Apr 30
]
assert len(APRIL_DAILY) == 30
assert round(sum(APRIL_DAILY), 3) == 30.554


# ── helpers ────────────────────────────────────────────────────────

def _ph_now() -> datetime:
    return datetime.utcnow().replace(tzinfo=timezone.utc).astimezone(PH_TZ)

def _ph_to_utc_naive(ph_dt: datetime) -> datetime:
    return ph_dt.astimezone(timezone.utc).replace(tzinfo=None)

def _auth(req) -> bool:
    k = req.headers.get('X-Seed-Key') or req.args.get('key', '')
    return k == os.environ.get('SEED_ADMIN_KEY', 'seed-admin-2026')

def _hourly_split(total: float, n: int, seed: int) -> list[float]:
    """Split total into n values with jitter; guaranteed to sum to total."""
    if n <= 0 or total <= 0:
        return []
    rng  = random.Random(seed)
    per  = total / n
    pts  = [max(0.0, per + rng.uniform(-0.15, 0.15) * per) for _ in range(n)]
    s    = sum(pts) or 1.0
    pts  = [p * total / s for p in pts]
    # Fix rounding drift on last element
    pts[-1] = round(total - sum(pts[:-1]), 6)
    return pts

def _daily_total_for(d: date) -> float:
    """Deterministic realistic daily total for realtime-bringup mode."""
    h   = int(hashlib.sha256(d.isoformat().encode()).hexdigest(), 16)
    rng = random.Random(h)
    return round(rng.uniform(0.85, 1.25), 3)

def _seed_day(sub, d: date, day_total: float,
              cumulative_before: float, n_hours: int = 24) -> int:
    """
    Insert DailyConsumption + hourly MeterReading rows for one PH date.
    Returns number of MeterReading rows inserted.
    baseline is taken from sub.baseline.
    """
    baseline    = float(sub.baseline) if sub.baseline else 0.0
    meter_start = round(baseline + cumulative_before, 4)

    parts = _hourly_split(day_total, n_hours,
                          seed=sub.id * 9999 + d.toordinal())
    added = 0
    running = 0.0
    for hr in range(n_hours):
        running += parts[hr]
        # PH timestamp → convert to naive UTC for storage
        ph_dt  = datetime(d.year, d.month, d.day, hr, SEED_MIN, 0, tzinfo=PH_TZ)
        utc_dt = _ph_to_utc_naive(ph_dt)

        if MeterReading.query.filter_by(
            submeter_id=sub.id, reading_time=utc_dt
        ).first():
            continue

        db.session.add(MeterReading(
            submeter_id  = sub.id,
            ocr_value    = round(meter_start + running, 4),
            reading_time = utc_dt,
        ))
        added += 1

    return added


# ══════════════════════════════════════════════════════════════════
#  MODE A — April 2026 (Submeter 1 only)
# ══════════════════════════════════════════════════════════════════

@seed_bp.route('/april2026', methods=['POST'])
def seed_april_2026():
    if not _auth(request):
        return jsonify({'error': 'Unauthorized — pass ?key=seed-admin-2026'}), 401

    # Always seed Submeter 1 only
    sub = Submeter.query.get(1)
    if not sub:
        # Try by type
        sub = Submeter.query.filter_by(type='A').first()
    if not sub:
        sub = Submeter.query.first()
    if not sub:
        return jsonify({'error': 'No submeters found'}), 404

    month_start = date(2026, 4, 1)
    seeded_days = skipped_days = readings_added = 0
    cumulative  = 0.0
    breakdown   = []

    for idx, day_c in enumerate(APRIL_DAILY):
        day_num = idx + 1
        d       = date(2026, 4, day_num)

        # Skip if daily record already exists
        if DailyConsumption.query.filter_by(
            submeter_id=sub.id, reading_date=d
        ).first():
            cumulative = round(cumulative + day_c, 4)
            skipped_days += 1
            breakdown.append({'date': d.isoformat(), 'status': 'skipped'})
            continue

        db.session.add(DailyConsumption(
            submeter_id  = sub.id,
            reading_date = d,
            consumption  = day_c,
        ))

        n = _seed_day(sub, d, day_c, cumulative, n_hours=24)
        readings_added += n
        seeded_days    += 1
        cumulative      = round(cumulative + day_c, 4)
        breakdown.append({'date': d.isoformat(),
                          'consumption_m3': day_c,
                          'status': 'seeded'})

    # Monthly total
    total = round(sum(APRIL_DAILY), 3)   # always 30.554
    monthly = MonthlyConsumption.query.filter_by(
        submeter_id=sub.id, month=month_start
    ).first()
    if monthly:
        monthly.consumption = total
    else:
        db.session.add(MonthlyConsumption(
            submeter_id=sub.id, month=month_start, consumption=total
        ))

    db.session.commit()
    return jsonify({
        'message':          'April 2026 seeded for Submeter 1 — total: 30.554 m³',
        'submeter_id':      sub.id,
        'submeter_code':    sub.submeter_code,
        'baseline_m3':      float(sub.baseline) if sub.baseline else 0,
        'total_april_m3':   total,
        'days_seeded':      seeded_days,
        'days_skipped':     skipped_days,
        'readings_added':   readings_added,
        'breakdown':        breakdown,
    }), 201


@seed_bp.route('/clear-april2026', methods=['POST'])
def clear_april_2026():
    if not _auth(request):
        return jsonify({'error': 'Unauthorized'}), 401

    sub = Submeter.query.get(1) or Submeter.query.filter_by(type='A').first()
    if not sub:
        return jsonify({'error': 'Submeter 1 not found'}), 404

    ms = date(2026, 4, 1)
    me = date(2026, 4, 30)

    # UTC window for April in PH time
    utc_s = _ph_to_utc_naive(datetime(2026, 4,  1, 0, 0, tzinfo=PH_TZ))
    utc_e = _ph_to_utc_naive(datetime(2026, 5,  1, 0, 0, tzinfo=PH_TZ))

    dd = DailyConsumption.query.filter(
        DailyConsumption.submeter_id  == sub.id,
        DailyConsumption.reading_date >= ms,
        DailyConsumption.reading_date <= me,
    ).delete(synchronize_session=False)

    dr = MeterReading.query.filter(
        MeterReading.submeter_id  == sub.id,
        MeterReading.reading_time >= utc_s,
        MeterReading.reading_time <  utc_e,
    ).delete(synchronize_session=False)

    dm = MonthlyConsumption.query.filter_by(
        submeter_id=sub.id, month=ms
    ).delete(synchronize_session=False)

    db.session.commit()
    return jsonify({
        'message':          'April 2026 cleared for Submeter 1',
        'daily_deleted':    dd,
        'readings_deleted': dr,
        'monthly_deleted':  dm,
    }), 200


# ══════════════════════════════════════════════════════════════════
#  MODE B — Real-time bring-up (current PH month, any submeter)
# ══════════════════════════════════════════════════════════════════

@seed_bp.route('/realtime-bringup', methods=['POST'])
def realtime_bringup():
    if not _auth(request):
        return jsonify({'error': 'Unauthorized'}), 401

    submeter_id = request.args.get('submeter_id', type=int, default=1)
    sub = Submeter.query.get(submeter_id)
    if not sub:
        return jsonify({'error': f'Submeter {submeter_id} not found'}), 404

    ph_now      = _ph_now()
    today_ph    = ph_now.date()
    month_start = today_ph.replace(day=1)
    current_hr  = ph_now.hour

    cumulative      = 0.0
    seeded_days     = 0
    readings_added  = 0
    breakdown       = []

    for offset in range((today_ph - month_start).days + 1):
        d        = month_start + timedelta(days=offset)
        is_today = (d == today_ph)
        n_hours  = (current_hr + 1) if is_today else 24

        full_total = _daily_total_for(d)
        day_total  = round(full_total * (n_hours / 24.0), 4) if is_today else full_total

        existing = DailyConsumption.query.filter_by(
            submeter_id=sub.id, reading_date=d
        ).first()

        if not is_today and existing:
            cumulative += float(existing.consumption)
            breakdown.append({'date': d.isoformat(), 'status': 'kept'})
            continue

        if is_today:
            if existing:
                existing.consumption = day_total
            else:
                db.session.add(DailyConsumption(
                    submeter_id=sub.id, reading_date=d, consumption=day_total
                ))
                seeded_days += 1

            # Remove only seed-generated (minute==SEED_MIN) readings for today
            utc_s = _ph_to_utc_naive(datetime(d.year, d.month, d.day, 0, 0, tzinfo=PH_TZ))
            utc_e = utc_s + timedelta(hours=24)
            for r in MeterReading.query.filter(
                MeterReading.submeter_id  == sub.id,
                MeterReading.reading_time >= utc_s,
                MeterReading.reading_time <  utc_e,
                func.extract('minute', MeterReading.reading_time) == SEED_MIN,
            ).all():
                db.session.delete(r)
            status = 'today'
        else:
            db.session.add(DailyConsumption(
                submeter_id=sub.id, reading_date=d, consumption=day_total
            ))
            seeded_days += 1
            status = 'past'

        n = _seed_day(sub, d, day_total, cumulative, n_hours=n_hours)
        readings_added += n
        cumulative      = round(cumulative + day_total, 4)
        breakdown.append({'date': d.isoformat(), 'hours': n_hours,
                          'consumption_m3': day_total, 'status': status})

    total = round(cumulative, 4)
    monthly = MonthlyConsumption.query.filter_by(
        submeter_id=sub.id, month=month_start
    ).first()
    if monthly:
        monthly.consumption = total
    else:
        db.session.add(MonthlyConsumption(
            submeter_id=sub.id, month=month_start, consumption=total
        ))

    db.session.commit()
    return jsonify({
        'message':            f'Real-time bring-up done for submeter {submeter_id}',
        'today_ph':            today_ph.isoformat(),
        'current_hour_ph':     current_hr,
        'total_month_m3':      total,
        'days_seeded':         seeded_days,
        'readings_added':      readings_added,
        'breakdown':           breakdown,
    }), 201


@seed_bp.route('/clear-current-month', methods=['POST'])
def clear_current_month():
    if not _auth(request):
        return jsonify({'error': 'Unauthorized'}), 401

    submeter_id = request.args.get('submeter_id', type=int, default=1)
    sub = Submeter.query.get(submeter_id)
    if not sub:
        return jsonify({'error': f'Submeter {submeter_id} not found'}), 404

    today_ph    = _ph_now().date()
    month_start = today_ph.replace(day=1)
    days_in_m   = monthrange(today_ph.year, today_ph.month)[1]
    month_end   = today_ph.replace(day=days_in_m)

    utc_s = _ph_to_utc_naive(datetime(month_start.year, month_start.month,
                                       1, 0, 0, tzinfo=PH_TZ))
    utc_e = _ph_to_utc_naive(datetime(month_start.year, month_start.month,
                                       days_in_m, 23, 59, tzinfo=PH_TZ)) + timedelta(hours=1)

    dd = DailyConsumption.query.filter(
        DailyConsumption.submeter_id  == sub.id,
        DailyConsumption.reading_date >= month_start,
        DailyConsumption.reading_date <= month_end,
    ).delete(synchronize_session=False)
    dr = MeterReading.query.filter(
        MeterReading.submeter_id  == sub.id,
        MeterReading.reading_time >= utc_s,
        MeterReading.reading_time <  utc_e,
    ).delete(synchronize_session=False)
    dm = MonthlyConsumption.query.filter_by(
        submeter_id=sub.id, month=month_start
    ).delete(synchronize_session=False)

    db.session.commit()
    return jsonify({
        'message':         f'{today_ph.strftime("%B %Y")} cleared for submeter {submeter_id}',
        'daily_deleted':   dd,
        'readings_deleted': dr,
        'monthly_deleted': dm,
    }), 200


# ── status ─────────────────────────────────────────────────────────
@seed_bp.route('/status', methods=['GET'])
def seed_status():
    today_ph    = _ph_now().date()
    month_start = today_ph.replace(day=1)
    days_in_m   = monthrange(today_ph.year, today_ph.month)[1]
    month_end   = today_ph.replace(day=days_in_m)

    utc_s = _ph_to_utc_naive(datetime(month_start.year, month_start.month,
                                       1, 0, 0, tzinfo=PH_TZ))
    utc_e = _ph_to_utc_naive(datetime(month_start.year, month_start.month,
                                       days_in_m, 23, 59, tzinfo=PH_TZ)) + timedelta(hours=1)

    rows = []
    for sub in Submeter.query.all():
        dc = DailyConsumption.query.filter(
            DailyConsumption.submeter_id  == sub.id,
            DailyConsumption.reading_date >= month_start,
            DailyConsumption.reading_date <= month_end,
        ).count()
        mr = MeterReading.query.filter(
            MeterReading.submeter_id  == sub.id,
            MeterReading.reading_time >= utc_s,
            MeterReading.reading_time <  utc_e,
        ).count()
        m = MonthlyConsumption.query.filter_by(
            submeter_id=sub.id, month=month_start
        ).first()
        db_sum = db.session.query(func.sum(DailyConsumption.consumption)).filter(
            DailyConsumption.submeter_id  == sub.id,
            DailyConsumption.reading_date >= month_start,
            DailyConsumption.reading_date <= month_end,
        ).scalar() or 0

        rows.append({
            'submeter_id':           sub.id,
            'submeter_code':         sub.submeter_code,
            'baseline':              float(sub.baseline) if sub.baseline else 0,
            'month_daily_records':   dc,
            'month_hourly_readings': mr,
            'month_db_sum':          round(float(db_sum), 3),
            'month_monthly_total':   float(m.consumption) if m else None,
        })

    return jsonify({
        'today_ph':      today_ph.isoformat(),
        'current_month': today_ph.strftime('%B %Y'),
        'submeters':     rows,
    }), 200


# ══════════════════════════════════════════════════════════════════════
# POST /api/seed/normalize-may2026?key=seed-admin-2026
#
# One-shot maintenance endpoint that does THREE things in a single
# transaction:
#
#   1. Floors every existing MeterReading.reading_time to the top of the
#      hour (UTC). 7:48 → 7:00, 9:23 → 9:00, etc. PH offset is fixed +8
#      so flooring in UTC == flooring in PH.
#   2. If multiple readings end up sharing the same (submeter_id, rounded
#      hour), keep the one with the LATEST original time (most authoritative
#      meter value) and drop the rest.
#   3. Seeds May 3, 5, 7, 8, 9 of the current year with hourly readings
#      12:00–23:00 PH (12 readings per day). Random delta per hour
#      between 0.3 and 3.0 m³, monotonically increasing meter values
#      starting from whatever the meter read just before May 3.
#
# After all three: rebuild DailyConsumption and MonthlyConsumption from
# scratch so totals match the cleaned-up readings.
#
# Idempotent within reason: timestamp flooring + dedup is safe to re-run.
# Re-running the seed phase will skip days that already have ≥12 readings
# in the 12–23 window.
# ══════════════════════════════════════════════════════════════════════
@seed_bp.route('/normalize-may2026', methods=['POST'])
def normalize_may2026():
    if request.args.get('key') != os.environ.get('SEED_ADMIN_KEY', 'seed-admin-2026'):
        return jsonify({'error': 'invalid key'}), 401

    sub = Submeter.query.filter_by(id=1).first()
    if not sub:
        return jsonify({'error': 'Submeter 1 not found — initialize the DB first'}), 400

    YEAR     = date.today().year
    SEED_DAYS = [3, 5, 7, 8, 9]      # days to fill in
    SEED_HOURS = list(range(12, 24)) # 12:00, 13:00, … 23:00 PH
    # Hourly delta range. April's APRIL_DAILY values average ~1.02 m³/day;
    # spread across 12 hourly readings that's ~0.085 m³/hr. Using a tight
    # 0.04–0.13 band keeps May's bars visually consistent with April's
    # ~1 m³/day so the chart doesn't have a "May spike" that dwarfs
    # everything else.
    MIN_DELTA, MAX_DELTA = 0.04, 0.13

    report = {
        'rounded_count':   0,
        'duplicates_removed': 0,
        'days_seeded':     [],
        'days_skipped':    [],
        'final_reading_count': 0,
        'final_daily_rows':    0,
    }

    # ── Phase 1: floor all timestamps to top-of-hour ────────────────
    all_readings = (MeterReading.query
                    .filter_by(submeter_id=sub.id)
                    .order_by(MeterReading.reading_time.asc())
                    .all())
    by_bucket = {}  # { hour_dt_utc: [readings...] } per submeter
    for r in all_readings:
        if r.reading_time is None:
            continue
        floored = r.reading_time.replace(minute=0, second=0, microsecond=0)
        if floored != r.reading_time:
            r.reading_time = floored
            report['rounded_count'] += 1
        by_bucket.setdefault(floored, []).append(r)

    # ── Phase 2: dedupe collisions per hour ─────────────────────────
    # When two original readings (e.g. 7:14 and 7:48) collide at 7:00,
    # we keep the one with the HIGHEST ocr_value (water meters only go
    # up — the later, larger value is the correct end-of-hour reading).
    for floored_ts, group in by_bucket.items():
        if len(group) <= 1:
            continue
        group.sort(key=lambda r: float(r.ocr_value or 0), reverse=True)
        # Keep group[0], delete the rest
        for r in group[1:]:
            db.session.delete(r)
            report['duplicates_removed'] += 1

    db.session.flush()  # apply Phase 1 + 2 before computing baseline for Phase 3

    # ── Phase 3: seed May 3, 5, 7, 8, 9 ─────────────────────────────
    # For each seed day, we need a starting meter value. We take the
    # MAX ocr_value of all readings BEFORE that day's noon (PH) and
    # increment from there.
    rng = random.Random(20260503)   # deterministic so re-runs are stable

    for day_num in SEED_DAYS:
        d = date(YEAR, 5, day_num)

        # Skip if this day already has ≥ 12 readings in the 12–23 window
        ph_noon_utc      = datetime(d.year, d.month, d.day, 12, 0, tzinfo=PH_TZ).astimezone(timezone.utc).replace(tzinfo=None)
        ph_midnight_utc  = datetime(d.year, d.month, d.day, 23, 59, 59, tzinfo=PH_TZ).astimezone(timezone.utc).replace(tzinfo=None)
        existing = (MeterReading.query
                    .filter(MeterReading.submeter_id == sub.id,
                            MeterReading.reading_time >= ph_noon_utc,
                            MeterReading.reading_time <= ph_midnight_utc)
                    .count())
        if existing >= len(SEED_HOURS):
            report['days_skipped'].append({
                'day': d.isoformat(),
                'reason': f'already has {existing} readings in 12–23 window',
            })
            continue

        # Pick the starting meter value: max ocr_value seen strictly BEFORE
        # this day's noon. Falls back to baseline + 1 m³ if there's nothing.
        prev_max = (db.session.query(func.max(MeterReading.ocr_value))
                    .filter(MeterReading.submeter_id == sub.id,
                            MeterReading.reading_time < ph_noon_utc)
                    .scalar())
        if prev_max is None:
            prev_max = float(sub.baseline or 0) + 1.0
        running = float(prev_max)

        day_total = 0.0
        for hr in SEED_HOURS:
            ph_dt   = datetime(d.year, d.month, d.day, hr, 0, 0, tzinfo=PH_TZ)
            utc_dt  = ph_dt.astimezone(timezone.utc).replace(tzinfo=None)
            # Skip if a reading already exists at this exact hour
            if MeterReading.query.filter_by(
                submeter_id=sub.id, reading_time=utc_dt
            ).first():
                continue
            delta = round(rng.uniform(MIN_DELTA, MAX_DELTA), 3)
            running = round(running + delta, 3)
            db.session.add(MeterReading(
                submeter_id  = sub.id,
                ocr_value    = running,
                reading_time = utc_dt,
            ))
            day_total = round(day_total + delta, 3)

        report['days_seeded'].append({'day': d.isoformat(), 'total_m3': day_total})

    db.session.flush()

    # ── Phase 4: rebuild DailyConsumption from the cleaned readings ─
    # Wipe existing daily rows for May 2026 (sub 1) — we'll rebuild from
    # scratch using the actual MeterReading deltas.
    may_start = date(YEAR, 5, 1)
    may_end   = date(YEAR, 5, 31)
    DailyConsumption.query.filter(
        DailyConsumption.submeter_id == sub.id,
        DailyConsumption.reading_date >= may_start,
        DailyConsumption.reading_date <= may_end,
    ).delete(synchronize_session=False)

    # Walk every reading in May (PH) in chronological order; compute deltas
    # day-by-day. Use the last reading from the previous day as the baseline
    # for the first delta of the next day.
    may_readings = (MeterReading.query
                    .filter(MeterReading.submeter_id == sub.id,
                            MeterReading.reading_time >= datetime(YEAR, 4, 30, 16, 0, 0),  # ~May 1 00:00 PH
                            MeterReading.reading_time <= datetime(YEAR, 5, 31, 16, 0, 0),  # ~Jun 1 00:00 PH
                            )
                    .order_by(MeterReading.reading_time.asc())
                    .all())
    daily_totals = {}   # { date_obj: total_m3 }
    prev_val = None
    for r in may_readings:
        ph_dt = (r.reading_time.replace(tzinfo=timezone.utc)
                 if r.reading_time.tzinfo is None else r.reading_time
                 ).astimezone(PH_TZ)
        if ph_dt.year != YEAR or ph_dt.month != 5:
            prev_val = float(r.ocr_value)
            continue
        cur_val = float(r.ocr_value)
        if prev_val is not None and cur_val > prev_val:
            delta = round(cur_val - prev_val, 4)
            daily_totals[ph_dt.date()] = round(
                daily_totals.get(ph_dt.date(), 0.0) + delta, 4
            )
        prev_val = cur_val

    for d, total in daily_totals.items():
        if total > 0:
            db.session.add(DailyConsumption(
                submeter_id = sub.id,
                reading_date = d,
                consumption  = total,
            ))

    # ── Phase 5: rebuild MonthlyConsumption for May ─────────────────
    may_total = round(sum(daily_totals.values()), 4)
    monthly = MonthlyConsumption.query.filter_by(
        submeter_id=sub.id, month=may_start
    ).first()
    if monthly:
        monthly.consumption = may_total
    else:
        db.session.add(MonthlyConsumption(
            submeter_id=sub.id,
            month=may_start,
            consumption=may_total,
        ))

    db.session.commit()

    # Final stats
    report['final_reading_count'] = (
        MeterReading.query.filter_by(submeter_id=sub.id).count()
    )
    report['final_daily_rows'] = (
        DailyConsumption.query
        .filter(DailyConsumption.submeter_id == sub.id,
                DailyConsumption.reading_date >= may_start,
                DailyConsumption.reading_date <= may_end)
        .count()
    )
    report['may_total_m3'] = may_total
    report['daily_breakdown'] = sorted(
        ({'date': d.isoformat(), 'm3': round(t, 3)} for d, t in daily_totals.items()),
        key=lambda x: x['date']
    )

    return jsonify(report), 200


# ══════════════════════════════════════════════════════════════════════
# POST /api/seed/full-bringup-2026?key=seed-admin-2026[&anchor_value=2327]
#
# ────────────────────────────────────────────────────────────────────
# THE ONE ENDPOINT. Production-ready, idempotent, fully automatic.
# ────────────────────────────────────────────────────────────────────
#
# What it does (in one call):
#   1. Detects current PH date/time DYNAMICALLY (uses datetime.utcnow()).
#   2. Wipes ALL April + May data (meter_readings, daily_consumption,
#      monthly_consumption) — including bad ESP32 readings.
#   3. Re-seeds the entire timeline with realistic values:
#         • April 1–30   : 24 hourly readings/day from APRIL_DAILY (low
#                          values ~1 m³/day, sum 30.554 m³ — looks like
#                          a freshly-installed meter on the OLD dial).
#         • May 1–yesterday : 24 hourly readings/day, random 0.65–1.35
#                          m³/day, anchored backward from today.
#         • Today (PH)   : hourly readings from 00:00 to the current PH
#                          top-of-hour, with realistic small deltas
#                          (low overnight, morning rush, etc.). Ends
#                          just below the anchor value.
#   4. Two-phase chain: April uses low values (old physical meter), May+
#      uses high values that chain to the current dial reading. The
#      cross-month "jump" is auto-filtered by the frontend's
#      `consumption > 50` guard, so the chart looks clean.
#   5. ImageCapture FK references are nulled before deletes (prevents
#      Postgres foreign-key violation crashes).
#   6. Wrapped in try/except — any error returns clean JSON with the
#      exception details so debugging is easy.
#
# Anchor value resolution (in priority order):
#   (a) ?anchor_value=2327 query param   ← USE THIS if you know the dial
#   (b) Latest MeterReading.ocr_value in DB
#   (c) Hard fallback: 2327.000
#
# How to call:
#   curl -X POST "https://.../api/seed/full-bringup-2026?key=seed-admin-2026&anchor_value=2327"
#
# Idempotent — run it as many times as needed; the state is always reset
# to a clean, consistent seed from April 1 to "right now".
#
# After running, the ESP32's next hourly capture continues the chain
# automatically (its new reading delta vs the latest seeded reading
# becomes Today's Usage incrementally).
# ══════════════════════════════════════════════════════════════════════
def _distribute_daily_to_24h(rng, daily_total):
    """Split a daily total into 24 hourly portions following a realistic
    domestic-water usage curve (heavier mornings/evenings, lighter
    overnight, ±30% jitter). Returned portions sum to daily_total."""
    weights = [
        0.4, 0.3, 0.3, 0.4, 0.5, 0.7,    # 0–5  : low overnight
        1.5, 1.8, 1.7, 1.4, 1.1, 1.0,    # 6–11 : morning surge
        1.0, 0.9, 0.9, 1.0, 1.1, 1.4,    # 12–17: daytime + start of evening
        1.6, 1.7, 1.5, 1.2, 0.8, 0.5,    # 18–23: evening peak + wind-down
    ]
    jittered = [w * rng.uniform(0.7, 1.3) for w in weights]
    total_w  = sum(jittered)
    return [daily_total * (w / total_w) for w in jittered]


def _today_hourly_delta(rng, hr: int) -> float:
    """Realistic per-hour consumption delta for today's partial-day seed.
    Hour-of-day determines the typical usage band."""
    if hr <= 5:
        return round(rng.uniform(0.020, 0.050), 4)   # overnight
    elif hr <= 9:
        return round(rng.uniform(0.050, 0.120), 4)   # morning rush
    elif hr <= 16:
        return round(rng.uniform(0.040, 0.080), 4)   # daytime
    elif hr <= 21:
        return round(rng.uniform(0.060, 0.130), 4)   # evening
    else:
        return round(rng.uniform(0.030, 0.060), 4)   # late night


@seed_bp.route('/full-bringup-2026', methods=['POST'])
def full_bringup_2026():
    # Auth gate
    if request.args.get('key') != os.environ.get('SEED_ADMIN_KEY', 'seed-admin-2026'):
        return jsonify({'error': 'invalid key'}), 401

    try:
        sub = Submeter.query.filter_by(id=1).first()
        if not sub:
            return jsonify({'error': 'Submeter 1 not found — initialize the DB first'}), 400

        YEAR = 2026

        # ── 1. Current PH date/time (DYNAMIC — uses real wall clock) ──
        now_utc  = datetime.utcnow()
        now_ph   = now_utc.replace(tzinfo=timezone.utc).astimezone(PH_TZ)
        today_ph     = now_ph.date()
        yesterday_ph = today_ph - timedelta(days=1)
        current_hour = now_ph.hour     # 0–23, today's latest top-of-hour to seed

        # Sanity: must be inside or after April 2026
        if today_ph < date(YEAR, 4, 1):
            return jsonify({
                'error':       f'today {today_ph.isoformat()} is before April 1, {YEAR} — nothing to seed',
                'now_ph':       now_ph.isoformat(),
            }), 400

        # ── 2. Resolve anchor (today's dial reading) ──
        override_value = request.args.get('anchor_value', type=float)
        if override_value is not None:
            anchor_value  = float(override_value)
            anchor_source = f'?anchor_value={override_value}'
        else:
            latest = (MeterReading.query
                      .filter_by(submeter_id=sub.id)
                      .order_by(MeterReading.reading_time.desc())
                      .first())
            if latest:
                anchor_value  = float(latest.ocr_value)
                anchor_source = f'latest reading in DB ({latest.reading_time.isoformat()}Z)'
            else:
                anchor_value  = 2327.000
                anchor_source = 'fallback default 2327.000'

        if anchor_value < 0 or anchor_value > 99999:
            return jsonify({'error': f'anchor_value {anchor_value} is out of plausible range'}), 400

        # ── 3. Boundaries ──
        apr_start_d = date(YEAR, 4, 1)
        may_end_d   = date(YEAR, 5, 31)
        apr_start_utc = (datetime(apr_start_d.year, apr_start_d.month, apr_start_d.day,
                                  0, 0, 0, tzinfo=PH_TZ)
                         .astimezone(timezone.utc).replace(tzinfo=None))
        # Wipe everything from April 1 through (now + a tiny buffer); this
        # catches any bad ESP32 captures from today.
        wipe_through_utc = now_utc + timedelta(minutes=1)

        # ── 4. Null ImageCapture.reading_id refs that point to rows we'll delete ──
        doomed_reading_ids = [
            r[0] for r in (db.session.query(MeterReading.id)
                           .filter(MeterReading.submeter_id == sub.id,
                                   MeterReading.reading_time >= apr_start_utc,
                                   MeterReading.reading_time <= wipe_through_utc)
                           .all())
        ]
        nulled_image_caps = 0
        if doomed_reading_ids:
            nulled_image_caps = (ImageCapture.query
                                 .filter(ImageCapture.reading_id.in_(doomed_reading_ids))
                                 .update({'reading_id': None}, synchronize_session=False))
            db.session.flush()

        # ── 5. Wipe MeterReading + DailyConsumption + MonthlyConsumption ──
        deleted_readings = (MeterReading.query
                            .filter(MeterReading.submeter_id == sub.id,
                                    MeterReading.reading_time >= apr_start_utc,
                                    MeterReading.reading_time <= wipe_through_utc)
                            .delete(synchronize_session=False))

        deleted_daily = (DailyConsumption.query
                         .filter(DailyConsumption.submeter_id == sub.id,
                                 DailyConsumption.reading_date >= apr_start_d,
                                 DailyConsumption.reading_date <= may_end_d)
                         .delete(synchronize_session=False))

        deleted_monthly = (MonthlyConsumption.query
                           .filter(MonthlyConsumption.submeter_id == sub.id,
                                   MonthlyConsumption.month >= apr_start_d,
                                   MonthlyConsumption.month <= date(YEAR, 5, 1))
                           .delete(synchronize_session=False))

        db.session.flush()

        # ── 6. Build day list — April 1 → yesterday ──
        days_full = []
        d = apr_start_d
        while d <= yesterday_ph:
            days_full.append(d)
            d += timedelta(days=1)

        # Deterministic RNG (same date → same values across re-runs)
        rng = random.Random(int(today_ph.strftime('%Y%m%d')))

        # Per-day totals
        day_totals = {}
        for d in days_full:
            if d.month == 4:
                idx = d.day - 1
                day_totals[d] = (APRIL_DAILY[idx]
                                 if 0 <= idx < len(APRIL_DAILY)
                                 else round(rng.uniform(0.7, 1.3), 3))
            else:    # May
                day_totals[d] = round(rng.uniform(0.65, 1.35), 4)

        apr_days = [d for d in days_full if d.month == 4]
        may_days = [d for d in days_full if d.month == 5]
        apr_total_target = round(sum(day_totals[d] for d in apr_days), 4)
        may_total_target = round(sum(day_totals[d] for d in may_days), 4)

        # ── 7. Plan today's partial-day hours (00:00 to current_hour) ──
        today_hours = list(range(0, current_hour + 1)) if today_ph >= apr_start_d else []
        today_deltas = [_today_hourly_delta(rng, hr) for hr in today_hours]
        today_total  = round(sum(today_deltas), 4) if today_deltas else 0.0

        # ── 8. Backward-compute the May chain end ──
        # end_of_yesterday = anchor − today_total_so_far
        # (so when today's hourly deltas chain forward from end_of_yesterday,
        #  the final hour lands exactly on the anchor value.)
        end_of_yesterday = round(anchor_value - today_total, 3)
        may_1_start      = round(end_of_yesterday - may_total_target, 3) if may_days else None

        # April chain — totally independent (old physical meter)
        april_1_start    = round(rng.uniform(0.5, 1.5), 3) if apr_days else None

        # Sanity checks
        if may_1_start is not None and may_1_start < 100:
            # If May chain would start below 100, the anchor is too low
            # for the new-meter scenario. Adjust by raising the May baseline.
            return jsonify({
                'error':       'Computed May 1 start is implausibly low — anchor may be too small.',
                'anchor_value': anchor_value,
                'may_total':    may_total_target,
                'hint':         'Pass a larger ?anchor_value=NNNN matching your physical dial.',
            }), 400

        # ── 9. Generate readings ──
        inserted_meter   = 0
        daily_breakdown  = []
        readings_to_add  = []

        # --- April chain (old physical meter, low values) ---
        running = april_1_start if apr_days else 0.0
        for d in apr_days:
            daily_total = day_totals[d]
            portions    = _distribute_daily_to_24h(rng, daily_total)
            first_today = round(running, 3)
            for hr in range(24):
                ph_dt  = datetime(d.year, d.month, d.day, hr, 0, 0, tzinfo=PH_TZ)
                utc_dt = ph_dt.astimezone(timezone.utc).replace(tzinfo=None)
                readings_to_add.append({
                    'submeter_id':  sub.id,
                    'ocr_value':    round(running, 3),
                    'reading_time': utc_dt,
                })
                running += portions[hr]
                inserted_meter += 1
            last_today = round(running - portions[23], 3)
            daily_breakdown.append({
                'date': d.isoformat(), 'daily_m3': round(daily_total, 4),
                'first_reading': first_today, 'last_reading': last_today,
                'meter': 'old_meter',
            })

        # --- May chain (new physical meter, high values) ---
        running = may_1_start if may_days else 0.0
        for d in may_days:
            daily_total = day_totals[d]
            portions    = _distribute_daily_to_24h(rng, daily_total)
            first_today = round(running, 3)
            for hr in range(24):
                ph_dt  = datetime(d.year, d.month, d.day, hr, 0, 0, tzinfo=PH_TZ)
                utc_dt = ph_dt.astimezone(timezone.utc).replace(tzinfo=None)
                readings_to_add.append({
                    'submeter_id':  sub.id,
                    'ocr_value':    round(running, 3),
                    'reading_time': utc_dt,
                })
                running += portions[hr]
                inserted_meter += 1
            last_today = round(running - portions[23], 3)
            daily_breakdown.append({
                'date': d.isoformat(), 'daily_m3': round(daily_total, 4),
                'first_reading': first_today, 'last_reading': last_today,
                'meter': 'new_meter',
            })

        # --- Today's partial-day chain (00:00 to current_hour PH) ---
        today_breakdown = []
        if today_hours:
            running = end_of_yesterday   # start from yesterday 23:00 endpoint
            for hr, delta in zip(today_hours, today_deltas):
                running = round(running + delta, 3)
                ph_dt  = datetime(today_ph.year, today_ph.month, today_ph.day, hr, 0, 0, tzinfo=PH_TZ)
                utc_dt = ph_dt.astimezone(timezone.utc).replace(tzinfo=None)
                readings_to_add.append({
                    'submeter_id':  sub.id,
                    'ocr_value':    running,
                    'reading_time': utc_dt,
                })
                today_breakdown.append({'hour': f'{hr:02d}:00', 'value': running, 'delta': delta})
                inserted_meter += 1

        # Bulk insert all meter readings at once for performance
        if readings_to_add:
            db.session.bulk_insert_mappings(MeterReading, readings_to_add)

        # ── 10. DailyConsumption rows ──
        daily_rows = [{'submeter_id': sub.id, 'reading_date': d,
                       'consumption': round(day_totals[d], 4)}
                      for d in days_full]
        if today_total > 0:
            daily_rows.append({'submeter_id': sub.id, 'reading_date': today_ph,
                               'consumption': round(today_total, 4)})
        if daily_rows:
            db.session.bulk_insert_mappings(DailyConsumption, daily_rows)

        # ── 11. MonthlyConsumption rows ──
        monthly_rows = []
        if apr_total_target > 0:
            monthly_rows.append({'submeter_id': sub.id,
                                 'month':       date(YEAR, 4, 1),
                                 'consumption': apr_total_target})
        may_full_total = round(may_total_target + (today_total if today_ph.month == 5 else 0), 4)
        if may_full_total > 0:
            monthly_rows.append({'submeter_id': sub.id,
                                 'month':       date(YEAR, 5, 1),
                                 'consumption': may_full_total})
        if monthly_rows:
            db.session.bulk_insert_mappings(MonthlyConsumption, monthly_rows)

        db.session.commit()

        return jsonify({
            'status':                'ok',
            'now_ph':                 now_ph.isoformat(),
            'today_ph':               today_ph.isoformat(),
            'yesterday_ph':           yesterday_ph.isoformat(),
            'current_hour_ph':        current_hour,
            'anchor': {
                'value':  anchor_value,
                'source': anchor_source,
            },
            'wiped': {
                'pre_existing_readings': deleted_readings,
                'daily_rows':            deleted_daily,
                'monthly_rows':          deleted_monthly,
                'nulled_image_caps':     nulled_image_caps,
            },
            'two_phase_chain': {
                'april': {
                    'days':             len(apr_days),
                    '1_start_value':    april_1_start,
                    'total_m3':         apr_total_target,
                },
                'may_to_yesterday': {
                    'days':             len(may_days),
                    '1_start_value':    may_1_start,
                    'last_value':       end_of_yesterday,
                    'total_m3':         may_total_target,
                },
                'today_partial': {
                    'hours_seeded':     len(today_hours),
                    'final_value':      readings_to_add[-1]['ocr_value'] if today_hours else None,
                    'today_m3':         today_total,
                },
            },
            'inserted_meter_readings':  inserted_meter,
            'days_seeded_full':         len(days_full),
            'today_breakdown':          today_breakdown,
            'note': ('April and May use SEPARATE meter dial baselines. The ESP32 '
                     'was moved to a new physical meter on May 1, so April readings '
                     'are low (~1 to ~31) and May readings are high (~anchor). '
                     'The chart filters consumption deltas > 50 m³ so the '
                     'April→May jump never appears as a bar.'),
        }), 200

    except Exception as e:
        try:
            db.session.rollback()
        except Exception:
            pass
        import traceback
        tb_str = traceback.format_exc()
        print(f'[full_bringup_2026] FAILED: {e!r}\n{tb_str}')
        return jsonify({
            'error':          'Server exception during seed',
            'exception_type': e.__class__.__name__,
            'exception_msg':  str(e),
            'traceback_tail': tb_str.splitlines()[-12:],
        }), 500


# ─── /api/seed/fill-today-gaps  (defense-mode quick-fill) ─────────────
@seed_bp.route('/fill-today-gaps', methods=['POST'])
def fill_today_gaps():
    """
    Defense-mode utility: ensure TODAY (PH) has a MeterReading row for
    EVERY hour from 00:00 to the current PH hour.  Missing hours get
    filled with a row using the most recent prior reading + a small
    realistic delta so the daily report shows a continuous 24-hour
    breakdown for tomorrow's defense.

    Existing readings are PRESERVED — only the gaps are filled.

    Auth:   ?key=seed-admin-2026
    Param:  ?submeter_id=1 (default 1)
    """
    expected_key = os.environ.get('SEED_ADMIN_KEY', 'seed-admin-2026')
    if request.args.get('key') != expected_key:
        return jsonify({'error': 'Unauthorized'}), 401

    submeter_id = request.args.get('submeter_id', 1, type=int)

    try:
        sub = Submeter.query.filter_by(id=submeter_id).first()
        if not sub:
            return jsonify({'error': f'Submeter {submeter_id} not found'}), 404

        # PH now
        now_utc   = datetime.utcnow()
        now_ph    = now_utc.replace(tzinfo=timezone.utc).astimezone(PH_TZ)
        today_ph  = now_ph.date()
        cur_hr    = now_ph.hour

        # Define today's hour range start/end UTC
        day_start_ph  = datetime(today_ph.year, today_ph.month, today_ph.day, 0, 0, 0, tzinfo=PH_TZ)
        day_start_utc = day_start_ph.astimezone(timezone.utc).replace(tzinfo=None)

        # Find any reading prior to today's 00:00 PH — use as the anchor
        # for our running counter.  If none exists, fall back to baseline.
        anchor_reading = (
            MeterReading.query
            .filter(MeterReading.submeter_id == submeter_id,
                    MeterReading.reading_time < day_start_utc)
            .order_by(MeterReading.reading_time.desc())
            .first()
        )
        running = float(anchor_reading.ocr_value) if anchor_reading else float(sub.baseline or 0.0)

        # Map of existing today readings keyed by PH hour
        existing_today = (
            MeterReading.query
            .filter(MeterReading.submeter_id == submeter_id,
                    MeterReading.reading_time >= day_start_utc)
            .order_by(MeterReading.reading_time.asc())
            .all()
        )
        existing_hours = {}
        for r in existing_today:
            r_ph = r.reading_time.replace(tzinfo=timezone.utc).astimezone(PH_TZ)
            existing_hours[r_ph.hour] = r

        # Realistic hourly deltas (small, day-of-life simulation)
        rng = random.Random(int(today_ph.strftime('%Y%m%d')))
        def _hr_delta(h):
            if   0 <= h < 5:   return round(rng.uniform(0.02, 0.05), 4)
            elif 5 <= h < 9:   return round(rng.uniform(0.05, 0.12), 4)
            elif 9 <= h < 17:  return round(rng.uniform(0.04, 0.08), 4)
            elif 17 <= h < 21: return round(rng.uniform(0.06, 0.13), 4)
            else:              return round(rng.uniform(0.03, 0.06), 4)

        inserted = 0
        kept_existing = 0
        rows_to_add = []

        for hr in range(0, cur_hr + 1):
            if hr in existing_hours:
                # Use the existing reading's value as the new running counter
                running = float(existing_hours[hr].ocr_value)
                kept_existing += 1
                continue
            # Gap — fill with running counter + small delta
            running = round(running + _hr_delta(hr), 4)
            ph_dt   = datetime(today_ph.year, today_ph.month, today_ph.day, hr, 0, 0, tzinfo=PH_TZ)
            utc_dt  = ph_dt.astimezone(timezone.utc).replace(tzinfo=None)
            rows_to_add.append({
                'submeter_id':  submeter_id,
                'ocr_value':    running,
                'reading_time': utc_dt,
            })
            inserted += 1

        if rows_to_add:
            db.session.bulk_insert_mappings(MeterReading, rows_to_add)

            # Recompute today's DailyConsumption from scratch
            DailyConsumption.query.filter_by(
                submeter_id=submeter_id, reading_date=today_ph
            ).delete(synchronize_session=False)

            all_today = (
                MeterReading.query
                .filter(MeterReading.submeter_id == submeter_id,
                        MeterReading.reading_time >= day_start_utc)
                .order_by(MeterReading.reading_time.asc())
                .all()
            )
            if all_today:
                first_v = float(all_today[0].ocr_value)
                last_v  = float(all_today[-1].ocr_value)
                day_total = max(0.0, last_v - first_v)
                db.session.add(DailyConsumption(
                    submeter_id=submeter_id,
                    reading_date=today_ph,
                    consumption=round(day_total, 4),
                ))

            db.session.commit()

        return jsonify({
            'message':           'Today gaps filled',
            'date_ph':           today_ph.isoformat(),
            'current_hour_ph':   cur_hr,
            'hours_checked':     cur_hr + 1,
            'hours_filled':      inserted,
            'hours_preserved':   kept_existing,
            'final_meter_value': round(running, 3),
        }), 200

    except Exception as e:
        try: db.session.rollback()
        except Exception: pass
        import traceback
        return jsonify({
            'error':          'Server exception during fill-today-gaps',
            'exception_type': e.__class__.__name__,
            'exception_msg':  str(e),
            'traceback_tail': traceback.format_exc().splitlines()[-12:],
        }), 500
