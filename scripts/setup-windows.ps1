$ErrorActionPreference = "Stop"

if (-not (Get-Command winget -ErrorAction SilentlyContinue)) {
  throw "winget is required. Install Microsoft App Installer first."
}

$nodeVersion = (Get-Content -Raw -LiteralPath (Join-Path $PSScriptRoot "..\.nvmrc")).Trim()
if ($nodeVersion -notmatch '^\d+\.\d+\.\d+$') {
  throw "The Node.js version in .nvmrc is invalid."
}

foreach ($package in @(
  @{ Id = "Git.Git"; Command = "git.exe"; Version = $null },
  @{ Id = "OpenJS.NodeJS"; Command = "node.exe"; Version = $nodeVersion },
  @{ Id = "GitHub.cli"; Command = "gh.exe"; Version = $null }
)) {
  $arguments = @("install", "--id", $package.Id, "--exact", "--accept-package-agreements", "--accept-source-agreements")
  if ($package.Version) {
    $arguments += @("--version", $package.Version)
  }
  & winget @arguments
  $result = $LASTEXITCODE
  if ($result -eq -1978335189) {
    $command = Get-Command $package.Command -ErrorAction SilentlyContinue
    if (-not $command) {
      throw "winget reported no update for $($package.Id), but its command is not on PATH. Open a new PowerShell window and retry."
    }
    $versionOutput = @(& $command --version)
    if ($LASTEXITCODE -ne 0 -or $versionOutput.Count -lt 1 -or -not $versionOutput[0]) {
      throw "The installed $($package.Id) command could not be verified."
    }
    if ($package.Version -and ($versionOutput.Count -ne 1 -or $versionOutput[0] -cne "v$($package.Version)")) {
      throw "The installed Node.js version does not match .nvmrc. Install the pinned version and retry."
    }
    Write-Output "$($package.Id) is already available."
  } elseif ($result -ne 0) {
    throw "winget failed for $($package.Id). Check its output and retry after resolving the error."
  }
}

Write-Output "Open a new PowerShell window, then run npm.cmd ci and npm.cmd run doctor."
