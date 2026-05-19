"""
routes/admin.py — Admin-only endpoints: user management, system logs.
"""

from flask import Blueprint, request, jsonify, current_app
from werkzeug.security import generate_password_hash
from datetime import datetime, date, timedelta, timezone
from database import (db, User, SystemLog, MeterReading,
                       DailyConsumption, MonthlyConsumption, ImageCapture,
                       Report, UserSession, PasswordResetToken)
from auth_utils import admin_required

admin_bp = Blueprint('admin', __name__)

PH_TZ = timezone(timedelta(hours=8))


# ── GET /api/admin/users ─────────────────────────────────────────
@admin_bp.route('/users', methods=['GET'])
@admin_required
def list_users(current_user):
    users = User.query.order_by(User.created_at.desc()).all()
    return jsonify([u.to_dict() for u in users]), 200


# ── GET /api/admin/users/pending ─────────────────────────────────
@admin_bp.route('/users/pending', methods=['GET'])
@admin_required
def pending_users(current_user):
    users = User.query.filter_by(is_approved=False, is_admin=False).all()
    return jsonify([u.to_dict() for u in users]), 200


# ── GET /api/admin/users/count (debug) ──────────────────────────
@admin_bp.route('/users/count', methods=['GET'])
@admin_required
def user_count(current_user):
    total = User.query.count()
    pending = User.query.filter_by(is_approved=False, is_admin=False).count()
    approved = User.query.filter_by(is_approved=True, is_admin=False).count()
    admins = User.query.filter_by(is_admin=True).count()
    return jsonify({
        'total': total,
        'pending': pending,
        'approved': approved,
        'admins': admins,
        'db_uri': str(current_app.config.get('SQLALCHEMY_DATABASE_URI', 'unknown')),
    }), 200


# ── GET /api/admin/users/raw (debug) ─────────────────────────────
# Lists every user with diagnostics, useful when login/forgot-password
# can't find an account that "should" exist:
#   - email_repr shows the email with any whitespace explicitly visible
#   - email_len gives the byte length (catches invisible characters)
@admin_bp.route('/users/raw', methods=['GET'])
@admin_required
def list_users_raw(current_user):
    users = User.query.order_by(User.created_at.desc()).all()
    return jsonify([{
        'id':          u.id,
        'username':    u.username,
        'email':       u.email,
        'email_repr':  repr(u.email),
        'email_len':   len(u.email or ''),
        'is_admin':    bool(u.is_admin),
        'is_approved': bool(u.is_approved),
        'first_name':  u.first_name,
        'last_name':   u.last_name,
    } for u in users]), 200


# ── PATCH /api/admin/users/<id>/approve ──────────────────────────
@admin_bp.route('/users/<int:user_id>/approve', methods=['PATCH'])
@admin_required
def approve_user(user_id, current_user):
    user = User.query.get_or_404(user_id)
    user.is_approved = True
    db.session.add(SystemLog(
        log_type = 'admin',
        message  = f'User {user.username} approved by {current_user.username}',
    ))
    db.session.commit()
    return jsonify({'message': f'User {user.username} approved', 'user': user.to_dict()}), 200


# ── PATCH /api/admin/users/<id>/reject ───────────────────────────
@admin_bp.route('/users/<int:user_id>/reject', methods=['PATCH'])
@admin_required
def reject_user(user_id, current_user):
    user = User.query.get_or_404(user_id)
    user.is_approved = False
    db.session.commit()
    return jsonify({'message': f'User {user.username} rejected'}), 200


# ── PATCH /api/admin/users/<id>/toggle-admin ─────────────────────
@admin_bp.route('/users/<int:user_id>/toggle-admin', methods=['PATCH'])
@admin_required
def toggle_admin(user_id, current_user):
    if user_id == current_user.id:
        return jsonify({'error': 'Cannot change your own admin status'}), 400
    user = User.query.get_or_404(user_id)
    user.is_admin = not user.is_admin
    db.session.commit()
    status = 'granted' if user.is_admin else 'revoked'
    return jsonify({'message': f'Admin {status} for {user.username}', 'user': user.to_dict()}), 200


# ── DELETE /api/admin/users/<id> ─────────────────────────────────
# Cascading delete: a User row is referenced by several other tables
# (UserSession, PasswordResetToken, Report.generated_by). Without cleaning
# those up first, Postgres rejects the DELETE with a foreign-key violation
# and we surface it as a 500. This endpoint deletes the dependents in the
# same transaction so the operation either fully succeeds or fully rolls
# back. We DON'T delete reports the user generated — those are records of
# work that happened and are still useful — we just null out generated_by.
@admin_bp.route('/users/<int:user_id>', methods=['DELETE'])
@admin_required
def delete_user(user_id, current_user):
    if user_id == current_user.id:
        return jsonify({'error': 'Cannot delete yourself'}), 400

    user = User.query.get(user_id)
    if not user:
        return jsonify({'error': 'User not found'}), 404

    # Don't let an admin delete the last remaining admin — that would
    # lock everyone out of the admin panel.
    if user.is_admin:
        remaining_admins = User.query.filter(
            User.is_admin == True,            # noqa: E712
            User.id != user.id,
        ).count()
        if remaining_admins == 0:
            return jsonify({'error': 'Cannot delete the last admin account'}), 400

    username = user.username
    try:
        # Hard-delete sessions and reset tokens — they're useless without the user.
        UserSession.query.filter_by(user_id=user.id).delete(synchronize_session=False)
        PasswordResetToken.query.filter_by(user_id=user.id).delete(synchronize_session=False)
        # Soft-detach reports — keep the report rows but clear the FK.
        Report.query.filter_by(generated_by=user.id).update(
            {'generated_by': None}, synchronize_session=False
        )
        db.session.delete(user)

        # Audit trail.
        db.session.add(SystemLog(
            log_type='admin_user_deleted',
            message=f'User {username} (id={user.id}) deleted by {current_user.username}',
        ))
        db.session.commit()
    except Exception as e:
        db.session.rollback()
        # Print full reason to the Railway logs but only return a short message
        # to the client (don't leak DB schema details to the browser).
        print(f'[admin/delete_user] FAILED for user_id={user_id}: {e!r}')
        db.session.add(SystemLog(
            log_type='admin_user_delete_failed',
            message=f'Failed to delete user_id={user_id}: {e!r}',
        ))
        try:
            db.session.commit()
        except Exception:
            db.session.rollback()
        return jsonify({
            'error': 'Could not delete this user — they have linked records the system can\'t auto-remove. '
                     'Check the server logs for details.',
        }), 409

    return jsonify({'message': f'User {username} deleted'}), 200


# ── GET /api/admin/logs ───────────────────────────────────────────
@admin_bp.route('/logs', methods=['GET'])
@admin_required
def system_logs(current_user):
    log_type = request.args.get('log_type')
    limit    = request.args.get('limit', 100, type=int)

    query = SystemLog.query
    if log_type:
        query = query.filter_by(log_type=log_type)
    logs = query.order_by(SystemLog.created_at.desc()).limit(limit).all()
    return jsonify([l.to_dict() for l in logs]), 200


# ── POST /api/admin/cleanup-readings ──────────────────────────────
# Wipes meter readings + daily consumption + image captures for SPECIFIC
# PH calendar dates. Use this to clear phantom test rows surgically — for
# example, drop only May 1 and May 2 while keeping all April history.
#
# Body:
#   {"dates": ["2026-05-01", "2026-05-02"]}        ← required
#   {"submeter_id": 1}                              ← optional, scope to one
#   {"recompute_monthly": true}                     ← optional, default true
#
# Each date is a Manila calendar date (YYYY-MM-DD).
@admin_bp.route('/cleanup-readings', methods=['POST'])
@admin_required
def cleanup_readings(current_user):
    data = request.get_json(silent=True) or {}
    dates_in    = data.get('dates')
    submeter_id = data.get('submeter_id')
    recompute   = bool(data.get('recompute_monthly', True))

    if not dates_in or not isinstance(dates_in, list):
        return jsonify({'error': 'dates is required — pass an array of "YYYY-MM-DD" strings'}), 400

    target_dates = []
    for s in dates_in:
        try:
            target_dates.append(date.fromisoformat(str(s)))
        except ValueError:
            return jsonify({'error': f'Invalid date "{s}" — use YYYY-MM-DD'}), 400
    if not target_dates:
        return jsonify({'error': 'dates list was empty'}), 400

    mr_deleted = 0
    dc_deleted = 0
    ic_deleted = 0

    for d in target_dates:
        # PH midnight of d = UTC (d 00:00 PH) = d - 8h UTC
        utc_start = datetime(d.year, d.month, d.day, 0, 0, 0) - timedelta(hours=8)
        utc_end   = utc_start + timedelta(hours=24)

        # MeterReading rows that fall inside this PH calendar day
        mr_q = MeterReading.query.filter(
            MeterReading.reading_time >= utc_start,
            MeterReading.reading_time <  utc_end,
        )
        if submeter_id:
            mr_q = mr_q.filter_by(submeter_id=submeter_id)
        mr_deleted += mr_q.delete(synchronize_session=False)

        # DailyConsumption row for this exact PH date
        dc_q = DailyConsumption.query.filter(DailyConsumption.reading_date == d)
        if submeter_id:
            dc_q = dc_q.filter_by(submeter_id=submeter_id)
        dc_deleted += dc_q.delete(synchronize_session=False)

        # ImageCapture rows from this PH calendar day
        ic_q = ImageCapture.query.filter(
            ImageCapture.captured_at >= utc_start,
            ImageCapture.captured_at <  utc_end,
        )
        if submeter_id:
            ic_q = ic_q.filter_by(submeter_id=submeter_id)
        ic_deleted += ic_q.delete(synchronize_session=False)

    # ── Recompute MonthlyConsumption for affected months ──
    monthly_recomputed = 0
    if recompute:
        from sqlalchemy import func
        # Months touched by the deleted dates
        touched_months = {(d.year, d.month) for d in target_dates}
        sub_filter = []
        if submeter_id:
            sub_filter.append(MonthlyConsumption.submeter_id == submeter_id)
        affected = MonthlyConsumption.query.filter(*sub_filter).all()
        for m in affected:
            if (m.month.year, m.month.month) not in touched_months:
                continue
            mo_start = m.month
            if mo_start.month == 12:
                mo_end = date(mo_start.year + 1, 1, 1) - timedelta(days=1)
            else:
                mo_end = date(mo_start.year, mo_start.month + 1, 1) - timedelta(days=1)
            new_total = db.session.query(func.coalesce(func.sum(DailyConsumption.consumption), 0)).filter(
                DailyConsumption.submeter_id == m.submeter_id,
                DailyConsumption.reading_date >= mo_start,
                DailyConsumption.reading_date <= mo_end,
            ).scalar() or 0
            new_total = float(new_total)
            if abs(float(m.consumption or 0) - new_total) > 1e-6:
                m.consumption = new_total
                monthly_recomputed += 1

    iso_dates = [d.isoformat() for d in target_dates]
    db.session.add(SystemLog(
        log_type='admin_cleanup',
        message=(f'Cleanup dates={iso_dates} by {current_user.username} '
                 f'| readings={mr_deleted} dailies={dc_deleted} images={ic_deleted} '
                 f'| monthly_recomputed={monthly_recomputed} '
                 f'| submeter_id={submeter_id or "all"}'),
    ))
    db.session.commit()

    return jsonify({
        'message':                  'Cleanup complete',
        'dates':                    iso_dates,
        'submeter_id':              submeter_id or 'all',
        'meter_readings_deleted':   mr_deleted,
        'daily_rows_deleted':       dc_deleted,
        'image_captures_deleted':   ic_deleted,
        'monthly_recomputed':       monthly_recomputed,
    }), 200
