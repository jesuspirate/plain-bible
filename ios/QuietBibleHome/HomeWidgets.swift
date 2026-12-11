import SwiftUI
import WidgetKit

// The Home Screen (and Lock Screen) widgets of the iPhone app. Each one is
// only a button or two: 🙏 opens the app straight on the prayer screen, the
// Circles mark (three friends in a circle) opens Circles. The Circles button
// also says, quietly, when a circle has something new: a gold dot and a few words, never a count and
// never what was shared. The widgets never ask iOS for updates on a clock;
// the app and its notification extension redraw them when the news changes
// (Shared/SharedCircles.swift). The app handles the links in SceneDelegate.swift.

enum WidgetLink {
    static let pray = URL(string: "quietbible://pray")!
    static let circles = URL(string: "quietbible://circles")!
    static let carry = URL(string: "quietbible://carry")!
}

struct StillEntry: TimelineEntry {
    let date: Date
    /// The 🙏 picked in the app (its skin tone).
    var pray = "🙏"
    /// Whether a circle has something new, and which, when it's only one.
    var news = false
    var circle: String?
    var circleName: String?
    /// "Pray for me" in the app's language, once you're in a circle you can ask.
    var carry: String?

    /// Circles, or straight to the one circle with something new.
    var circlesLink: URL {
        circle.flatMap { URL(string: "quietbible://circles/\($0)") } ?? WidgetLink.circles
    }

    static var now: StillEntry {
        let news = SharedCircles.news
        let one = news.count == 1 ? news[0] : nil
        return StillEntry(date: .now, pray: "🙏" + SharedCircles.tone, news: !news.isEmpty,
                          circle: one, circleName: one.flatMap { SharedCircles.names[$0] },
                          carry: SharedCircles.words["carry"])
    }
}

struct StillProvider: TimelineProvider {
    func placeholder(in context: Context) -> StillEntry { StillEntry(date: .now) }

    func getSnapshot(in context: Context, completion: @escaping (StillEntry) -> Void) {
        // The widget gallery shows the plain button.
        completion(context.isPreview ? StillEntry(date: .now) : .now)
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<StillEntry>) -> Void) {
        completion(Timeline(entries: [.now], policy: .never))
    }
}

/// "Something new", or "Something new in Family" when it's one circle.
private func newsWords(_ entry: StillEntry, named: Bool) -> Text {
    if named, let name = entry.circleName, !name.isEmpty { return Text("Something new in \(name)") }
    return Text("Something new")
}

/// The app's quiet "something new" dot.
struct NewsDot: View {
    let size: CGFloat
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        Circle().fill(rgb(0xe0a030))
            .overlay(Circle().stroke(Palette(scheme).paper, lineWidth: size * 0.16))
            .frame(width: size, height: size)
    }
}

// MARK: Colors (the app's Sepia theme, and its Dark theme at night)

private func rgb(_ hex: UInt32) -> Color {
    Color(red: Double((hex >> 16) & 0xff) / 255, green: Double((hex >> 8) & 0xff) / 255, blue: Double(hex & 0xff) / 255)
}

struct Palette {
    let paper: Color, surface: Color, ink: Color, line: Color
    /// Pray for me's solid button, as the app's primary buttons.
    let accent: Color, accentInk: Color

    init(_ scheme: ColorScheme) {
        if scheme == .dark {
            paper = rgb(0x16161a); surface = rgb(0x1f1f24); ink = rgb(0xe6e3dc); line = rgb(0x2f2f36)
            accent = rgb(0xe0a96d); accentInk = rgb(0x16161a)
        } else {
            paper = rgb(0xf4ecd8); surface = rgb(0xfbf5e6); ink = rgb(0x3b2f22); line = rgb(0xe0d3b6)
            accent = rgb(0x7a4b1e); accentInk = rgb(0xffffff)
        }
    }
}

struct Paper: View {
    @Environment(\.colorScheme) private var scheme
    var body: some View { Palette(scheme).paper }
}

// MARK: The two buttons, drawn as in the app's bottom bar

/// 🙏 on its glowing gold disc.
struct PrayDisc: View {
    let size: CGFloat
    var pray = "🙏"

    var body: some View {
        ZStack {
            Circle()
                .fill(RadialGradient(colors: [rgb(0xfffdf6), rgb(0xfff1cc), rgb(0xffd98a)],
                                     center: UnitPoint(x: 0.5, y: 0.4), startRadius: 0, endRadius: size * 0.6))
                .overlay(Circle().stroke(rgb(0xf0b95a).opacity(0.6), lineWidth: 1))
                .shadow(color: rgb(0xf5be5f).opacity(0.55), radius: size * 0.1)
            // Apple's emoji is a picture, 160 pixels at its largest: bigger than
            // 53 points on an iPhone and it is stretched, and looks soft.
            Text(verbatim: pray).font(.system(size: min(size * 0.5, 53)))
        }
        .frame(width: size, height: size)
    }
}

/// The app's Circles mark (src/icons.tsx, CircleIcon): three friends joined
/// in one circle, one on top. Open rings and arcs, drawn with stroke.
struct CirclesMark: Shape {
    func path(in rect: CGRect) -> Path {
        let s = min(rect.width, rect.height) / 24
        let ox = rect.midX - 12 * s, oy = rect.midY - 12 * s
        let c = CGPoint(x: ox + 12 * s, y: oy + 13.3 * s)
        func dot(_ x: CGFloat, _ y: CGFloat) -> CGRect {
            CGRect(x: ox + (x - 2.6) * s, y: oy + (y - 2.6) * s, width: 5.2 * s, height: 5.2 * s)
        }
        var path = Path()
        path.addEllipse(in: dot(12, 5.1))
        path.addEllipse(in: dot(19.1, 17.4))
        path.addEllipse(in: dot(4.9, 17.4))
        // The circle between them, running from friend to friend, joined.
        // Angles are measured like the web's: 0 is straight up, clockwise.
        // Each arc is its own piece: addArc on its own joins the arc to the
        // last point with a straight line, right through the friends below.
        let r = 8.2 * s
        for t in [0.0, 120.0, 240.0] {
            let a = Angle.degrees(t + 18.24 - 90)
            path.move(to: CGPoint(x: c.x + r * CGFloat(cos(a.radians)), y: c.y + r * CGFloat(sin(a.radians))))
            path.addArc(center: c, radius: r,
                        startAngle: a, endAngle: .degrees(t + 120 - 18.24 - 90), clockwise: false)
        }
        return path
    }
}

/// Pray for me (the app's prayer request mark, src/circles.tsx AskIcon): a
/// speech bubble with a heart in it.
struct CarryMark: Shape {
    func path(in rect: CGRect) -> Path {
        let s = min(rect.width, rect.height) / 24
        let ox = rect.midX - 12 * s, oy = rect.midY - 12 * s
        func p(_ x: CGFloat, _ y: CGFloat) -> CGPoint { CGPoint(x: ox + x * s, y: oy + y * s) }
        var path = Path()
        path.move(to: p(6.5, 3)); path.addLine(to: p(17.5, 3))
        path.addQuadCurve(to: p(20, 5.5), control: p(20, 3))
        path.addLine(to: p(20, 13.5))
        path.addQuadCurve(to: p(17.5, 16), control: p(20, 16))
        path.addLine(to: p(11, 16)); path.addLine(to: p(6.5, 20)); path.addLine(to: p(6.5, 16))
        path.addQuadCurve(to: p(4, 13.5), control: p(4, 16))
        path.addLine(to: p(4, 5.5))
        path.addQuadCurve(to: p(6.5, 3), control: p(4, 3))
        path.closeSubpath()
        return path
    }
}

/// The heart inside Pray for me's bubble, filled.
struct CarryHeart: Shape {
    func path(in rect: CGRect) -> Path {
        let s = min(rect.width, rect.height) / 24
        let ox = rect.midX - 12 * s, oy = rect.midY - 12 * s
        func p(_ x: CGFloat, _ y: CGFloat) -> CGPoint { CGPoint(x: ox + x * s, y: oy + y * s) }
        var path = Path()
        path.move(to: p(12, 12.6))
        path.addCurve(to: p(9, 8.9), control1: p(12, 12.6), control2: p(9, 10.8))
        path.addCurve(to: p(10.6, 7.2), control1: p(9, 7.9), control2: p(9.8, 7.2))
        path.addCurve(to: p(12, 8), control1: p(11.2, 7.2), control2: p(11.7, 7.5))
        path.addCurve(to: p(13.4, 7.2), control1: p(12.3, 7.5), control2: p(12.8, 7.2))
        path.addCurve(to: p(15, 8.9), control1: p(14.2, 7.2), control2: p(15, 7.9))
        path.addCurve(to: p(12, 12.6), control1: p(15, 10.8), control2: p(12, 12.6))
        path.closeSubpath()
        return path
    }
}

/// Pray for me on a solid round button in the app's accent: never missed.
struct CarryDisc: View {
    let size: CGFloat
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        let c = Palette(scheme)
        ZStack {
            Circle().fill(c.accent).shadow(color: c.accent.opacity(0.35), radius: size * 0.08)
            ZStack {
                CarryMark().stroke(c.accentInk, style: StrokeStyle(lineWidth: size * 0.6 / 24 * 2, lineJoin: .round))
                CarryHeart().fill(c.accentInk)
            }
            .frame(width: size * 0.6, height: size * 0.6)
        }
        .frame(width: size, height: size)
    }
}

/// The Circles mark on a plain round button.
struct CirclesDisc: View {
    let size: CGFloat
    var news = false
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        let c = Palette(scheme)
        ZStack {
            Circle().fill(c.surface).overlay(Circle().stroke(c.line, lineWidth: 1))
            CirclesMark()
                .stroke(c.ink, lineWidth: size * 0.6 / 24 * 2)
                .frame(width: size * 0.6, height: size * 0.6)
        }
        .frame(width: size, height: size)
        .overlay(alignment: .topTrailing) { if news { NewsDot(size: size * 0.26) } }
    }
}

/// A button with its name under it.
struct Labeled<Disc: View>: View {
    let name: Text
    let disc: Disc
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        VStack(spacing: 8) {
            disc
            name
                .font(.system(size: 17, weight: .semibold))
                .foregroundStyle(Palette(scheme).ink)
                .lineLimit(1)
                .minimumScaleFactor(0.7)
        }
    }
}

// MARK: Pray (small Home Screen, and the Lock Screen)

struct PrayFace: View {
    let entry: StillEntry
    @Environment(\.widgetFamily) private var family

    var body: some View {
        switch family {
        case .accessoryInline:
            Text(verbatim: entry.pray + " ") + Text("Pray")
        case .accessoryRectangular:
            HStack(spacing: 8) {
                Text(verbatim: entry.pray).font(.title)
                VStack(alignment: .leading) {
                    Text("Pray").font(.headline)
                    Text("My Quiet Bible").font(.caption2).foregroundStyle(.secondary)
                }
                Spacer(minLength: 0)
            }
        case .accessoryCircular:
            ZStack {
                AccessoryWidgetBackground()
                Text(verbatim: entry.pray).font(.title2)
            }
        default:
            Labeled(name: Text("Pray"), disc: PrayDisc(size: 78, pray: entry.pray))
        }
    }
}

struct PrayWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "pray", provider: StillProvider()) { entry in
            PrayFace(entry: entry)
                .containerBackground(for: .widget) { Paper() }
                .widgetURL(WidgetLink.pray)
        }
        .configurationDisplayName("Pray")
        .description("Tap to start a prayer.")
        .supportedFamilies([.systemSmall, .accessoryCircular, .accessoryRectangular, .accessoryInline])
    }
}

// MARK: Circles (small Home Screen, and the Lock Screen)

struct CirclesFace: View {
    let entry: StillEntry
    @Environment(\.widgetFamily) private var family

    var body: some View {
        switch family {
        case .accessoryCircular:
            ZStack {
                AccessoryWidgetBackground()
                CirclesMark()
                    .stroke(lineWidth: 2)
                    .padding(9)
            }
            .overlay(alignment: .topTrailing) {
                if entry.news { Circle().frame(width: 10, height: 10).padding(4) }
            }
        default:
            Labeled(name: entry.news ? newsWords(entry, named: false) : Text("Circles"), disc: CirclesDisc(size: 74, news: entry.news))
        }
    }
}

struct CirclesWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "circles", provider: StillProvider()) { entry in
            CirclesFace(entry: entry)
                .containerBackground(for: .widget) { Paper() }
                .widgetURL(entry.circlesLink)
        }
        .configurationDisplayName("Circles")
        .description("Tap to share with your circles.")
        .supportedFamilies([.systemSmall, .accessoryCircular])
    }
}

// MARK: Pray and Circles (medium and large Home Screen)

struct BothFace: View {
    let entry: StillEntry
    @Environment(\.widgetFamily) private var family
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        if family == .systemLarge {
            VStack(spacing: entry.carry == nil ? 18 : 12) {
                Text("My Quiet Bible")
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(Palette(scheme).ink.opacity(0.7))
                Spacer(minLength: 0)
                Link(destination: WidgetLink.pray) { Labeled(name: Text("Pray"), disc: PrayDisc(size: entry.carry == nil ? 120 : 104, pray: entry.pray)) }
                Spacer(minLength: 0)
                Link(destination: entry.circlesLink) { CirclesBar(entry: entry) }
                // When praying is hard: one tap asks your circles to pray for you.
                if let carry = entry.carry { Link(destination: WidgetLink.carry) { CarryBar(name: carry) } }
            }
        } else {
            // The app's order: Circles on the left, 🙏 on the right.
            HStack(spacing: 0) {
                Link(destination: entry.circlesLink) {
                    Labeled(name: entry.news ? newsWords(entry, named: false) : Text("Circles"), disc: CirclesDisc(size: 70, news: entry.news))
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                }
                if let carry = entry.carry {
                    Link(destination: WidgetLink.carry) {
                        Labeled(name: Text(verbatim: carry), disc: CarryDisc(size: 70)).frame(maxWidth: .infinity, maxHeight: .infinity)
                    }
                }
                Link(destination: WidgetLink.pray) {
                    Labeled(name: Text("Pray"), disc: PrayDisc(size: 78, pray: entry.pray)).frame(maxWidth: .infinity, maxHeight: .infinity)
                }
            }
        }
    }
}

/// Circles as one wide button, under the big 🙏.
struct CirclesBar: View {
    let entry: StillEntry
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        let c = Palette(scheme)
        HStack(spacing: 12) {
            CirclesMark()
                .stroke(c.ink, lineWidth: 2 * 30 / 24)
                .frame(width: 30, height: 30)
                .overlay(alignment: .topTrailing) { if entry.news { NewsDot(size: 11).offset(x: 4, y: -3) } }
            (entry.news ? newsWords(entry, named: true) : Text("Circles"))
                .font(.system(size: 20, weight: .semibold)).foregroundStyle(c.ink)
                .lineLimit(1).minimumScaleFactor(0.7)
        }
        .padding(.horizontal, 14)
        .frame(maxWidth: .infinity, minHeight: 64)
        .background(Capsule().fill(c.surface).overlay(Capsule().stroke(c.line, lineWidth: 1)))
    }
}

/// Pray for me as a solid wide button, under Circles.
struct CarryBar: View {
    let name: String
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        let c = Palette(scheme)
        HStack(spacing: 10) {
            ZStack {
                CarryMark().stroke(c.accentInk, style: StrokeStyle(lineWidth: 2.4, lineJoin: .round))
                CarryHeart().fill(c.accentInk)
            }
            .frame(width: 26, height: 26)
            Text(verbatim: name)
                .font(.system(size: 19, weight: .bold)).foregroundStyle(c.accentInk)
                .lineLimit(1).minimumScaleFactor(0.7)
        }
        .padding(.horizontal, 14)
        .frame(maxWidth: .infinity, minHeight: 54)
        .background(Capsule().fill(c.accent))
    }
}

struct BothWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "pray-circles", provider: StillProvider()) { entry in
            BothFace(entry: entry)
                .containerBackground(for: .widget) { Paper() }
        }
        .configurationDisplayName("Pray and Circles")
        .description("Pray, or share with your circles.")
        .supportedFamilies([.systemMedium, .systemLarge])
    }
}

@main
struct HomeWidgets: WidgetBundle {
    var body: some Widget {
        PrayWidget()
        DailyVerseWidget()
        BothWidget()
        CirclesWidget()
    }
}
