import UIKit
import UserNotifications
import WebKit

/// Circle notifications in the iPhone app: "Something new in Family".
///
/// The website's own notifications (web push) don't exist inside an app, so
/// here they come through Apple's push. The web app asks for this phone's
/// push address when "Notify me" is turned on in a circle, and gives it to
/// the sync service, which only ever says which circle has something new.
/// The circle's name is put in on the phone (QuietBibleNotify), from the
/// copy the web app hands over here.
final class Notify: NSObject, UNUserNotificationCenterDelegate {
    static let shared = Notify()
    /// Posted with the circle's id when its notification is tapped.
    static let opened = Notification.Name("QuietBibleCircleOpened")
    /// Posted when one arrives while the app is open.
    static let arrived = Notification.Name("QuietBibleCircleNews")

    private var token: String?
    private var waiting: [(String?) -> Void] = []
    /// A notification tapped before the page was up.
    private(set) var pending: String?

    #if DEBUG
    private static let server = "sandbox"
    #else
    private static let server = "production"
    #endif

    func start() {
        UNUserNotificationCenter.current().delegate = self
        // Already allowed: the address can change, so ask for it at every start.
        UNUserNotificationCenter.current().getNotificationSettings { s in
            if s.authorizationStatus == .authorized {
                DispatchQueue.main.async { UIApplication.shared.registerForRemoteNotifications() }
            }
        }
    }

    func takePending() -> String? {
        defer { pending = nil }
        return pending
    }

    // MARK: This phone's push address

    /// ["apns": token, "env": server], "denied" when notifications are off
    /// in the iPhone's settings, or nil. `ask`: may show "Allow notifications?".
    func register(ask: Bool, done: @escaping (Any?) -> Void) {
        let center = UNUserNotificationCenter.current()
        center.getNotificationSettings { s in
            switch s.authorizationStatus {
            case .denied:
                DispatchQueue.main.async { done("denied") }
            case .notDetermined:
                guard ask else { return DispatchQueue.main.async { done(nil) } }
                // Quiet by design: a banner, no sound, no number on the icon.
                center.requestAuthorization(options: [.alert]) { ok, _ in
                    DispatchQueue.main.async { ok ? self.address(done) : done("denied") }
                }
            default:
                DispatchQueue.main.async { self.address(done) }
            }
        }
    }

    private func address(_ done: @escaping (Any?) -> Void) {
        let reply: (String?) -> Void = { t in done(t.map { ["apns": $0, "env": Self.server] }) }
        if let token { return reply(token) }
        waiting.append(reply)
        UIApplication.shared.registerForRemoteNotifications()
        // Apple didn't answer (no connection): don't leave the switch spinning.
        DispatchQueue.main.asyncAfter(deadline: .now() + 15) { [weak self] in
            guard let self, self.token == nil else { return }
            self.answer(nil)
        }
    }

    private func answer(_ t: String?) {
        let all = waiting
        waiting = []
        all.forEach { $0(t) }
    }

    func registered(_ data: Data) {
        token = data.map { String(format: "%02x", $0) }.joined()
        answer(token)
    }

    func failed() { answer(nil) }

    // MARK: Notifications

    /// Looking at the circle: its notification has been read.
    func clear(_ circle: String) {
        let center = UNUserNotificationCenter.current()
        center.getDeliveredNotifications { all in
            let ids = all.filter { ($0.request.content.userInfo["c"] as? String) == circle }.map(\.request.identifier)
            if !ids.isEmpty { center.removeDeliveredNotifications(withIdentifiers: ids) }
        }
    }

    /// One arrives while the app is open: show it, and let the page light its dot.
    /// The prayer reminder isn't shown then: you're already here.
    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification,
                                withCompletionHandler done: @escaping (UNNotificationPresentationOptions) -> Void) {
        if notification.request.identifier == PrayerNudge.id { return done([]) }
        NotificationCenter.default.post(name: Self.arrived, object: nil)
        done([.banner, .list])
    }

    /// Tapped: open that circle. The prayer reminder opens prayer, or
    /// Pray for me from its button.
    func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
                                withCompletionHandler done: @escaping () -> Void) {
        if response.notification.request.identifier == PrayerNudge.id {
            pending = response.actionIdentifier == PrayerNudge.carryAction ? PrayerNudge.toCarry : PrayerNudge.toPray
        } else {
            let c = response.notification.request.content.userInfo["c"] as? String ?? ""
            pending = SharedCircles.safe(c) ? c : ""
        }
        NotificationCenter.default.post(name: Self.opened, object: nil)
        done()
    }
}

/// The gentle prayer reminder, only for those who turn it on (Settings, in
/// the web app). The phone sets it by itself: once, two days after the last
/// prayer, at the hour of that prayer, and never again until the next
/// prayer moves it. Nothing about prayer leaves the phone, and no server
/// is asked to send it. Its words come from the web app, in its language.
enum PrayerNudge {
    static let id = "prayer-nudge"
    static let category = "prayer-nudge"
    static let carryAction = "carry"
    /// What a tap opens (Notify.pending; never a circle id, which has no "@").
    static let toPray = "@pray", toCarry = "@carry"
    private static let onKey = "nudgeOn", forKey = "nudgedFor"
    static let gap: TimeInterval = 2 * 24 * 3600

    static var on: Bool { UserDefaults.standard.bool(forKey: onKey) }

    /// From the web app: on or off, when the last prayer was (ms), and the words.
    /// Replies "on", "off", or "denied" when notifications are off for the app.
    static func set(_ body: [String: Any], done: @escaping (Any?) -> Void) {
        let want = body["on"] as? Bool ?? false
        let last = (body["last"] as? Double ?? 0) / 1000
        func clip(_ k: String, _ fallback: String) -> String {
            let w = (body[k] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            return w.isEmpty || w.count > 120 ? fallback : w
        }
        let words = (title: clip("title", "A quiet moment to pray?"), text: clip("text", "Whenever you’re ready, He’s listening."),
                     carry: body["carry"] is String ? clip("carry", "Pray for me") : nil)
        let center = UNUserNotificationCenter.current()
        guard want else {
            UserDefaults.standard.set(false, forKey: onKey)
            center.removePendingNotificationRequests(withIdentifiers: [id])
            return DispatchQueue.main.async { done("off") }
        }
        center.getNotificationSettings { s in
            let go = {
                UserDefaults.standard.set(true, forKey: onKey)
                schedule(last: last, words: words)
                DispatchQueue.main.async { done("on") }
            }
            switch s.authorizationStatus {
            case .denied:
                DispatchQueue.main.async { done("denied") }
            case .notDetermined:
                guard body["ask"] as? Bool ?? false else { return DispatchQueue.main.async { done("off") } }
                // Quiet, as circle notifications: a banner, no sound, no number on the icon.
                center.requestAuthorization(options: [.alert]) { ok, _ in ok ? go() : DispatchQueue.main.async { done("denied") } }
            default:
                go()
            }
        }
    }

    private static func schedule(last: TimeInterval, words: (title: String, text: String, carry: String?)) {
        let center = UNUserNotificationCenter.current()
        center.removePendingNotificationRequests(withIdentifiers: [id])
        guard last > 0 else { return } // never prayed here yet: nothing to come back to
        let now = Date().timeIntervalSince1970
        var when = last + gap
        if when <= now {
            // Turned on long after the last prayer: once, at that hour, from
            // tomorrow on at the latest. Already reminded for it: never again.
            if UserDefaults.standard.double(forKey: forKey) == last { return }
            when = last
            while when <= now + 3600 { when += 24 * 3600 }
        }
        UserDefaults.standard.set(last, forKey: forKey)

        var actions: [UNNotificationAction] = []
        if let carry = words.carry { actions.append(UNNotificationAction(identifier: carryAction, title: carry, options: [.foreground])) }
        // Only the reminder uses a category, so it's the only one set.
        center.setNotificationCategories([UNNotificationCategory(identifier: category, actions: actions, intentIdentifiers: [])])

        let content = UNMutableNotificationContent()
        content.title = words.title
        content.body = words.text
        content.categoryIdentifier = category
        content.threadIdentifier = id
        let parts = Calendar.current.dateComponents([.year, .month, .day, .hour, .minute], from: Date(timeIntervalSince1970: when))
        center.add(UNNotificationRequest(identifier: id, content: content,
                                         trigger: UNCalendarNotificationTrigger(dateMatching: parts, repeats: false)))
    }
}

/// What the web app asks of the app (src/lib/nativeNotify.ts).
final class NotifyBridge: NSObject, WKScriptMessageHandlerWithReply {
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler: @escaping (Any?, String?) -> Void) {
        guard message.frameInfo.isMainFrame, message.frameInfo.securityOrigin.host == BibleViewController.host,
              let body = message.body as? [String: Any], let op = body["op"] as? String else {
            return replyHandler(nil, "no")
        }
        switch op {
        case "register":
            Notify.shared.register(ask: body["ask"] as? Bool ?? false) { replyHandler($0, nil) }
        case "clear":
            if let c = body["c"] as? String, SharedCircles.safe(c) { Notify.shared.clear(c) }
            replyHandler(true, nil)
        case "names":
            // The circles' names and the notification's words, in the app's language.
            if let names = body["names"] as? [String: String] {
                SharedCircles.names = names.filter { SharedCircles.safe($0.key) && $0.value.count <= 80 }
            }
            if let words = body["words"] as? [String: String] {
                SharedCircles.words = words.filter { ["title", "other", "carry", "help", "helpOther"].contains($0.key) && $0.value.count <= 200 }
            }
            SharedCircles.refreshWidgets()
            replyHandler(true, nil)
        case "news":
            // Which circles have something new: the widget shows it.
            if let ids = body["ids"] as? [String] {
                let now = ids.filter(SharedCircles.safe)
                if now != SharedCircles.news {
                    // Keep the order they arrived in; drop the ones that were read.
                    SharedCircles.news = SharedCircles.news.filter(now.contains) + now.filter { !SharedCircles.news.contains($0) }
                    SharedCircles.refreshWidgets()
                }
            }
            replyHandler(true, nil)
        case "verses":
            // The verse of the day and your saved verses, for the widget (SharedVerses.swift).
            SharedVerses.save(SharedVerses.from(body))
            replyHandler(true, nil)
        case "nudge":
            // The gentle prayer reminder (PrayerNudge, above).
            PrayerNudge.set(body) { replyHandler($0, nil) }
        case "shortcut":
            // "Pray" on the app icon, in the app's language.
            if let word = body["pray"] as? String { PrayShortcut.name(word) }
            replyHandler(true, nil)
        case "clock":
            // Hide the clock on an upright iPad (BibleViewController.prefersStatusBarHidden).
            let hide = body["hide"] as? Bool ?? false
            if hide != UserDefaults.standard.bool(forKey: BibleViewController.clockKey) {
                UserDefaults.standard.set(hide, forKey: BibleViewController.clockKey)
                NotificationCenter.default.post(name: BibleViewController.clockChanged, object: nil)
            }
            replyHandler(true, nil)
        case "forget":
            SharedCircles.forget()
            replyHandler(true, nil)
        default:
            replyHandler(nil, "unknown")
        }
    }
}
