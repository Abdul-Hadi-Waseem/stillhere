// The "Still here?" window. It floats above other apps without becoming the app in front. Any real input closes it, because
// then you are back. It never creates input itself.
import SwiftUI

/// Takes the first click, also when another app is in front.
private final class ClickThrough<Content: View>: NSHostingView<Content> {
  override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
}

final class Popup {
  private let panel = NSPanel(contentRect: .zero, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
  private let countdown = Countdown()
  var visible: Bool { panel.isVisible }

  init() {
    panel.title = "Still here?"
    panel.level = .statusBar
    panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
    panel.hidesOnDeactivate = false
    panel.isReleasedWhenClosed = false
    panel.isOpaque = false
    panel.backgroundColor = .clear
    panel.hasShadow = true
    let content = ClickThrough(rootView: PopupView(countdown: countdown) { [weak self] in self?.close() })
    let glass = NSVisualEffectView(frame: NSRect(origin: .zero, size: content.fittingSize))
    glass.material = .popover
    glass.state = .active
    glass.wantsLayer = true
    glass.layer?.cornerRadius = 20
    glass.layer?.cornerCurve = .continuous
    glass.layer?.masksToBounds = true
    content.frame = glass.bounds
    glass.addSubview(content)
    panel.setContentSize(glass.frame.size)
    panel.contentView = glass
  }

  func show(secondsLeft: Int) {
    update(secondsLeft: secondsLeft)
    panel.center()
    panel.alphaValue = 0
    panel.orderFrontRegardless()
    NSAnimationContext.runAnimationGroup { $0.duration = 0.2; panel.animator().alphaValue = 1 }
  }
  func update(secondsLeft: Int) { countdown.left = secondsLeft }
  func close() { panel.orderOut(nil) }
}
