"""
Tempo - focus timer for college students
CSI 3210, Fall 2026

Accounts + usage tracking:
  - Users sign up / log in (passwords hashed with Werkzeug, stored in SQLite)
  - Every tracked event (page views, timer actions, logins) is saved to the
    usage_events table under the signed-in user's account
  - /dashboard summarizes that account's usage
  - Events are still forwarded to PostHog (distinct_id = the account id)

Timer features (from the type-scale update): focus presets, progress ring,
Break / Stopwatch / Custom modes, session dots with a long break every 4th
session, chime, and a type-scale reference page at /typography.
"""
import json
import re
import sqlite3
from datetime import datetime, timezone
from functools import wraps
from pathlib import Path
from urllib.parse import urlparse

from flask import (Flask, g, jsonify, redirect, render_template, request,
                   session, url_for, flash)
from posthog import Posthog
from werkzeug.security import check_password_hash, generate_password_hash

try:
    import config
except ImportError:
    config = None
    print("WARNING: app/config.py not found. Copy config.example.py to config.py "
          "and add your PostHog key. Running without PostHog tracking.")

BASE_DIR = Path(__file__).resolve().parent
DB_PATH = BASE_DIR / "tempo.db"          # gitignored - holds user accounts

app = Flask(__name__)
app.secret_key = getattr(config, "SECRET_KEY", None) or "tempo-csi3210-dev"
app.config.update(
    SESSION_COOKIE_HTTPONLY=True,
    SESSION_COOKIE_SAMESITE="Lax",       # blocks cross-site form posts
)

# ---- PostHog setup -------------------------------------------------------
ph = None
if config and not config.POSTHOG_API_KEY.startswith("phc_xxx"):
    ph = Posthog(project_api_key=config.POSTHOG_API_KEY, host=config.POSTHOG_HOST)

# Events the browser is allowed to send through /track
ALLOWED_EVENTS = {
    "preset_selected",
    "timer_started",
    "timer_paused",
    "timer_resumed",
    "timer_completed",
    "timer_reset",
    # break mode
    "break_started",
    "break_skipped",
    "break_completed",
    "break_ended_early",
    # mode dropdown, custom timer, stopwatch
    "mode_switched",
    "custom_time_set",
    "lap_recorded",
}

PRESETS = [5, 15, 25, 50]   # minutes - kept to 4 on purpose (Hick's Law)
DEFAULT_PRESET = 25         # preselected (Default effect)
BREAK_MINUTES = 5           # short break
LONG_BREAK_MINUTES = 15     # after every 4th focus session
SESSIONS_PER_CYCLE = 4

# ---- Type scale ----------------------------------------------------------
# 6 steps, 16px body. Same values as the --fs-* CSS tokens in static/style.css.
TYPE_SCALE = [
    # token,     px, role,               used for in Tempo
    ("--fs-xs",   12, "Label / caption",   "Ring label (FOCUS), 'Recommended' badge, MIN / SEC field labels"),
    ("--fs-sm",   14, "Secondary / small", "Session count, Pause / Reset / Lap, quick-add chips, mode label, laps, footer"),
    ("--fs-base", 16, "Body",              "Status message, preset buttons, mode dropdown, mode note, Skip break"),
    ("--fs-md",   20, "Subheading",        "Tagline under the brand"),
    ("--fs-lg",   28, "Primary action",    "Start / Take a break button, custom-time digits"),
    ("--fs-xl",   36, "Heading (H1)",      "Brand name 'Tempo'"),
]

EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
MIN_PASSWORD_LEN = 8


# ---- Database ------------------------------------------------------------
SCHEMA = """
CREATE TABLE IF NOT EXISTS users (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    name          TEXT NOT NULL,
    email         TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    created_at    TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS usage_events (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id    INTEGER NOT NULL REFERENCES users(id),
    event      TEXT NOT NULL,
    properties TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_events_user ON usage_events(user_id, created_at);
"""


def get_db():
    if "db" not in g:
        g.db = sqlite3.connect(DB_PATH)
        g.db.row_factory = sqlite3.Row
    return g.db


@app.teardown_appcontext
def close_db(_exc):
    db = g.pop("db", None)
    if db is not None:
        db.close()


def init_db():
    with sqlite3.connect(DB_PATH) as db:
        db.executescript(SCHEMA)


def now_iso():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


# ---- Auth helpers --------------------------------------------------------
def current_user():
    """The signed-in user's row, or None."""
    if "user" not in g:
        uid = session.get("uid")
        g.user = (get_db().execute("SELECT * FROM users WHERE id = ?", (uid,)).fetchone()
                  if uid else None)
    return g.user


@app.context_processor
def inject_user():
    return {"current_user": current_user()}


def login_required(view):
    @wraps(view)
    def wrapped(*args, **kwargs):
        if current_user() is None:
            return redirect(url_for("login", next=request.full_path.rstrip("?")))
        return view(*args, **kwargs)
    return wrapped


def safe_next(target):
    """Only allow redirects back to this site (prevents open redirects)."""
    if target and target.startswith("/") and not target.startswith("//") \
            and not urlparse(target).netloc:
        return target
    return url_for("index")


def start_session(user_id):
    session.clear()                      # drop any old session data
    session["uid"] = user_id
    session.permanent = True


# ---- Tracking ------------------------------------------------------------
def track(event, properties=None):
    """Save one event to the signed-in user's account and send it to PostHog."""
    user = current_user()
    if user is None:
        return
    props = properties if isinstance(properties, dict) else {}
    get_db().execute(
        "INSERT INTO usage_events (user_id, event, properties, created_at) "
        "VALUES (?, ?, ?, ?)",
        (user["id"], event, json.dumps(props), now_iso()),
    )
    get_db().commit()
    if ph:
        ph.capture(event=event, distinct_id=f"user-{user['id']}", properties=props)
    print(f"[usage] user={user['id']} {event} {props}")


def identify_in_posthog(user):
    """Attach the account's name/email to its PostHog person."""
    if ph:
        ph.capture(
            event="$identify",
            distinct_id=f"user-{user['id']}",
            properties={"$set": {"name": user["name"], "email": user["email"]}},
        )


# ---- Auth routes ---------------------------------------------------------
@app.route("/signup", methods=["GET", "POST"])
def signup():
    if current_user():
        return redirect(url_for("index"))

    form = {"name": "", "email": ""}
    errors = {}
    if request.method == "POST":
        form["name"] = request.form.get("name", "").strip()
        form["email"] = request.form.get("email", "").strip().lower()
        password = request.form.get("password", "")
        confirm = request.form.get("confirm", "")

        if not form["name"]:
            errors["name"] = "Enter your name."
        if not EMAIL_RE.match(form["email"]):
            errors["email"] = "Enter a valid email address."
        if len(password) < MIN_PASSWORD_LEN:
            errors["password"] = f"Use at least {MIN_PASSWORD_LEN} characters."
        elif password != confirm:
            errors["confirm"] = "Passwords don't match."

        if not errors:
            db = get_db()
            try:
                cur = db.execute(
                    "INSERT INTO users (name, email, password_hash, created_at) "
                    "VALUES (?, ?, ?, ?)",
                    (form["name"], form["email"],
                     generate_password_hash(password), now_iso()),
                )
                db.commit()
            except sqlite3.IntegrityError:
                errors["email"] = "An account with this email already exists."
            else:
                start_session(cur.lastrowid)
                g.pop("user", None)
                identify_in_posthog(current_user())
                track("signed_up")
                return redirect(url_for("index"))

    return render_template("signup.html", form=form, errors=errors)


@app.route("/login", methods=["GET", "POST"])
def login():
    if current_user():
        return redirect(url_for("index"))

    next_url = request.values.get("next", "")
    email = ""
    error = None
    if request.method == "POST":
        email = request.form.get("email", "").strip().lower()
        password = request.form.get("password", "")
        user = get_db().execute("SELECT * FROM users WHERE email = ?", (email,)).fetchone()
        # One generic message so the form doesn't reveal which emails exist
        if user is None or not check_password_hash(user["password_hash"], password):
            error = "Email or password is incorrect."
        else:
            start_session(user["id"])
            g.pop("user", None)
            track("logged_in")
            return redirect(safe_next(next_url))

    return render_template("login.html", email=email, error=error, next_url=next_url)


@app.route("/logout", methods=["POST"])
def logout():
    if current_user():
        track("logged_out")
    session.clear()
    return redirect(url_for("login"))


# ---- App routes ----------------------------------------------------------
@app.route("/")
@login_required
def index():
    track("page_viewed", {"page": "home"})
    demo = request.args.get("demo") == "1"   # ?demo=1 -> 1-min focus preset + short breaks
    presets = ([1] if demo else []) + PRESETS
    return render_template(
        "index.html", presets=presets, default=DEFAULT_PRESET,
        break_minutes=1 if demo else BREAK_MINUTES,
        long_break_minutes=2 if demo else LONG_BREAK_MINUTES,
        per_cycle=SESSIONS_PER_CYCLE, tracking=ph is not None,
    )


@app.route("/typography")
def typography():
    track("page_viewed", {"page": "typography"})   # saved only if signed in
    return render_template("typography.html", scale=TYPE_SCALE)


def clean_properties(raw):
    """Keep only small, flat, simple values from the browser (it is untrusted)."""
    if not isinstance(raw, dict):
        return {}
    out = {}
    for key, val in list(raw.items())[:10]:
        if isinstance(val, (bool, int, float)):
            out[str(key)[:40]] = val
        elif isinstance(val, str):
            out[str(key)[:40]] = val[:100]
    return out


@app.route("/track", methods=["POST"])
def track_event():
    if current_user() is None:
        return jsonify(ok=False, error="not signed in"), 401
    data = request.get_json(silent=True) or {}
    event = data.get("event")
    if event not in ALLOWED_EVENTS:
        return jsonify(ok=False, error="unknown event"), 400
    track(event, clean_properties(data.get("properties")))
    return jsonify(ok=True)


@app.route("/dashboard")
@login_required
def dashboard():
    user = current_user()
    db = get_db()
    rows = db.execute(
        "SELECT event, properties, created_at FROM usage_events "
        "WHERE user_id = ? ORDER BY id DESC", (user["id"],)
    ).fetchall()

    def props(row):
        try:
            return json.loads(row["properties"])
        except ValueError:
            return {}

    def mode_of(row):
        return props(row).get("mode", "focus")   # events saved before modes existed were focus

    # Focus numbers count focus sessions only; other modes are summarized separately
    started = [r for r in rows if r["event"] == "timer_started" and mode_of(r) == "focus"]
    completed = [r for r in rows if r["event"] == "timer_completed" and mode_of(r) == "focus"]
    focus_minutes = sum(int(props(r).get("duration", 0) or 0) for r in completed)
    kept_default = sum(1 for r in started if props(r).get("was_default"))
    logins = sum(1 for r in rows if r["event"] in ("logged_in", "signed_up"))
    mode_usage = {
        "breaks": sum(1 for r in rows if r["event"] == "break_completed"),
        "stopwatch": sum(1 for r in rows if r["event"] == "timer_started" and mode_of(r) == "stopwatch"),
        "custom": sum(1 for r in rows if r["event"] == "timer_started" and mode_of(r) == "custom"),
    }

    # Minutes focused per day, last 7 days (completed sessions only)
    today = datetime.now(timezone.utc).date()
    per_day = {}
    for r in completed:
        day = r["created_at"][:10]
        per_day[day] = per_day.get(day, 0) + int(props(r).get("duration", 0) or 0)
    week = []
    for i in range(6, -1, -1):
        d = today.fromordinal(today.toordinal() - i)
        week.append({"label": d.strftime("%a"), "minutes": per_day.get(d.isoformat(), 0)})

    stats = {
        "sessions_started": len(started),
        "sessions_completed": len(completed),
        "focus_minutes": focus_minutes,
        "completion_rate": round(100 * len(completed) / len(started)) if started else 0,
        "kept_default": kept_default,
        "logins": logins,
    }
    recent = [{"event": r["event"].replace("_", " "),
               "detail": ", ".join(f"{k}: {v}" for k, v in props(r).items()),
               "when": r["created_at"].replace("T", " ")[:16] + " UTC"}
              for r in rows[:15]]

    return render_template("dashboard.html", stats=stats, week=week, mode_usage=mode_usage,
                           max_minutes=max([d["minutes"] for d in week] + [1]),
                           recent=recent, member_since=user["created_at"][:10])


init_db()

if __name__ == "__main__":
    app.run(host="0.0.0.0", port=5001, debug=True)
