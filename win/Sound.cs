// The chime. "speakers" makes sure it is heard: if the output is muted or quiet, it is unmuted and raised just for the
// sound, then put back. Windows has no public way to pick the built-in speakers, so this is the default output device.
using System;
using System.IO;
using System.Media;
using System.Runtime.InteropServices;
using System.Windows.Forms;

namespace StillHere
{
  sealed class Chime
  {
    const float MinVolume = 0.5f;
    const double Seconds = 0.75;
    SoundPlayer player;   // kept, or it stops when this goes away
    bool playing;
    IAudioEndpointVolume speakers;
    bool muted, quiet;
    float volume;
    Timer restore;

    public void Play(string mode)
    {
      if (mode == "off" || playing) return;
      speakers = mode == "speakers" ? Speakers() : null;
      muted = quiet = false;
      volume = 1;
      if (speakers != null)
      {
        try
        {
          muted = speakers.GetMute();
          volume = speakers.GetMasterVolumeLevelScalar();
          quiet = volume < MinVolume;
          Guid none = Guid.Empty;
          if (muted) speakers.SetMute(false, ref none);
          if (quiet) speakers.SetMasterVolumeLevelScalar(MinVolume, ref none);
        }
        catch { muted = quiet = false; }
      }
      try
      {
        if (player == null) { player = new SoundPlayer(new MemoryStream(Wave())); player.Load(); }
        player.Play();
      }
      catch { SystemSounds.Asterisk.Play(); }
      if (!muted && !quiet) { Release(speakers); speakers = null; return; }

      playing = true;
      restore = new Timer { Interval = (int)((Seconds + 0.3) * 1000) };
      restore.Tick += (s, e) => Restore();
      restore.Start();
    }

    public void Restore()
    {
      if (!playing) return;
      playing = false;
      if (restore != null) { restore.Dispose(); restore = null; }
      try
      {
        Guid none = Guid.Empty;
        if (quiet) speakers.SetMasterVolumeLevelScalar(volume, ref none);
        if (muted) speakers.SetMute(true, ref none);
      }
      catch { }
      finally { Release(speakers); speakers = null; }
    }

    static IAudioEndpointVolume Speakers()
    {
      object devices = null;
      IMMDevice device = null;
      try
      {
        devices = Activator.CreateInstance(Type.GetTypeFromCLSID(new Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")));
        ((IMMDeviceEnumerator)devices).GetDefaultAudioEndpoint(0, 1, out device);   // eRender, eMultimedia
        Guid id = typeof(IAudioEndpointVolume).GUID;
        object endpoint;
        device.Activate(ref id, 1, IntPtr.Zero, out endpoint);   // CLSCTX_INPROC_SERVER
        return (IAudioEndpointVolume)endpoint;
      }
      catch { return null; }
      finally { Release(device); Release(devices); }
    }

    static void Release(object com)
    {
      try { if (com != null && Marshal.IsComObject(com)) Marshal.ReleaseComObject(com); } catch { }
    }

    static byte[] Wave()
    {
      const int rate = 44100;
      double[][] notes = { new[] { 988.0, 0, 0.18 }, new[] { 1319.0, 0.16, 0.5 } };
      int samples = (int)(rate * Seconds);
      MemoryStream stream = new MemoryStream();
      BinaryWriter wave = new BinaryWriter(stream);
      wave.Write(new[] { 'R', 'I', 'F', 'F' });
      wave.Write(36 + samples * 2);
      wave.Write(new[] { 'W', 'A', 'V', 'E', 'f', 'm', 't', ' ' });
      wave.Write(16);
      wave.Write((short)1);
      wave.Write((short)1);
      wave.Write(rate);
      wave.Write(rate * 2);
      wave.Write((short)2);
      wave.Write((short)16);
      wave.Write(new[] { 'd', 'a', 't', 'a' });
      wave.Write(samples * 2);
      for (int i = 0; i < samples; i++)
      {
        double t = (double)i / rate, value = 0;
        foreach (double[] note in notes)
        {
          double from = t - note[1];
          if (from < 0 || from >= note[2]) continue;
          double envelope = Math.Min(1, from / 0.005) * Math.Exp(-from * 5);
          value += (Math.Sin(2 * Math.PI * note[0] * from) + 0.3 * Math.Sin(4 * Math.PI * note[0] * from)) * envelope;
        }
        wave.Write((short)Math.Max(-32767, Math.Min(32767, Math.Round(value * 0.75 * 32767))));
      }
      wave.Flush();
      return stream.ToArray();
    }
  }

  [ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IMMDeviceEnumerator
  {
    void EnumAudioEndpoints(int dataFlow, int stateMask, out IntPtr devices);
    void GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice device);
  }

  [ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IMMDevice
  {
    void Activate(ref Guid id, int context, IntPtr parameters, [MarshalAs(UnmanagedType.IUnknown)] out object endpoint);
  }

  [ComImport, Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IAudioEndpointVolume
  {
    void RegisterControlChangeNotify(IntPtr notify);
    void UnregisterControlChangeNotify(IntPtr notify);
    uint GetChannelCount();
    void SetMasterVolumeLevel(float level, ref Guid context);
    void SetMasterVolumeLevelScalar(float level, ref Guid context);
    float GetMasterVolumeLevel();
    float GetMasterVolumeLevelScalar();
    void SetChannelVolumeLevel(uint channel, float level, ref Guid context);
    void SetChannelVolumeLevelScalar(uint channel, float level, ref Guid context);
    float GetChannelVolumeLevel(uint channel);
    float GetChannelVolumeLevelScalar(uint channel);
    void SetMute([MarshalAs(UnmanagedType.Bool)] bool mute, ref Guid context);
    [return: MarshalAs(UnmanagedType.Bool)] bool GetMute();
  }
}
