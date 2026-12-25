# Security policy

## Reporting a vulnerability

Please report vulnerabilities through
[GitHub's private vulnerability reporting](https://github.com/mohcineyahia/sofaly-webos/security/advisories/new).
Do not open a public issue or include real credentials, server addresses,
stream URLs, TV IP addresses, passphrases, or provider content in a report. Use
synthetic data when possible.

The maintainer aims to acknowledge reports within 7 days and provide status
updates at least every 30 days. Target remediation times after confirmation are
7 days for critical, 30 days for high, 90 days for medium, and 180 days for low
severity. These are goals, not guarantees; the maintainer will communicate
delays privately.

## Local data

Sofaly can store account credentials in the TV's `localStorage`. This storage is
not encrypted by Sofaly and is not a secret vault. Anyone with sufficient access
to the device or its application data may be able to read those credentials.
Stream URLs also contain credentials and must never be logged or shared.

## Fuzzing

OpenSSF Scorecard currently reports that no fuzzing integration was detected.
This project is small, browser-only TypeScript/Vite software with no native
parser exposed as a library. Fuzzing is therefore not applicable as a
repository-maintenance requirement at this milestone. The alert remains visible
and is deferred to [#195](https://github.com/mohcineyahia/sofaly-webos/issues/195),
which proposes fuzz testing for the subtitle and Matroska parsers after V1.
