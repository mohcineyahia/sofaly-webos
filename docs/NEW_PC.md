# Set up a new Windows PC

This guide uses Windows, PowerShell and winget. Docker is not required.

## Install the tools

1. Install the GitHub Copilot app and sign in to a GitHub account that can access this repository. Install Microsoft's App Installer if `winget` is not available.
2. From the repository's GitHub page, download and extract the source ZIP. Open PowerShell in the extracted folder and run:

   ```powershell
   powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\setup-windows.ps1
   ```

   The execution-policy change applies only to this PowerShell process. The script asks winget to install Git, GitHub CLI and the exact Node.js version in `.nvmrc`. Review any installer prompts. If that Node version is not available through winget, install the exact version by another trusted method and rerun the checks. The script does not install TV keys or access the TV.
3. Open a new PowerShell window so the tools are on `PATH`. Copy the HTTPS clone address from the repository's GitHub page, then clone it and enter the new folder:

   ```powershell
   git clone "<REPOSITORY_CLONE_ADDRESS>"
   Set-Location "<CLONE_FOLDER>"
   ```

4. From the repository root, run:

   ```powershell
   npm.cmd ci
   npm.cmd run doctor
   ```

   `npm ci` installs the locked project dependencies, including the webOS CLI. Doctor checks Node against both project pins, npm, Git, GitHub CLI and the local webOS CLI. It exits with an error when a required check fails.
5. Sign in to GitHub CLI with `gh auth login` if needed. Follow the prompts on your own PC; do not share authentication codes. When installing a CI package, the [installation guide](INSTALL_ON_TV.md#3-install-a-ci-package) requires a clean checkout at the exact push SHA and `npm ci` at that revision.

## Pair and check the TV

Connect the PC and TV to the same trusted Wi-Fi network. Follow [Developer Mode and pairing](INSTALL_ON_TV.md#1-turn-on-developer-mode), then check the connection from the repository root:

```powershell
npm.cmd run doctor -- --tv
```

The optional TV check contacts the paired device using the `tv` alias, or `SOFALY_TV_DEVICE` if set as described in the pairing guide. It reports success or failure without printing the CLI's output. A failure does not prove that pairing was lost: check the TV, network, Developer Mode and pairing steps. Doctor does not verify playback or extend Developer Mode.

Do not paste raw pairing command output, the TV address, passphrase or credentials into the repository, issues, pull requests, logs or project Library.

## Resume work in GitHub Copilot

Open the GitHub Copilot app, select or add this repository, then open the project's **Project** mode. Resume the existing project and its session, or create a session in the project for new work. Follow the app's sign-in and repository trust prompts yourself. See the [development guide](DEVELOPMENT.md) for local work, testing and packaging.
