# stillhere

Reading something long, and your tracker or chat app decides you are idle? stillhere asks **"Still here?"** 25 seconds
before that. Touch the mouse or click the button and you stay active. If you are away, the popup closes by itself and you
go idle as normal.

It works with any tracker, because they all look at the same thing: time without keyboard or mouse.

## Install

Needs macOS 12 or newer and Node 20 or newer.

```
npm install -g stillhere
stillhere
```

`stillhere` asks four things. Enter keeps the default, and nothing is changed until you have answered everything.

1. **Which tracker is on this Mac?** It looks for common ones (Hubstaff, TimeCamp, Harvest, Clockify, DeskTime) and for
   other apps that start at login. You can also pick another one, type an app's name, or choose no tracker.
2. **Idle time:** how long without input until you are counted as idle. It suggests your tracker's usual limit. Your company
   may have changed it, so ask if you are not sure.
3. **Sound:** the laptop speakers even when muted, wherever sound plays now, or no sound.
4. **Where do you use Claude?**

| Answer | You get |
|---|---|
| In the terminal or Both | A line in the Claude Code status line. If you have a status line, it stays and this goes below it. |
| Claude Desktop or I don't use Claude | Nothing extra |

Everyone gets the popup and a menu bar item with **Stop** and **Resume**. stillhere runs in the background and starts again when you log in.

## What you see

The status line. It turns amber, then red, when idle is near, and gets shorter in a narrow window:

```
StillHere │ ● Hubstaff on │ app in front: Code │ ▰▰▰▰▰▰▰▰▰▱ 96% active (2h32m), 7m idle │ 🔔 popup on │ ☰ menu
StillHere │ ● Hubstaff on │ app in front: Code │ ⏳ idle in 0:45 ▰▰▰▰▱▱▱▱▱▱ │ 96% active (2h32m), 7m idle │ 🔔 popup on │ ☰ menu
```

**Cmd+click ☰ menu** to open the menu, or **the bell** to turn the popup off or on. The macOS Terminal app has no clickable
links, so type `stillhere` there.

The menu bar item shows today's active time, or a countdown when idle is near. It has the same menu:

- today's active and idle time, keys and clicks
- **What can my tracker see?**
- **Stop popup** until you resume it, or stop it for 1 hour, 3 hours or until tomorrow; **Resume popup** turns it back on
- **Count today from…** a time, like 8:15, when your tracker started later than stillhere, or from now at zero. What came
  before is taken off today's time
- change the idle time and sound

## One command

You only need `stillhere`. After setup it shows your day and asks what you want to do: turn the popup off, change your answers or
uninstall. After an update with `npm install -g stillhere`, run it once to start the new version.

For scripts there are also `stillhere status`, `on`, `off 3h`, `reset 8:15`, `uninstall`, and `line`, which prints one line for tmux, Starship or your
own prompt. `stillhere --help` lists everything.

To remove it completely, choose Uninstall first, then run `npm uninstall -g stillhere`. npm alone does not stop it.

## What can my tracker see?

Some trackers only count. Others take screenshots or record what you type. stillhere helps you find out:

- **Keyboard:** it warns you by itself, in the line and the menu, when your tracker is listening to the keyboard. It may only be
  counting keys, but it could read them. No warning is not proof: there are other ways to read keys.
- **Screen and the rest:** the menu opens the right lists in System Settings: Screen Recording, Input Monitoring and Accessibility. If
  your tracker is not in a list, or is switched off there, macOS does not let it do that. If it is on, assume it can.
- **Websites:** a tracker's browser add-on is separate. Look at the add-ons in your browser.

It cannot see what a tracker really recorded or sent, and it does not block anything.

## What the numbers mean

stillhere measures active time, idle time, keys and clicks **itself**, from when you install it. They show the kind of
activity a tracker can see. **They are not what your tracker recorded or sent**, and they will not match its numbers exactly.

| | |
|---|---|
| **Active** | You used the keyboard or mouse within your idle time |
| **Idle** | The Mac was on and unlocked, but nobody touched it for longer than that |
| **Away** | The screen was locked, the lid was closed, or the Mac was asleep or shut down |

Away counts from your first activity of the day, so the night is not in it. The percentage compares active with idle only. Your
tracker may count these times differently.

"Running" means the tracker's program is running. It can be running and still be paused.

## Your privacy

- **It never clicks, types or moves the mouse for you.** It only reminds you.
- **It sends nothing anywhere.** There are no network calls.
- **It does not see what you type.** macOS gives it a number of key presses, not the keys. It asks for no permissions.
- **It keeps only today's totals**, also as they were every 5 minutes so you can count from a later time. No app names, no earlier days.
- **No admin password.** Everything is in `~/.stillhere`, plus `~/Library/LaunchAgents/stillhere.app.plist`, which starts it
  at login. In Claude Code's settings it changes only `statusLine`.
- **You can check it.** The Mac program is built from the files in `mac/` with `scripts/build-app.sh`.

## Support

Made with ❤️ by [Abdul Hadi Waseem](https://github.com/Abdul-Hadi-Waseem). If stillhere helps you, please
[star it on GitHub](https://github.com/Abdul-Hadi-Waseem/stillhere). It helps other people find it.

Found a bug, or is your tracker missing from the list? [Open an issue](https://github.com/Abdul-Hadi-Waseem/stillhere/issues).

MIT license.
