# Changelog

All notable changes to this project are documented here. The format is based
on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project
adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [2.0.0-rc.1] - 2026-12-31

### Added

- Know your year at a glance: flip the yearly graph between month bars
  and a GitHub-style activity heatmap with a toggle icon — your pick,
  and the scroll position, persist across restarts. The heatmap opens
  on the current month and mutes future days.
- Know your day at a glance: tap the eye beside the settings gear to
  flip from the apps donut to a 00:00–24:00 timeline of your day —
  every focus span lands at its real clock time in one of ten
  categories, with exact times on hover and collapsible per-site rows
  that SHOW MORE opens all at once. An hourly rhythm chart from 00 to
  24 calls out your peak hour. Older days without timing details say
  so plainly instead of inventing timestamps. Experimental: the
  timeline is new and may change before the final 2.0.0 release.
- Screen limits replace screen goals: Off/4/6/8/10/12h presets framed
  as time left, with a warning badge in the bar and a countdown in the
  hero. Right-click the bar to cycle the total, the time left and the
  icon. Existing settings carry over untouched.
- The day timeline hides completely from Settings, toggle icon and all,
  for a donut-only panel.
- The timeline names 180+ work, social and entertainment sites, from
  Linear and Figma to Chess.com and Crunchyroll — everything else still
  groups under its browser. Flip on per-site rows in Settings to split
  browsers into one row per site across the donut and the list.

### Changed

- The main panel grows with its content instead of scrolling.
- Hovering a donut slice shows its share of the day, while the app list
  keeps the exact durations and the top-app insight drops its percentage
  so long app names have room to breathe.

### Fixed

- The bar widget and panel work under third-party bars.
- The screen-time popup opens correctly on current Omarchy shells.
- Switching workspaces on multi-monitor setups no longer freezes the shell for a moment.
- Daily timeline sessions now keep recording through long focus periods
  and correctly split at midnight when you switch apps, change tabs, or lock.
- Yearly retro cards now balance across both columns by measured height
  instead of piling up on the left.
- RECHARGE MONTH always crowns the quietest tracked month — no more
  waiting two weeks for a new month to qualify.
- Time around midnight is no longer lost when an app is focused as the day rolls over.

## [1.6.2] - 2026-09-17

### Added

- Contribution section links the marketplace listing, so a like is one click away.
- Week-day bars, week and year pager arrows, back buttons and the settings gear show tooltips with exact times on hover.

### Fixed

- The bar icon no longer renders larger than its neighbors in icon-only mode.
- Corrupt values no longer poison totals: bad durations never accrue and malformed dates count zero days.

## [1.6.1] - 2026-09-17

### Fixed

- Reset today and Wipe all history buttons now respond to clicks in Settings.
- Terminals that identify themselves by their full app id (Ghostty, Kitty and WezTerm among others) now get the per-command breakdown instead of landing in one opaque bucket.
- Settings menu no longer logs errors on open, and the reset icons dim correctly when the color already is the default.

### Changed

- Reset and wipe controls stay neutral until you hover or begin confirmation.

## [1.6.0] - 2026-09-12

### Feat

- Introducing the Settings panel — the gear beside SHOW MORE/LESS opens a
  keyboard-first menu grouped into tinted sections (Display, Colors,
  Trend & History, Daily Goal, Tracking, Contribution, About with the
  version, and a red Danger Zone last) with full-width labels and larger
  click targets. Every choice persists across restarts:
  1. Weekly graph reach: 12, 24, 36 or 52 weeks of Mon–Sun pages, always
     fully detailed.
  2. Forever totals: day, month and year totals — plus every year's
     insights — are never deleted on their own; only per-app detail ages
     out after a year, with a readout of what's stored. Wipe all history
     is the one way to erase them.
  3. Daily goal: Off/4/6/8h presets with a check badge in the bar,
     remaining time in the tooltip, and a progress bar under the hero.
     It counts from the day you set it, so past days never show it as
     reached.
  4. Ignored apps and custom names: banish launchers and portals (the
     focused app's clock stops immediately), or call apps what you want
     (zen becomes browser).
  5. Hide the yearly overview, daily insights or yearly retro cards,
     independently.
  6. Busiest Week Trophy and hourglass styling: theme swatches recolor
     the trophy and the hero icon, plus a toggle to hide the trophy.
  7. Week-total mode (time vs share of the week's 168 hours) and
     Playful-extras switches that persist across restarts.
  8. First-run coach marks under the hero until anything is tracked.
- Reset today: a triple-confirmed control (RESET → SURE? → REALLY?) that
  clears only today's data while archives stay untouched; the focused app
  keeps running with its timer rebased so cleared time can't come back.
  Also reachable via `quickshell ipc call agx.screen-time resetToday`.
- Wipe all history: a four-click staged control (WIPE ALL → SURE? →
  CAN'T UNDO! → WIPE!) erases every day, month and archived total — the
  forever totals included — with no undo. Also reachable via
  `quickshell ipc call agx.screen-time resetAll`.
- Keyboard hints: press `f` to badge every main-panel control with a
  letter (`y` yearly, `c` settings, `m` more, `b`/`n` week pages,
  `t` week total, `1`–`7` days); the settings menu takes two-letter tags
  for every row, and `j`/`k` keep scrolling, `Esc` exits.

### Changed

- Header icons celebrate navigation: the settings gear sweeps, the
  yearly calendar swings, and the hourglass turns a full circle on the
  way home — all mute with Playful extras.
- Yearly overview polish: hero trimmed to letter-spaced hours above a
  larger year pager, month bars lose their background tracks, and top
  months take gold, silver and bronze medals over middle dots.
- Busiest Week Trophy needs two weeks of tracked data before it appears.
- Codebase refactored for maintainability: repeated panel code was
  extracted into small single-purpose components (donut, legend, week
  bars, pager, cards, drawers) and display logic into a shared model,
  slimming the largest file — Panel.qml — by over 40%.
- Agent-ready development workflow: a contributor guide (`AGENTS.md`)
  codifies the project structure, conventions, data-safety contracts and
  test gates, so agent-assisted changes land at the same quality bar as
  manual ones.

### Fixes

- Screen time no longer accrues while the session is locked or the
  screensaver is up, and tracking resumes on return (reported by
  @88srzh, contributed by @fgrehm via PR #12).
- Long week-range labels no longer push the pager arrows into the week
  total: the label stretches between the arrows and elides.
- Corrupt history files are preserved aside before tracking resumes,
  even without python3 installed.
- Busiest Week Trophy follows the viewed week, not just the leading one.
- Tracking is safer under pressure: focus events before history loads
  open no untracked buckets, and rapid focus switches bound crash-loss
  to the save interval instead of deferring the write forever.

## [1.5.0] - 2026-09-07

### Added

- Two Wrapped-style yearly cards: LONGEST BREAK (longest offline gap, single
  missed days don't count) and BUSIEST WEEK (peak real Mon–Sun week, so a hot
  Sunday can't crown a rolling window).
- Record-week trophy: a gold glyph beside the week total while the current
  week beats every older week on record.
- Steam wrappers: non-Steam shortcuts like Battle.net report a slug instead
  of an AppID, so the resolver falls back to the live window title
  (contributed via PR #8).

### Changed

- Insights follow the theme: the top-app star takes the accent, gains take
  urgent, drops take a theme-derived green, and the yearly retro cards take
  one accent shade each instead of fixed rainbow hexes. Insight rows carry
  typed kind/direction facts, so rendering never parses label text.
- The year merge is a single module: one merge across raw days, month lumps
  and the per-day archive, with one retention entry point for prune, rollup
  and archive bounds. The year header and the retro cards share that merge
  instead of paying for two.
- Midnight rollover is one state transition: close, carry and reopen happen
  in a single patch, and buckets straddling midnight split exactly instead
  of landing on the wrong day. Unmirrored live seconds flush into the old
  day rather than evaporating at the transition.
- The panel derives the week trend and the year view from one Model view
  each instead of threading a dozen separate expressions.
- The bar widget renders glyph and duration uniformly in the bar font;
  icon-only mode keeps the larger title-size glyph.
- TOP MONTHS lists months as blobs (`Mar ● Feb ● Jan`) with no rank numbers.
- RECHARGE MONTH skips a brand-new month until it has two weeks of tracked
  days, so it stops auto-winning by new-month triviality; with no older
  months it still counts.
- Empty months in the yearly overview show no background track.
- Monthly graph gets a top margin below the year header.

### Fixed

- The weekly graph header shows the week's date range
  (`Aug 31 – Sep 6, 2026 · W36`) instead of Monday's month only, so a week
  straddling two months no longer reads as the wrong month.
- The busiest-day insight follows the navigated week instead of always
  showing the current week's busiest day.
- Data correctness: past-year day counts show 365/366 instead of 31;
  `pruneDays` no longer wipes history on a missing argument; string totals
  add instead of concatenating; history days are shape-validated on load;
  midnight-spanning buckets split at midnight; suspend-wake across midnight
  rolls the day forward; disk writes wait for the corrupt-file backup.
- Resolver no longer crashes on malformed `/proc` stats, a missing
  `hyprctl`, or non-object `hyprctl` output; login shells resolve as plain
  `bash`; failed history saves warn and retry instead of silently diverging.
- Removed the dead `rollupPrunedDays` path: `rollupArchive` is the single
  rollup implementation.
- Future dates no longer leak into month and year totals; every year reader
  filters beyond-todayKey identically.
- String years no longer bypass the RECHARGE MONTH coverage guard.
- Non-string window titles no longer crash the resolver; padded titles
  print stripped.
- History-save retries back off exponentially and suspend after repeated
  failures instead of retrying every 1.5s forever.
- Panel polish: week-range header elides instead of overlapping the total;
  insight rows no longer overlap; hero caption guarded when not ready;
  closing resets the year view and total mode; empty years hide the insights
  header; donut repaints on resize and theme changes; mid gridline sits on
  whole hours; tooltips wait for a 300ms dwell; low-contrast alphas raised;
  weekly graph plate removed so the chart sits on the drawer background.

## [1.4.0] - 2026-09-01

### Added

- Wrapped-style yearly retro: the Insights year now reads a two-year per-day
  archive, so it shows active days, longest streak, top months, average
  active day, weekday rhythm, the single busiest day, and the year's share of
  your screen time. Days pruned from daily retention land in the archive
  instead of month lumps, and month-scale views (totals, bars, oldest year)
  understand it.
- Colour-coded insights: the top-app row glows gold, gains green / losses
  red, and the busiest-day row violet; only signed deltas take colour.

### Changed

- The sticky yearly header gains a small bottom pad, so the hero no longer
  butts against the scrolling month bars and insights.

### Fixed

- Chromium-family web apps no longer render as malformed names
  (`chrome-music.apple.com__…-Default` → `music.apple.com`), and usage of the
  same web app across browser profiles now folds into one row; dotted
  non-reverse-DNS names like `Minecraft* 26.2` pass through intact.
- The yearly retro's "average screen day" and "weekday rhythm" scale from
  day-granular data only, so a year that mixes pre-archive month lumps with
  archived days no longer inflates them.

## [1.3.0] - 2026-08-21

![Panel before and after: v1.2.2 on the left, v1.3 on the right](docs/assets/v1.2.2-vs-v1.3.png)
*v1.2.2 (left) vs v1.3 (right)*

### Added

- Yearly overview behind the hero hourglass: navigate back through every
  recorded year with `< year >`, see one bar per month scaled against the
  busiest month, hover any bar for its exact total, and return with BACK.
- Persistent monthly aggregates: when daily detail ages out of retention,
  its total folds into the month, so the yearly overview covers your whole
  history instead of forgetting it.
- 13-week paginated Mon-Sun trend with an ISO week header
  (`Aug 2026 · W34`) for travelling back three months at a glance.
- Clickable week total: flip between the summed duration and its share of
  the week's 168 hours.
- Donut cross-highlight: hovering a legend row highlights its ring slice,
  and hovering a slice highlights its row.
- Steam game titles: windows reported as `steam_app_<id>` resolve to the
  game's name from local Steam manifests before being tracked.
- Hourglass easter egg: it turns over on every full hour, and gold
  sparkles scatter around the cursor on hover.

### Changed

- Daily detail is retained for 95 days instead of 31, matching the
  13-week trend window; older days remain part of their monthly totals.
- Week bars follow the theme: today's bar in the accent colour, other days
  at low opacity, empty and future days as faint tracks.
- App list uses a fixed-height scroll area with vertically centred rows.
- Insights labels join to their values with a middle dot.

### Fixed

- Steam-aware names actually work now: the previous lookup ran Node-only
  APIs inside QML's engine, so `steam_app_*` entries broke their labels
  instead of showing game titles.

## [1.2.2] - 2026-08-19

### Fixed

- Live screen-time tracking now continues after each timer tick and correctly
  resumes after app resolution.

## [1.2.1] - 2026-08-19

### Added

- `State.js` state-machine module: bucket lifecycle, suspend detection, and
  midnight rollover extracted from `Service.qml` into pure, testable
  functions.
- `lib/browser_aliases.json` as single source of truth for browser
  canonicalization; `Model.js` and `resolve_app.py` read from it.
- `State.js` unit tests and data-safety test coverage for pruning, midnight
  rollover, and corrupt-input recovery.

### Changed

- Project reorganized: `Model.js` → `lib/Model.js`,
  `resolve_app.py` → `scripts/resolve_app.py`.

### Fixed

- Deprecated `Qt.include()` replaced with inline JSON to silence QML
  warnings.
- `persist()` calls restored after `State.js` extraction accidentally
  dropped them.
- `closeActiveBucket` consolidated through `State.closeActiveBucket` in
  rollover; remaining `root.closeActiveBucket` references removed.
- Service wired to `State.applyResolvedApp`; resolver aliases guarded
  against missing entries.
- Shadowed variable `d` renamed to `dt` in `commitElapsed`.

## [1.2.0] - 2026-08-18

### Added

- Interactive week-trend bars: click any day to view that day's apps,
  donut, hero total, and insights; click again or close the panel to
  return to today's live data. Active bar highlighted with an accent
  dot indicator.
- Scrollable app list: bounded legend with a thin scrollbar; Show More
  toggles the full app list inline (renamed from Patterns).
- Clean app names: reverse-DNS compositor IDs shortened to the last
  segment and lowercased (`com.github.user.Codium` → `codium`).
- Donut slices below 3% auto-collapse into the "Other" bucket so the
  chart stays readable with many small apps.
- Donut centre now shows the full date ("Aug 15") instead of a
  hardcoded "TODAY" label.
- Insights always show three rows; missing data shows an em-dash
  placeholder instead of omitting the row.
- Empty donut draws a dim ring so the chart area is visible even with
  no tracked data for the selected day.

### Changed

- Panel close resets selected day only (expanded state preserved) so
  the panel always opens showing today's live data.
- Hero hourglass icon enlarged for better readability; subtitle font
  reduced to caption size.
- Insights labels use weekday names for all non-today items:
  "Top app (Fri)", "vs (Thu)"; today keeps "Top app" / "vs yesterday".
- Extra spacing between insights icon and label text.

### Fixed

- Week-trend bars no longer vanish when the selected past day has
  data; the section stays visible so the user can switch days.
- Insight icons (star, arrow, circle) render correctly with day-name
  labels via prefix matching instead of exact equality.
- Scrollbar ratio guarded against Infinity when content is empty.
- `busiestWeekDay` guarded against empty `todayKey` input.

## [1.1.0] - 2026-08-16

### Fixed

- Suspend and clock jumps no longer accrue wall-clock time as screen time: a
  bucket crossing a suspend gap is dropped instead of counting the sleep,
  and the gap baseline is re-anchored so tracking resumes from the moment of
  wake. A 5s heartbeat keeps the baseline fresh, so suspends from ~30s up
  are detected instead of only multi-minute ones.
- The idle screensaver and xdg desktop-portal windows no longer count as
  tracked apps, matching the "idle and locked time is never counted" claim.
- A corrupt `history.json` is preserved (moved aside) before tracking
  resumes, instead of being silently overwritten and losing all history.
- Terminal resolution now also covers Omarchy's own terminal
  (`org.omarchy.terminal`), which was previously tracked as itself.
- Panel no longer emits `Unable to assign [undefined] to QString` warnings at
  startup: chart data is gated on the service being ready, and the Model
  helpers tolerate empty day keys.
- Resolver runs are guarded against overlap, and a watchdog kills a stuck
  resolver process and re-arms the refresh timer so terminal tracking
  recovers instead of stalling forever.

### Changed

- README gains a concise "At a glance" feature list for the plugin listing.

## [1.0.0] - 2026-08-15

Initial marketplace release.

### Added

- Long-running screen-time service: tracks focused time per app, persists to
  `~/.config/omarchy/screen-time/history.json`, and survives shell restarts
  and plugin reloads.
- Terminal resolution (`resolve_app.py`): reports what is actually running
  inside a focused terminal (e.g. `opencode` rather than `foot`), with
  per-browser canonicalization so browsers aggregate under a single key.
- Bar widget: today's total as "glyph + time", right-click toggles to an
  icon-only mode (remembered in the widget entry).
- Popup panel: donut chart with legend, hover highlighting (slice highlight,
  dimmed siblings, app name + time in the centre), and behaviour insights
  (top app, vs. yesterday, busiest day in 7).
- Donut slices beyond six collapse into an "Other" bucket so the chart stays
  readable with many apps.
- History retention: days older than 31 are pruned automatically.
- Theme integration: slice colours are generated from the theme accent, so
  the palette follows theme swaps.
- Tests for the pure logic (`Model.js`, `resolve_app.py`) and a CI workflow.

### Changed

- Icon-only underline now aligns with the painted glyph (OpticalGlyph).
- README screenshots live under `assets/`.

### Fixed

- Open-panel indicator drifted off the icon-only glyph (Nerd Font ink sits
  offset within its advance box).
