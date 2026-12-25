# Sofaly

Sofaly is a TV player for your own movies and series from an Xtream-compatible server. Browse and play with your remote, resume watching, save favorites, and choose audio and subtitles when available.

Sofaly is intended for recent LG webOS TVs and has been tested on an LG C5. Other models and webOS versions have not been verified; playback, codecs and track support can differ.

## What you need

- An LG account with access to the LG Developer site and the Developer Mode app.
- A compatible TV and a Windows PC on the same trusted Wi-Fi network.
- Your own Xtream-compatible service and its sign-in details. Sofaly does not provide content or a subscription.
- A GitHub account with access to this repository and its Actions artifacts.

## Set up the TV and PC

1. Sign in to your LG account and register for an [LG Developer account](https://webostv.developer.lge.com/).
2. On the TV, install and open **Developer Mode** from LG Apps. Sign in, enable **Dev Mode Status**, and allow the TV to restart. Open the app again and check the remaining time. Follow [LG's guide](https://webostv.developer.lge.com/develop/getting-started/developer-mode-app) if needed.
3. Connect the TV and PC to the same trusted Wi-Fi network. Keep the TV on and online for pairing and installation.
4. On the PC, follow the [new-PC setup guide](docs/NEW_PC.md) to install the tools and project dependencies.
5. Follow [Pair the PC once](docs/INSTALL_ON_TV.md#2-pair-the-pc-once). Enter the TV address and passphrase only when prompted locally; do not share them.
6. Follow [Install a CI package](docs/INSTALL_ON_TV.md#3-install-a-ci-package). Today, use a verified artifact from a successful `main` CI run. The guide explains how to verify the archive and install and launch it.
7. On the TV, open Sofaly and enter your service address, username and password. Use the remote to browse your movies and series. Credentials stored on the TV are not protected by a secret vault, so use a trusted personal device.

**Future installation:** starting with v1.0.0, GitHub Releases are the intended package download path. No version is published yet; use the CI artifact process above. The [release installation guide](docs/INSTALL_ON_TV.md#install-a-github-release-instead) describes the planned verification.

## Keep Developer Mode active

Developer Mode expires. While time remains, open its app on the TV and select **EXTEND** manually. If it expires, the TV can remove developer apps and their local data, including Sofaly history and favorites. Follow [the recovery instructions](docs/INSTALL_ON_TV.md#4-keep-developer-mode-active). Automatic renewal is not assumed to work.

## More information

The Home menu has a read-only Diagnostic screen for connection, version and storage information. Sofaly checks for a newer GitHub Release once per session; it does not install updates automatically.

- [New-PC setup](docs/NEW_PC.md), [TV installation and verification](docs/INSTALL_ON_TV.md)
- [Development guide](docs/DEVELOPMENT.md), [specification](docs/SPEC.md), [TV capabilities](docs/TV_CAPABILITIES.md)
- [Project architecture](https://mohcineyahia.github.io/sofaly-webos/architecture.html)

Screenshots and demonstrations must use only the fake server and synthetic content. Never share credentials, stream addresses, TV addresses or passphrases.

MIT license: [LICENSE](LICENSE).
