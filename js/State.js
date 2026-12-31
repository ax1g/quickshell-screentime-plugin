// Pure state machine: explicit inputs, fresh outputs, no side effects.
// Service.qml owns timers, disk and processes; this owns transitions.

// Model is imported by QML's import mechanism (global scope). For Node.js
// testing, require it explicitly. The guard avoids shadowing the QML global.
var Model =
  typeof module !== "undefined" && module && module.exports
    ? require("./Model.js")
    : typeof Model !== "undefined"
      ? Model
      : null

function modelFor(state) {
  return state && state.stateModel ? state.stateModel : Model
}

function isSuspendGap(now, lastTick, suspendGapMs) {
  return lastTick > 0 && now - lastTick > suspendGapMs
}

function accumulateBucket(today, app, dur) {
  // NaN <= 0 is false, so a plain dur <= 0 check lets NaN through and
  // poisons the day total. Only a positive finite duration accrues.
  // Recorded spans ride along untouched; appends happen at the credit
  // sites below, never here. The ride-along normalizes through the
  // model so a foreign adapter list can never survive in memory.
  if (!app || !isFinite(dur) || dur <= 0) return today
  var apps = Object.assign({}, today.apps)
  apps[app] = (apps[app] || 0) + dur
  var out = { total: today.total + dur, apps: apps }
  if (
    today &&
    today.spans !== undefined &&
    Model &&
    typeof Model.asSpanArray === "function"
  ) {
    var carried = Model.asSpanArray(today.spans)
    if (carried.length > 0) out.spans = carried
  } else if (today && Array.isArray(today.spans)) {
    out.spans = today.spans
  }
  return out
}

// Unmirrored delta of live day over history mirror, floored at zero.
function dayMinus(full, base) {
  var f = full && typeof full === "object" ? full : { total: 0, apps: {} }
  var b = base && typeof base === "object" ? base : { total: 0, apps: {} }
  var fa = f.apps && typeof f.apps === "object" ? f.apps : {}
  var ba = b.apps && typeof b.apps === "object" ? b.apps : {}
  var apps = {}
  var total = 0
  for (var app in fa) {
    if (!Object.prototype.hasOwnProperty.call(fa, app)) continue
    var rest = (Number(fa[app]) || 0) - (Number(ba[app]) || 0)
    if (rest > 0) {
      apps[app] = rest
      total += rest
    }
  }
  return { total: total, apps: apps }
}

// Local midnight starting the day after ms (date arithmetic, so DST
// days land on the true wall-clock boundary).
function nextMidnightMs(ms) {
  var d = new Date(ms)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime()
}

// Split [activeStart, now) across calendar days: { days, todayDur,
// resumeAt }. Every touched history day gets a fresh object carrying its
// credited span; the caller owns today/todayDur and the reopened bucket
// at resumeAt. A multi-day suspend lands day by day instead of piling
// onto the start day.
function splitAcrossDays(
  state,
  model,
  app,
  activeStart,
  now,
  todayKey,
  spanApp,
) {
  var d = Object.assign({}, state.days)
  var cursor = activeStart
  var guard = 0
  while (guard < 370 && model.dayKey(new Date(cursor)) !== todayKey) {
    var chunk = Math.max(0, Math.min(now, nextMidnightMs(cursor)) - cursor)
    if (chunk <= 0) break
    var key = model.dayKey(new Date(cursor))
    d[key] = model.appendSpan(
      accumulateBucket(d[key] || model.newDay(), app, chunk),
      spanApp || app,
      cursor,
      cursor + chunk,
      app,
    )
    cursor += chunk
    guard++
  }
  return { days: d, todayDur: Math.max(0, now - cursor), resumeAt: cursor }
}

// Close the open bucket onto its start day; suspend gaps drop it.
function closeActiveBucket(
  state,
  activeApp,
  activeStart,
  now,
  todayKey,
  suspendGapMs,
  lastTick,
  spanApp,
) {
  if (!activeApp || !activeStart) return state
  if (isSuspendGap(now, lastTick, suspendGapMs)) {
    return {
      today: state.today,
      days: state.days,
      todayKey: state.todayKey,
      activeApp: "",
      activeStart: 0,
      lastTick: now,
    }
  }
  // Backward clock jump: the start lies in the future, so no duration
  // can be trusted. Drop the bucket and re-anchor the baseline instead
  // of billing nothing until the wall clock catches up.
  if (now < activeStart) {
    return {
      today: state.today,
      days: state.days,
      todayKey: state.todayKey,
      activeApp: "",
      activeStart: 0,
      lastTick: now,
    }
  }
  var dur = Math.max(0, now - activeStart)
  if (dur <= 0) return state

  var model = modelFor(state)
  var recordedApp = spanApp || activeApp
  var startDay = model.dayKey(new Date(activeStart))
  if (startDay === todayKey) {
    return {
      today: model.appendSpan(
        accumulateBucket(state.today, activeApp, dur),
        recordedApp,
        activeStart,
        now,
        activeApp,
      ),
      days: state.days,
      todayKey: state.todayKey,
      activeApp: "",
      activeStart: 0,
      lastTick: state.lastTick,
    }
  }
  // Bucket spans midnights: credit each calendar day its own share.
  var split = splitAcrossDays(
    state,
    model,
    activeApp,
    activeStart,
    now,
    todayKey,
    recordedApp,
  )
  return {
    today:
      split.todayDur > 0
        ? model.appendSpan(
            accumulateBucket(state.today, activeApp, split.todayDur),
            recordedApp,
            split.resumeAt,
            now,
            activeApp,
          )
        : state.today,
    days: split.days,
    todayKey: state.todayKey,
    activeApp: "",
    activeStart: 0,
    lastTick: state.lastTick,
  }
}

// Fold in-flight time in but keep the bucket open.
function commitElapsed(
  state,
  activeApp,
  activeStart,
  now,
  todayKey,
  suspendGapMs,
  lastTick,
  spanApp,
) {
  if (!activeApp || !activeStart) return state
  if (isSuspendGap(now, lastTick, suspendGapMs)) {
    return {
      today: state.today,
      days: state.days,
      todayKey: state.todayKey,
      activeApp: activeApp,
      activeStart: now,
      lastTick: state.lastTick,
    }
  }
  // Backward clock jump: re-anchor the open bucket instead of stalling
  // it at zero until the wall clock catches up.
  if (now < activeStart) {
    return {
      today: state.today,
      days: state.days,
      todayKey: state.todayKey,
      activeApp: activeApp,
      activeStart: now,
      lastTick: now,
    }
  }
  var dur = Math.max(0, now - activeStart)
  if (dur <= 0) return state

  var model = modelFor(state)
  var recordedApp = spanApp || activeApp
  var startDay = model.dayKey(new Date(activeStart))
  if (startDay === todayKey) {
    // Entire bucket belongs to today — simple case.
    var newToday = model.appendSpan(
      accumulateBucket(state.today, activeApp, dur),
      recordedApp,
      activeStart,
      now,
      activeApp,
    )
    return {
      today: newToday,
      days: state.days,
      todayKey: state.todayKey,
      activeApp: activeApp,
      activeStart: now,
      lastTick: state.lastTick,
    }
  }
  // Midnight split: history days take their shares, today's share stays
  // in flight with the bucket reopened at its start.
  var split = splitAcrossDays(
    state,
    model,
    activeApp,
    activeStart,
    now,
    todayKey,
    recordedApp,
  )
  return {
    today: state.today,
    days: split.days,
    todayKey: state.todayKey,
    activeApp: activeApp,
    activeStart: split.resumeAt,
    lastTick: state.lastTick,
  }
}

// Copy recorded spans onto a rebuilt day object, keeping the key absent
// when there is nothing to carry. Spans always land as fresh engine
// arrays: adapter sequences would fail every downstream Array gate.
function carrySpans(out, src) {
  if (!src || src.spans === undefined) return out
  if (!Model || typeof Model.asSpanArray !== "function") return out
  var raw = Model.asSpanArray(src.spans)
  var valid = []
  for (var i = 0; i < raw.length; i++) {
    if (typeof Model.isSpan === "function" && !Model.isSpan(raw[i])) continue
    var carried = {
      app: String(raw[i].app),
      start: Number(raw[i].start),
      end: Number(raw[i].end),
    }
    if (typeof raw[i].src === "string" && raw[i].src) carried.src = raw[i].src
    valid.push(carried)
  }
  if (valid.length > 0) out.spans = valid
  return out
}

// Carry the live bucket into a new calendar day; null when unneeded.
// advanceRollover passes `model`: the object it rolls over comes from
// closeActiveBucket and has no stateModel, and in QML Model is null.
function rolloverIfNeeded(state, newKey, model) {
  if (newKey === state.todayKey) return null
  model = model || modelFor(state)
  var prev = state.days[newKey]
  var newToday =
    prev && typeof prev === "object"
      ? carrySpans(
          {
            total: prev.total || 0,
            apps: Object.assign({}, prev.apps || {}),
          },
          prev,
        )
      : model.newDay()
  return {
    todayKey: newKey,
    today: newToday,
    activeApp: state.activeApp,
    activeStart: 0,
  }
}

// Midnight in one transition (close+carry+reopen); null when unneeded.
// A backward day jump (clock stepped back) carries nothing: the live
// bucket drops and the day stays put instead of billing evening time
// onto yesterday morning.
function advanceRollover(state, now, newKey, suspendGapMs, lastTick, spanApp) {
  if (newKey === state.todayKey) return null
  if (newKey < state.todayKey) {
    return {
      today: state.today,
      days: state.days,
      todayKey: state.todayKey,
      activeApp: "",
      activeStart: 0,
      lastTick: now,
    }
  }
  var app = state.activeApp
  var model = modelFor(state)
  // Close against the NEW day so the split attributes each portion exactly.
  var closed = closeActiveBucket(
    state,
    state.activeApp,
    state.activeStart,
    now,
    newKey,
    suspendGapMs,
    lastTick,
    spanApp,
  )
  var patch = rolloverIfNeeded(closed, newKey, modelFor(state))
  patch.activeApp = app
  patch.activeSpanApp = spanApp || app
  patch.activeStart = app ? now : 0
  // Carry the split-off yesterday portion along or lose it.
  var d = Object.assign({}, closed.days)
  // Flush unmirrored data first, computed pre-growth to avoid double count.
  var delta = dayMinus(
    state.today,
    state.days ? state.days[state.todayKey] : null,
  )
  if (delta.total > 0) {
    var old =
      d[state.todayKey] && typeof d[state.todayKey] === "object"
        ? d[state.todayKey]
        : { total: 0, apps: {} }
    var apps = Object.assign({}, old.apps)
    var total = old.total || 0
    for (var dk in delta.apps) {
      if (!Object.prototype.hasOwnProperty.call(delta.apps, dk)) continue
      apps[dk] = (apps[dk] || 0) + delta.apps[dk]
      total += delta.apps[dk]
    }
    // The flushed totals bring their spans via interval union, not
    // positional slicing: write-time tail coalescing shifts indices
    // without changing length, so "everything past the mirror's span
    // count" strands post-save session growth span-less while its
    // totals flush. Merging by interval is idempotent, so a repeated
    // flush can never double-count. Sorted so the cap below keeps the
    // newest spans.
    var united = model.mergeSpans(
      old.spans,
      state.today ? state.today.spans : [],
    )
    var cap = model.MAX_DAY_SPANS || 3000
    var mergedDay = { total: total, apps: apps }
    if (united.length > 0)
      mergedDay.spans = united.length > cap ? united.slice(-cap) : united
    d[state.todayKey] = mergedDay
  }
  patch.days = d
  // Fold post-midnight growth into the carried day with its span: the
  // credited chunk is exactly [now - grown, now).
  var grown =
    (closed.today ? closed.today.total : 0) -
    (state.today ? state.today.total : 0)
  if (grown > 0 && app)
    patch.today = model.appendSpan(
      accumulateBucket(patch.today, app, grown),
      spanApp || app,
      now - grown,
      now,
      app,
    )
  // closeActiveBucket decides lastTick (wake time on a gap, untouched
  // otherwise); the rollover carry must not lose that decision.
  if (closed.lastTick !== undefined) patch.lastTick = closed.lastTick
  return patch
}

// Apply a terminal resolve; null when stale or unchanged.
function applyResolvedApp(
  state,
  name,
  resolveForApp,
  todayKey,
  suspendGapMs,
  lastTick,
) {
  if (!state.resolveInFlight) return null
  // Same-terminal switches keep rawApp; only the generation token proves freshness.
  if (state.resolveSpawnGen !== state.resolveGeneration) return null
  if (state.rawApp !== resolveForApp) return null
  if (!name) name = state.rawApp
  var model = modelFor(state)
  // User aliases ride along on the service state; older injected models
  // in tests only know canonicalApp, so fall back to it there.
  name =
    model && typeof model.resolveAppName === "function"
      ? model.resolveAppName(name, state.appAliases)
      : model.canonicalApp(name)
  if (name === state.activeApp) return null
  var now = Date.now()
  var closed = closeActiveBucket(
    state,
    state.activeApp,
    state.activeStart,
    now,
    todayKey,
    suspendGapMs,
    lastTick,
  )
  return {
    resolveInFlight: false,
    activeApp: name,
    activeSpanApp: name,
    activeStart: name ? now : 0,
    today: closed.today,
    days: closed.days,
    lastTick: closed.lastTick,
  }
}

if (typeof module !== "undefined" && module && module.exports) {
  module.exports = {
    isSuspendGap: isSuspendGap,
    accumulateBucket: accumulateBucket,
    dayMinus: dayMinus,
    closeActiveBucket: closeActiveBucket,
    commitElapsed: commitElapsed,
    rolloverIfNeeded: rolloverIfNeeded,
    advanceRollover: advanceRollover,
    applyResolvedApp: applyResolvedApp,
  }
}
