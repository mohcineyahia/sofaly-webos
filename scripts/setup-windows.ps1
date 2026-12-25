$ErrorActionPreference = "Stop"

if (-not (Get-Command winget -ErrorAction SilentlyContinue)) {
  throw "winget is required. Install Microsoft App Installer first."
}

$nodeVersion = (Get-Content -Raw -LiteralPath (Join-Path $PSScriptRoot "..\.nvmrc")).Trim()
if ($nodeVersion -notmatch '^\d+\.\d+\.\d+$') {
  throw "The Node.js version in .nvmrc is invalid."
}

foreach ($package in @(
  @{ Id = "Git.Git"; Version = $null },
  @{ Id = "OpenJS.NodeJS"; Version = $nodeVersion },
  @{ Id = "GitHub.cli"; Version = $null }
)) {
  $arguments = @("install", "--id", $package.Id, "--exact", "--accept-package-agreements", "--accept-source-agreements")
  if ($package.Version) {
    $arguments += @("--version", $package.Version)
  }
  & winget @arguments
  if ($LASTEXITCODE -ne 0) {
    throw "winget failed for $($package.Id). Check its output and retry after resolving the error."
  }
}

Write-Output "Open a new PowerShell window, then run npm ci and npm run doctor."
