// The chime. "speakers" plays on the built-in speakers whatever the current output is. If they are muted or quiet, they are
// unmuted and raised just for the sound, then put back.
import AppKit
import CoreAudio

final class Chime {
  private let speakersUID = "BuiltInSpeakerDevice"
  private let minVolume: Float32 = 0.5
  private var sound: NSSound?   // kept, or it stops when this goes away

  func play(_ mode: String) {
    guard mode != "off", sound?.isPlaying != true,
          let sound = NSSound(contentsOfFile: "/System/Library/Sounds/Glass.aiff", byReference: true) else { return }
    self.sound = sound
    guard mode == "speakers", let speakers = findSpeakers() else { sound.play(); return }
    let muted: UInt32? = read(speakers, kAudioDevicePropertyMute, 0)
    let volume: Float32? = read(speakers, kAudioDevicePropertyVolumeScalar, 0)
    let quiet = volume.map { $0 < minVolume } ?? false
    if muted == 1 { write(speakers, kAudioDevicePropertyMute, UInt32(0)) }
    if quiet { write(speakers, kAudioDevicePropertyVolumeScalar, minVolume) }
    sound.playbackDeviceIdentifier = speakersUID
    sound.play()
    DispatchQueue.main.asyncAfter(deadline: .now() + min(sound.duration + 0.3, 5)) { [self] in
      if quiet, let volume { write(speakers, kAudioDevicePropertyVolumeScalar, volume) }
      if muted == 1 { write(speakers, kAudioDevicePropertyMute, UInt32(1)) }
    }
  }

  private func address(_ selector: AudioObjectPropertySelector, _ scope: AudioObjectPropertyScope) -> AudioObjectPropertyAddress {
    AudioObjectPropertyAddress(mSelector: selector, mScope: scope, mElement: kAudioObjectPropertyElementMain)
  }
  private func findSpeakers() -> AudioDeviceID? {
    let system = AudioObjectID(kAudioObjectSystemObject)
    var list = address(kAudioHardwarePropertyDevices, kAudioObjectPropertyScopeGlobal)
    var size: UInt32 = 0
    AudioObjectGetPropertyDataSize(system, &list, 0, nil, &size)
    var ids = [AudioDeviceID](repeating: 0, count: Int(size) / MemoryLayout<AudioDeviceID>.size)
    AudioObjectGetPropertyData(system, &list, 0, nil, &size, &ids)
    return ids.first { id in
      var property = address(kAudioDevicePropertyDeviceUID, kAudioObjectPropertyScopeGlobal)
      var uid: Unmanaged<CFString>?
      var uidSize = UInt32(MemoryLayout<Unmanaged<CFString>?>.size)
      return AudioObjectGetPropertyData(id, &property, 0, nil, &uidSize, &uid) == noErr && (uid?.takeRetainedValue() as String?) == speakersUID
    }
  }
  private func read<T: BitwiseCopyable>(_ id: AudioDeviceID, _ selector: AudioObjectPropertySelector, _ initial: T) -> T? {
    var property = address(selector, kAudioDevicePropertyScopeOutput)
    var value = initial
    var size = UInt32(MemoryLayout<T>.size)
    return AudioObjectGetPropertyData(id, &property, 0, nil, &size, &value) == noErr ? value : nil
  }
  private func write<T: BitwiseCopyable>(_ id: AudioDeviceID, _ selector: AudioObjectPropertySelector, _ newValue: T) {
    var property = address(selector, kAudioDevicePropertyScopeOutput)
    var settable: DarwinBoolean = false
    guard AudioObjectIsPropertySettable(id, &property, &settable) == noErr, settable.boolValue else { return }
    var value = newValue
    AudioObjectSetPropertyData(id, &property, 0, nil, UInt32(MemoryLayout<T>.size), &value)
  }
}
