// Tempo timer: modes, progress ring, breaks, stopwatch, custom timer.
// Events are sent to Flask /track, which saves them to the signed-in account.

const TEMPO_DEFAULT = window.TEMPO.defaultPreset;
const SHORT_BREAK   = window.TEMPO.shortBreak;
const LONG_BREAK    = window.TEMPO.longBreak;
const PER_CYCLE     = window.TEMPO.perCycle;
const MAX_CUSTOM    = 599 * 60 + 59;

const $ = id => document.getElementById(id);
const display = $("display"), statusEl = $("status"), ringWrap = $("ring-wrap");
const ring = $("ring"), ringLabel = $("ring-label");
const startBtn = $("start"), pauseBtn = $("pause"), resetBtn = $("reset"), lapBtn = $("lap");
const modeSelect = $("mode-select"), presetsEl = $("presets"), modeNote = $("mode-note");
const customEl = $("custom"), customMin = $("custom-min"), customSec = $("custom-sec");
const quickBtns = document.querySelectorAll(".quick button");
const breakOffer = $("break-offer"), takeBreak = $("take-break"), skipBreak = $("skip-break");
const sessionBox = $("session-box"), dotsEl = $("dots"), sessionsText = $("sessions-text");
const lapsEl = $("laps");
const presetBtns = document.querySelectorAll(".preset");

const MODE_NAMES = { focus: "Focus", break: "Break", stopwatch: "Stopwatch", custom: "Custom" };
const READY_MSG = {
  focus: "Ready to focus",
  break: "Ready for a break",
  stopwatch: "Press Start to count up",
  custom: "Set your time, then press Start",
};

let mode = "focus";                 // focus | break | stopwatch | custom
let durationMin = TEMPO_DEFAULT;    // selected focus preset
let breakMin = SHORT_BREAK;         // length of the next break
let customSeconds = loadCustom();   // custom timer length
let secondsLeft = durationMin * 60; // countdown modes
let elapsed = 0;                    // stopwatch
let laps = [];
let intervalId = null;
let usedDefault = true;
let started = false;                // has the current countdown begun?

const isCountdown = () => mode !== "stopwatch";

function totalSeconds() {
  if (mode === "break") return breakMin * 60;
  if (mode === "custom") return customSeconds;
  if (mode === "stopwatch") return 60;
  return durationMin * 60;
}

// ---- Analytics ----------------------------------------------------------
function track(event, properties = {}) {
  fetch("/track", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ event, properties: { mode, ...properties } }),
  }).catch(() => {});
}

// ---- Storage (per browser; safe if blocked) -----------------------------
function loadJSON(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch (e) { return fallback; }
}
function saveJSON(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) {}
}
function loadCustom() {
  const v = Number(loadJSON("tempo_custom", 600));
  return Number.isFinite(v) && v > 0 ? Math.min(v, MAX_CUSTOM) : 600;
}

// ---- Display ------------------------------------------------------------
const pad = n => String(n).padStart(2, "0");
function fmt(sec) {
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

const RING_C = 2 * Math.PI * 54;
ring.style.strokeDasharray = RING_C;

function render() {
  const shown = isCountdown() ? secondsLeft : elapsed;
  const text = fmt(shown);
  display.textContent = text;
  display.classList.toggle("long", text.length > 5);

  // Countdown: ring drains. Stopwatch: ring fills once per minute.
  let frac;
  if (isCountdown()) {
    const total = totalSeconds();
    frac = total > 0 ? Math.max(0, secondsLeft / total) : 0;
  } else {
    frac = (elapsed % 60) / 60;
  }
  // Skip the animation when the stopwatch ring wraps back to empty
  ring.classList.toggle("no-anim", !isCountdown() && elapsed % 60 === 0);
  ring.style.strokeDashoffset = RING_C * (1 - frac);

  document.title = intervalId ? `${text} – ${MODE_NAMES[mode]}` : "Tempo – Focus Timer";
}

// ---- Session dots (focus sessions, saved per day) -----------------------
const today = () => new Date().toDateString();
function loadSessions() {
  const d = loadJSON("tempo_sessions", {});
  return d && d.date === today() ? d.count : 0;
}
let sessionsToday = loadSessions();

function renderDots(pop = false) {
  const inCycle = sessionsToday === 0 ? 0 : ((sessionsToday - 1) % PER_CYCLE) + 1;
  dotsEl.innerHTML = "";
  for (let i = 0; i < PER_CYCLE; i++) {
    const dot = document.createElement("span");
    dot.className = "dot" + (i < inCycle ? " filled" : "");
    if (pop && i === inCycle - 1) {
      dot.classList.add("pop");
      setTimeout(() => dot.classList.remove("pop"), 350);
    }
    dotsEl.appendChild(dot);
  }
  sessionsText.textContent = sessionsToday === 0
    ? `Long break after ${PER_CYCLE} sessions`
    : `${sessionsToday} session${sessionsToday === 1 ? "" : "s"} today`;
}

// ---- Chime --------------------------------------------------------------
function chime() {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    [660, 880, 990].forEach((freq, i) => {
      const t = ctx.currentTime + i * 0.18;
      const osc = ctx.createOscillator(), gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(0.2, t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.45);
      osc.connect(gain).connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.5);
    });
  } catch (e) {}
}

// ---- Laps ---------------------------------------------------------------
function renderLaps() {
  lapsEl.hidden = mode !== "stopwatch" || laps.length === 0;
  lapsEl.innerHTML = "";
  laps.slice().reverse().forEach((t, i) => {
    const n = laps.length - i;
    const prev = n > 1 ? laps[n - 2] : 0;
    const li = document.createElement("li");
    li.innerHTML = `<span class="lap-name">Lap ${n}</span>` +
                   `<span class="lap-split">+${fmt(t - prev)}</span>` +
                   `<span class="lap-time">${fmt(t)}</span>`;
    lapsEl.appendChild(li);
  });
}

// ---- State helpers ------------------------------------------------------
function setRunning(running) {
  startBtn.disabled = running;
  pauseBtn.disabled = !running;
  resetBtn.disabled = false;
  lapBtn.disabled = !running;
  modeSelect.disabled = running;
  presetBtns.forEach(b => (b.disabled = running));
  customMin.disabled = customSec.disabled = running;
  quickBtns.forEach(b => (b.disabled = running));
  ringWrap.classList.toggle("running", running);
}

function stopInterval() { clearInterval(intervalId); intervalId = null; }

function startInterval() {
  intervalId = setInterval(tick, 1000);
  started = true;
  setRunning(true);
}

function setMode(newMode) {
  mode = newMode;
  started = false;
  elapsed = 0;
  laps = [];
  modeSelect.value = mode;
  ["break", "stopwatch", "custom"].forEach(m =>
    document.body.classList.toggle(`mode-${m}`, mode === m));

  presetsEl.hidden = mode !== "focus";
  customEl.hidden = mode !== "custom";
  sessionBox.hidden = mode === "stopwatch" || mode === "custom";
  lapBtn.hidden = mode !== "stopwatch";

  const longBreak = mode === "break" && breakMin === LONG_BREAK;
  modeNote.hidden = !(mode === "break" || mode === "stopwatch");
  modeNote.textContent = mode === "break"
    ? `${breakMin}-minute ${longBreak ? "long " : ""}break`
    : "Counts up from zero — use Lap to mark splits";

  ringLabel.textContent = longBreak ? "Long break" : MODE_NAMES[mode];
  resetBtn.textContent = mode === "break" ? "End break" : "Reset";

  secondsLeft = totalSeconds();
  ringWrap.classList.remove("done");
  renderLaps();
  render();
}

function showBreakOffer(show) {
  breakOffer.hidden = !show;
  startBtn.hidden = show;
  takeBreak.textContent = `Take a ${breakMin}-min ${breakMin === LONG_BREAK ? "long " : ""}break`;
}

function resetIdle(message, label = "Start") {
  stopInterval();
  setRunning(false);
  resetBtn.disabled = true;
  startBtn.textContent = label;
  statusEl.textContent = message;
}

function enterBreak() {
  showBreakOffer(false);
  setMode("break");
  statusEl.textContent = "Relax — stretch, hydrate, look away from the screen.";
  startInterval();
  track("break_started", { duration: breakMin, long: breakMin === LONG_BREAK });
}

function exitBreak(message) {
  stopInterval();
  breakMin = SHORT_BREAK;
  setMode("focus");
  resetIdle(message);
}

// ---- Custom time --------------------------------------------------------
function syncCustomInputs() {
  customMin.value = Math.floor(customSeconds / 60);
  customSec.value = customSeconds % 60;
}

function setCustomSeconds(sec, trackIt = true) {
  customSeconds = Math.max(0, Math.min(MAX_CUSTOM, Math.round(sec) || 0));
  syncCustomInputs();
  if (customSeconds > 0) saveJSON("tempo_custom", customSeconds);
  secondsLeft = customSeconds;
  started = false;
  ringWrap.classList.remove("done");
  resetIdle(customSeconds > 0 ? `Custom timer set to ${fmt(customSeconds)}` : READY_MSG.custom);
  render();
  if (trackIt && customSeconds > 0) track("custom_time_set", { seconds: customSeconds });
}

function readCustomInputs() {
  const m = Math.max(0, Math.min(599, parseInt(customMin.value, 10) || 0));
  const s = Math.max(0, Math.min(59, parseInt(customSec.value, 10) || 0));
  setCustomSeconds(m * 60 + s);
}

customMin.addEventListener("change", readCustomInputs);
customSec.addEventListener("change", readCustomInputs);
[customMin, customSec].forEach(inp =>
  inp.addEventListener("keydown", e => { if (e.key === "Enter") { readCustomInputs(); inp.blur(); } }));

quickBtns.forEach(btn => btn.addEventListener("click", () => {
  const add = Number(btn.dataset.add);
  setCustomSeconds(add === 0 ? 0 : customSeconds + add);
}));

// ---- Timer --------------------------------------------------------------
function tick() {
  if (mode === "stopwatch") {
    elapsed++;
    render();
    return;
  }

  secondsLeft--;
  render();
  if (secondsLeft > 0) return;

  stopInterval();
  started = false;
  chime();

  if (mode === "focus") {
    sessionsToday++;
    saveJSON("tempo_sessions", { date: today(), count: sessionsToday });
    renderDots(true);
    const cycleDone = sessionsToday % PER_CYCLE === 0;
    breakMin = cycleDone ? LONG_BREAK : SHORT_BREAK;
    setRunning(false);
    resetBtn.disabled = true;
    ringWrap.classList.add("done");
    statusEl.textContent = cycleDone
      ? `${PER_CYCLE} sessions done — you earned a long break!`
      : "Session complete — nice work!";
    track("timer_completed", { duration: durationMin, sessions_today: sessionsToday });
    secondsLeft = totalSeconds();
    showBreakOffer(true);
  } else if (mode === "break") {
    track("break_completed", { duration: breakMin });
    exitBreak("Break's over — ready for another session?");
  } else {
    // custom
    track("timer_completed", { seconds: customSeconds });
    setRunning(false);
    resetBtn.disabled = true;
    ringWrap.classList.add("done");
    startBtn.textContent = "Start again";
    statusEl.textContent = "Time's up!";
    secondsLeft = customSeconds;
  }
}

// ---- Events -------------------------------------------------------------
modeSelect.addEventListener("change", () => {
  const newMode = modeSelect.value;
  showBreakOffer(false);
  setMode(newMode);
  resetIdle(READY_MSG[newMode]);
  track("mode_switched", { to: newMode });
});

presetBtns.forEach(btn => {
  btn.addEventListener("click", () => {
    presetBtns.forEach(b => b.classList.remove("active"));
    btn.classList.add("active");
    durationMin = Number(btn.dataset.minutes);
    usedDefault = durationMin === TEMPO_DEFAULT;
    secondsLeft = totalSeconds();
    started = false;
    ringWrap.classList.remove("done");
    showBreakOffer(false);
    resetIdle(READY_MSG.focus);
    render();
    track("preset_selected", { duration: durationMin });
  });
});

startBtn.addEventListener("click", () => {
  if (mode === "custom" && customSeconds <= 0) {
    statusEl.textContent = "Set a time above first";
    customMin.focus();
    return;
  }
  const resuming = started;
  ringWrap.classList.remove("done");
  startInterval();

  const runningMsg = {
    focus: "Focusing…",
    break: "Relax — stretch, hydrate, look away from the screen.",
    stopwatch: "Stopwatch running…",
    custom: "Timer running…",
  };
  statusEl.textContent = runningMsg[mode];

  if (resuming) {
    track("timer_resumed", { seconds: isCountdown() ? secondsLeft : elapsed });
  } else if (mode === "break") {
    track("break_started", { duration: breakMin, long: breakMin === LONG_BREAK });
  } else if (mode === "custom") {
    track("timer_started", { seconds: customSeconds });
  } else if (mode === "stopwatch") {
    track("timer_started", {});
  } else {
    track("timer_started", { duration: durationMin, was_default: usedDefault });
  }
});

pauseBtn.addEventListener("click", () => {
  stopInterval();
  setRunning(false);
  startBtn.textContent = "Resume";
  statusEl.textContent = mode === "break" ? "Break paused" : "Paused";
  track("timer_paused", { seconds: isCountdown() ? secondsLeft : elapsed });
});

lapBtn.addEventListener("click", () => {
  laps.push(elapsed);
  renderLaps();
  track("lap_recorded", { lap: laps.length, elapsed });
});

resetBtn.addEventListener("click", () => {
  if (mode === "break") {
    track("break_ended_early", { seconds: secondsLeft });
    exitBreak("Break ended — ready to focus");
    return;
  }
  track("timer_reset", { seconds: isCountdown() ? secondsLeft : elapsed });
  secondsLeft = totalSeconds();
  elapsed = 0;
  laps = [];
  started = false;
  ringWrap.classList.remove("done");
  renderLaps();
  resetIdle(READY_MSG[mode]);
  render();
});

takeBreak.addEventListener("click", enterBreak);

skipBreak.addEventListener("click", () => {
  showBreakOffer(false);
  breakMin = SHORT_BREAK;
  startBtn.textContent = "Start again";
  statusEl.textContent = "Break skipped — ready when you are";
  track("break_skipped", {});
});

// ---- Init ---------------------------------------------------------------
syncCustomInputs();
renderDots();
setMode("focus");
statusEl.textContent = READY_MSG.focus;
