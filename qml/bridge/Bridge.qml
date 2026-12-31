pragma Singleton

import QtQuick

// Published by Service.qml so the bar widget and panel can reach the
// live service when bar.shell.serviceFor() is unavailable (third-party
// bars). Stock Omarchy bar still uses the injected host path.
QtObject {
    property var service: null
}
