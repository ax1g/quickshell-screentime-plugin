import QtQuick
import qs.Commons
import qs.Ui
import "../js/Model.js" as Model

import "components"
import "bridge" as ScreenTimeBridge

// Popup for the bar widget: day total, per-app breakdown, insights.
// Read-only mirror of the Service's live state.
Panel {
    id: root
    moduleName: "agx.screen-time"

    property var anchorItem: null
    property var hostWidget: null
    readonly property var barIdentity: hostWidget || root

    // Panel switching identifies us by the bar widget, not the panel.
    // Host path is primary; bridge fallback covers third-party bars where
    // bar.shell.serviceFor() is intentionally unavailable.
    readonly property var service: (bar && bar.shell ? bar.shell.serviceFor("agx.screen-time") : null) || ScreenTimeBridge.Bridge.service
    readonly property bool serviceReady: service && service.ready === true
    readonly property var today: service ? service.today : null
    readonly property var days: service ? service.days : {}
    readonly property var months: service ? service.months : {}
    readonly property var years: service ? service.years : {}
    readonly property string todayKey: serviceReady ? service.todayKey : ""

    // Config-menu prefs (BarWidget settings, pushed via injectPanel).
    // Missing keys behave as today, so old installs need no migration.
    // Read-only probe: with settings absent, prefs resolve to {} instead
    // of failing.
    readonly property var prefs: ("settings" in root) && root.settings ? root.settings : ({})
    readonly property bool hideYearly: root.prefs.hideYearly === true
    readonly property bool hideDailyInsights: root.prefs.hideDailyInsights === true
    readonly property bool hideTimeline: root.prefs.hideTimeline === true
    // Day view: the apps donut or the 24h timeline. A hidden timeline
    // forces the donut and hides the hero icon; unset prefs render the
    // donut; the retired demo toggle still opts in, so its live setting
    // keeps working.
    readonly property string dayView: root.hideTimeline ? "apps" : Model.parseDayView(root.prefs.dayView, root.prefs.hideDayTimeline)
    readonly property var customCategories: Model.sanitizeCustomCategories(root.prefs.customCategories)
    readonly property var hiddenCategories: Model.sanitizeHiddenCategories(root.prefs.hiddenCategories)
    readonly property var categoryNames: Model.categoryNames(root.customCategories, root.hiddenCategories)
    readonly property var categoryOverrides: Model.sanitizeCategoryOverrides(root.prefs.categoryOverrides, root.categoryNames)
    readonly property var categoryColors: Model.sanitizeCategoryColors(root.prefs.categoryColors, root.categoryNames)
    readonly property bool hideYearInsights: root.prefs.hideYearInsights === true
    readonly property bool hideEasterEggs: root.prefs.hideEasterEggs === true
    readonly property bool hideRecordTrophy: root.prefs.hideRecordTrophy === true
    // Plugin version, mirrored from manifest.json (a test fails when
    // they drift apart); shown in the settings About section.
    readonly property string pluginVersion: "2.0.0-rc.1"

    // Week presets, up to 52 weeks back. App detail always covers the
    // visible window (see effectiveKeepDays below).
    readonly property var weekOptions: Model.WEEK_COUNT_OPTIONS
    readonly property int weekCount: Model.parseWeekCount(root.prefs.weekCount)
    readonly property int maxWeekOffset: root.weekCount - 1

    function writeSetting(key, value) {
        if (root.hostWidget && typeof root.hostWidget.setSetting === "function")
            root.hostWidget.setSetting(key, value);
    }

    function selectWeekWindow(count) {
        if (root.weekOptions.indexOf(count) >= 0 && count !== root.weekCount)
            root.writeSetting("weekCount", count);
    }

    // Busiest Week Trophy swatches, derived from the live theme; gold is
    // the default so old installs keep it. A stored pick stays selected
    // across theme switches (the menu shows it as a custom slot).
    readonly property string recordDefaultColor: "#ffd700"
    readonly property var recordColorOptions: Model.themeSwatches(Color.accent, Color.foreground, Color.muted)
    readonly property string recordColor: Model.pickSwatch(root.prefs.recordColor, root.recordDefaultColor)

    function selectRecordColor(color) {
        var c = Model.normalizeHex(color, "");
        if (c && c !== root.recordColor)
            root.writeSetting("recordColor", c);
    }

    // Hero icon color for the hourglass, the yearly hero and the settings
    // glyph. Options follow the theme; empty follows the theme
    // foreground, so old installs keep it. Stored picks survive theme
    // switches like the trophy color above.
    readonly property string heroDefaultColor: ""
    readonly property var heroColorOptions: Model.themeSwatches(Color.accent, Color.foreground, Color.muted)
    readonly property string heroColor: Model.pickSwatch(root.prefs.heroColor, root.heroDefaultColor)

    function selectHeroColor(color) {
        if (color === "") {
            if (root.heroColor !== "")
                root.writeSetting("heroColor", "");
            return;
        }
        var c = Model.normalizeHex(color, "");
        if (c && c !== root.heroColor)
            root.writeSetting("heroColor", c);
    }

    // User tracking prefs: normalized once here, pushed to the service
    // (which owns accrual) and applied to history views below.
    readonly property var ignoredList: Model.parseIgnoredApps(root.prefs.ignoredApps)
    readonly property var appAliases: Model.parseAppAliases(root.prefs.appAliases)

    function pushTrackingPrefs() {
        if (root.service && typeof root.service.setTrackingPrefs === "function")
            root.service.setTrackingPrefs(root.ignoredList, root.appAliases);
        if (root.service && typeof root.service.setKeepDays === "function")
            root.service.setKeepDays(root.effectiveKeepDays);
    }
    onServiceChanged: root.pushTrackingPrefs()
    onIgnoredListChanged: root.pushTrackingPrefs()
    onAppAliasesChanged: root.pushTrackingPrefs()
    onWeekCountChanged: root.pushTrackingPrefs()

    // Settings-menu list editing: prefs store comma strings, the menu
    // shows one row per entry with a save box and remove buttons.
    readonly property var aliasEntries: Model.aliasPairs(root.prefs.appAliases)
    readonly property var categoryOverrideEntries: Model.categoryOverridePairs(root.categoryOverrides)
    function addIgnored(name) {
        root.writeSetting("ignoredApps", Model.ignoredWith(root.ignoredList, name).join(", "));
    }
    function removeIgnored(name) {
        root.writeSetting("ignoredApps", Model.ignoredWithout(root.ignoredList, name).join(", "));
    }
    function addAlias(from, to) {
        root.writeSetting("appAliases", Model.aliasesWith(root.prefs.appAliases, from, to));
    }
    function removeAlias(from) {
        // Unfold before forgetting: the removed pair inverts today's
        // aliased time back to the original name from here on. The
        // prefs roundtrip later refolds with the new map (a no-op).
        var to = root.appAliases[from] || "";
        root.writeSetting("appAliases", Model.aliasesWithout(root.prefs.appAliases, from));
        if (to && root.service && typeof root.service.refoldToday === "function") {
            var inverse = {};
            inverse[String(to).toLowerCase()] = from;
            root.service.refoldToday(inverse);
        }
    }
    function addCustomCategory(name, color) {
        var trimmed = String(name || "").trim();
        var isDefault = false;
        for (var i = 0; i < Model.DEFAULT_APP_CATEGORIES.length; i++) {
            if (Model.DEFAULT_APP_CATEGORIES[i].toLowerCase() === trimmed.toLowerCase()) {
                isDefault = true;
                break;
            }
        }
        if (isDefault) {
            root.writeSetting("hiddenCategories", Model.hiddenCategoriesWithout(root.hiddenCategories, trimmed));
        } else {
            root.writeSetting("customCategories", Model.customCategoriesWith(root.customCategories, name));
        }
        var c = Model.normalizeHex(color);
        if (trimmed && c) {
            var next = Object.assign({}, root.categoryColors || {});
            next[trimmed] = c;
            root.writeSetting("categoryColors", next);
        }
    }
    function removeCustomCategory(name) {
        var trimmed = String(name || "").trim();
        if (!trimmed)
            return;
        var isDefault = false;
        for (var i = 0; i < Model.DEFAULT_APP_CATEGORIES.length; i++) {
            if (Model.DEFAULT_APP_CATEGORIES[i].toLowerCase() === trimmed.toLowerCase()) {
                isDefault = true;
                break;
            }
        }
        if (isDefault) {
            root.writeSetting("hiddenCategories", Model.hiddenCategoriesWith(root.hiddenCategories, trimmed));
        } else {
            root.writeSetting("customCategories", Model.customCategoriesWithout(root.customCategories, trimmed));
        }
        var next = Object.assign({}, root.categoryColors || {});
        delete next[trimmed];
        root.writeSetting("categoryColors", next);
    }
    function addCategoryOverride(app, category) {
        root.writeSetting("categoryOverrides", Model.categoryOverridesWith(root.categoryOverrides, app, category));
    }
    function removeCategoryOverride(app) {
        root.writeSetting("categoryOverrides", Model.categoryOverridesWithout(root.categoryOverrides, app));
    }

    // App detail is always kept a full year; the service never keeps
    // less than the visible trend needs. Week totals and months beyond
    // that live on forever as the per-day archive.
    readonly property int effectiveKeepDays: Math.max(Model.APP_DETAIL_DAYS, Model.minKeepDays(root.weekCount))
    readonly property var storageSummary: Model.storageSummary(root.days, root.months, root.years)
    readonly property string storageLabel: Model.storageLabel(root.storageSummary)

    // First-run onboarding: nothing recorded anywhere and nothing today.
    // The donut already draws a dim ring when empty; coach marks below
    // explain what tracking covers and where settings live.
    readonly property bool showOnboarding: serviceReady && root.storageSummary.totalMs <= 0 && root.dayTotal <= 0

    // Empty selection = live today; everything derives from activeDay.
    // Ignored apps are stripped for display so the donut, legend and
    // insights agree with what tracking now records.
    property string selectedKey: ""
    readonly property var activeDay: serviceReady ? Model.filterIgnoredDay(Model.dayFor(root.days, root.today, root.selectedKey, root.todayKey), root.ignoredList) : null
    readonly property string activeDayKey: root.selectedKey || root.todayKey
    readonly property string activeDayLabel: serviceReady ? Model.formatDate(root.activeDayKey) : ""
    readonly property double dayTotal: root.activeDay ? (root.activeDay.total || 0) : 0

    // Gated on service.ready: unloaded history would label NaN-NaN-NaN.
    // Expanded browsers list per-site rows merged across browsers;
    // grouped apps keep one bucket per app. Donut and legend derive
    // from the same source so they always agree.
    readonly property var listedApps: serviceReady ? Model.appList(root.activeDay) : []
    readonly property var groupedApps: serviceReady ? Model.groupedApps(root.listedApps, Model.DONUT_MAX_SLICES, Model.DONUT_MIN_PCT) : []
    readonly property var fullApps: serviceReady ? root.listedApps : []
    // Single derivation for the paginated week trend; offset clamps to pages.
    readonly property var weekView: serviceReady ? Model.weekView(root.days, root.todayKey, root.weekCount, Math.max(0, Math.min(root.weekOffset, root.maxWeekOffset))) : null
    // Its Sunday anchors "Busiest day (7d)" to the visible week.
    readonly property string insightWeekEndKey: root.weekView ? root.weekView.weekEndKey : ""
    readonly property var insightRows: serviceReady ? Model.insights(root.activeDay, root.days, root.todayKey, root.activeDayKey, root.insightWeekEndKey) : []
    readonly property var scrollableWeeks: root.weekView ? root.weekView.weeks : []
    readonly property double scrollableMax: Model.scrollableTrendMax(root.scrollableWeeks)
    readonly property var visibleWeek: root.weekView ? root.weekView.week : null
    readonly property double visibleWeekMax: root.weekView ? root.weekView.max : 0
    // Ticks share the bars' scale so bar tops land on gridlines.
    readonly property var axisTicks: Model.weekAxisTicks(root.visibleWeekMax)
    readonly property double axisMaxMs: root.axisTicks.length ? root.axisTicks[root.axisTicks.length - 1] : 0
    readonly property double visibleWeekTotalMs: root.weekView ? root.weekView.totalMs : 0
    // The Busiest Week Trophy marks the unique best week on record and
    // follows the viewed week at any page.
    readonly property bool recordWeek: serviceReady ? (root.weekView ? root.weekView.isRecord : false) : false
    property bool expanded: false
    property bool calendarOpen: false
    property bool configOpen: false
    // Hint mode (f): letter badges over the main panel's pressables.
    // j/k keep scrolling — the catcher eats them before text keys.
    property bool hintMode: false
    property bool showCategoryEditor: false
    // Two-letter buffer for the settings registry; cleared whenever
    // the mode exits.
    property string hintBuffer: ""
    onHintModeChanged: {
        if (!root.hintMode)
            root.hintBuffer = "";
    }
    property int weekOffset: 0
    // True while an older week holds data (enables the prev pager).
    readonly property bool hasPrevWeekData: root.weekView ? root.weekView.hasPrev : false
    // Week total mode persists; toggling writes the setting through.
    property bool weekTotalAsPct: root.prefs.weekTotalAsPct === true
    onMaxWeekOffsetChanged: root.weekOffset = Math.min(root.weekOffset, root.maxWeekOffset)

    // currentYearOffset: years back from today; 0 = this year.
    readonly property int todayYear: serviceReady ? (Number(root.todayKey.split("-")[0]) || new Date().getFullYear()) : new Date().getFullYear()
    property int currentYearOffset: 0
    readonly property int currentYear: root.todayYear - root.currentYearOffset
    readonly property int oldestDataYear: serviceReady ? Model.firstDataYear(root.days, root.months, root.years) : root.todayYear
    // Header total, month bars and retro cards share one year merge.
    // Skipped entirely while hidden; the drawer cannot open either.
    readonly property var yearView: serviceReady && !root.hideYearly ? Model.yearView(root.days, root.months, root.years, root.currentYear, root.todayKey, Color.accent) : null
    readonly property string calendarYearTotal: root.yearView ? root.yearView.totalLabel : "0h"
    readonly property var yearFacts: root.yearView ? root.yearView.facts : []
    readonly property var yearMonths: root.yearView ? root.yearView.months : []
    readonly property var yearDays: root.yearView ? root.yearView.days : []
    // Bars or heatmap; anything unset renders bars like before.
    readonly property string yearGraph: Model.parseYearGraph(root.prefs.yearGraph)
    // Sticky heatmap scroll, year-scoped; -1 opens on the current month.
    readonly property int heatmapSavedWeek: Model.parseHeatmapPos(root.prefs.heatmapPos, root.currentYear)
    readonly property var monthNamesShort: ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
    readonly property var monthNamesLong: ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]

    // Daily screen limit in whole hours (0 = off) with live progress off
    // the filtered active day, so ignored apps never push the limit. The
    // log records every change, so each day keeps the limit it had: days
    // before activation never show it. Stored under the historical
    // dailyGoal keys so existing installs keep their setting.
    readonly property var dailyGoalOptions: [0, 4, 6, 8, 10, 12]
    readonly property int dailyGoalHours: Model.parseDailyGoalHours(root.prefs.dailyGoalHours)
    readonly property var goalLog: Model.parseGoalLog(root.prefs.dailyGoalLog)
    readonly property var goalProgress: Model.goalProgress(root.dayTotal, Model.goalForDay(root.goalLog, root.activeDayKey))

    function logGoalChange(hours) {
        root.writeSetting("dailyGoalLog", Model.logGoalChange(root.goalLog, root.todayKey, hours));
        root.writeSetting("dailyGoalHours", Model.parseDailyGoalHours(hours));
    }

    // Donut shows the grouped view; the legend expands inline.
    readonly property var segments: Model.arcSegments(root.groupedApps)
    readonly property var sliceColors: Model.sliceColors(root.groupedApps.length, Color.accent)
    // Day-timeline spans: one view call, threaded down to the strip.
    readonly property var daySpans: serviceReady ? Model.daySpanView(root.activeDay, root.activeDayKey, Color.accent, root.categoryOverrides, root.customCategories, root.categoryColors, root.hiddenCategories) : null
    // Experimental hourly rhythm for the timeline page; same day, same spans.
    readonly property var dayHours: serviceReady ? Model.dayHourlyView(root.activeDay, Color.accent) : null
    readonly property int groupedCount: root.groupedApps.length
    readonly property color otherColor: root.groupedCount > 0 ? (root.sliceColors[root.groupedCount - 1] || Color.accent) : Color.accent

    // Donut diameter; also sizes the donut+legend row.
    readonly property real ringSize: Style.space(116)

    // 6-row grouped list fits; the expanded list scrolls inside.
    readonly property real legendMaxHeight: Style.space(140)

    // Guarded so the widget renders before the bar is injected.
    readonly property color contentForeground: bar ? bar.foreground : Color.foreground
    readonly property string contentFontFamily: bar ? bar.fontFamily : Style.font.family

    function open() {
        root.controller.show();
    }

    function close() {
        root.controller.hide();
    }

    function toggle() {
        if (root.opened)
            root.close();
        else
            root.open();
    }

    function switchPanel(direction) {
        if (root.bar && typeof root.bar.switchPanelFrom === "function")
            return root.bar.switchPanelFrom(root.barIdentity, direction);
        return false;
    }

    function scrollFlickable(flick, dy) {
        if (!flick || flick.contentHeight <= flick.height)
            return;
        flick.contentY = Math.max(0, Math.min(flick.contentHeight - flick.height, flick.contentY + dy));
    }

    // hjkl scroll the visible surface: the open drawer when one covers
    // the panel, the main column otherwise.
    function scrollBy(dy) {
        if (root.calendarOpen)
            yearDrawer.scrollBy(dy);
        else if (root.configOpen)
            root.scrollFlickable(configScroll, dy);
        else
            root.scrollFlickable(panelScroll, dy);
    }

    function toggleExpanded() {
        // Snapshot show-less height so the drawer keeps it while expanded.
        if (!root.expanded)
            keyCatcher.collapsedCardH = keyCatcher.height;
        root.expanded = !root.expanded;
    }

    function selectDay(key) {
        if (!key)
            return;
        if (key === root.todayKey || root.selectedKey === key)
            root.selectedKey = "";
        else
            root.selectedKey = key;
    }

    // Hint-mode dispatch: fixed single-letter tags for the main panel's
    // pressables (y yearly, c config, m show more, d day view, b/n week
    // pagers, t week total, 1-7 weekday bars, g year graph). Only currently
    // actionable items fire; anything else (or a drawer opening
    // underneath) leaves the mode untouched, and a handled tag always
    // exits it.
    function activateHint(tag) {
        var handled = false;
        if (root.calendarOpen) {
            if (tag === "m") {
                root.openCalendar(false);
                handled = true;
            } else if (tag === "g") {
                root.writeSetting("yearGraph", root.yearGraph === "heatmap" ? "bars" : "heatmap");
                handled = true;
            } else if (tag === "b" && root.currentYear > root.oldestDataYear) {
                root.currentYearOffset += 1;
                handled = true;
            } else if (tag === "n" && root.currentYearOffset > 0) {
                root.currentYearOffset -= 1;
                handled = true;
            }
        } else if (tag === "y" && !root.hideYearly) {
            root.openCalendar(true);
            handled = true;
        } else if (tag === "c") {
            root.openConfig(true);
            handled = true;
        } else if (tag === "d") {
            root.writeSetting("dayView", root.dayView === "timeline" ? "apps" : "timeline");
            handled = true;
        } else if (tag === "m") {
            root.toggleExpanded();
            handled = true;
        } else if (tag === "b" && root.expanded && root.weekOffset < root.maxWeekOffset && root.hasPrevWeekData) {
            root.weekOffset = Math.min(root.maxWeekOffset, root.weekOffset + 1);
            handled = true;
        } else if (tag === "n" && root.expanded && root.weekOffset > 0) {
            root.weekOffset = Math.max(0, root.weekOffset - 1);
            handled = true;
        } else if (tag === "t" && root.expanded) {
            root.writeSetting("weekTotalAsPct", !root.weekTotalAsPct);
            handled = true;
        } else if (tag >= "1" && tag <= "7" && root.expanded) {
            var days = root.visibleWeek ? root.visibleWeek.days : [];
            var day = days[Number(tag) - 1];
            if (day && !day.isFuture && (Number(day.ms) || 0) > 0) {
                root.selectDay(day.key);
                handled = true;
            }
        }
        if (handled)
            return true;
        return false;
    }

    // Slide animates on toggle only; layout moves snap. Opens expanded.
    function openCalendar(open) {
        root.hintMode = false;
        calendarDrawer.sliding = true;
        // The two drawers never overlap: opening one closes the other.
        if (open)
            root.configOpen = false;
        if (open && !root.expanded) {
            keyCatcher.collapsedCardH = keyCatcher.height;
            root.expanded = true;
        }
        root.calendarOpen = open;
        if (open)
            yearDrawer.swingCalendar();
        else if (!root.configOpen)
            root.celebrateHome();
    }

    // Config slides from the right; same chrome contract as the calendar.
    // Like the yearly drawer, it opens expanded: settings get the full
    // panel even from SHOW LESS mode.
    function openConfig(open) {
        root.hintMode = false;
        configDrawer.sliding = true;
        if (open) {
            // Claim the flag first: the calendar close below must not read
            // this as a return to the main panel.
            root.configOpen = true;
            root.openCalendar(false);
            if (!root.expanded) {
                keyCatcher.collapsedCardH = keyCatcher.height;
                root.expanded = true;
            }
        } else {
            root.configOpen = false;
        }
        if (open) {
            if (!root.hideEasterEggs)
                configGearSpin.restart();
        } else if (!root.calendarOpen) {
            root.celebrateHome();
        }
    }

    // Return-to-main celebration, once both drawers rest closed and only
    // while the panel itself stays open (dismiss closes drawers silently).
    function celebrateHome() {
        if (root.opened)
            heroHeader.spinHourglass();
    }

    KeyboardPanel {
        id: panel
        anchorItem: root.anchorItem
        owner: root.barIdentity
        bar: root.bar
        open: root.opened
        focusTarget: keyCatcher
        contentWidth: panel.fittedContentWidth(Style.space(360))
        // The panel grows with its content instead of scrolling: no cap
        // here, the framework still clamps to the screen, and j/k keep
        // scrolling programmatically on short screens.
        contentHeight: panel.fittedContentHeight(panelColumn.implicitHeight)

        PanelKeyCatcher {
            id: keyCatcher
            anchors.fill: parent
            clip: true
            // Inline editors must receive keys normally: the catcher
            // runs BeforeItem and would otherwise swallow Enter, Space
            // and h/j/k/l/x out of every settings text field.
            blocked: configMenu.editing
            onMoveRequested: function (dx, dy) {
                if (dy !== 0)
                    root.scrollBy(-dy * Style.space(24));
            }
            onCloseRequested: {
                if (root.hintMode)
                    root.hintMode = false;
                else
                    root.close();
            }
            onTabRequested: function (direction) {
                root.switchPanel(direction);
            }
            onTextKey: function (t) {
                if (t === "f" || t === "F") {
                    root.hintMode = !root.hintMode;
                    return;
                }
                if (root.hintMode) {
                    var key = String(t).toLowerCase();
                    if (root.configOpen) {
                        root.hintBuffer += key;
                        if (root.hintBuffer.length >= 2) {
                            var tag = root.hintBuffer;
                            root.hintBuffer = "";
                            if (configMenu.activateHint(tag))
                                root.hintMode = false;
                        }
                    } else {
                        if (root.activateHint(key))
                            root.hintMode = false;
                    }
                    return;
                }
                if (t === "p" || t === "P")
                    root.toggleExpanded();
            }

            // Full-card overlay; coordinates are card-relative, not panel-wide.
            readonly property real drawerWidth: width

            // Show-less height, captured before expanding.
            property real collapsedCardH: 0

            Item {
                id: calendarDrawer
                width: keyCatcher.drawerWidth
                height: keyCatcher.height
                anchors.top: parent.top
                x: root.calendarOpen ? 0 : -keyCatcher.drawerWidth
                z: 10
                visible: x > -keyCatcher.drawerWidth

                // Layout-driven x must snap, or the drawer flashes across.
                property bool sliding: false

                Behavior on x {
                    enabled: calendarDrawer.sliding
                    NumberAnimation {
                        duration: 200
                        easing.type: Easing.OutCubic
                    }
                }

                // Disarm at rest so resizes don't replay the slide.
                onXChanged: {
                    if (root.calendarOpen ? x >= 0 : x <= -keyCatcher.drawerWidth)
                        sliding = false;
                }

                YearDrawer {
                    id: yearDrawer
                    foreground: root.contentForeground
                    fontFamily: root.contentFontFamily
                    panelBackground: root.bar ? root.bar.background : Color.background
                    accent: Color.accent
                    heroColor: root.heroColor
                    easterEggs: !root.hideEasterEggs
                    currentYear: root.currentYear
                    currentYearOffset: root.currentYearOffset
                    oldestDataYear: root.oldestDataYear
                    calendarYearTotal: root.calendarYearTotal
                    hintMode: root.hintMode
                    yearFacts: root.yearFacts
                    hideYearInsights: root.hideYearInsights
                    yearMonths: root.yearMonths
                    yearDays: root.yearDays
                    yearGraph: root.yearGraph
                    heatmapSavedWeek: root.heatmapSavedWeek
                    todayKey: root.todayKey
                    monthNamesShort: root.monthNamesShort
                    monthNamesLong: root.monthNamesLong
                    onCloseRequested: root.openCalendar(false)
                    onPrevYearRequested: root.currentYearOffset += 1
                    onNextYearRequested: root.currentYearOffset -= 1
                    onYearGraphSelected: function (mode) {
                        if (mode !== root.yearGraph)
                            root.writeSetting("yearGraph", mode);
                    }
                    onHeatmapPositionSaved: function (week) {
                        var pos = root.currentYear + ":" + week;
                        if (root.prefs.heatmapPos !== pos)
                            root.writeSetting("heatmapPos", pos);
                    }
                }
            }

            // Config drawer: same slide contract, mirrored from the right.
            Item {
                id: configDrawer
                width: keyCatcher.drawerWidth
                height: keyCatcher.height
                anchors.top: parent.top
                x: root.configOpen ? 0 : keyCatcher.drawerWidth
                z: 11
                visible: x < keyCatcher.drawerWidth

                property bool sliding: false

                Behavior on x {
                    enabled: configDrawer.sliding
                    NumberAnimation {
                        duration: 200
                        easing.type: Easing.OutCubic
                    }
                }

                // Disarm at rest so resizes don't replay the slide.
                onXChanged: {
                    if (root.configOpen ? x <= 0 : x >= keyCatcher.drawerWidth)
                        sliding = false;
                }

                Rectangle {
                    anchors.fill: parent
                    color: root.bar ? root.bar.background : Color.background
                    radius: Style.space(6)
                }

                // Swallow hover/clicks so they don't reach the panel beneath,
                // but stay behind the interactive menu content so actual
                // controls are still clickable.
                MouseArea {
                    z: -1
                    anchors.fill: parent
                    hoverEnabled: true
                    onClicked: function (mouse) {
                        mouse.accepted = true;
                    }
                }

                // Fixed header; the menu scrolls beneath it on short panels.
                // Full-bleed like the main panel and year drawer: no side
                // margins, components carry their own insets.
                Item {
                    id: configHeader
                    anchors.left: parent.left
                    anchors.right: parent.right
                    anchors.top: parent.top
                    // Flush top like the year hero; breathing room lives below.
                    height: Math.max(configHeroIcon.implicitHeight, configHeroLabels.implicitHeight, configBack.implicitHeight) + Style.space(6)

                    // Icon returns to the main panel, like the year hero.
                    Text {
                        id: configHeroIcon
                        text: "\uf013"
                        color: root.heroColor !== "" ? root.heroColor : (configHeroIconMouse.containsMouse ? root.contentForeground : Qt.darker(root.contentForeground, 1.2))
                        font.family: root.contentFontFamily
                        font.pixelSize: Style.fontPx(2.4)
                        anchors.left: parent.left
                        anchors.top: parent.top
                        anchors.topMargin: -Style.space(4)

                        MouseArea {
                            id: configHeroIconMouse
                            anchors.fill: parent
                            anchors.margins: -Style.space(6)
                            hoverEnabled: true
                            cursorShape: Qt.PointingHandCursor
                            onClicked: root.openConfig(false)
                        }
                    }

                    // Settings sweep, matching the home gear: a full turn
                    // as the drawer slides in over it.
                    NumberAnimation {
                        id: configGearSpin
                        target: configHeroIcon
                        property: "rotation"
                        from: 0
                        to: 360
                        duration: 450
                        easing.type: Easing.OutBack
                    }

                    Column {
                        id: configHeroLabels
                        anchors.left: configHeroIcon.right
                        anchors.leftMargin: Style.space(14)
                        anchors.right: parent.right
                        anchors.rightMargin: configBack.implicitWidth + Style.space(12)
                        anchors.top: parent.top
                        spacing: 0

                        Text {
                            text: "Settings"
                            color: root.contentForeground
                            font.family: root.contentFontFamily
                            font.pixelSize: Style.fontPx(1.5)
                            font.bold: true
                            elide: Text.ElideRight
                            width: parent.width
                        }

                        Text {
                            text: "Display, tracking, goals & data"
                            color: Qt.darker(root.contentForeground, 1.4)
                            font.family: root.contentFontFamily
                            font.pixelSize: Style.font.caption
                            font.bold: true
                            elide: Text.ElideRight
                            width: parent.width
                        }
                    }

                    BackButton {
                        id: configBack
                        anchors.right: parent.right
                        anchors.top: parent.top
                        foreground: root.contentForeground
                        fontFamily: root.contentFontFamily
                        tipText: "Back to screen time"
                        tipBackground: root.bar ? root.bar.background : Color.background
                        onClicked: root.openConfig(false)
                    }

                    // Back keyhint floats over the button's corner, like
                    // the year drawer's; a direct sibling keeps it on top.
                    HintBadge {
                        label: configMenu.hintTag(configMenu.hintItems, "back", 0)
                        fontFamily: root.contentFontFamily
                        accent: Color.accent
                        show: root.hintMode && label !== ""
                        anchors.top: configBack.top
                        anchors.right: configBack.right
                    }
                }

                Flickable {
                    id: configScroll
                    anchors.left: parent.left
                    anchors.right: parent.right
                    anchors.bottom: parent.bottom
                    anchors.top: configHeader.bottom
                    contentWidth: width
                    contentHeight: configColumn.implicitHeight
                    clip: true
                    boundsBehavior: Flickable.StopAtBounds
                    interactive: contentHeight > height

                    Column {
                        id: configColumn
                        // Gutter for the scrollbar so the bar never covers rows.
                        width: configScroll.width - Style.space(8)
                        spacing: Style.space(10)

                        ConfigMenu {
                            id: configMenu
                            foreground: root.contentForeground
                            fontFamily: root.contentFontFamily
                            accent: Color.accent
                            urgent: Color.urgent
                            onBackRequested: root.openConfig(false)
                            hideYearly: root.hideYearly
                            hideTimeline: root.hideTimeline
                            hideDailyInsights: root.hideDailyInsights
                            hideYearInsights: root.hideYearInsights
                            weekCount: root.weekCount
                            weekOptions: root.weekOptions
                            weekTotalAsPct: root.weekTotalAsPct
                            hideEasterEggs: root.hideEasterEggs
                            hideRecordTrophy: root.hideRecordTrophy
                            recordColor: root.recordColor
                            recordColorOptions: root.recordColorOptions
                            recordDefaultColor: root.recordDefaultColor
                            heroColor: root.heroColor
                            heroColorOptions: root.heroColorOptions
                            heroDefaultColor: root.heroDefaultColor
                            ignoredEntries: root.ignoredList
                            aliasEntries: root.aliasEntries
                            customCategories: root.customCategories
                            categoryOverrideEntries: root.categoryOverrideEntries
                            categoryNames: root.categoryNames
                            dailyGoalHours: root.dailyGoalHours
                            dailyGoalOptions: root.dailyGoalOptions
                            storageLabel: root.storageLabel
                            pluginVersion: root.pluginVersion
                            hintMode: root.hintMode
                            onYearlyToggled: root.writeSetting("hideYearly", !root.hideYearly)
                            onTimelineToggled: root.writeSetting("hideTimeline", !root.hideTimeline)
                            onDailyInsightsToggled: root.writeSetting("hideDailyInsights", !root.hideDailyInsights)
                            onYearInsightsToggled: root.writeSetting("hideYearInsights", !root.hideYearInsights)
                            onWeekWindowSelected: function (count) {
                                root.selectWeekWindow(count);
                            }
                            onRecordColorSelected: function (color) {
                                root.selectRecordColor(color);
                            }
                            onHeroColorSelected: function (color) {
                                root.selectHeroColor(color);
                            }
                            onIgnoredAdded: function (name) {
                                root.addIgnored(name);
                            }
                            onIgnoredRemoved: function (name) {
                                root.removeIgnored(name);
                            }
                            onAliasAdded: function (from, to) {
                                root.addAlias(from, to);
                            }
                            onAliasRemoved: function (from) {
                                root.removeAlias(from);
                            }
                            onCustomCategoryAdded: function (name, color) {
                                root.addCustomCategory(name, color);
                            }
                            onCustomCategoryRemoved: function (name) {
                                root.removeCustomCategory(name);
                            }
                            onCategoryOverrideAdded: function (app, category) {
                                root.addCategoryOverride(app, category);
                            }
                            onCategoryOverrideRemoved: function (app) {
                                root.removeCategoryOverride(app);
                            }
                            onDailyGoalSelected: function (hours) {
                                if (hours !== root.dailyGoalHours)
                                    root.logGoalChange(hours);
                            }
                            onWeekTotalModeToggled: root.writeSetting("weekTotalAsPct", !root.weekTotalAsPct)
                            onTrophyToggled: root.writeSetting("hideRecordTrophy", !root.hideRecordTrophy)
                            onEasterEggsToggled: root.writeSetting("hideEasterEggs", !root.hideEasterEggs)
                            onResetRequested: {
                                if (root.service)
                                    root.service.resetToday();
                            }
                            onWipeRequested: {
                                if (root.service)
                                    root.service.resetAll();
                            }
                        }
                    }
                }

                // Thin scrollbar on the right edge, same idiom as AppLegend:
                // only visible while the menu overflows.
                Rectangle {
                    property real ratio: configScroll.contentHeight > 0 ? configScroll.height / configScroll.contentHeight : 0
                    visible: configScroll.contentHeight > configScroll.height
                    width: 2
                    height: Math.max(Style.space(16), configScroll.height * ratio)
                    radius: width / 2
                    color: root.contentForeground
                    opacity: 0.25
                    anchors.right: configScroll.right
                    y: configScroll.y + (configScroll.height - height) * (configScroll.contentHeight > configScroll.height ? configScroll.contentY / (configScroll.contentHeight - configScroll.height) : 0)
                }
            }

            // ---- Main content (full width, drawer slides over it) --------------
            Flickable {
                id: panelScroll
                anchors.fill: parent
                contentWidth: panelColumn.width
                contentHeight: panelColumn.implicitHeight
                clip: true
                boundsBehavior: Flickable.StopAtBounds
                // Never user-scrollable: the panel grows to fit, and j/k
                // move contentY directly when the screen clamps it.
                interactive: false

                Column {
                    id: panelColumn
                    width: panelScroll.width
                    spacing: Style.space(12)

                    HeroHeader {
                        id: heroHeader
                        foreground: root.contentForeground
                        fontFamily: root.contentFontFamily
                        heroColor: root.heroColor
                        serviceReady: root.serviceReady
                        expanded: root.expanded
                        calendarOpen: root.calendarOpen
                        calendarEnabled: !root.hideYearly
                        easterEggs: !root.hideEasterEggs
                        configOpen: root.configOpen
                        dayView: root.dayView
                        hideTimeline: root.hideTimeline
                        dayTotal: root.dayTotal
                        activeDayKey: root.activeDayKey
                        activeDayLabel: root.activeDayLabel
                        goalProgress: root.goalProgress
                        hintMode: root.hintMode
                        accent: Color.accent
                        tipBackground: root.bar ? root.bar.background : Color.background
                        urgent: Color.urgent
                        onExpandToggled: root.toggleExpanded()
                        onCalendarToggled: root.openCalendar(!root.calendarOpen)
                        onConfigToggled: root.openConfig(!root.configOpen)
                        onDayViewToggled: root.writeSetting("dayView", root.dayView === "timeline" ? "apps" : "timeline")
                    }

                    // First-run coach marks; hidden once anything is tracked.
                    // Main-panel exclusive: the timeline page explains itself.
                    Item {
                        width: parent.width
                        visible: root.showOnboarding && root.dayView === "apps"
                        height: visible ? onboardingColumn.implicitHeight : 0
                        implicitHeight: height

                        Column {
                            id: onboardingColumn
                            width: parent.width
                            spacing: Style.space(4)

                            Text {
                                text: "No screen time yet — focus any window to start"
                                color: root.contentForeground
                                opacity: 0.75
                                font.family: root.contentFontFamily
                                font.pixelSize: Style.font.bodySmall
                                font.bold: true
                                width: parent.width
                                wrapMode: Text.WordWrap
                            }

                            Text {
                                text: "Terminals track what runs inside · games count too"
                                color: root.contentForeground
                                opacity: 0.4
                                font.family: root.contentFontFamily
                                font.pixelSize: Style.font.caption
                                width: parent.width
                                wrapMode: Text.WordWrap
                            }

                            Text {
                                text: "Right-click the bar for icon-only · gear for settings"
                                color: root.contentForeground
                                opacity: 0.4
                                font.family: root.contentFontFamily
                                font.pixelSize: Style.font.caption
                                width: parent.width
                                wrapMode: Text.WordWrap
                            }
                        }
                    }

                    // ---- Day view: donut page ↔ timeline page -------------------
                    // The timeline page shows only the strip, its legend
                    // and the experimental hourly chart; every other
                    // section stays exclusive to the main (donut) panel.
                    Item {
                        width: parent.width
                        height: dayViewContent.implicitHeight
                        implicitHeight: height

                        Column {
                            id: dayViewContent
                            width: parent.width
                            spacing: 0

                            // ---- Per-app donut + legend --------------------------------
                            Item {
                                width: parent.width
                                visible: root.dayView === "apps"
                                height: visible ? Math.max(root.ringSize, root.legendMaxHeight) : 0
                                implicitHeight: height

                                DonutChart {
                                    id: donutChart
                                    anchors.left: parent.left
                                    anchors.verticalCenter: parent.verticalCenter
                                    segments: root.segments
                                    sliceColors: root.sliceColors
                                    ringSize: root.ringSize
                                    activeDayLabel: root.activeDayLabel
                                    dayTotal: root.dayTotal
                                    foreground: root.contentForeground
                                    fontFamily: root.contentFontFamily
                                    accent: Color.accent
                                }

                                AppLegend {
                                    anchors.left: donutChart.right
                                    anchors.leftMargin: Style.space(16)
                                    anchors.right: parent.right
                                    anchors.verticalCenter: parent.verticalCenter
                                    height: root.legendMaxHeight
                                    rows: root.expanded ? root.fullApps : root.groupedApps
                                    expanded: root.expanded
                                    groupedCount: root.groupedCount
                                    sliceColors: root.sliceColors
                                    otherColor: root.otherColor
                                    foreground: root.contentForeground
                                    fontFamily: root.contentFontFamily
                                    accent: Color.accent
                                    maxHeight: root.legendMaxHeight
                                }
                            }

                            // ---- Timeline page: strip, legend, hourly rhythm ---------
                            Item {
                                width: parent.width
                                visible: root.dayView === "timeline"
                                height: visible ? timelinePage.implicitHeight : 0
                                implicitHeight: height

                                Column {
                                    id: timelinePage
                                    width: parent.width
                                    spacing: hourlyChart.visible ? Style.space(12) : 0

                                    DayTimeline {
                                        id: dayTimeline
                                        width: parent.width
                                        segments: root.daySpans ? root.daySpans.segments : []
                                        categories: root.daySpans ? root.daySpans.categories : []
                                        axis: root.daySpans ? root.daySpans.axis : []
                                        recordedMs: root.daySpans ? root.daySpans.recordedMs : 0
                                        partial: root.daySpans ? root.daySpans.partial : false
                                        showMore: root.expanded
                                        listMaxHeight: root.legendMaxHeight
                                        foreground: root.contentForeground
                                        fontFamily: root.contentFontFamily
                                        tipBackground: root.bar ? root.bar.background : Color.background
                                        dayTotal: root.dayTotal
                                        accent: Color.accent
                                        customCategories: root.customCategories
                                        categoryOverrideEntries: root.categoryOverrideEntries
                                        categoryNames: root.categoryNames
                                        onCategoryEditorRequested: {
                                            root.showCategoryEditor = !root.showCategoryEditor;
                                        }
                                        onCustomCategoryAdded: function (name, color) {
                                            root.addCustomCategory(name, color);
                                        }
                                        onCustomCategoryRemoved: function (name) {
                                            root.removeCustomCategory(name);
                                        }
                                        onCategoryOverrideAdded: function (app, category) {
                                            root.addCategoryOverride(app, category);
                                        }
                                        onCategoryOverrideRemoved: function (app) {
                                            root.removeCategoryOverride(app);
                                        }
                                    }

                                    PanelSeparator {
                                        width: parent.width
                                        visible: hourlyChart.visible
                                        height: visible ? 1 : 0
                                        foreground: root.contentForeground
                                        strength: 0.12
                                    }

                                    HourlyChart {
                                        id: hourlyChart
                                        width: parent.width
                                        hours: root.dayHours ? root.dayHours.hours : []
                                        maxMs: root.dayHours ? root.dayHours.maxMs : 0
                                        peakHour: root.dayHours ? root.dayHours.peakHour : -1
                                        accent: Color.accent
                                        foreground: root.contentForeground
                                        fontFamily: root.contentFontFamily
                                        tipBackground: root.bar ? root.bar.background : Color.background
                                    }
                                }
                            }
                        }
                    }

                    // ---- Week trend + insights (main panel SHOW MORE only) --------
                    Item {
                        width: parent.width
                        visible: root.expanded && root.dayView === "apps"
                        height: visible ? patternsColumn.implicitHeight : 0
                        implicitHeight: height

                        Column {
                            id: patternsColumn
                            width: parent.width
                            spacing: Style.space(10)

                            PanelSeparator {
                                width: parent.width
                                foreground: root.contentForeground
                                strength: 0.12
                            }

                            // Paginated Mon-Sun week bar graph; weekOffset 0 = current week.
                            WeekTrend {
                                foreground: root.contentForeground
                                fontFamily: root.contentFontFamily
                                tipBackground: root.bar ? root.bar.background : Color.background
                                accent: Color.accent
                                weekOffset: root.weekOffset
                                maxOffset: root.maxWeekOffset
                                hasPrevWeekData: root.hasPrevWeekData
                                visibleWeek: root.visibleWeek
                                recordWeek: root.recordWeek
                                showRecordTrophy: !root.hideRecordTrophy
                                weekTotalAsPct: root.weekTotalAsPct
                                visibleWeekTotalMs: root.visibleWeekTotalMs
                                axisTicks: root.axisTicks
                                axisMaxMs: root.axisMaxMs
                                activeDayKey: root.activeDayKey
                                recordColor: root.recordColor
                                hintMode: root.hintMode
                                onPrevWeekRequested: root.weekOffset = Math.min(root.maxWeekOffset, root.weekOffset + 1)
                                onNextWeekRequested: root.weekOffset = Math.max(0, root.weekOffset - 1)
                                onWeekTotalToggled: root.writeSetting("weekTotalAsPct", !root.weekTotalAsPct)
                                onDaySelected: function (key) {
                                    root.selectDay(key);
                                }
                            }

                            PanelSeparator {
                                visible: !root.hideDailyInsights
                                width: parent.width
                                foreground: root.contentForeground
                                strength: 0.12
                            }

                            InsightList {
                                visible: !root.hideDailyInsights
                                rows: root.insightRows
                                foreground: root.contentForeground
                                fontFamily: root.contentFontFamily
                                accent: Color.accent
                                urgent: Color.urgent
                            }
                        }
                    }
                }
            }
        }
    }

    // Floating category editor overlay.
    Item {
        anchors.fill: parent
        visible: root.showCategoryEditor
        z: 20

        Rectangle {
            anchors.fill: parent
            color: "#000000"
            opacity: 0.25
        }

        MouseArea {
            anchors.fill: parent
            onClicked: root.showCategoryEditor = false
        }

        Rectangle {
            id: categoryEditorCard
            width: Math.min(parent.width - Style.space(32), Style.space(340))
            anchors.horizontalCenter: parent.horizontalCenter
            anchors.top: parent.top
            anchors.topMargin: Style.space(72)
            radius: Style.space(10)
            color: root.bar ? Qt.lighter(root.bar.background, 1.15) : Color.background
            border.width: 1
            border.color: Qt.rgba(Color.accent.r, Color.accent.g, Color.accent.b, 0.35)
            implicitHeight: editorCol.implicitHeight + Style.space(28)

            // Eat clicks so backdrop doesn't close when interacting.
            MouseArea {
                anchors.fill: parent
            }

            Column {
                id: editorCol
                anchors.left: parent.left
                anchors.right: parent.right
                anchors.top: parent.top
                anchors.margins: Style.space(14)
                spacing: Style.space(10)

                Item {
                    width: parent.width
                    height: Math.max(editorTitle.implicitHeight, editorClose.implicitHeight)
                    Text {
                        id: editorTitle
                        text: "Categories"
                        color: root.contentForeground
                        opacity: 0.85
                        font.family: root.contentFontFamily
                        font.pixelSize: Style.font.body
                        font.bold: true
                        anchors.left: parent.left
                        anchors.verticalCenter: parent.verticalCenter
                    }
                    Text {
                        id: editorClose
                        text: "×"
                        color: root.contentForeground
                        opacity: 0.7
                        font.family: root.contentFontFamily
                        font.pixelSize: Style.font.body
                        anchors.right: parent.right
                        anchors.verticalCenter: parent.verticalCenter
                        MouseArea {
                            anchors.fill: parent
                            anchors.margins: -Style.space(6)
                            cursorShape: Qt.PointingHandCursor
                            onClicked: root.showCategoryEditor = false
                        }
                    }
                }

                Text {
                    text: "Your apps, you categorize"
                    color: root.contentForeground
                    opacity: 0.45
                    font.family: root.contentFontFamily
                    font.pixelSize: Style.font.caption
                }

                Row {
                    width: parent.width
                    spacing: Style.space(8)
                    Rectangle {
                        width: parent.width - catColorBox.width - addCatBtn.width - Style.space(16)
                        height: catInput.implicitHeight + Style.space(14)
                        radius: Style.space(6)
                        color: "transparent"
                        border.width: catInput.activeFocus ? 2 : 1
                        border.color: catInput.activeFocus ? Color.accent : Qt.rgba(root.contentForeground.r, root.contentForeground.g, root.contentForeground.b, 0.25)
                        TextInput {
                            id: catInput
                            KeyNavigation.tab: catColorInput
                            KeyNavigation.backtab: overrideAppInput
                            anchors.fill: parent
                            leftPadding: Style.space(8)
                            rightPadding: Style.space(8)
                            verticalAlignment: TextInput.AlignVCenter
                            color: root.contentForeground
                            selectionColor: Qt.rgba(Color.accent.r, Color.accent.g, Color.accent.b, 0.35)
                            selectedTextColor: root.contentForeground
                            font.family: root.contentFontFamily
                            font.pixelSize: Style.font.bodySmall
                            selectByMouse: true
                            clip: true
                            onAccepted: {
                                var v = text.trim();
                                var c = catColorInput.text.trim();
                                if (v !== "") {
                                    root.addCustomCategory(v, c);
                                    text = "";
                                    catColorInput.text = "";
                                    catInput.focus = false;
                                }
                            }
                        }
                        Text {
                            anchors.fill: catInput
                            anchors.leftMargin: Style.space(8)
                            verticalAlignment: Text.AlignVCenter
                            visible: !catInput.text && !catInput.activeFocus
                            text: "New category name"
                            color: root.contentForeground
                            opacity: 0.3
                            font.family: root.contentFontFamily
                            font.pixelSize: Style.font.bodySmall
                        }
                        MouseArea {
                            anchors.fill: parent
                            acceptedButtons: Qt.NoButton
                            hoverEnabled: true
                            cursorShape: Qt.IBeamCursor
                        }
                    }
                    Rectangle {
                        id: catColorBox
                        width: Style.space(80)
                        height: catColorInput.implicitHeight + Style.space(14)
                        radius: Style.space(6)
                        color: "transparent"
                        border.width: catColorInput.activeFocus ? 2 : 1
                        border.color: catColorInput.activeFocus ? Color.accent : Qt.rgba(root.contentForeground.r, root.contentForeground.g, root.contentForeground.b, 0.25)
                        TextInput {
                            id: catColorInput
                            KeyNavigation.tab: overrideAppInput
                            KeyNavigation.backtab: catInput
                            anchors.fill: parent
                            leftPadding: Style.space(8)
                            rightPadding: Style.space(8)
                            verticalAlignment: TextInput.AlignVCenter
                            color: root.contentForeground
                            selectionColor: Qt.rgba(Color.accent.r, Color.accent.g, Color.accent.b, 0.35)
                            selectedTextColor: root.contentForeground
                            font.family: root.contentFontFamily
                            font.pixelSize: Style.font.bodySmall
                            selectByMouse: true
                            clip: true
                            onAccepted: {
                                var v = catInput.text.trim();
                                var c = catColorInput.text.trim();
                                if (v !== "") {
                                    root.addCustomCategory(v, c);
                                    catInput.text = "";
                                    catColorInput.text = "";
                                    catColorInput.focus = false;
                                }
                            }
                        }
                        Text {
                            anchors.fill: catColorInput
                            anchors.leftMargin: Style.space(8)
                            verticalAlignment: Text.AlignVCenter
                            visible: !catColorInput.text && !catColorInput.activeFocus
                            text: "#color"
                            color: root.contentForeground
                            opacity: 0.3
                            font.family: root.contentFontFamily
                            font.pixelSize: Style.font.bodySmall
                        }
                        MouseArea {
                            anchors.fill: parent
                            acceptedButtons: Qt.NoButton
                            hoverEnabled: true
                            cursorShape: Qt.IBeamCursor
                        }
                    }
                    Rectangle {
                        id: addCatBtn
                        width: addCatText.implicitWidth + Style.space(16)
                        height: catInput.implicitHeight + Style.space(14)
                        radius: Style.space(6)
                        color: Qt.rgba(root.contentForeground.r, root.contentForeground.g, root.contentForeground.b, 0.08)
                        border.width: 1
                        border.color: Qt.rgba(root.contentForeground.r, root.contentForeground.g, root.contentForeground.b, 0.12)
                        Text {
                            id: addCatText
                            anchors.centerIn: parent
                            text: "ADD"
                            color: root.contentForeground
                            opacity: 0.75
                            font.family: root.contentFontFamily
                            font.pixelSize: Style.font.caption
                            font.bold: true
                        }
                        MouseArea {
                            anchors.fill: parent
                            cursorShape: Qt.PointingHandCursor
                            onClicked: {
                                var v = catInput.text.trim();
                                var c = catColorInput.text.trim();
                                if (v !== "") {
                                    root.addCustomCategory(v, c);
                                    catInput.text = "";
                                    catColorInput.text = "";
                                }
                            }
                        }
                    }
                }

                Repeater {
                    model: root.categoryNames
                    Item {
                        id: catRow
                        required property var modelData
                        width: editorCol.width
                        height: Math.max(catName.implicitHeight, removeCat.implicitHeight)
                        Text {
                            id: removeCat
                            text: "\u00D7"
                            color: root.contentForeground
                            opacity: 0.6
                            font.family: root.contentFontFamily
                            font.pixelSize: Style.fontPx(1.4)
                            font.bold: true
                            anchors.left: parent.left
                            anchors.verticalCenter: parent.verticalCenter
                        }
                        Text {
                            id: catName
                            text: String(catRow.modelData)
                            color: root.contentForeground
                            opacity: 0.8
                            font.family: root.contentFontFamily
                            font.pixelSize: Style.font.bodySmall
                            anchors.left: removeCat.right
                            anchors.leftMargin: Style.space(8)
                            anchors.verticalCenter: parent.verticalCenter
                        }
                        MouseArea {
                            anchors.fill: removeCat
                            anchors.margins: -Style.space(6)
                            cursorShape: Qt.PointingHandCursor
                            onClicked: root.removeCustomCategory(String(catRow.modelData))
                        }
                    }
                }

                Rectangle {
                    width: parent.width
                    height: 1
                    color: root.contentForeground
                    opacity: 0.1
                }

                Text {
                    text: "Assign app to category"
                    color: root.contentForeground
                    opacity: 0.5
                    font.family: root.contentFontFamily
                    font.pixelSize: Style.font.caption
                }

                Row {
                    width: parent.width
                    spacing: Style.space(8)
                    Rectangle {
                        width: (parent.width - addOverrideBtn.width - Style.space(16)) / 2
                        height: overrideAppInput.implicitHeight + Style.space(14)
                        radius: Style.space(6)
                        color: "transparent"
                        border.width: overrideAppInput.activeFocus ? 2 : 1
                        border.color: overrideAppInput.activeFocus ? Color.accent : Qt.rgba(root.contentForeground.r, root.contentForeground.g, root.contentForeground.b, 0.25)
                        TextInput {
                            id: overrideAppInput
                            KeyNavigation.tab: catInput
                            KeyNavigation.backtab: catColorInput
                            anchors.fill: parent
                            leftPadding: Style.space(8)
                            rightPadding: Style.space(8)
                            verticalAlignment: TextInput.AlignVCenter
                            color: root.contentForeground
                            selectionColor: Qt.rgba(Color.accent.r, Color.accent.g, Color.accent.b, 0.35)
                            selectedTextColor: root.contentForeground
                            font.family: root.contentFontFamily
                            font.pixelSize: Style.font.bodySmall
                            selectByMouse: true
                            clip: true
                        }
                        Text {
                            anchors.fill: overrideAppInput
                            anchors.leftMargin: Style.space(8)
                            verticalAlignment: Text.AlignVCenter
                            visible: !overrideAppInput.text && !overrideAppInput.activeFocus
                            text: "App name"
                            color: root.contentForeground
                            opacity: 0.3
                            font.family: root.contentFontFamily
                            font.pixelSize: Style.font.bodySmall
                        }
                        MouseArea {
                            anchors.fill: parent
                            acceptedButtons: Qt.NoButton
                            hoverEnabled: true
                            cursorShape: Qt.IBeamCursor
                        }
                    }
                    Rectangle {
                        id: catPicker
                        property bool open: false
                        property string selected: ""
                        width: (parent.width - addOverrideBtn.width - Style.space(16)) / 2
                        height: overrideAppInput.implicitHeight + Style.space(14)
                        radius: Style.space(6)
                        color: "transparent"
                        border.width: catPicker.open ? 2 : 1
                        border.color: catPicker.open ? Color.accent : Qt.rgba(root.contentForeground.r, root.contentForeground.g, root.contentForeground.b, 0.25)
                        Text {
                            anchors.left: parent.left
                            anchors.leftMargin: Style.space(8)
                            anchors.right: parent.right
                            anchors.rightMargin: Style.space(8)
                            anchors.verticalCenter: parent.verticalCenter
                            text: catPicker.selected !== "" ? catPicker.selected : "Category ▾"
                            color: root.contentForeground
                            opacity: catPicker.selected !== "" ? 0.8 : 0.35
                            font.family: root.contentFontFamily
                            font.pixelSize: Style.font.bodySmall
                            elide: Text.ElideRight
                        }
                        MouseArea {
                            anchors.fill: parent
                            hoverEnabled: true
                            cursorShape: Qt.PointingHandCursor
                            onClicked: catPicker.open = !catPicker.open
                        }
                    }
                    Rectangle {
                        id: addOverrideBtn
                        width: addOverrideText.implicitWidth + Style.space(16)
                        height: overrideAppInput.implicitHeight + Style.space(14)
                        radius: Style.space(6)
                        color: Qt.rgba(root.contentForeground.r, root.contentForeground.g, root.contentForeground.b, 0.08)
                        border.width: 1
                        border.color: Qt.rgba(root.contentForeground.r, root.contentForeground.g, root.contentForeground.b, 0.12)
                        Text {
                            id: addOverrideText
                            anchors.centerIn: parent
                            text: "ADD"
                            color: root.contentForeground
                            opacity: 0.75
                            font.family: root.contentFontFamily
                            font.pixelSize: Style.font.caption
                            font.bold: true
                        }
                        MouseArea {
                            anchors.fill: parent
                            cursorShape: Qt.PointingHandCursor
                            onClicked: {
                                var a = overrideAppInput.text.trim();
                                var c = catPicker.selected;
                                if (a !== "" && c !== "") {
                                    root.addCategoryOverride(a, c);
                                    overrideAppInput.text = "";
                                    catPicker.selected = "";
                                    catPicker.open = false;
                                }
                            }
                        }
                    }
                }

                Column {
                    width: parent.width
                    spacing: Style.space(2)
                    visible: catPicker.open
                    Text {
                        visible: !root.categoryNames || root.categoryNames.length === 0
                        text: "No categories yet"
                        color: root.contentForeground
                        opacity: 0.4
                        font.family: root.contentFontFamily
                        font.pixelSize: Style.font.caption
                        font.italic: true
                    }
                    Repeater {
                        model: root.categoryNames
                        Rectangle {
                            id: catPickRow
                            required property var modelData
                            width: editorCol.width
                            height: Style.space(24)
                            radius: Style.space(4)
                            color: catPicker.selected === String(catPickRow.modelData) ? Qt.rgba(root.contentForeground.r, root.contentForeground.g, root.contentForeground.b, 0.14) : Qt.rgba(root.contentForeground.r, root.contentForeground.g, root.contentForeground.b, 0.05)
                            Text {
                                anchors.left: parent.left
                                anchors.leftMargin: Style.space(8)
                                anchors.verticalCenter: parent.verticalCenter
                                text: String(catPickRow.modelData)
                                color: root.contentForeground
                                opacity: 0.8
                                font.family: root.contentFontFamily
                                font.pixelSize: Style.font.caption
                            }
                            MouseArea {
                                anchors.fill: parent
                                hoverEnabled: true
                                cursorShape: Qt.PointingHandCursor
                                onClicked: {
                                    catPicker.selected = String(catPickRow.modelData);
                                    catPicker.open = false;
                                }
                            }
                        }
                    }
                }

                Repeater {
                    model: root.categoryOverrideEntries
                    Item {
                        id: overrideRow
                        required property var modelData
                        width: editorCol.width
                        height: Math.max(overrideName.implicitHeight, removeOverride.implicitHeight)
                        Text {
                            id: removeOverride
                            text: "\u00D7"
                            color: root.contentForeground
                            opacity: 0.6
                            font.family: root.contentFontFamily
                            font.pixelSize: Style.fontPx(1.4)
                            font.bold: true
                            anchors.left: parent.left
                            anchors.verticalCenter: parent.verticalCenter
                        }
                        Text {
                            id: overrideName
                            text: overrideRow.modelData.app + " → " + overrideRow.modelData.category
                            color: root.contentForeground
                            opacity: 0.75
                            font.family: root.contentFontFamily
                            font.pixelSize: Style.font.bodySmall
                            anchors.left: removeOverride.right
                            anchors.leftMargin: Style.space(8)
                            anchors.right: parent.right
                            anchors.verticalCenter: parent.verticalCenter
                            elide: Text.ElideRight
                        }
                        MouseArea {
                            anchors.fill: removeOverride
                            anchors.margins: -Style.space(6)
                            cursorShape: Qt.PointingHandCursor
                            onClicked: root.removeCategoryOverride(overrideRow.modelData.app)
                        }
                    }
                }
            }
        }
    }
    // Reset to live today on dismiss (week-total mode persists).
    Connections {
        target: root.controller
        function onOpenChanged() {
            if (!root.controller.open) {
                root.hintMode = false;
                root.showCategoryEditor = false;
                root.selectedKey = "";
                root.openCalendar(false);
                root.weekOffset = 0;
                root.currentYearOffset = 0;
                root.openConfig(false);
                donutChart.clearHover();
            }
        }
    }
}
