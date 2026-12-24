# Agy Quota

Minimal Antigravity plugin providing only:

1. **Composer Quota Indicator & Popover**: Remaining quota next to the composer context ring (`5h + Weekly`, `5h`, `Weekly`, or `Auto`), with a compact full-quota popover (model groups, 5h/weekly progress bars, reset countdowns, weekly pace summary, and manual refresh).
2. **Composer Quota Halo**: Outer SVG quota halo around the composer frame (`>=50%` teal, `20%-49%` amber, `<20%` red; semantic or monochrome).
3. **Side Panel Controls & Compatibility Guard**: Native Antigravity Aux Pane with English (default) / 简体中文 switching, CDP status, one-click manual relaunch, optional circuit-breaker-protected auto-relaunch, and safe degradation if an official Antigravity update changes internal structures.

## Install

Requires Node.js >= 22.13:

```sh
./install.sh
```

Restart Antigravity once after installation. Other plugins, accounts, and chat history are preserved.

## Zero-Relaunch Startup (macOS)

To launch Antigravity with the local debug port active on the first launch (no second restart, survives official app updates):

```sh
./launch-antigravity.sh
```

Or run directly:

```sh
open -a "/Applications/Antigravity.app" --args --remote-debugging-port=0
```

## Uninstall

```sh
./uninstall.sh
```

Pass `--remove-data` to also remove saved settings in `~/.gemini/antigravity/plugin_data/agy-quota/`.

## Test

```sh
npm test
```
