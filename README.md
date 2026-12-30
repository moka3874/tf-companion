# TF Companion

WebUI add-on for [TargetedFix](https://github.com/VisionR1/TargetedFix). Check apps, edit profiles, apply. The WebUI button appears on the TargetedFix module card.

## Requirements

- TargetedFix v5
- KernelSU or KernelSU Next
- Android 9+ arm64

Magisk is not supported.

## Install

1. Flash `TF-Companion-v*.zip` from Releases.
2. KernelSU > Modules > TargetedFix > WebUI.

If the button doesn't show, reboot once.

## Features

- All installed apps with names and search, checkboxes unchecked by default
- Per-app profile: `<process>.prop` (MODEL, BRAND, FINGERPRINT, any PIFork field)
- Common profile: `fix.prop`
- 6 device templates, editable in Settings
- Random identity generator
- Sub-processes (`pkg:sub`) and stop app
- Backup / restore to `/sdcard/Download`

## How it works

Symlinks the UI into the TargetedFix module:

```
/data/adb/modules/targetedfix/webroot -> /data/adb/modules/tf_companion/webui
```

Config path: `/data/adb/modules/targetedfix/config`

- `target.txt`: targeted processes
- `fix.prop`: common profile
- `<process>.prop`: per-app profile

Changes apply when the app restarts, no reboot needed.

## Limitations

- Assumes the `targetedfix` module id
- Checking an app targets its main process only
- App names require `labeldex.jar` (`app_process` + hidden API); falls back to package names if it fails

## Build

```sh
./build.sh
```

## Credits

- [TargetedFix](https://github.com/VisionR1/TargetedFix) by VisionR1
- [PIFork](https://github.com/osm0sis/PlayIntegrityFork) by osm0sis

## License

MIT
