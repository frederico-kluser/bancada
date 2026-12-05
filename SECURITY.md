# Security policy

## Supported versions

Bancada is pre-1.0. Only the latest release on `main` receives security fixes.

## Reporting a vulnerability

Please **do not open a public issue** for security problems.

Report privately through GitHub: **[Report a vulnerability](https://github.com/frederico-kluser/bancada/security/advisories/new)**
(Security tab → Advisories → Report a vulnerability). Include what you found, how to reproduce it,
the affected version and its impact. You will get an answer within 7 days; fixes are released as
soon as they are ready and credited in the advisory unless you prefer otherwise.

## Security model

Bancada is a **local** tool: a web UI and an API that drive engines on your own machine.

- The server binds to `127.0.0.1` only. `--host 0.0.0.0` must be asked for explicitly and prints a warning.
- Requests with a `Host` header other than the local address are rejected (DNS-rebinding protection).
- State-changing API calls must be same-origin (`Origin` check, `Sec-Fetch-Site: cross-site` refused)
  and must send `Content-Type: application/json`, so a web page you visit cannot drive your GPU.
- Every response carries a strict Content-Security-Policy (`default-src 'self'`, no inline scripts,
  no inline styles), `X-Frame-Options: DENY`, `nosniff` and `Referrer-Policy: no-referrer`.
- The Hugging Face token you can save in Settings is stored in `~/.bancada/settings.json` and is
  never returned by the API.
- Model files come only from the Hugging Face repositories listed in the catalog
  (`src/bancada/data/models.toml`), over HTTPS, with path-traversal checks on every file name.

## Supply chain

- GitHub Actions are pinned to full commit SHAs and run with least-privilege permissions.
- Dependencies are locked (`uv.lock`, `web/package-lock.json`) and watched by Dependabot,
  dependency review and CodeQL. OpenSSF Scorecard runs weekly.
