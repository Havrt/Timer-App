# Tempo

A focus timer that helps college students study in timed sessions.

CSI 3210 – Fall 2026 · Oakland University

## Team
| Member | Role |
|---|---|
| Jake Spencer | UX Lead |
| Sydney Lum | Front-end Developer |
| Ken Yu | GitHub Manager |
| Mihir Patel | Back-end / Analytics |
| Jonathan Lopez | Researcher / QA |

## Tech Stack
Python · Flask · Jinja2 · HTML · CSS · JavaScript · SQLite (accounts + usage) · PostHog (Python SDK)

## Run Locally
```bash
git clone https://github.com/Havrt/Timer-App.git
cd Timer-App/app
pip install -r requirements.txt   # skip in the course container
cp config.example.py config.py   # then add your PostHog key
python app.py
```
Open http://127.0.0.1:5001 in your browser (http://127.0.0.1:5001 in the course Docker container).
Add `?demo=1` to the URL for a 1-minute preset during the live demo.

## Project Structure
```
app/
  app.py              # Flask server + PostHog
  config.example.py   # template for config.py (gitignored)
  templates/          # Jinja2 HTML (timer, login, signup, dashboard)
  tempo.db            # SQLite accounts + usage (created on first run, gitignored)
  static/             # CSS (type tokens) + timer.js
```

## Timer features
Focus presets (5/15/25/50 min), progress ring, Break / Stopwatch / Custom modes (each with its own color), break offer after each focus session, session dots with a long break every 4th session, a chime when a session ends, and a type-scale reference page at `/typography` (12 / 14 / 16 / 20 / 28 / 36 px tokens).

## Accounts
Sign up at `/signup`, log in at `/login`. Every timer action, page view and login is saved to the signed-in account and summarized at `/dashboard`.
