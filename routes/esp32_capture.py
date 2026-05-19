"""
routes/esp32_capture.py
────────────────────────────────────────────────────────────────────────────
Handles images posted by the ESP32-CAM every hour.

TWO sub-modes the ESP32 can use:

  MODE A  (direct-upload, no AI-on-the-Edge on device)
    POST /api/esp32/image-upload?apikey=<KEY>&submeter_id=1
    multipart/form-data  field: "file" or "image"   (JPEG)
    ──► Server runs Claude Vision OCR and saves the meter reading.

  MODE B  (plain snapshot — AI-on-the-Edge NOT available, manual snap)
    POST /api/esp32/snapshot?apikey=<KEY>&submeter_id=1
    multipart/form-data  field: "file"              (JPEG)
    ──► Server just stores the image on disk, returns URL, NO OCR.
        Use this when you want to archive snapshots without readings.

Image files are written to  static/captures/YYYY/MM/DD/  so the
frontend can display them via  /static/captures/...

OCR uses Claude Vision (claude-opus-4-5 or claude-haiku-4-5).
Set  ANTHROPIC_API_KEY  in Railway environment variables.
The upload key is set in  ESP32_UPLOAD_KEY  env var.
"""

import os
import base64
import json
import hashlib
from pathlib import Path
from flask import Blueprint, request, jsonify, current_app
from datetime import datetime, date, timedelta, timezone
from database import (db, MeterReading, Submeter,
                       DailyConsumption, MonthlyConsumption, SystemLog,
                       ImageCapture)

esp32_bp = Blueprint('esp32', __name__)

OPENAI_API_URL = 'https://api.openai.com/v1/chat/completions'

UPLOAD_KEY = os.environ.get('ESP32_UPLOAD_KEY', 'ESP32_UPLOAD_KEY')

PH_TZ = timezone(timedelta(hours=8))

# ── helpers ───────────────────────────────────────────────────────────────

def _ph_now() -> datetime:
    return datetime.utcnow().replace(tzinfo=timezone.utc).astimezone(PH_TZ)

def _verify_key(req) -> bool:
    provided = (
        req.headers.get('X-Api-Key')
        or req.args.get('apikey')
        or req.args.get('ApiKey')
        or req.form.get('apikey')
        or ''
    )
    return provided == UPLOAD_KEY

def _save_image(jpeg_bytes: bytes, submeter_id: int) -> str | None:
    """
    Save JPEG bytes under  static/captures/YYYY/MM/DD/<ts>_sub<N>.jpg
    Returns the relative URL path  (starts with /static/captures/...)
    or None on failure.
    """
    try:
        ph_now = _ph_now()
        rel_dir = Path('static') / 'captures' / ph_now.strftime('%Y/%m/%d')
        abs_dir = Path(current_app.root_path) / rel_dir
        abs_dir.mkdir(parents=True, exist_ok=True)

        ts_str   = ph_now.strftime('%H%M%S')
        filename = f'{ts_str}_sub{submeter_id}.jpg'
        filepath = abs_dir / filename

        with open(filepath, 'wb') as f:
            f.write(jpeg_bytes)

        return '/' + str(rel_dir / filename).replace('\\', '/')
    except Exception as e:
        print(f'[ESP32] Image save error: {e}')
        return None


def _ocr_meter_image(jpeg_bytes: bytes) -> dict:
    """Send the meter JPEG to OpenAI GPT-4o mini Vision."""
    api_key = os.environ.get('OPENAI_API_KEY', '')
    if not api_key:
        return {'value': None, 'error': 'OPENAI_API_KEY not set',
                'raw_digits': '', 'analog_values': [], 'confidence': 'none'}

    import requests as req_lib
    b64 = base64.standard_b64encode(jpeg_bytes).decode('utf-8')

    prompt = (
        "You are reading a 5-digit MECHANICAL water meter. The meter measures "
        "cubic meters (m3) as a WHOLE NUMBER ONLY — there is NO decimal point "
        "and NO fractional part in the reading you must return.\n\n"
        "WHAT TO READ:\n"
        "Find the rectangular digital window near the TOP of the meter face. "
        "It contains exactly 5 number rollers — black digits printed on a white "
        "background (e.g. 00023, 02319, 12345). Read these 5 digits "
        "left-to-right.\n\n"
        "STRICT RULES:\n"
        "1. The reading is an INTEGER. Always return 5 digits with leading "
        "   zeros (e.g. '02319', not '2319').\n"
        "2. IGNORE the small RED analog dials at the bottom of the meter face. "
        "   Those dials measure fractions of m³ but are NOT part of the billing "
        "   reading on this meter. Do NOT include them. Do NOT use them as a "
        "   decimal portion.\n"
        "3. Do NOT add a decimal point. Do NOT divide by 10, 100, or 1000. "
        "   Do NOT scale the value in any way.\n"
        "4. If a roller is mid-rotation (you can see two digits at once on a "
        "   single wheel), pick the LOWER digit — that is the digit currently "
        "   completed.\n"
        "5. If glare, blur, or shadow makes any digit unclear, set "
        "   integer_value to null and explain in 'notes'. DO NOT GUESS — a "
        "   wrong reading corrupts the consumption history.\n"
        "6. The meter only counts UP. If you have prior context that the "
        "   previous reading was X, your new reading must be >= X.\n"
        "7. Look ONLY at the digit window. Ignore brand text, model numbers, "
        "   ISO certifications, and any other text on the meter face.\n\n"
        "OUTPUT — respond with valid JSON only, no markdown fences, no "
        "commentary, no preamble:\n"
        '{"digits":"NNNNN","integer_value":NNNNN,"confidence":"high|medium|low","notes":"optional short note"}\n\n'
        "Examples of correct output:\n"
        '  digits visible "02319" -> {"digits":"02319","integer_value":2319,"confidence":"high","notes":""}\n'
        '  digits visible "00007" -> {"digits":"00007","integer_value":7,"confidence":"high","notes":""}\n'
        '  3rd digit mid-roll between 4 and 5, others clear "0245X" -> {"digits":"02459","integer_value":2459,"confidence":"medium","notes":"3rd digit mid-rotation, picked lower"}\n'
        '  blurry/unreadable -> {"digits":"","integer_value":null,"confidence":"low","notes":"image blurry, cannot identify digits"}\n'
    )

    text = ''
    # Model is overridable via env var.  Default = gpt-4o (better accuracy on
    # mid-rotation rollers and slight blur) — set OCR_MODEL=gpt-4o-mini on
    # Railway if you want to trade accuracy for cost.
    ocr_model = os.environ.get('OCR_MODEL', 'gpt-4o').strip() or 'gpt-4o'

    try:
        resp = req_lib.post(
            'https://api.openai.com/v1/chat/completions',
            headers={
                'Content-Type': 'application/json',
                'Authorization': f'Bearer {api_key}',
            },
            json={
                'model': ocr_model,
                'max_tokens': 300,
                'messages': [{
                    'role': 'user',
                    'content': [
                        {
                            'type': 'image_url',
                            'image_url': {
                                'url': f'data:image/jpeg;base64,{b64}',
                                'detail': 'high'
                            }
                        },
                        {'type': 'text', 'text': prompt}
                    ]
                }],
            },
            timeout=40,
        )
        resp.raise_for_status()
        text = resp.json()['choices'][0]['message']['content'].strip()
        if text.startswith('```'):
            text = text.split('```')[1]
            if text.startswith('json'):
                text = text[4:]
            text = text.strip()
        result = json.loads(text)

        # Pull integer reading from JSON. Defensive: handle the older 'full_value'
        # key as a fallback so any in-flight responses don't crash.
        raw_int = result.get('integer_value')
        if raw_int is None and result.get('full_value') is not None:
            try:
                raw_int = int(float(result['full_value']))
            except (TypeError, ValueError):
                raw_int = None

        # Validate: must be a non-negative integer that fits in 5 digits (0 - 99999).
        value = None
        if raw_int is not None:
            try:
                iv = int(raw_int)
                if 0 <= iv <= 99999:
                    value = float(iv)   # store as float in DB but with no fractional part
            except (TypeError, ValueError):
                value = None

        return {
            'value':         value,
            'analog_values': [],   # kept for schema compatibility
            'raw_digits':    str(result.get('digits', ''))[:8],
            'confidence':    result.get('confidence', 'unknown'),
            'notes':         result.get('notes', ''),
            'error':         None if value is not None else 'OCR returned no valid integer',
        }
    except json.JSONDecodeError as e:
        return {'value': None, 'error': f'JSON parse error: {e}',
                'raw_digits': text[:120], 'analog_values': [], 'confidence': 'none'}
    except Exception as e:
        return {'value': None, 'error': str(e),
                'raw_digits': '', 'analog_values': [], 'confidence': 'none'}


def _get_submeter_by_device_ip(ip: str):
    from database import ESP32Device
    device = ESP32Device.query.filter_by(ip_address=ip).first()
    if device:
        return Submeter.query.filter_by(device_id=device.id).first()
    return None


def _resolve_submeter(request_obj):
    """Find the submeter_id from the request, falling back to device IP lookup."""
    submeter_id = request_obj.args.get('submeter_id', type=int)
    if not submeter_id:
        sub = _get_submeter_by_device_ip(request_obj.remote_addr)
        submeter_id = sub.id if sub else None
    if not submeter_id:
        first = Submeter.query.first()
        submeter_id = first.id if first else None
    return submeter_id


# ── Mode A: full OCR upload ───────────────────────────────────────────────

@esp32_bp.route('/image-upload', methods=['POST'])
def image_upload():
    """
    ESP32 posts a JPEG of the meter every hour.
    Server runs Claude Vision OCR → saves reading → returns result.

    POST /api/esp32/image-upload?apikey=<KEY>&submeter_id=1
    Content-Type: multipart/form-data
    Field name:   file  OR  image  OR  raw
    """
    if not _verify_key(request):
        return jsonify({'error': 'Unauthorized — invalid API key'}), 401

    submeter_id = _resolve_submeter(request)
    if not submeter_id:
        return jsonify({'error': 'Cannot determine submeter — pass ?submeter_id='}), 400

    sub = Submeter.query.get(submeter_id)
    if not sub:
        return jsonify({'error': f'Submeter {submeter_id} not found'}), 404

    # Accept multipart file OR raw body
    img_file = (request.files.get('file')
                or request.files.get('image')
                or request.files.get('raw'))
    jpeg_bytes = img_file.read() if img_file else request.data
    if not jpeg_bytes:
        return jsonify({'error': 'No image data received'}), 400

    # Save image to disk
    image_url = _save_image(jpeg_bytes, submeter_id)

    # OCR
    ocr_result = _ocr_meter_image(jpeg_bytes)
    ph_now     = _ph_now()
    now_utc    = datetime.utcnow()
    # Round capture timestamp DOWN to top of the hour. The ESP32 fires once
    # per hour, so any minute offset (7:14, 7:48, etc.) is jitter we don't
    # want to surface in reports — every reading should be tagged to its
    # whole-hour bucket. PH is a fixed +8 offset (no DST), so flooring in
    # UTC gives the same result as flooring in PH local time.
    now_utc    = now_utc.replace(minute=0, second=0, microsecond=0)
    ph_today   = ph_now.date()

    # Always save image to DB (even if OCR fails) so it shows in dashboard
    import base64 as _b64
    b64_data = _b64.standard_b64encode(jpeg_bytes).decode('utf-8')
    ic_pending = ImageCapture(
        submeter_id = submeter_id,
        image_url   = image_url,
        image_data  = b64_data,
        captured_at = now_utc,
        ocr_value   = ocr_result['value'] if ocr_result['value'] is not None else None,
        confidence  = ocr_result.get('confidence'),
        device_ip   = request.remote_addr,
    )
    db.session.add(ic_pending)
    db.session.commit()

    # ── DEFENSE-MODE: continuous reading guarantee ─────────────────────
    # Every ESP32 capture MUST result in a MeterReading row so the daily
    # report shows complete 24-hour data with no gaps.  When OCR fails or
    # the reading is rejected by a guard, we fall back to the previous
    # accepted value (consumption=0 for that hour) instead of skipping.
    # ───────────────────────────────────────────────────────────────────
    prev_reading = (
        MeterReading.query
        .filter_by(submeter_id=submeter_id)
        .order_by(MeterReading.reading_time.desc())
        .first()
    )
    baseline           = float(sub.baseline) if sub.baseline else 0
    prev_val_fallback  = float(prev_reading.ocr_value) if prev_reading else baseline

    def _save_fallback_reading(log_type, log_msg, http_status_msg):
        """Insert a MeterReading row using prev_val so the hour isn't missing
        from the daily report.  Returns the JSON response tuple."""
        fb = MeterReading(
            submeter_id  = submeter_id,
            ocr_value    = prev_val_fallback,
            reading_time = now_utc,
        )
        db.session.add(fb)
        db.session.flush()
        ic = ImageCapture.query.filter_by(image_url=image_url).first()
        if ic:
            ic.reading_id = fb.id
        # DailyConsumption: ensure today has a row (with +0 delta)
        ph_today_local = now_utc.replace(tzinfo=timezone.utc).astimezone(PH_TZ).date()
        daily = DailyConsumption.query.filter_by(
            submeter_id=submeter_id, reading_date=ph_today_local
        ).first()
        if not daily:
            db.session.add(DailyConsumption(
                submeter_id=submeter_id,
                reading_date=ph_today_local,
                consumption=0.0,
            ))
        db.session.add(SystemLog(log_type=log_type, message=log_msg))
        db.session.commit()
        return jsonify({
            'message':      http_status_msg,
            'fallback_value': prev_val_fallback,
            'image_url':    image_url,
        }), 200

    if ocr_result['value'] is None:
        return _save_fallback_reading(
            'esp32_ocr_fail',
            (f'Submeter {submeter_id} OCR failed from {request.remote_addr}: '
             f'{ocr_result.get("error")} | notes: {ocr_result.get("notes")} '
             f'| image: {image_url} | fallback used: {prev_val_fallback:.3f}'),
            'OCR failed — fallback reading saved (prev value)',
        )

    ocr_value = ocr_result['value']

    if ocr_value < baseline:
        return _save_fallback_reading(
            'esp32_ocr_invalid',
            (f'Submeter {submeter_id} reading {ocr_value} < baseline {baseline} '
             f'— fallback used: {prev_val_fallback:.3f}'),
            'Reading below baseline — fallback reading saved',
        )

    # ── GUARD: minimum interval between accepted readings ──
    # Lowered from 30 min → 5 min so hourly captures with clock skew still
    # get recorded.  ESP32 wake-up may drift by ~2-3 min between hours.
    MIN_READING_INTERVAL_MIN = 5
    if prev_reading is not None:
        elapsed = (now_utc - prev_reading.reading_time).total_seconds() / 60.0
        if elapsed < MIN_READING_INTERVAL_MIN:
            db.session.add(SystemLog(
                log_type='esp32_rate_limited',
                message=(f'Submeter {submeter_id} reading skipped — only '
                         f'{elapsed:.1f} min since previous (need {MIN_READING_INTERVAL_MIN}+) '
                         f'| image: {image_url}'),
            ))
            db.session.commit()
            return jsonify({
                'message':       'Reading accepted as image only — too soon since last',
                'ocr_value':     ocr_value,
                'minutes_since': round(elapsed, 1),
                'image_url':     image_url,
            }), 202

    prev_val = prev_val_fallback

    # ── GUARD: backwards readings ──
    # A mechanical meter can only count UP. If the new reading is lower than
    # the previous accepted reading, the OCR almost certainly misread (e.g.
    # picked up the wrong digits, or the meter face was reflective/unclear).
    # We log and reject — keeping the bad value out of consumption totals.
    # We allow a moderate backwards drift (< 1.5 m³) to absorb OCR digit
    # fluctuations between consecutive captures of the same physical dial.
    # OpenAI Vision can occasionally misread a stable dial as ±1–2 m³
    # because of glare, parallax, or one rotating sub-dial briefly
    # crossing a digit boundary. Without this tolerance, every minor OCR
    # blip would mark the device "offline" and freeze the dashboard.
    BACKWARDS_TOLERANCE = 1.5
    if prev_reading is not None and ocr_value < prev_val - BACKWARDS_TOLERANCE:
        return _save_fallback_reading(
            'esp32_ocr_backwards',
            (f'Submeter {submeter_id} reading {ocr_value:.0f} < previous '
             f'{prev_val:.0f} — likely OCR misread | image: {image_url} '
             f'| fallback used: {prev_val_fallback:.3f}'),
            'Reading flagged backwards — fallback (prev value) saved instead',
        )

    delta    = max(0.0, ocr_value - prev_val)

    # ── GUARD: forward spike (time-aware) ──
    elapsed_hours_for_spike = 1.0
    if prev_reading is not None:
        elapsed_min = (now_utc - prev_reading.reading_time).total_seconds() / 60.0
        elapsed_hours_for_spike = max(1.0, elapsed_min / 60.0)
    max_plausible_delta = 1.5 * elapsed_hours_for_spike + 0.5

    if delta > max_plausible_delta:
        return _save_fallback_reading(
            'esp32_ocr_spike',
            (f'Submeter {submeter_id} delta {delta:.4f} m³ '
             f'(over {elapsed_hours_for_spike:.1f}h → '
             f'{delta/elapsed_hours_for_spike:.3f} m³/h) '
             f'prev={prev_val:.3f} → new={ocr_value:.3f} '
             f'— exceeds max {max_plausible_delta:.2f} m³, '
             f'likely OCR error | image: {image_url} '
             f'| fallback used: {prev_val_fallback:.3f}'),
            'Reading flagged spike — fallback (prev value) saved instead',
        )

    # Save reading
    reading = MeterReading(
        submeter_id  = submeter_id,
        ocr_value    = ocr_value,
        reading_time = now_utc,
    )
    db.session.add(reading)

    # DailyConsumption (PH date)
    daily = DailyConsumption.query.filter_by(
        submeter_id=submeter_id, reading_date=ph_today
    ).first()
    if daily:
        daily.consumption = float(daily.consumption) + delta
    else:
        db.session.add(DailyConsumption(
            submeter_id=submeter_id,
            reading_date=ph_today,
            consumption=delta,
        ))

    # MonthlyConsumption (PH month)
    month_start = date(ph_today.year, ph_today.month, 1)
    monthly = MonthlyConsumption.query.filter_by(
        submeter_id=submeter_id, month=month_start
    ).first()
    if monthly:
        monthly.consumption = float(monthly.consumption) + delta
    else:
        db.session.add(MonthlyConsumption(
            submeter_id=submeter_id,
            month=month_start,
            consumption=delta,
        ))

    db.session.add(SystemLog(
        log_type='esp32_upload_ok',
        message=(f'Submeter {submeter_id} | '
                 f'OCR={ocr_value:.4f} m³ | Δ={delta:.4f} m³ | '
                 f'confidence={ocr_result.get("confidence")} | '
                 f'digits={ocr_result.get("raw_digits")} | '
                 f'image={image_url}'),
    ))

    # Link reading → image capture (already saved above)
    db.session.flush()
    ic = ImageCapture.query.filter_by(image_url=image_url).first()
    if ic:
        ic.reading_id = reading.id
        ic.ocr_value  = ocr_value
        ic.confidence = ocr_result.get('confidence')

    db.session.commit()

    return jsonify({
        'message':    'Reading saved',
        'ocr_value':  ocr_value,
        'delta_m3':   round(delta, 4),
        'confidence': ocr_result.get('confidence'),
        'digits':     ocr_result.get('raw_digits'),
        'analog':     ocr_result.get('analog_values'),
        'notes':      ocr_result.get('notes'),
        'reading_id': reading.id,
        'ph_date':    ph_today.isoformat(),
        'image_url':  image_url,
    }), 201


# ── Mode B: snapshot only (no OCR) ───────────────────────────────────────

@esp32_bp.route('/snapshot', methods=['POST'])
def snapshot_upload():
    """
    Store a JPEG snapshot without OCR. Useful for debug / SD-archive.
    POST /api/esp32/snapshot?apikey=<KEY>&submeter_id=1
    """
    if not _verify_key(request):
        return jsonify({'error': 'Unauthorized'}), 401

    submeter_id = _resolve_submeter(request)
    img_file    = (request.files.get('file')
                   or request.files.get('image')
                   or request.files.get('raw'))
    jpeg_bytes  = img_file.read() if img_file else request.data
    if not jpeg_bytes:
        return jsonify({'error': 'No image data'}), 400

    image_url = _save_image(jpeg_bytes, submeter_id or 0)
    db.session.add(SystemLog(
        log_type='esp32_snapshot',
        message=f'Snapshot saved sub={submeter_id} | {image_url}',
    ))
    db.session.commit()
    return jsonify({'message': 'Snapshot saved', 'image_url': image_url}), 201


# ── Status / latest-reading (unchanged) ──────────────────────────────────

@esp32_bp.route('/status', methods=['GET'])
def esp32_status():
    if not _verify_key(request):
        return jsonify({'error': 'Unauthorized'}), 401
    return jsonify({
        'status': 'ok',
        'ph_now': _ph_now().isoformat(),
        'model':  os.environ.get('OCR_MODEL', 'gpt-4o'),
    }), 200



@esp32_bp.route('/public-status', methods=['GET'])
def esp32_public_status():
    """Public endpoint — checks if ESP32 uploaded recently (within 2 hours)."""
    from database import ImageCapture, MeterReading
    last_capture = ImageCapture.query.order_by(ImageCapture.captured_at.desc()).first()
    last_reading = MeterReading.query.order_by(MeterReading.reading_time.desc()).first()
    now = _ph_now()
    online = False
    last_seen = None
    if last_capture:
        # captured_at is stored as naive UTC (set via datetime.utcnow()).
        # We must interpret it as UTC and convert to PH before diffing
        # against `now` (which IS PH-aware). The previous version naively
        # slapped a PH-tzinfo onto the UTC value without converting, which
        # caused an 8-hour offset bug — recent captures got flagged as
        # "8 hours old" and the dashboard showed Offline forever.
        ca = last_capture.captured_at
        if ca.tzinfo is None:
            ca_ph = ca.replace(tzinfo=timezone.utc).astimezone(PH_TZ)
        else:
            ca_ph = ca.astimezone(PH_TZ)
        diff = now - ca_ph
        online = diff.total_seconds() < 7200  # online if captured within 2 hours
        last_seen = ca_ph.strftime('%Y-%m-%d %H:%M PH')
    # Format last_reading_time the same way as last_seen — convert from
    # naive UTC to PH before formatting, otherwise the timestamp string
    # would be UTC labelled with "PH" (8-hour mislabel bug).
    last_reading_iso = None
    if last_reading:
        rt = last_reading.reading_time
        if rt.tzinfo is None:
            rt_ph = rt.replace(tzinfo=timezone.utc).astimezone(PH_TZ)
        else:
            rt_ph = rt.astimezone(PH_TZ)
        last_reading_iso = rt_ph.strftime('%Y-%m-%d %H:%M PH')

    return jsonify({
        'online': online,
        'last_seen': last_seen,
        'last_reading': last_reading.ocr_value if last_reading else None,
        'last_reading_time': last_reading_iso,
        'confidence': last_reading.confidence if last_reading else None,
    }), 200

@esp32_bp.route('/latest-reading', methods=['GET'])
def latest_reading_for_esp():
    """Latest OCR reading per submeter — useful for ESP32 prevalue sync."""
    if not _verify_key(request):
        return jsonify({'error': 'Unauthorized'}), 401
    submeter_id = request.args.get('submeter_id', type=int)
    query = MeterReading.query
    if submeter_id:
        query = query.filter_by(submeter_id=submeter_id)
    reading = query.order_by(MeterReading.reading_time.desc()).first()
    if not reading:
        return jsonify({'error': 'No readings'}), 404
    return jsonify(reading.to_dict()), 200
