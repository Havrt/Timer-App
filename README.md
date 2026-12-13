# Tempo

A focus timer that helps college students study in timed sessions.
Main is the updated version of Tempo. 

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

## Features
- **Accounts:** sign up and log in. Passwords are hashed and stored in a local SQLite database.
- **Usage dashboard (`/dashboard`):** focus minutes, sessions started and completed, completion rate, breaks, a 7-day chart, and recent activity for the signed-in account.
- **Timer:** presets (5 / 15 / 25 / 50 min, 25 recommended), progress ring, and Focus, Break, Stopwatch and Custom modes, each with its own color.
- **Sessions:** a break is offered after each focus session, and every 4th session earns a long break. A chime plays when a session ends.
- **Type scale (`/typography`):** 12 / 14 / 16 / 20 / 28 / 36 px tokens used across the app.
- **Analytics:** timer events are saved to the account and sent to PostHog when a key is configured.

## Run Locally
Requires Python 3. These steps are for macOS / Linux.

```bash
git clone https://github.com/Havrt/Timer-App.git
cd Timer-App/Main
python3 -m venv venv
source venv/bin/activate          # Windows: venv\Scripts\activate
pip install -r requirements.txt
cp config.example.py config.py    # then add your PostHog key (optional)
python app.py
```

Open **http://127.0.0.1:5001** in your browser. You will land on the login page, so choose **Create an account** the first time.

- Add `?demo=1` to the URL (`http://127.0.0.1:5001/?demo=1`) for a 1-minute preset and short breaks during the live demo.
- Tracking to PostHog is optional. Without a key in `config.py`, the app still runs and the dashboard still works.
- `config.py` and `tempo.db` are gitignored. Do not commit them.
- To reset all accounts and usage, stop the server, delete `tempo.db`, and start it again.
- If port 5001 is in use, change `port=5001` at the bottom of `app.py`.

## Project Structure
```
README.md
Main/
  app.py              # Flask server, accounts, usage tracking, dashboard
  config.example.py   # template for config.py (gitignored)
  requirements.txt
  .gitignore
  templates/          # Jinja2 HTML: timer, login, signup, dashboard, typography
  static/             # style.css (type tokens) + timer.js
```
