# Security Policy

## Supported versions

Security fixes are currently made on the latest released minor version.

## Reporting a vulnerability

Please do not open a public issue containing credentials, private project files, or exploit details. Use the repository host's private vulnerability-reporting feature when available, and include the affected version, impact, and a minimal reproduction with secrets removed. Maintainers should acknowledge a report within seven days.

## Scanner guarantees and limits

`uni-app-doctor` is designed to be read-only. It enumerates directories and reads a limited set of project configuration and component files for diagnostics. Reports use relative paths and fixed messages; they do not include file contents or credential values. The scanner does not execute project scripts or follow directory symbolic links.
