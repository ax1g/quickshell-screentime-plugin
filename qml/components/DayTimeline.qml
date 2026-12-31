import QtQuick
import qs.Commons
import "../../js/Model.js" as Model

// Day timeline: one bar per focus span at its real clock position on a
// 00:00–24:00 axis, colored by category, with exact times on hover.
// Gaps are honest: lock and untracked time leave the track empty.
// Spans record from this version on, so older days keep totals only.
// Outer-id reads are idiomatic in delegates; muted for the linter.
// qmllint disable unqualified

Column {
    id: root
    required property var segments
    required property var categories
    required property var axis
    required property double dayTotal
    required property double recordedMs
    required property bool partial
    required property bool showMore
    required property real listMaxHeight
    required property color foreground
    required property string fontFamily
    required property color tipBackground
    property color accent: root.foreground
    property var customCategories: []
    property var categoryOverrideEntries: []
    property var categoryNames: []
    property bool showEditor: false

    signal categoryEditorRequested
    signal customCategoryAdded(string name, string color)
    signal customCategoryRemoved(string name)
    signal categoryOverrideAdded(string app, string category)
    signal categoryOverrideRemoved(string app)

    width: parent.width
    spacing: Style.space(8)

    Row {
        width: parent.width

        Text {
            id: timelineTitle
            text: "DAY TIMELINE"
            color: root.foreground
            opacity: 0.45
            font.family: root.fontFamily
            font.pixelSize: Style.font.caption
            font.bold: true
            font.letterSpacing: 1.5
        }

        Item {
            width: parent.width - timelineTitle.width - dayTotalLabel.width
            height: parent.height
        }

        Text {
            id: dayTotalLabel
            text: Model.fmt(root.dayTotal)
            color: root.foreground
            opacity: 0.6
            font.family: root.fontFamily
            font.pixelSize: Style.font.caption
            font.bold: true
        }
    }

    Rectangle {
        id: strip
        width: parent.width
        height: Style.space(36)
        // Square track by design: the strip spans the full session width,
        // so rounded ends would fake padding where time is recorded.
        radius: 0
        clip: true
        color: Qt.rgba(root.foreground.r, root.foreground.g, root.foreground.b, 0.10)

        // Subtle guide lines at the day-quarter marks.
        Repeater {
            model: [0, 0.25, 0.5, 0.75, 1]

            Rectangle {
                required property var modelData
                x: Math.max(0, Math.min(strip.width - 1, strip.width * Number(modelData)))
                width: 1
                height: strip.height
                color: root.foreground
                opacity: 0.12
            }
        }

        Repeater {
            model: root.segments

            Rectangle {
                id: segment
                required property var modelData
                x: strip.width * Number(modelData.startFrac || 0)
                width: Math.max(2, strip.width * (Number(modelData.endFrac || 0) - Number(modelData.startFrac || 0)))
                height: strip.height
                color: modelData.color || "transparent"

                MouseArea {
                    id: segmentMouse
                    anchors.fill: parent
                    hoverEnabled: true
                    cursorShape: Qt.PointingHandCursor
                }

                // Exact app and clock range on dwell.
                ScreenTip {
                    foreground: root.foreground
                    fontFamily: root.fontFamily
                    tipBackground: root.tipBackground

                    hovered: segmentMouse.containsMouse
                    tipText: segment.modelData.category + " \u00b7 " + Model.displayName(segment.modelData.app) + " \u00b7 " + Model.fmtClock(segment.modelData.start) + "\u2013" + Model.fmtClock(segment.modelData.end) + " \u00b7 " + Model.fmt(segment.modelData.ms)
                }
            }
        }
    }

    // Session axis under the track; edge labels clamp inside.
    Item {
        id: axis
        width: parent.width
        height: axisLabel0.implicitHeight

        Repeater {
            model: root.axis

            Text {
                id: axisLabel
                required property var modelData
                text: modelData.label
                color: root.foreground
                opacity: 0.4
                font.family: root.fontFamily
                font.pixelSize: Style.font.caption
                width: implicitWidth
                x: Math.max(0, Math.min(axis.width - width, axis.width * Number(modelData.frac || 0) - width / 2))
            }
        }

        // Named for the axis height above; hidden, never painted.
        Text {
            id: axisLabel0
            visible: false
            text: "00:00"
            font.family: root.fontFamily
            font.pixelSize: Style.font.caption
        }
    }

    // Older days carry totals but no timestamps. Say so plainly instead
    // of letting a short recorded strip masquerade as the whole day.
    Text {
        visible: root.partial
        width: parent.width
        text: "Only " + Model.fmt(root.recordedMs) + " of " + Model.fmt(root.dayTotal) + " has timing details; earlier time has no timestamps"
        color: root.foreground
        opacity: 0.5
        font.family: root.fontFamily
        font.pixelSize: Style.font.caption
        wrapMode: Text.WordWrap
    }

    // One collapsible row per category present in the spans,
    // most-used first; expanding reveals the per-site rows underneath,
    // most-used first. SHOW MORE opens every category and SHOW LESS
    // collapses them all; individual clicks still toggle one row.
    // Expansion is local display state and never touches recorded spans.
    property var expanded: ({})

    // A mode change clears per-row overrides so SHOW LESS always closes
    // everything opened under SHOW MORE.
    onShowMoreChanged: {
        root.expanded = ({});
        categoryScroll.contentY = 0;
    }
    onCategoriesChanged: categoryScroll.contentY = 0

    function toggleCategory(name) {
        var next = Object.assign({}, root.expanded);
        next[name] = !root.isExpanded(name);
        root.expanded = next;
    }

    function isExpanded(name) {
        if (root.expanded && Object.prototype.hasOwnProperty.call(root.expanded, name))
            return root.expanded[name] === true;
        return root.showMore === true;
    }

    Rectangle {
        width: parent.width
        height: 1
        color: root.foreground
        opacity: 0.12
    }

    Item {
        width: parent.width
        height: Math.max(categoriesTitleCol.implicitHeight, categoryToggleBtn.implicitHeight)

        Column {
            id: categoriesTitleCol
            anchors.left: parent.left
            anchors.verticalCenter: parent.verticalCenter
            spacing: Style.space(2)

            Text {
                text: "CATEGORIES"
                color: root.foreground
                opacity: 0.75
                font.family: root.fontFamily
                font.pixelSize: Style.font.bodySmall
                font.bold: true
                font.letterSpacing: 1.5
            }

            Text {
                text: "Your apps, you categorize"
                color: root.foreground
                opacity: 0.45
                font.family: root.fontFamily
                font.pixelSize: Style.font.caption
            }
        }

        Rectangle {
            id: categoryToggleBtn
            width: Style.space(28)
            height: Style.space(28)
            radius: Style.space(6)
            color: Qt.rgba(root.foreground.r, root.foreground.g, root.foreground.b, root.showEditor ? 0.14 : 0.08)
            border.width: 1
            border.color: Qt.rgba(root.foreground.r, root.foreground.g, root.foreground.b, 0.14)
            anchors.right: parent.right
            anchors.verticalCenter: parent.verticalCenter

            Text {
                anchors.centerIn: parent
                text: root.showEditor ? "−" : "+"
                color: root.foreground
                opacity: 0.85
                font.family: root.fontFamily
                font.pixelSize: Style.font.body
                font.bold: true
            }

            MouseArea {
                anchors.fill: parent
                hoverEnabled: true
                cursorShape: Qt.PointingHandCursor
                onClicked: root.categoryEditorRequested()
            }
        }
    }

    Item {
        id: categoryList
        width: parent.width
        height: root.listMaxHeight
        visible: root.categories.length > 0

        // Restart at the top when the model or expansion mode swaps.
        onVisibleChanged: categoryScroll.contentY = 0

        Flickable {
            id: categoryScroll
            anchors.fill: parent
            clip: true
            contentWidth: width
            contentHeight: categoryColumn.implicitHeight
            interactive: contentHeight > height
            flickableDirection: Flickable.VerticalFlick
            boundsBehavior: Flickable.StopAtBounds

            Column {
                id: categoryColumn
                width: parent.width - Style.space(8)
                spacing: Style.space(4)

                Repeater {
                    model: root.categories

                    Column {
                        id: catDelegate
                        required property var modelData
                        width: parent.width
                        spacing: Style.space(2)

                        Item {
                            id: legendRow
                            width: parent.width
                            height: Math.max(expandGlyph.implicitHeight, legendLabel.implicitHeight)

                            Text {
                                id: expandGlyph
                                text: root.isExpanded(catDelegate.modelData.category) ? "▼" : "▶"
                                color: root.foreground
                                opacity: 0.6
                                font.family: root.fontFamily
                                font.pixelSize: Style.font.caption
                                anchors.left: parent.left
                                anchors.verticalCenter: parent.verticalCenter
                            }

                            Rectangle {
                                id: dot
                                width: Style.space(8)
                                height: Style.space(8)
                                radius: Style.space(4)
                                color: catDelegate.modelData.color || "transparent"
                                anchors.left: expandGlyph.right
                                anchors.leftMargin: Style.space(8)
                                anchors.verticalCenter: parent.verticalCenter
                            }

                            Text {
                                id: legendLabel
                                text: catDelegate.modelData.category
                                color: root.foreground
                                opacity: 0.75
                                font.family: root.fontFamily
                                font.pixelSize: Style.font.bodySmall
                                anchors.left: dot.right
                                anchors.leftMargin: Style.space(8)
                                anchors.right: legendTime.left
                                anchors.rightMargin: Style.space(8)
                                anchors.verticalCenter: parent.verticalCenter
                                elide: Text.ElideRight
                            }

                            Text {
                                id: legendTime
                                text: Model.fmt(catDelegate.modelData.ms)
                                color: root.foreground
                                opacity: 0.45
                                font.family: root.fontFamily
                                font.pixelSize: Style.font.caption
                                anchors.right: parent.right
                                anchors.verticalCenter: parent.verticalCenter
                            }

                            MouseArea {
                                anchors.fill: parent
                                hoverEnabled: true
                                cursorShape: Qt.PointingHandCursor
                                onClicked: root.toggleCategory(catDelegate.modelData.category)
                            }
                        }

                        Repeater {
                            model: root.isExpanded(catDelegate.modelData.category) ? catDelegate.modelData.apps : []

                            Item {
                                required property var modelData
                                width: parent.width
                                height: Math.max(appDot.height, appLabel.implicitHeight)

                                Rectangle {
                                    id: appDot
                                    width: Style.space(6)
                                    height: Style.space(6)
                                    radius: Style.space(3)
                                    color: catDelegate.modelData.color || "transparent"
                                    anchors.left: parent.left
                                    anchors.leftMargin: Style.space(16)
                                    anchors.verticalCenter: parent.verticalCenter
                                }

                                Text {
                                    id: appLabel
                                    text: Model.displayName(modelData.app)
                                    color: root.foreground
                                    opacity: 0.75
                                    font.family: root.fontFamily
                                    font.pixelSize: Style.font.bodySmall
                                    anchors.left: appDot.right
                                    anchors.leftMargin: Style.space(8)
                                    anchors.right: appTime.left
                                    anchors.rightMargin: Style.space(8)
                                    anchors.verticalCenter: parent.verticalCenter
                                    elide: Text.ElideRight
                                }

                                Text {
                                    id: appTime
                                    text: Model.fmt(modelData.ms)
                                    color: root.foreground
                                    opacity: 0.45
                                    font.family: root.fontFamily
                                    font.pixelSize: Style.font.caption
                                    anchors.right: parent.right
                                    anchors.verticalCenter: parent.verticalCenter
                                }
                            }
                        }

                        Text {
                            visible: root.isExpanded(catDelegate.modelData.category) && (!catDelegate.modelData.apps || catDelegate.modelData.apps.length === 0)
                            text: "No apps yet"
                            color: root.foreground
                            opacity: 0.35
                            font.family: root.fontFamily
                            font.pixelSize: Style.font.caption
                            font.italic: true
                            leftPadding: Style.space(16)
                        }
                    }
                }
            }
        }

        // Thin scrollbar indicator on the right edge.
        Rectangle {
            property real ratio: categoryScroll.contentHeight > 0 ? categoryScroll.height / categoryScroll.contentHeight : 0
            visible: categoryScroll.contentHeight > categoryScroll.height
            width: 2
            height: Math.max(Style.space(16), categoryScroll.height * ratio)
            radius: width / 2
            color: root.foreground
            opacity: 0.25
            anchors.right: categoryScroll.right
            y: categoryScroll.y + (categoryScroll.height - height) * (categoryScroll.contentHeight > categoryScroll.height ? categoryScroll.contentY / (categoryScroll.contentHeight - categoryScroll.height) : 0)
        }
    }

    // Span-less days (older history, empty days) keep totals only.
    Text {
        visible: root.categories.length === 0
        text: "Timeline records from here on — earlier time keeps totals only"
        color: root.foreground
        opacity: 0.4
        font.family: root.fontFamily
        font.pixelSize: Style.font.caption
        width: parent.width
        wrapMode: Text.WordWrap
    }
}
