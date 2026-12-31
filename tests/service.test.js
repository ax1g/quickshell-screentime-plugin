"use strict"

const { test } = require("node:test")
const assert = require("node:assert/strict")
const fs = require("node:fs")
const path = require("node:path")

const service = fs.readFileSync(
  path.join(__dirname, "..", "qml", "Service.qml"),
  "utf8",
)

test("service tracks lock and screensaver state", () => {
  assert.match(service, /property bool sessionLocked: false/)
  assert.match(service, /property bool screensaverActive: false/)
  assert.match(service, /serviceFor\("omarchy\.lock"\)/)
  assert.match(service, /serviceFor\("omarchy\.idle"\)/)
  assert.match(service, /function setSessionLocked\(locked\)/)
  assert.match(service, /function setScreensaverActive\(active\)/)
})

test("lock and screensaver transitions close and persist the active bucket", () => {
  assert.match(
    service,
    /function setSessionLocked[\s\S]*?State\.closeActiveBucket\([\s\S]*?root\.persist\(\)/,
  )
  assert.match(
    service,
    /function setScreensaverActive[\s\S]*?State\.closeActiveBucket\([\s\S]*?root\.persist\(\)/,
  )
})

test("screen-time debugging is opt-in", () => {
  assert.match(service, /property bool debugLogging: false/)
  assert.match(service, /if \(root\.debugLogging\)\s+console\.warn/)
})

test("pause keeps buckets closed against reopen paths", () => {
  // Focus events and reconcile ticks during lock must not reopen a bucket.
  assert.match(
    service,
    /function switchActive[\s\S]*?root\.sessionLocked \|\| root\.screensaverActive[\s\S]*?root\.activeApp = ""[\s\S]*?root\.activeStart = 0/,
  )
  // A resolver landing during the pause must not reopen a bucket either.
  assert.match(
    service,
    /function applyResolvedApp[\s\S]*?root\.sessionLocked \|\| root\.screensaverActive[\s\S]*?root\.resolveForApp = ""/,
  )
  // Locking kills any in-flight resolve.
  assert.match(service, /if \(locked\) \{[\s\S]*?root\.resolveForApp = ""/)
})

test("falls back to a persistent lock watcher when services are unavailable", () => {
  // Scoped plugin shells may never resolve the lock/idle services; the
  // plugin must say so once and watch instead of accruing through locks.
  assert.match(service, /property bool serviceLookupWarned: false/)
  assert.match(service, /id: sessionStateWatcher/)
  assert.match(service, /omarchy-shell lock isLocked/)
  // Exits when its parent shell dies, so restarts don't accumulate watchers.
  assert.match(service, /kill -0 \$ppid 2>\/dev\/null \|\| exit 0/)
  // Single persistent watcher (change-only output), not a respawning poll.
  assert.match(service, /SplitParser/)
  assert.match(
    service,
    /setSessionLocked\(String\(line\)\.trim\(\) === "true"\)/,
  )
  // Watcher is supervised while the lock service is unreachable, and
  // stopped the moment the event-driven path becomes available.
  assert.match(service, /id: watcherSupervisorTimer/)
  assert.match(service, /running: root\.ready && !root\.lockService/)
  assert.match(
    service,
    /if \(root\.lockService\) \{\s*\n\s*root\.setSessionLocked[\s\S]*?sessionStateWatcher\.running = false/,
  )
  // The screensaver fallback is an in-process scan, no spawning.
  assert.match(service, /id: screensaverScanTimer/)
  assert.match(service, /running: root\.ready && !root\.idleService/)
  assert.match(service, /function screensaverWindowVisible/)
  // The watcher feeds the same pause state machine; no bucket handling in
  // the watcher process block.
  const watcher = service.match(
    /Process \{\s*\n\s*id: sessionStateWatcher[\s\S]*?\n    \}/,
  )
  assert(watcher, "sessionStateWatcher block exists")
  assert(!watcher[0].includes("closeActiveBucket"))
})

test("resume after pause is deferred and re-validated", () => {
  // Unlock/screensaver-dismissal schedules a resume instead of reopening
  // immediately, so a stale reading from a ~10s state source cannot
  // briefly reopen a bucket.
  assert.match(service, /function scheduleResume/)
  assert.match(service, /function cancelResume/)
  assert.match(
    service,
    /function applyResume[\s\S]*?if \(root\.sessionLocked \|\| root\.screensaverActive\) \{[\s\S]*?return/,
  )
  assert.match(service, /root\.scheduleResume\(\)/)
  // Locking or starting the screensaver cancels any pending resume.
  const lockStart = service.match(/if \(locked\) \{[\s\S]*?\n    \}/)
  assert(lockStart && lockStart[0].includes("root.cancelResume()"))
  const ssStart = service.match(/if \(active\) \{[\s\S]*?\n    \}/)
  assert(ssStart && ssStart[0].includes("root.cancelResume()"))
})

test("warns once instead of failing silently when services never appear", () => {
  assert.match(service, /services unavailable after 10s/)
})

test("tracking prefs filter ignored apps and rename via aliases", () => {
  assert.match(service, /function setTrackingPrefs\(ignored, aliases\)/)
  assert.match(service, /Model\.parseIgnoredApps\(ignored\)/)
  assert.match(service, /Model\.parseAppAliases\(aliases\)/)
  assert.match(service, /Model\.isIgnoredApp\(appId, root\.ignoredApps\)/)
  assert.match(service, /root\.trackingKeyFor\(app\)/)
})

test("resetAll wipes days, months and archive, then persists", () => {
  assert.match(service, /function resetAll\(\)/)
  const reset = service.match(/function resetAll\(\) \{[\s\S]*?\n    \}/)
  assert(reset, "resetAll block exists")
  assert(reset[0].includes("root.today = Model.newDay()"))
  assert(reset[0].includes("root.days = {}"))
  assert(reset[0].includes("root.months = {}"))
  assert(reset[0].includes("root.years = {}"))
  assert(reset[0].includes("historyAdapter.months = {}"))
  assert(reset[0].includes("historyAdapter.years = {}"))
  assert(reset[0].includes("root.persist()"))
  assert(reset[0].includes("root.activeStart = now"))
})

test("changed aliases refold today and rename the live bucket", () => {
  assert.match(service, /function refoldToday\(aliases\)/)
  const refold = service.match(
    /function refoldToday\(aliases\) \{[\s\S]*?\n    \}/,
  )
  assert(refold, "refoldToday block exists")
  assert(refold[0].includes("root.commitElapsed(now)"))
  assert(refold[0].includes("Model.refoldDay(root.today, map)"))
  assert(refold[0].includes("Model.resolveAppName(previous, map)"))
  assert(refold[0].includes("root.persist()"))
  // setTrackingPrefs refolds only when the alias map actually changed.
  assert.match(
    service,
    /Model\.serializeAliases\(nextAliases\) !== Model\.serializeAliases\(root\.appAliases\)/,
  )
})

test("debounced saves cannot starve under focus flapping", () => {
  const schedule = service.match(/function scheduleSave\(\) \{[\s\S]*?\n    \}/)
  assert(schedule, "scheduleSave block exists")
  assert(schedule[0].includes("if (!saveTimer.running)"))
  assert(!schedule[0].includes("saveTimer.restart()"))
})

test("pre-ready focus opens no bucket and load failure re-keys today", () => {
  const sw = service.match(/function switchActive\(\) \{[\s\S]*?\n    \}/)
  assert(sw, "switchActive block exists")
  assert(sw[0].includes("if (!root.ready)"))
  const failed = service.match(
    /function onHistoryLoadFailed\(\) \{[\s\S]*?\n    \}/,
  )
  assert(failed, "onHistoryLoadFailed block exists")
  assert(failed[0].includes("root.todayKey = Model.dayKey(new Date())"))
})

test("ignoring the focused app evicts its live bucket", () => {
  const prefs = service.match(
    /function setTrackingPrefs\(ignored, aliases\) \{[\s\S]*?\n    \}/,
  )
  assert(prefs, "setTrackingPrefs block exists")
  assert(
    prefs[0].includes("Model.isIgnoredApp(root.activeApp, root.ignoredApps)"),
  )
  assert(prefs[0].includes("State.closeActiveBucket"))
  assert(prefs[0].includes('root.activeApp = ""'))
})

test("corrupt history is set aside without depending on python", () => {
  const backup = service.match(/id: backupProc[\s\S]*?\n    \}/)
  assert(backup, "backupProc block exists")
  assert(backup[0].includes("[[ -s "))
  assert(backup[0].includes(".corrupt-$(date +%s)"))
  assert(!backup[0].includes("|| exit 0"), "no early exit without python")
})

test("recorded spans carry from disk into the live day", () => {
  // The load handler normalizes through sanitize (adapter sequences
  // fail Array.isArray, so a slice gate would drop them) and leaves
  // span-less days without the key.
  assert.match(service, /Model\.sanitizeSpans\(prev\.spans\)/)
  assert.match(service, /carried\.spans && carried\.spans\.length > 0/)
  assert.match(service, /live\.spans = carried\.spans/)
})

test("browser totals keep site labels for daily timeline spans", () => {
  // The title binding (not toplevel changes) drives tab switches.
  assert.match(
    service,
    /readonly property string activeTitle: ToplevelManager\.activeToplevel/,
  )
  assert.match(service, /onActiveTitleChanged: root\.refreshSite\(\)/)
  // The main app bucket is the resolved browser, while the span preserves
  // its site key when a browser title resolves.
  assert.match(service, /function browserSiteKey\(appId, title\)/)
  assert.match(service, /Model\.siteKey\(Model\.siteForTitle\(title\)\)/)
  assert.match(service, /function trackingKeyFor\(appId\)/)
  assert.match(service, /function spanKeyFor\(appId, title\)/)
  assert.match(
    service,
    /root\.browserSiteKey\(appId, title\) \|\| root\.trackingKeyFor\(appId\)/,
  )
  assert.match(service, /property string activeSpanApp: ""/)
  assert.match(service, /root\.activeApp = root\.trackingKeyFor\(app\)/)
  assert.match(
    service,
    /root\.activeSpanApp = root\.spanKeyFor\(app, tl && tl\.title \? tl\.title : ""\)/,
  )
})

test("refreshSite rotates only on resolved-key changes", () => {
  const fn = service.match(/function refreshSite\(\) \{[\s\S]*?\n    \}/)
  assert(fn, "refreshSite block exists")
  // Guards: pre-ready, resolving terminals, lock and screensaver pauses,
  // and non-browser windows never rotate.
  assert(fn[0].includes("if (!root.ready || root.resolveInFlight)"))
  assert(fn[0].includes("if (root.sessionLocked || root.screensaverActive)"))
  assert(fn[0].includes("Model.isBrowserApp(Model.canonicalApp(root.rawApp))"))
  // Same resolved key (e.g. a ticking unread counter) churns nothing.
  assert(fn[0].includes("if (!want || want === root.activeSpanApp)"))
  assert(fn[0].includes("State.closeActiveBucket"))
  assert(fn[0].includes("root.activeSpanApp = want"))
  assert(fn[0].includes("root.persist()"))
})

test("event-driven closures roll over before recording", () => {
  for (const name of [
    "setTrackingPrefs",
    "refreshSite",
    "switchActive",
    "setSessionLocked",
    "setScreensaverActive",
  ]) {
    const fn = service.match(
      new RegExp("function " + name + "\\([^)]*\\) \\{[\\s\\S]*?\\n    \\}"),
    )
    assert(fn, name + " block exists")
    assert(
      fn[0].includes("root.rolloverIfNeeded(now)"),
      name + " rolls over before close",
    )
  }
})

test("heartbeat wake across midnight flushes instead of bare-carrying", () => {
  const fn = service.match(/id: heartbeatTimer[\s\S]*?\n    \}/)
  assert(fn, "heartbeatTimer block exists")
  assert(
    fn[0].includes("State.isSuspendGap(now, root.lastTick, root.suspendGapMs)"),
  )
  // The suspend branch rolls over through the flushing transition, so
  // unmirrored time tracked before the sleep lands on the old day with
  // its spans instead of evaporating at the carry.
  assert(fn[0].includes("root.rolloverIfNeeded(now)"))
  assert(!fn[0].includes("State.rolloverIfNeeded"))
})

test("untracked gaps journal themselves for later review", () => {
  // Temporary diagnostic: every bucket close into silence appends one
  // JSONL line next to history.json (ring-buffered, removed before
  // release). Recording, retention and schemas are untouched.
  assert.match(service, /function journalGap\(kind, lastApp\)/)
  assert.match(service, /stateModel\.gapLine\(now, kind, lastApp/)
  assert.match(service, /id: gapProc/)
  assert.match(service, /gaps\.jsonl/)
  assert.match(service, /tail -n 200/)
  // Suspend drops, pauses and untracked focus journal with the app;
  // the open-loop silence poll is throttled to one line a minute.
  const hb = service.match(/id: heartbeatTimer[\s\S]*?\n    \}/)
  assert(hb && hb[0].includes('journalGap("suspend-drop"'))
  assert(hb && hb[0].includes('journalGap("no-bucket"'))
  assert.match(service, /journalGap\("lock"/)
  assert.match(service, /journalGap\("screensaver"/)
  assert.match(service, /journalGap\("untracked-focus"/)
})

test("publishes the service to the bridge for third-party bars", () => {
  assert.match(service, /import "bridge" as ScreenTimeBridge/)
  assert.match(service, /ScreenTimeBridge\.Bridge\.service = root/)
  assert.match(service, /Component\.onDestruction/)
  assert.match(
    service,
    /if \(ScreenTimeBridge\.Bridge\.service === root\)\s+ScreenTimeBridge\.Bridge\.service = null/,
  )
})
