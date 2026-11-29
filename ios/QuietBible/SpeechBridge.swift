import AVFoundation
import WebKit

/// The phone's own voice, with the screen locked.
///
/// A Bible with no recorded reading (NKJV, and most languages) is read by
/// the phone's voice: the page's `speechSynthesis` (listen.tsx). Inside the
/// app's web view that voice stopped as soon as the screen locked or the
/// car's screen came in front: it only speaks while the page is in sight,
/// and a page out of sight with nothing playing is put to sleep, so the
/// next verse never came.
///
/// So in the app, `speechSynthesis` and `SpeechSynthesisUtterance` are
/// answered here instead, by the system's own speech engine
/// (`AVSpeechSynthesizer`), with the app's "playback" sound: it goes on with
/// the screen locked, in CarPlay, and with the side switch on Silent, like
/// the recorded readings. The page's code doesn't change: it speaks one
/// verse at a time and hears back when each word starts and when the verse
/// ends, as before.
///
/// To keep the page awake for the next verse while out of sight, the script
/// plays a short stretch of silence on a loop while the voice is reading
/// (built in memory, nothing downloaded). That is also what gives the lock
/// screen and CarPlay the chapter's name and play and pause buttons, which
/// the page already handles (`navigator.mediaSession`). On pause, the
/// silence pauses too; on X (the page lets go of the play button), it stops.
///
/// Not on a Mac (the iPad app there): no lock screen or car to keep going
/// through, and its web voice already works, so nothing changes there.
final class SpeechBridge: NSObject, WKScriptMessageHandler, AVSpeechSynthesizerDelegate {
    static let name = "speech"
    static let script = WKUserScript(source: js, injectionTime: .atDocumentStart, forMainFrameOnly: true)
    /// The device's voices, for `speechSynthesis.getVoices()` (the page
    /// offers Listen only in languages the phone has a voice for).
    static var voices: WKUserScript {
        let list = AVSpeechSynthesisVoice.speechVoices().map { v in
            ["name": v.name, "lang": v.language, "voiceURI": v.identifier]
        }
        let json = (try? JSONSerialization.data(withJSONObject: list)).flatMap { String(data: $0, encoding: .utf8) } ?? "[]"
        return WKUserScript(source: "window.__qbVoices = \(json);", injectionTime: .atDocumentStart, forMainFrameOnly: true)
    }

    weak var web: WKWebView?
    private let synth = AVSpeechSynthesizer()
    /// The page's number for each utterance being spoken or waiting.
    private var ids: [ObjectIdentifier: Int] = [:]
    private var interruption: NSObjectProtocol?

    override init() {
        super.init()
        synth.delegate = self
        // A phone call or Siri: stop, and the page waits, paused, where it was.
        interruption = NotificationCenter.default.addObserver(
            forName: AVAudioSession.interruptionNotification, object: AVAudioSession.sharedInstance(), queue: .main) { [weak self] note in
            guard let self, !self.ids.isEmpty,
                  let raw = note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt,
                  AVAudioSession.InterruptionType(rawValue: raw) == .began else { return }
            let gone = Array(self.ids.values)
            self.ids.removeAll()
            self.synth.stopSpeaking(at: .immediate)
            for id in gone { self.tell(["type": "error", "id": id, "error": "interrupted"]) }
        }
    }

    deinit {
        if let interruption { NotificationCenter.default.removeObserver(interruption) }
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame, message.frameInfo.securityOrigin.host == BibleViewController.host,
              let body = message.body as? [String: Any], let op = body["op"] as? String else { return }
        switch op {
        case "speak":
            guard let id = (body["id"] as? NSNumber)?.intValue, let text = body["text"] as? String else { return }
            speak(id: id, text: text, lang: body["lang"] as? String ?? "",
                  rate: (body["rate"] as? NSNumber)?.floatValue ?? 1,
                  volume: (body["volume"] as? NSNumber)?.floatValue ?? 1,
                  pitch: (body["pitch"] as? NSNumber)?.floatValue ?? 1)
        case "cancel": reset()
        case "pause": synth.pauseSpeaking(at: .immediate)
        case "resume": synth.continueSpeaking()
        default: return
        }
    }

    /// Everything stopped: the page cancelled, reloaded or went away.
    func reset() {
        ids.removeAll()
        if synth.isSpeaking || synth.isPaused { synth.stopSpeaking(at: .immediate) }
    }

    private func speak(id: Int, text: String, lang: String, rate: Float, volume: Float, pitch: Float) {
        // "Playback", spoken words: heard with the screen locked, in the car,
        // and on Silent; other apps' sound waits, as for a recording.
        let session = AVAudioSession.sharedInstance()
        if session.category != .playback {
            try? session.setCategory(.playback, mode: .spokenAudio, options: [])
        }
        try? session.setActive(true)

        let u = AVSpeechUtterance(string: text)
        // No voice is named, as on the web: the one picked for the language
        // in the phone's settings (Accessibility, Spoken Content, Voices).
        u.voice = Self.voice(for: lang)
        // The web's 1 is the normal pace; the system's normal is its default rate.
        u.rate = min(max(rate * AVSpeechUtteranceDefaultSpeechRate, AVSpeechUtteranceMinimumSpeechRate), AVSpeechUtteranceMaximumSpeechRate)
        u.volume = min(max(volume, 0), 1)
        u.pitchMultiplier = min(max(pitch, 0.5), 2)
        ids[ObjectIdentifier(u)] = id
        synth.speak(u)
    }

    /// The phone's voice for a language tag like "fr-FR", or "sw": its own
    /// pick for the tag, else any voice in that language.
    private static func voice(for tag: String) -> AVSpeechSynthesisVoice? {
        let wanted = tag.replacingOccurrences(of: "_", with: "-")
        guard !wanted.isEmpty else { return nil }
        if let v = AVSpeechSynthesisVoice(language: wanted) { return v }
        let base = wanted.lowercased().split(separator: "-").first.map(String.init) ?? wanted
        let same = AVSpeechSynthesisVoice.speechVoices().filter {
            $0.language.lowercased().split(separator: "-").first.map(String.init) == base
        }
        if let v = same.first.flatMap({ AVSpeechSynthesisVoice(language: $0.language) }) { return v }
        return same.first
    }

    // MARK: What the voice says back

    private func id(of u: AVSpeechUtterance) -> Int? { ids[ObjectIdentifier(u)] }

    // The system may call these on its own queue: everything here happens on the main one.
    func speechSynthesizer(_ s: AVSpeechSynthesizer, didStart u: AVSpeechUtterance) {
        DispatchQueue.main.async { [weak self] in
            guard let self, let id = self.id(of: u) else { return }
            self.tell(["type": "start", "id": id])
        }
    }

    func speechSynthesizer(_ s: AVSpeechSynthesizer, willSpeakRangeOfSpeechString range: NSRange, utterance u: AVSpeechUtterance) {
        DispatchQueue.main.async { [weak self] in
            guard let self, let id = self.id(of: u) else { return }
            // NSRange counts UTF-16 units, as JavaScript strings do.
            self.tell(["type": "boundary", "id": id, "charIndex": range.location, "charLength": range.length])
        }
    }

    func speechSynthesizer(_ s: AVSpeechSynthesizer, didFinish u: AVSpeechUtterance) {
        DispatchQueue.main.async { [weak self] in
            guard let self, let id = self.ids.removeValue(forKey: ObjectIdentifier(u)) else { return }
            self.tell(["type": "end", "id": id])
        }
    }

    func speechSynthesizer(_ s: AVSpeechSynthesizer, didCancel u: AVSpeechUtterance) {
        // Cancelled by the page: it already knows (see the script's cancel()).
        DispatchQueue.main.async { [weak self] in self?.ids.removeValue(forKey: ObjectIdentifier(u)) }
    }

    private func tell(_ event: [String: Any]) {
        guard let web, let data = try? JSONSerialization.data(withJSONObject: event),
              let json = String(data: data, encoding: .utf8) else { return }
        web.evaluateJavaScript("window.__qbSpeech && window.__qbSpeech(\(json))")
    }

    // MARK: The page's side

    /// Runs before the page's own code: `speechSynthesis` and
    /// `SpeechSynthesisUtterance` as the web has them (the parts the page
    /// uses), spoken by the app.
    private static let js = #"""
    (() => {
      const native = window.webkit && webkit.messageHandlers && webkit.messageHandlers.speech
      if (!native) return
      const post = m => { try { native.postMessage(m) } catch (e) {} }

      // A stretch of silence on a loop while the voice reads: it keeps the
      // page awake for the next verse with the screen locked, and puts the
      // chapter and the play and pause buttons on the lock screen. 20
      // seconds of 8-bit sound at 8000 a second, made here, not downloaded.
      let keep = null, keepUrl = '', idle = 0
      const silence = () => {
        if (keepUrl) return keepUrl
        const rate = 8000, n = rate * 20, b = new Uint8Array(44 + n), v = new DataView(b.buffer)
        const str = (at, s) => { for (let i = 0; i < s.length; i++) b[at + i] = s.charCodeAt(i) }
        str(0, 'RIFF'); v.setUint32(4, 36 + n, true); str(8, 'WAVE'); str(12, 'fmt ')
        v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true)
        v.setUint32(24, rate, true); v.setUint32(28, rate, true); v.setUint16(32, 1, true); v.setUint16(34, 8, true)
        str(36, 'data'); v.setUint32(40, n, true); b.fill(128, 44)
        return keepUrl = URL.createObjectURL(new Blob([b], { type: 'audio/wav' }))
      }
      const awake = () => {
        clearTimeout(idle)
        if (!keep) { keep = new Audio(); keep.loop = true; keep.setAttribute('playsinline', '') }
        if (!keep.src) keep.src = silence()
        if (keep.paused) keep.play().catch(() => {})
      }
      // Nothing more to say for a moment (paused, or between chapters while
      // the next one opens): the silence pauses, and the lock screen shows play.
      const rest = (ms = 1500) => {
        clearTimeout(idle)
        idle = setTimeout(() => { if (!queue.length && keep && !keep.paused) keep.pause() }, ms)
      }
      // X: the page lets go of the lock screen's play button. Stop altogether.
      const done = () => {
        clearTimeout(idle)
        if (!keep || queue.length) return
        keep.pause(); keep.removeAttribute('src'); keep.load()
      }
      try {
        const ms = navigator.mediaSession, set = ms && ms.setActionHandler && ms.setActionHandler.bind(ms)
        if (set) ms.setActionHandler = (action, handler) => {
          set(action, handler)
          if (action === 'play' && !handler) done()
        }
      } catch (e) {}

      let next = 1
      const queue = [] // spoken first, then waiting
      let paused = false

      class Utterance extends EventTarget {
        constructor(text) {
          super()
          this.text = text == null ? '' : String(text); this.lang = ''; this.voice = null
          this.rate = 1; this.pitch = 1; this.volume = 1
          this.onstart = null; this.onend = null; this.onerror = null; this.onboundary = null
          this.onpause = null; this.onresume = null; this.onmark = null
        }
      }
      const fire = (u, type, extra) => {
        const e = new Event(type)
        e.utterance = u; e.charIndex = 0; e.charLength = 0; e.elapsedTime = 0; e.name = ''
        Object.assign(e, extra || {})
        try { const f = u['on' + type]; if (typeof f === 'function') f.call(u, e) } catch (x) { setTimeout(() => { throw x }) }
        u.dispatchEvent(e)
      }
      const byId = id => queue.find(q => q.id === id)
      const drop = q => { const i = queue.indexOf(q); if (i >= 0) queue.splice(i, 1) }

      window.__qbSpeech = m => {
        const q = byId(m.id)
        if (!q) return
        if (m.type === 'start') fire(q.u, 'start')
        else if (m.type === 'boundary') fire(q.u, 'boundary', { name: 'word', charIndex: m.charIndex, charLength: m.charLength })
        else if (m.type === 'end') { drop(q); fire(q.u, 'end'); if (!queue.length) rest(10000) }
        else if (m.type === 'error') { drop(q); fire(q.u, 'error', { error: m.error }); if (!queue.length) rest() }
      }

      class Synthesis extends EventTarget {
        constructor() { super(); this.onvoiceschanged = null; this.native = true }
        get speaking() { return queue.length > 0 }
        get pending() { return queue.length > 1 }
        get paused() { return paused }
        getVoices() {
          return (window.__qbVoices || []).map((v, i) => ({ name: v.name, lang: v.lang, voiceURI: v.voiceURI, localService: true, default: i === 0 }))
        }
        speak(u) {
          if (!(u instanceof Utterance)) throw new TypeError('Not an utterance')
          const id = next++
          queue.push({ id, u })
          awake()
          post({ op: 'speak', id, text: u.text, lang: u.lang || (u.voice && u.voice.lang) || document.documentElement.lang || '', rate: Number(u.rate) || 1, volume: Number(u.volume), pitch: Number(u.pitch) || 1 })
          if (paused) post({ op: 'pause' })
        }
        cancel() {
          const gone = queue.splice(0)
          post({ op: 'cancel' })
          paused = false
          for (const q of gone) fire(q.u, 'error', { error: 'canceled' })
          rest()
        }
        pause() { if (paused) return; paused = true; post({ op: 'pause' }); if (queue.length) rest() }
        resume() { if (!paused) return; paused = false; post({ op: 'resume' }); if (queue.length) awake() }
      }
      const synthesis = new Synthesis()
      try {
        Object.defineProperty(window, 'speechSynthesis', { value: synthesis, configurable: true, writable: true })
        Object.defineProperty(window, 'SpeechSynthesisUtterance', { value: Utterance, configurable: true, writable: true })
      } catch (e) {}
      addEventListener('pagehide', () => { if (queue.length) synthesis.cancel() })
    })()
    """#
}
