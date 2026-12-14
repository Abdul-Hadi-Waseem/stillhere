// The background app: started at login, ticks once a second, keeps today's totals, shows the popup and the menu bar item.
import SwiftUI

final class App: NSObject, NSApplicationDelegate, NSMenuDelegate {
  private var config = Store.config(), configDate: Date?
  private var meter = Meter(day: Store.day())
  private var day: Day { meter.day }
  private var tracker: Snapshot.TrackerState?
  private var lastUptime = Uptime(), lastCounts = System.counts(), ticks = 0
  private var ready = true   // one popup per quiet stretch
  private var item: NSStatusItem?, shown = ""
  private var card: NSHostingView<Card>?   // while a menu is open
  private var picker: NSDatePicker?        // in "Count today from"
  private let popup = Popup(), chime = Chime()

  func applicationDidFinishLaunching(_ notification: Notification) {
    meter.addShutdown(now: Date().timeIntervalSince1970, boot: Uptime.bootTime())
    tick()
    let timer = Timer(timeInterval: 1, repeats: true) { [weak self] _ in self?.tick() }
    timer.tolerance = 0.1
    RunLoop.main.add(timer, forMode: .common)   // also while the menu is open
  }
  func applicationWillTerminate(_ notification: Notification) { save() }
  private func save() {
    meter.day.seen = Date().timeIntervalSince1970
    Store.write(day, Store.dayFile)
  }

  /// Clicks in the Claude Code status line: the bell opens stillhere://toggle, the rest stillhere://menu.
  /// `stillhere reset` opens stillhere://start?at=<seconds since 1970>.
  func application(_ application: NSApplication, open urls: [URL]) {
    switch urls.first?.host {
    case "start":
      let at = urls.first.flatMap { URLComponents(url: $0, resolvingAgainstBaseURL: false)?.queryItems?.first { $0.name == "at" }?.value }
      if let at = at.flatMap(Double.init) { start(from: Date(timeIntervalSince1970: at)) }
    case "toggle":
      if Store.offUntil() == nil { Store.turnOff(until: nil) } else { Store.turnOn() }
      tick()
    case "menu":
      DispatchQueue.main.async { [self] in
        newMenu().popUp(positioning: nil, at: NSEvent.mouseLocation, in: nil)   // returns when the menu closes
        if NSApp.isActive { System.lastFront?.activate(options: []) }
      }
    default: break
    }
  }

  private func snapshot() -> Snapshot {
    Snapshot.now(config: config, day: day, tracker: tracker)
  }

  private func tick() {
    if ticks % 5 == 0 {
      reloadConfig()
      tracker = config.tracker?.app.map(Snapshot.TrackerState.init)
    }
    let now = snapshot()
    count(now)
    meter.mark(now: Date().timeIntervalSince1970)
    if ticks % 10 == 0 { save() }
    ticks += 1

    if now.idle < 10 { ready = true }
    let ask = now.shouldAsk && !meter.isAway   // never from a closed laptop
    if ready, ask, case .urgent(let left) = now.phase {
      ready = false
      popup.show(secondsLeft: left)
      chime.play(config.sound)
    } else if popup.visible {
      if ask, now.idle >= 2, case .urgent(let left) = now.phase { popup.update(secondsLeft: left) } else { popup.close() }
    }
    showMenuBar(now)
    card?.rootView = Card(now: now)
  }

  private func count(_ now: Snapshot) {
    let uptime = Uptime(), awake = max(0, uptime.awake - lastUptime.awake)
    let asleep = max(0, uptime.total - lastUptime.total - awake)
    lastUptime = uptime
    meter.add(awake: awake, asleep: asleep, idle: now.idle, locked: now.locked, limit: config.limit)
    let counts = System.counts()
    meter.day.keys += max(0, counts.keys - lastCounts.keys)
    meter.day.clicks += max(0, counts.clicks - lastCounts.clicks)
    lastCounts = counts
  }

  private func reloadConfig() {
    let date = (try? FileManager.default.attributesOfItem(atPath: Store.configFile.path))?[.modificationDate] as? Date
    if date != configDate { configDate = date; config = Store.config() }
  }

  // MARK: menu bar

  private func showMenuBar(_ now: Snapshot) {
    if item == nil {
      item = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
      item?.button?.imagePosition = .imageLeading
      item?.button?.font = .monospacedDigitSystemFont(ofSize: 12, weight: .regular)
      item?.menu = newMenu()
    }
    var (share, color, text) = (now.share, NSColor?.none, duration(now.day.active))
    switch now.phase {
    case .active, .trackerStopped: break
    case .soon(let left): (share, color, text) = (Double(left) / Double(config.limit), NSColor(.soon), clock(left))
    case .urgent(let left): (share, color, text) = (Double(left) / Double(config.limit), NSColor(.urgent), clock(left))
    case .idle: (share, color, text) = (0, NSColor(.urgent), "idle")
    }
    let off = now.offUntil != nil
    let look = "\(Int(share * 50)) \(now.phase == .active) \(off) \(text)"
    guard shown != look else { return }   // drawing is the expensive part
    shown = look
    item?.button?.image = off ? NSImage(systemSymbolName: "bell.slash", accessibilityDescription: "Popup off") : ring(share, color: color)
    item?.button?.title = " " + text
    item?.button?.toolTip = "Stillhere: \(now.todayText)"
  }

  private func newMenu() -> NSMenu {
    let menu = NSMenu()
    menu.delegate = self   // filled by menuNeedsUpdate each time it opens
    return menu
  }

  func menuNeedsUpdate(_ menu: NSMenu) {
    let now = snapshot()
    menu.removeAllItems()
    let view = NSHostingView(rootView: Card(now: now))
    view.frame.size = view.fittingSize
    card = view
    let header = NSMenuItem()
    header.view = view
    menu.addItem(header)
    menu.addItem(.separator())
    if now.tracker?.listens == true, let text = now.keyboardText { menu.addItem(info(text)) }
    if config.tracker != nil { menu.addItem(whatItSees(now)) }
    if let end = now.offUntil {
      menu.addItem(action("Resume popup" + (end == .distantFuture ? "" : " (stopped until \(time(end)))"), symbol: "play.fill") { Store.turnOn() })
    } else {
      let tomorrow = Calendar.current.startOfDay(for: Date()).addingTimeInterval(26 * 3600)
      menu.addItem(action("Stop popup", symbol: "pause.fill") { Store.turnOff(until: nil) })
      menu.addItem(submenu("Stop for…", "bell.slash", [
        action("1 hour") { Store.turnOff(until: Date().addingTimeInterval(3600)) },
        action("3 hours") { Store.turnOff(until: Date().addingTimeInterval(3 * 3600)) },
        action("Until tomorrow") { Store.turnOff(until: Calendar.current.startOfDay(for: tomorrow)) },
      ]))
    }
    menu.addItem(submenu("Count today from…", "clock.arrow.circlepath", [
      info("If your tracker started later, count from then:"),
      timePicker(),
      action("Now, from zero") { [self] in start(from: Date()) },
    ]))
    let limits = Set([120, 180, 300, 600, 1200, config.limit]).sorted()
    menu.addItem(submenu("Idle time", "hourglass", limits.map { limit in
      action(limit % 60 == 0 ? "\(limit / 60) minutes" : "\(limit) seconds", checked: limit == config.limit) { [self] in save { $0.limit = limit } }
    }))
    menu.addItem(submenu("Sound", "speaker.wave.2", [("speakers", "Laptop speakers, even when muted"), ("normal", "Wherever sound plays now"), ("off", "No sound")].map { value, name in
      action(name, checked: value == config.sound) { [self] in save { $0.sound = value } }
    }))
    menu.addItem(.separator())
    menu.addItem(action("Made with ❤️ by Abdul Hadi Waseem") { NSWorkspace.shared.open(URL(string: "https://github.com/Abdul-Hadi-Waseem")!) })
    menu.addItem(action("Star it on GitHub", symbol: "star") { NSWorkspace.shared.open(URL(string: "https://github.com/Abdul-Hadi-Waseem/stillhere")!) })
    menu.addItem(.separator())
    menu.addItem(action("Quit until next login", symbol: "power") { [self] in
      meter.day.seen = nil   // you may go on working without Stillhere, so this time is not "away"
      Store.write(day, Store.dayFile)
      exit(0)
    })
  }

  /// What macOS lets anyone find out, and where to look up the rest. It can't be known what a tracker really records or sends.
  private func whatItSees(_ now: Snapshot) -> NSMenuItem {
    func settings(_ title: String, _ page: String) -> NSMenuItem {
      action(title) { NSWorkspace.shared.open(URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_\(page)")!) }
    }
    return submenu("What can my tracker see?", "eye", (now.keyboardText.map { [info($0)] } ?? []) + [
      .separator(),
      info("Only if it is switched on in System Settings:"),
      settings("Can it record the screen? Check…", "ScreenCapture"),
      settings("Can it read typing? Check…", "ListenEvent"),
      settings("Can it control this Mac? Check…", "Accessibility"),
    ])
  }

  func menuDidClose(_ menu: NSMenu) { card = nil }

  private func start(from date: Date) {
    meter.start(from: max(date.timeIntervalSince1970, Calendar.current.startOfDay(for: Date()).timeIntervalSince1970), now: Date().timeIntervalSince1970)
    save()
    tick()
  }
  private func timePicker() -> NSMenuItem {
    let picker = NSDatePicker()
    picker.datePickerStyle = .textFieldAndStepper
    picker.datePickerElements = .hourMinute
    picker.minDate = Calendar.current.startOfDay(for: Date())
    picker.maxDate = Date()
    picker.dateValue = Date(timeIntervalSince1970: day.since ?? Date().timeIntervalSince1970)
    self.picker = picker
    let button = NSButton(title: "Count from this time", target: self, action: #selector(pickedTime))
    let row = NSStackView(views: [picker, button])
    row.edgeInsets = NSEdgeInsets(top: 4, left: 20, bottom: 4, right: 12)
    row.frame.size = row.fittingSize
    let item = NSMenuItem()
    item.view = row
    return item
  }
  @objc private func pickedTime(_ button: NSButton) {
    var menu = button.enclosingMenuItem?.menu
    while let parent = menu?.supermenu { menu = parent }
    menu?.cancelTracking()
    if let date = picker?.dateValue { start(from: date) }
  }

  private func save(_ change: (inout Config) -> Void) {
    change(&config)
    Store.write(config, Store.configFile)
  }
  private func info(_ text: String) -> NSMenuItem {
    let item = NSMenuItem(title: text, action: nil, keyEquivalent: "")
    item.isEnabled = false
    return item
  }
  private func submenu(_ title: String, _ symbol: String, _ items: [NSMenuItem]) -> NSMenuItem {
    let item = NSMenuItem(title: title, action: nil, keyEquivalent: "")
    item.image = NSImage(systemSymbolName: symbol, accessibilityDescription: nil)
    item.submenu = NSMenu()
    items.forEach { item.submenu?.addItem($0) }
    return item
  }
  private func action(_ title: String, symbol: String? = nil, checked: Bool = false, _ run: @escaping () -> Void) -> NSMenuItem {
    let item = NSMenuItem(title: title, action: #selector(clicked), keyEquivalent: "")
    item.target = self
    item.state = checked ? .on : .off
    item.image = symbol.flatMap { NSImage(systemSymbolName: $0, accessibilityDescription: nil) }
    item.representedObject = run
    return item
  }
  @objc private func clicked(_ item: NSMenuItem) {
    (item.representedObject as? () -> Void)?()
    tick()
  }
}
