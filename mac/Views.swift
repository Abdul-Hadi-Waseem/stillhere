// How the popup, the card in the menu and the menu bar icon look.
import SwiftUI

extension Color {
  static let active = Color(red: 0.20, green: 0.78, blue: 0.55)
  static let soon = Color(red: 0.98, green: 0.69, blue: 0.22)
  static let urgent = Color(red: 0.96, green: 0.40, blue: 0.36)
}

/// Active time in green, idle time in amber, as parts of one bar.
struct SplitBar: View {
  var share: Double
  var body: some View {
    GeometryReader { box in
      HStack(spacing: 2) {
        if share > 0 { Capsule().fill(Color.active).frame(width: share < 1 ? max(6, (box.size.width - 2) * share - 6) : nil) }
        if share < 1 { Capsule().fill(Color.soon) }
      }
    }
    .frame(height: 6)
  }
}

struct Card: View {
  var now: Snapshot

  private var badge: (text: String, color: Color) {
    switch now.phase {
    case .active: return ("active", .active)
    case .soon(let left), .urgent(let left): return ("idle in \(clock(left))", .soon)
    case .idle: return ("idle", .urgent)
    case .trackerStopped: return ("tracker off", .secondary)
    }
  }
  private func amount(_ value: String, _ label: String, _ color: Color) -> some View {
    VStack(alignment: .leading, spacing: 1) {
      Text(value).font(.system(size: 22, weight: .semibold, design: .rounded)).monospacedDigit()
      HStack(spacing: 5) {
        Circle().fill(color).frame(width: 6, height: 6)
        Text(label).font(.system(size: 11)).foregroundColor(.secondary)
      }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
  }
  private func detail(_ symbol: String, _ text: String) -> some View {
    HStack(spacing: 5) {
      Image(systemName: symbol).foregroundColor(.secondary)
      Text(text).lineLimit(1)
    }
    .font(.system(size: 11))
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 12) {
      HStack {
        Text(now.config.tracker.map { clean($0.name, max: 30) } ?? "Stillhere").font(.system(size: 13, weight: .semibold)).lineLimit(1)
        Spacer(minLength: 8)
        Text(badge.text).font(.system(size: 11, weight: .medium)).monospacedDigit()
          .padding(.horizontal, 8).padding(.vertical, 2).background(Capsule().fill(badge.color.opacity(0.28)))
      }
      HStack(alignment: .top) {
        amount(duration(now.day.active), "active · \(now.percent)", .active)
        amount(duration(now.day.idle), "idle", .soon)
        if let away = now.awayText { amount(away, "away", .urgent) }
      }
      SplitBar(share: now.share)
      VStack(alignment: .leading, spacing: 5) {
        HStack(spacing: 14) {
          detail("keyboard", "\(number(now.day.keys)) keys")
          detail("cursorarrow.click", "\(number(now.day.clicks)) clicks")
        }
        if let front = now.front { detail("macwindow", "App in front: \(clean(front))") }
      }
      if !now.sinceText.isEmpty {
        Text("Counting\(now.sinceText)").font(.system(size: 11)).foregroundColor(.secondary)
      }
    }
    .padding(.horizontal, 14).padding(.vertical, 10)
    .frame(width: 290)
  }
}

final class Countdown: ObservableObject { @Published var left = Snapshot.warnBefore }

struct PopupView: View {
  @ObservedObject var countdown: Countdown
  var close: () -> Void

  private var color: Color { countdown.left > 10 ? .soon : .urgent }
  var body: some View {
    VStack(spacing: 16) {
      ZStack {
        Circle().stroke(color.opacity(0.18), lineWidth: 7)
        Circle().trim(from: 0, to: Double(countdown.left) / Double(Snapshot.warnBefore))
          .stroke(color, style: StrokeStyle(lineWidth: 7, lineCap: .round)).rotationEffect(.degrees(-90))
          .animation(.linear(duration: 1), value: countdown.left)
        Text("\(countdown.left)").font(.system(size: 30, weight: .semibold, design: .rounded)).monospacedDigit()
      }
      .frame(width: 84, height: 84)
      VStack(spacing: 4) {
        Text("Still here?").font(.system(size: 19, weight: .semibold))
        Text("Move the mouse or press any key to stay active.").font(.system(size: 12)).foregroundColor(.secondary)
          .multilineTextAlignment(.center).fixedSize(horizontal: false, vertical: true)
      }
      Button(action: close) {
        Text("I’m here").font(.system(size: 13, weight: .semibold)).foregroundColor(.black.opacity(0.85))
          .frame(maxWidth: .infinity).padding(.vertical, 8)
          .background(RoundedRectangle(cornerRadius: 9, style: .continuous).fill(Color.active))
      }
      .buttonStyle(.plain)
    }
    .padding(22)
    .frame(width: 250)
  }
}

/// The menu bar icon: a ring that shows today's active share, or empties while idle comes near.
func ring(_ share: Double, color: NSColor?) -> NSImage {
  let image = NSImage(size: NSSize(width: 16, height: 16), flipped: false) { box in
    let center = NSPoint(x: box.midX, y: box.midY)
    func arc(_ part: Double, _ stroke: NSColor) {
      let path = NSBezierPath()
      path.appendArc(withCenter: center, radius: 5.5, startAngle: 90, endAngle: 90 - 360 * part, clockwise: true)
      path.lineWidth = 2.5
      path.lineCapStyle = part < 1 ? .round : .butt
      stroke.setStroke()
      path.stroke()
    }
    arc(0.9999, (color ?? .black).withAlphaComponent(0.28))
    if share > 0.01 { arc(min(share, 0.9999), color ?? .black) }
    return true
  }
  image.isTemplate = color == nil   // black becomes the menu bar's own colour
  return image
}
