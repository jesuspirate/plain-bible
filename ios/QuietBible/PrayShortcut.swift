import UIKit

/// "Pray" when you hold the app icon (on a Mac, in the Dock icon's menu):
/// the prayer screen opens already listening, as the Home Screen widget's 🙏
/// does (quietbible://pray, BibleViewController.openWidgetLink).
///
/// Set from here rather than in Info.plist, so its name can follow the
/// language picked in the app (src/app.tsx hands it over), not only the
/// three the app itself is translated into.
enum PrayShortcut {
    static let type = "com.myquietbible.ios.pray"
    static let link = URL(string: "quietbible://pray")!
    private static let nameKey = "prayShortcutName"

    /// At launch: the name last handed over, or "Pray" in the phone's language.
    static func setUpOnce() {
        let saved = UserDefaults.standard.string(forKey: nameKey)
        apply(saved ?? String(localized: "Pray"))
    }

    /// From the web app: "Pray" in the app's language.
    static func name(_ word: String) {
        let word = word.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !word.isEmpty, word.count <= 40, word != UserDefaults.standard.string(forKey: nameKey) else { return }
        UserDefaults.standard.set(word, forKey: nameKey)
        DispatchQueue.main.async { apply(word) }
    }

    private static func apply(_ title: String) {
        UIApplication.shared.shortcutItems = [
            UIApplicationShortcutItem(type: type, localizedTitle: title, localizedSubtitle: nil,
                                      icon: UIApplicationShortcutIcon(templateImageName: "PrayShortcut"), userInfo: nil)
        ]
    }
}
