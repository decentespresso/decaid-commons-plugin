# Decent Commons for Decaid

`commons.reaplugin` is a Decaid extension. When Decaid starts, it reads your
[Decent Commons](https://decentespresso.com/commons/) to-do list and installs the
Decaid skins on it.

On a Decaid skin's Commons page, press **Install this skin in Decaid**. The next
time Decaid starts, this plugin finds it on your list and installs it from the
skin's newest GitHub release. Decaid keeps it updated after that.

## Asking first

The plugin asks before it installs anything. Decaid has no Yes/No dialog for
plugins yet, so it shows a Decaid notification instead. Its **Confirm** button
opens your to-do list on decentespresso.com, where you press **Yes, install it in
Decaid**. When you come back to Decaid, the plugin installs it.

When Decaid offers `host.confirm()`, the plugin asks there instead, without
leaving the app.

## What it uses

| Permission | For |
|---|---|
| `proxy.decent_api` | Reading your to-do list from decentespresso.com as you, through Decaid's account proxy. Decaid asks you once to allow this. |
| `manage.extensions` | Installing a skin: `POST /api/v1/webui/skins/install/github-release` |
| `notifications` | The "waiting" and "installed" notices |
| `log` | Its log lines |

The to-do list is `GET https://decentespresso.com/support/api/commons_todos?app=decaid`.
When a skin is installed, the plugin reports it with `action=done&id=<to-do>` on
the same address. It sends that as a GET, because Decaid's proxy lets plugins
POST only to `support/api/shot_upload`.

## Development

Plain JavaScript and JSON under `commons.reaplugin/`. No build step and no
dependencies.

```bash
node --check commons.reaplugin/plugin.js
node --test test/plugin.test.js
```

## Release

1. Update `version` in `commons.reaplugin/manifest.json`.
2. Update `VERSION` in `commons.reaplugin/plugin.js` to the same value.
3. Commit and push, then tag `vX.Y.Z` and push the tag.

GitHub Actions checks the versions, runs the tests, packages
`commons.reaplugin/` and publishes one ZIP release asset. Install it in Decaid
from Plugins → Install plugin → GitHub release: `decentespresso/decaid-commons-plugin`.

## Licence

Copyright (C) 2026 Decent Espresso. This plugin is free software, licensed under the
[GNU General Public License v3.0](LICENSE).
