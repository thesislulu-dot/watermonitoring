"""
routes/auth.py — Registration, login, logout, current user,
                  change password, and OTP-based password reset.
"""

import hashlib
import hmac
import json
import os
import secrets
import smtplib
import ssl
import time
from datetime import datetime, timedelta
from email.message import EmailMessage

import requests
from flask import Blueprint, request, jsonify, current_app
from sqlalchemy import func
from werkzeug.security import generate_password_hash, check_password_hash

from database import db, User, PasswordResetToken, SystemLog
from auth_utils import generate_token, login_required

auth_bp = Blueprint('auth', __name__)


# ── POST /api/auth/register ───────────────────────────────────────
@auth_bp.route('/register', methods=['POST'])
def register():
    data = request.get_json() or {}

    required = ('first_name', 'last_name', 'email', 'username', 'password')
    missing = [f for f in required if not data.get(f)]
    if missing:
        return jsonify({'error': f'Missing fields: {", ".join(missing)}'}), 400

    email_clean = data['email'].strip().lower()
    if User.query.filter(func.lower(User.email) == email_clean).first():
        return jsonify({'error': 'Email already registered'}), 409
    if User.query.filter_by(username=data['username'].strip().lower()).first():
        return jsonify({'error': 'Username already taken'}), 409

    user = User(
        first_name  = data['first_name'].strip(),
        last_name   = data['last_name'].strip(),
        email       = email_clean,
        username    = data['username'].strip().lower(),
        password    = generate_password_hash(data['password']),
        is_admin    = False,
        is_approved = False,   # admin must approve
    )
    db.session.add(user)
    db.session.commit()

    return jsonify({
        'message': 'Registration successful. Awaiting admin approval.',
        'user': user.to_dict(),
    }), 201


# ── POST /api/auth/login ──────────────────────────────────────────
@auth_bp.route('/login', methods=['POST'])
def login():
    data = request.get_json() or {}
    username = data.get('username', '').strip().lower()
    password = data.get('password', '')

    if not username or not password:
        return jsonify({'error': 'Username and password required'}), 400

    user = User.query.filter_by(username=username).first()
    if not user or not check_password_hash(user.password, password):
        return jsonify({'error': 'Invalid credentials'}), 401
    if not user.is_approved:
        return jsonify({'error': 'Account pending admin approval'}), 403

    token = generate_token(user.id)
    return jsonify({
        'message': 'Login successful',
        'token':   token,
        'user':    user.to_dict(),
    }), 200


# ── GET /api/auth/me ──────────────────────────────────────────────
@auth_bp.route('/me', methods=['GET'])
@login_required
def me(current_user):
    return jsonify(current_user.to_dict()), 200


# ── POST /api/auth/change-password ───────────────────────────────
@auth_bp.route('/change-password', methods=['POST'])
@login_required
def change_password(current_user):
    data = request.get_json() or {}
    old_pw = data.get('old_password', '')
    new_pw = data.get('new_password', '')

    if not old_pw or not new_pw:
        return jsonify({'error': 'old_password and new_password required'}), 400
    if not check_password_hash(current_user.password, old_pw):
        return jsonify({'error': 'Current password is incorrect'}), 401
    if len(new_pw) < 6:
        return jsonify({'error': 'New password must be at least 6 characters'}), 400

    current_user.password = generate_password_hash(new_pw)
    db.session.commit()
    return jsonify({'message': 'Password updated successfully'}), 200


# ══════════════════════════════════════════════════════════════════
# FORGOT-PASSWORD FLOW — 6-DIGIT OTP via email
# ══════════════════════════════════════════════════════════════════
OTP_DIGITS    = 6
OTP_TTL_MIN   = 15
OTP_RESEND_COOLDOWN_SEC = 60   # min seconds between two OTP requests for same email


def _generate_otp():
    """Cryptographically secure 6-digit code as a zero-padded string."""
    n = secrets.randbelow(10 ** OTP_DIGITS)
    return f'{n:0{OTP_DIGITS}d}'


def _hash_otp(user_id, otp_str):
    """Hash the OTP together with the user_id so an attacker can't pre-compute
    a rainbow table covering only 1,000,000 codes."""
    payload = f'{user_id}:{otp_str}'.encode('utf-8')
    return hashlib.sha256(payload).hexdigest()


def _find_user_by_email_loose(email):
    """Case-insensitive, whitespace-tolerant email lookup.

    Plain `User.query.filter_by(email=...)` misses entries that were saved
    with a stray trailing space or different case. We've seen both happen
    in production, so this loose match is the safer default for password
    reset (where false negatives lock real users out)."""
    if not email:
        return None
    needle = email.strip().lower()
    return User.query.filter(func.lower(User.email) == needle).first()


# ── Email transport ──────────────────────────────────────────────
def _send_via_resend_api(to_email, subject, text_body, html_body):
    """Resend HTTPS API. Free tier = 100/day, 3,000/month. Uses port 443
    so it works on Railway. Activation is automatic — no manual review hold
    like Brevo's free tier.

    Required env vars:
        RESEND_API_KEY      — get from https://resend.com/api-keys
        RESEND_SENDER_EMAIL — must be a verified email or domain on Resend
    Optional:
        RESEND_SENDER_NAME  — defaults to "Water Monitoring"

    Note: until you've verified a domain on Resend, the free plan will only
    deliver to email addresses that match the account that signed up. After
    verifying a domain (e.g. via Cloudflare DNS), you can send to anyone.
    For a thesis project where the only recipient during demo is the admin
    email, this is fine.
    """
    api_key      = os.environ.get('RESEND_API_KEY', '').strip()
    sender_email = os.environ.get('RESEND_SENDER_EMAIL', '').strip()
    sender_name  = os.environ.get('RESEND_SENDER_NAME', 'Water Monitoring').strip()

    if not api_key or not sender_email:
        return False, 'resend-not-configured'

    # Resend's "from" header accepts both "name <email>" and bare email.
    if sender_name:
        from_header = f'{sender_name} <{sender_email}>'
    else:
        from_header = sender_email

    try:
        resp = requests.post(
            'https://api.resend.com/emails',
            headers={
                'Authorization': f'Bearer {api_key}',
                'Content-Type':  'application/json',
            },
            json={
                'from':    from_header,
                'to':      [to_email],
                'subject': subject,
                'text':    text_body,
                'html':    html_body,
            },
            timeout=15,
        )
        if 200 <= resp.status_code < 300:
            return True, 'resend-sent'
        # Surface the body so we can debug bad keys / unverified senders / etc.
        print(f'[PASSWORD RESET] Resend API error {resp.status_code}: {resp.text[:500]}')
        return False, f'resend-error-{resp.status_code}'
    except requests.exceptions.RequestException as e:
        print(f'[PASSWORD RESET] Resend network error: {e!r}')
        return False, f'resend-network:{e.__class__.__name__}'


def _send_via_brevo_api(to_email, to_name, subject, text_body, html_body):
    """Brevo (Sendinblue) HTTPS API. Free tier = 300 emails/day. Uses port 443
    so it works on Railway where SMTP ports 25/465/587 are blocked.

    Required env vars:
        BREVO_API_KEY      — get from https://app.brevo.com/settings/keys/api
        BREVO_SENDER_EMAIL — must be a verified sender on your Brevo account
    Optional:
        BREVO_SENDER_NAME  — defaults to "Water Monitoring"
    """
    api_key      = os.environ.get('BREVO_API_KEY', '').strip()
    sender_email = os.environ.get('BREVO_SENDER_EMAIL', '').strip()
    sender_name  = os.environ.get('BREVO_SENDER_NAME', 'Water Monitoring').strip()

    if not api_key or not sender_email:
        return False, 'brevo-not-configured'

    try:
        resp = requests.post(
            'https://api.brevo.com/v3/smtp/email',
            headers={
                'accept':       'application/json',
                'api-key':      api_key,
                'content-type': 'application/json',
            },
            json={
                'sender':      {'name': sender_name, 'email': sender_email},
                'to':          [{'email': to_email, 'name': to_name or to_email}],
                'subject':     subject,
                'textContent': text_body,
                'htmlContent': html_body,
            },
            timeout=15,
        )
        if 200 <= resp.status_code < 300:
            return True, 'brevo-sent'
        # Print the body so we can debug bad keys / unverified senders / etc.
        print(f'[PASSWORD RESET] Brevo API error {resp.status_code}: {resp.text[:500]}')
        return False, f'brevo-error-{resp.status_code}'
    except requests.exceptions.RequestException as e:
        print(f'[PASSWORD RESET] Brevo network error: {e!r}')
        return False, f'brevo-network:{e.__class__.__name__}'


def _send_via_smtp(to_email, subject, text_body, html_body):
    """Fallback path: classic SMTP (Gmail/etc.). Only used if Brevo isn't
    configured. Note: Railway blocks outbound SMTP on most plans, so this
    path is mainly for local dev or non-Railway deployments."""
    smtp_host = os.environ.get('SMTP_HOST', '').strip()
    if not smtp_host:
        return False, 'smtp-not-configured'

    smtp_port = int(os.environ.get('SMTP_PORT', '587'))
    smtp_user = os.environ.get('SMTP_USER', '').strip()
    smtp_pass = os.environ.get('SMTP_PASS', '').strip()
    smtp_from = os.environ.get('SMTP_FROM', smtp_user or 'no-reply@watermonitoring.local').strip()

    msg = EmailMessage()
    msg['Subject'] = subject
    msg['From']    = smtp_from
    msg['To']      = to_email
    msg.set_content(text_body)
    msg.add_alternative(html_body, subtype='html')

    try:
        if smtp_port == 465:
            ctx = ssl.create_default_context()
            with smtplib.SMTP_SSL(smtp_host, smtp_port, context=ctx, timeout=15) as s:
                if smtp_user and smtp_pass:
                    s.login(smtp_user, smtp_pass)
                s.send_message(msg)
        else:
            with smtplib.SMTP(smtp_host, smtp_port, timeout=15) as s:
                s.ehlo()
                try:
                    s.starttls(context=ssl.create_default_context())
                    s.ehlo()
                except smtplib.SMTPException:
                    pass
                if smtp_user and smtp_pass:
                    s.login(smtp_user, smtp_pass)
                s.send_message(msg)
        return True, 'smtp-sent'
    except Exception as e:
        print(f'[PASSWORD RESET] SMTP send failed: {e!r}')
        return False, f'smtp-error:{e.__class__.__name__}'


def _build_otp_email_bodies(first_name, otp_code):
    name = (first_name or '').strip() or 'there'
    text_body = (
        f'Hi {name},\n\n'
        f'You requested to reset your Water Monitoring password.\n\n'
        f'Your verification code is: {otp_code}\n\n'
        f'Enter this code on the password reset page to set a new password.\n'
        f'The code expires in {OTP_TTL_MIN} minutes and can only be used once.\n\n'
        f'If you did not request this reset, please ignore this email — your '
        f'password will stay the same.\n\n'
        f'— Water Monitoring System\n'
    )
    # Render the OTP as 6 large boxed digits.
    digit_boxes = ''.join(
        f'<span style="display:inline-block;width:42px;height:54px;line-height:54px;'
        f'margin:0 4px;border:2px solid #38bdf8;border-radius:8px;'
        f'background:#0f172a;color:#38bdf8;font-size:30px;font-weight:bold;'
        f'font-family:Menlo,Consolas,monospace;text-align:center;">{d}</span>'
        for d in otp_code
    )
    html_body = f"""<!DOCTYPE html>
<html><body style="font-family:Arial,sans-serif;background:#0f172a;color:#e2e8f0;padding:24px;margin:0;">
  <div style="max-width:560px;margin:0 auto;background:#1e293b;border-radius:12px;padding:32px;">
    <h2 style="color:#38bdf8;margin:0 0 16px 0;">💧 Water Monitoring</h2>
    <p style="margin:0 0 18px 0;">Hi {name},</p>
    <p style="margin:0 0 24px 0;">You requested to reset your password. Use the
       verification code below to set a new password:</p>
    <div style="text-align:center;margin:28px 0;">{digit_boxes}</div>
    <p style="text-align:center;color:#94a3b8;font-size:13px;margin:0 0 24px 0;">
      This code expires in <strong style="color:#fbbf24;">{OTP_TTL_MIN} minutes</strong>
      and can only be used once.
    </p>
    <hr style="border:none;border-top:1px solid #334155;margin:24px 0;">
    <p style="font-size:12px;color:#94a3b8;margin:0;">
      If you did not request this reset, please ignore this email — your
      password will not change.
    </p>
  </div>
</body></html>"""
    return text_body, html_body


def _send_otp_email(user, otp_code):
    """Try email transports in priority order:
        1. Resend HTTPS API   (RESEND_API_KEY + RESEND_SENDER_EMAIL)
        2. Brevo HTTPS API    (BREVO_API_KEY + BREVO_SENDER_EMAIL)
        3. Classic SMTP       (SMTP_HOST + …)
        4. Log to stdout      (dev fallback)
    First one that's both configured AND succeeds wins. Failure modes from
    earlier transports don't poison later ones — if Resend's not configured
    we silently move to Brevo, etc.
    """
    subject = 'Water Monitoring — Password Reset Code'
    text_body, html_body = _build_otp_email_bodies(user.first_name, otp_code)
    full_name = f'{user.first_name or ""} {user.last_name or ""}'.strip() or user.email

    # 1. Resend HTTPS API.
    sent, mode_r = _send_via_resend_api(user.email, subject, text_body, html_body)
    if sent:
        return True, mode_r

    # 2. Brevo HTTPS API.
    sent, mode_b = _send_via_brevo_api(user.email, full_name, subject, text_body, html_body)
    if sent:
        return True, mode_b

    # 3. SMTP fallback (mostly for non-Railway hosts; Railway blocks SMTP).
    sent, mode_s = _send_via_smtp(user.email, subject, text_body, html_body)
    if sent:
        return True, mode_s

    # 4. Dev fallback — log the code so you can still test without email.
    print('=' * 60)
    print('[PASSWORD RESET] No email transport available — logging OTP for dev.')
    print(f'[PASSWORD RESET] To:   {user.email}')
    print(f'[PASSWORD RESET] OTP:  {otp_code}')
    print(f'[PASSWORD RESET] Resend mode: {mode_r}')
    print(f'[PASSWORD RESET] Brevo  mode: {mode_b}')
    print(f'[PASSWORD RESET] SMTP   mode: {mode_s}')
    print('[PASSWORD RESET] Configure RESEND_API_KEY + RESEND_SENDER_EMAIL '
          '(or Brevo, or SMTP) on Railway to enable real email delivery.')
    print('=' * 60)
    return False, f'logged-only:{mode_r},{mode_b},{mode_s}'


# ── POST /api/auth/forgot-password ────────────────────────────────
# Always returns 200 with a generic message regardless of whether the email
# exists (prevents account enumeration). Throttles per email so an attacker
# can't flood a victim's inbox.
_LAST_REQUEST_TIMES = {}   # in-memory: { email_lower: unix_seconds }


@auth_bp.route('/forgot-password', methods=['POST'])
def forgot_password():
    data = request.get_json() or {}
    email = (data.get('email') or '').strip().lower()
    if not email or '@' not in email:
        return jsonify({'error': 'A valid email address is required'}), 400

    generic_resp = {
        'message': ('If an account exists for that email, a 6-digit verification '
                    'code has been sent. Please check your inbox (and spam folder).'),
        'email': email,
    }

    # Per-email cooldown (defends against inbox flooding via the form).
    now = time.time()
    last = _LAST_REQUEST_TIMES.get(email, 0)
    if now - last < OTP_RESEND_COOLDOWN_SEC:
        wait = int(OTP_RESEND_COOLDOWN_SEC - (now - last))
        # Still return a generic-looking response — no enumeration info — but
        # surface a short retry-after.
        return jsonify({**generic_resp,
                        'cooldown_seconds': wait,
                        'message': (f'A code was just sent. Please wait {wait}s '
                                    f'before requesting another.')}), 200
    _LAST_REQUEST_TIMES[email] = now

    user = _find_user_by_email_loose(email)
    if not user:
        print(f'[PASSWORD RESET] Request for unknown email: {email}')
        return jsonify(generic_resp), 200

    if not user.is_approved:
        print(f'[PASSWORD RESET] Request for unapproved account: {email}')
        return jsonify(generic_resp), 200

    # Burn any prior unused OTPs for this user — only one active OTP at a time.
    PasswordResetToken.query.filter_by(user_id=user.id, used_at=None).update(
        {'used_at': datetime.utcnow()}, synchronize_session=False
    )

    otp_code = _generate_otp()
    db.session.add(PasswordResetToken(
        user_id    = user.id,
        token_hash = _hash_otp(user.id, otp_code),
        expires_at = datetime.utcnow() + timedelta(minutes=OTP_TTL_MIN),
        request_ip = request.headers.get('X-Forwarded-For', request.remote_addr or '')[:64],
        attempts   = 0,
    ))

    db.session.add(SystemLog(
        log_type='password_reset_requested',
        message=f'Password reset OTP requested for user_id={user.id} ({user.email})',
    ))
    db.session.commit()

    sent, mode = _send_otp_email(user, otp_code)
    print(f'[PASSWORD RESET] User {user.email} — email mode: {mode}')

    return jsonify(generic_resp), 200


# ── POST /api/auth/reset-password ─────────────────────────────────
# Body: { email, otp, new_password }
@auth_bp.route('/reset-password', methods=['POST'])
def reset_password():
    data = request.get_json() or {}
    email   = (data.get('email') or '').strip().lower()
    otp     = (data.get('otp') or '').strip()
    new_pw  = data.get('new_password') or ''

    if not email or '@' not in email:
        return jsonify({'error': 'Email is required'}), 400
    if not otp or not otp.isdigit() or len(otp) != OTP_DIGITS:
        return jsonify({'error': f'Please enter the {OTP_DIGITS}-digit code from your email'}), 400
    if len(new_pw) < 6:
        return jsonify({'error': 'New password must be at least 6 characters'}), 400

    user = _find_user_by_email_loose(email)
    if not user:
        # Generic message — don't tell attackers whether the email exists.
        return jsonify({'error': 'Invalid or expired code. Please request a new one.'}), 400

    rec = (PasswordResetToken.query
           .filter_by(user_id=user.id, used_at=None)
           .order_by(PasswordResetToken.created_at.desc())
           .first())

    if not rec:
        return jsonify({'error': 'Invalid or expired code. Please request a new one.'}), 400

    # Check expiry first — we want to message the user differently for that.
    if datetime.utcnow() > rec.expires_at:
        rec.used_at = datetime.utcnow()
        db.session.commit()
        return jsonify({'error': 'This code has expired. Please request a new one.'}), 400

    # Check attempt count BEFORE comparing — burn the token if exhausted.
    if (rec.attempts or 0) >= PasswordResetToken.MAX_ATTEMPTS:
        rec.used_at = datetime.utcnow()
        db.session.commit()
        return jsonify({'error': ('Too many failed attempts. This code has been '
                                  'invalidated for security — please request a new one.')}), 400

    # Compare the OTP using a constant-time comparison.
    expected_hash = rec.token_hash
    actual_hash   = _hash_otp(user.id, otp)
    if not hmac.compare_digest(expected_hash, actual_hash):
        rec.attempts = (rec.attempts or 0) + 1
        remaining = max(0, PasswordResetToken.MAX_ATTEMPTS - rec.attempts)
        db.session.commit()
        if remaining == 0:
            return jsonify({'error': ('Incorrect code — no attempts left. This code has '
                                      'been invalidated for security. Please request a new one.')}), 400
        return jsonify({'error': f'Incorrect code. {remaining} attempt(s) remaining.'}), 400

    # OTP correct! Update password + mark token used in one transaction.
    user.password = generate_password_hash(new_pw)
    rec.used_at   = datetime.utcnow()

    db.session.add(SystemLog(
        log_type='password_reset_completed',
        message=f'Password reset completed for user_id={user.id} ({user.email})',
    ))
    db.session.commit()

    return jsonify({'message': ('Password has been reset successfully. You can now log '
                                'in with your new password.')}), 200
