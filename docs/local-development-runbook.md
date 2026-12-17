# SkillConnect on Windows PowerShell 5.1

These commands manage the existing synthetic calling demo on one Windows machine. They use the dedicated PostgreSQL 18 cluster at port 55457. The manager never adopts services started by another terminal. Use that terminal to stop an externally started demo when you are ready to hand ownership to the scripts.

## Prerequisites

- Use Windows PowerShell 5.1 under the Windows user who created the DPAPI backup. Run the commands from the repository root.
- Install the project's Go and Node.js toolchains and the frontend dependencies. Use npm ci from apps/web if node_modules is missing.
- Keep PostgreSQL 18 under C:\Program Files\PostgreSQL\18\bin, LiveKit 1.13.11 at C:\tools\livekit\livekit-server.exe, and the existing PostgreSQL cluster at %USERPROFILE%\skillconnect-postgres-permanent.
- Keep the already prepared synthetic database skillconnect_mvp and its skillconnect_mvp_app role. The separate PostgreSQL Windows service on port 5432 is independent.
- Browser launching expects the standard Chrome, Edge and Brave installation paths.

## Commands

~~~powershell
Set-Location C:\Users\Lenovo\Desktop\skillconnect-mvp
.\scripts\status-skillconnect.ps1
.\scripts\start-skillconnect.ps1
.\scripts\open-skillconnect-browsers.ps1

# Start and open the synthetic browser profiles in one command.
.\scripts\start-skillconnect.ps1 -OpenBrowsers

# Allow a cold Next.js compile extra time.
.\scripts\start-skillconnect.ps1 -TimeoutSeconds 120

# Inspect the shutdown targets, then stop the managed services.
.\scripts\stop-skillconnect.ps1 -WhatIf
.\scripts\stop-skillconnect.ps1
~~~

End all active calls and meetings first. For a service that failed graceful shutdown, review the ownership and remaining PID in status before explicitly authorizing forced termination.

~~~powershell
.\scripts\stop-skillconnect.ps1 -Force -Confirm
~~~

Even with Force, PostgreSQL uses pg_ctl fast shutdown for its verified dedicated postmaster. Retry or investigate the cluster log if it fails. Normal browser windows, dedicated browser profiles, and external services are outside manager ownership.

The launcher opens http://127.0.0.1:8080/login with --allow-loopback-in-peer-connection and --no-first-run. Sign in with the existing synthetic access key for each profile. Use Edge-Diagnostic for Employee B.

| Employee | Browser | Profile under %LOCALAPPDATA%\SkillConnectDemo |
| --- | --- | --- |
| A | Chrome | Chrome |
| B | Edge | Edge-Diagnostic |
| C | Brave | Brave |

Preview the browser targets with .\scripts\open-skillconnect-browsers.ps1 -WhatIf. The launcher validates the gateway first.

## Credentials

The default backup is %USERPROFILE%\Desktop\SkillConnect_Backup_2026-12-16\skillconnect-env-encrypted.xml. To use the same encrypted backup from another local path, pass -EnvironmentFile to start or status.

~~~powershell
$demoBackup = 'C:\secure-backups\skillconnect-env-encrypted.xml'
.\scripts\status-skillconnect.ps1 -EnvironmentFile $demoBackup
.\scripts\start-skillconnect.ps1 -EnvironmentFile $demoBackup
~~~

A complete process environment takes precedence and is validated as a unit. For a partial environment, any set values must agree with the backup. Select -UseEncryptedEnvironment explicitly if you want the backup to supply the child configuration despite existing variables. This selection leaves your original shell environment intact.

The backup requires the original Windows account and machine. The manager imports the existing DPAPI strings into memory and passes the necessary values only in child environments. LiveKit receives LIVEKIT_KEYS and Go receives the database URL, LiveKit settings and employee hashes. The PostgreSQL readiness probe uses PGPASSWORD in its child environment. The browser launcher leaves access-key entry to you.

The URL must identify 127.0.0.1:55457, skillconnect_mvp and skillconnect_mvp_app, with sslmode=disable as the only URL option. The SQL readiness probe runs read-only and checks the effective database, role, server address and port. Keep backups separately secured and back up the existing cluster using the established procedure. Start and stop operate on the prepared cluster and require no database migration.

## Ownership, health and troubleshooting

On startup, the manager checks PostgreSQL first, then LiveKit, Next.js and Go. LiveKit must own both TCP 7880 and UDP 7882. Next.js must return HTTP 200 from /login. The Go gateway must return HTTP 200 and JSON status ok from /health. A bound port alone is insufficient. Status shows listener, verified identity, ownership and readiness separately.

The manager uses a per-checkout directory under %LOCALAPPDATA%\SkillConnectDemo\manager. It prints the exact manager.log path on startup. The lock serializes starts and stops. processes.json and its previous copy contain nonsecret process IDs, creation times and ownership markers. A stale PID is checked against its creation time before any stop. The existing PostgreSQL log is %USERPROFILE%\skillconnect-postgres-permanent.log. The manager records service stages, exit codes and readiness failures. It does not persist native service output because that output can contain sensitive data.

- **External and Ready** means a compatible local service is already running. Repeated start reuses it. To switch to manager ownership, end calls and gracefully stop that service from its original terminal first.
- **Port conflict** means the expected process or loopback bind could not be verified. Inspect the port owner before freeing it. The manager never automatically takes over a listener.
- **Database check failed** means the database, role, password or connection did not pass the read-only check. Check the encrypted backup and the dedicated cluster log.
- **LiveKit not ready** means the signaling HTTP probe or UDP ownership check failed. A bound UDP socket confirms availability for the SFU. Actual WebRTC packet delivery needs a synthetic browser call.
- **Startup failure** triggers rollback of services started during that invocation. If a managed console cannot be verified or signaled, the manager retains its process record for explicit shutdown.
- **Graceful shutdown unavailable** can occur when a child detached from its dedicated console. The manager refuses to signal a shared or unverifiable console. Stop the original process through its terminal if possible or explicitly authorize termination of verified managed processes.
- Antivirus scans and a cold Go build or Next.js compile can delay startup. The default readiness budget is 60 seconds per service, plus the bounded native startup and health probes.

## Manager regression tests

~~~powershell
.\scripts\tests\local-development.test.ps1
~~~

The regression runner uses temporary encrypted fixtures and simulated service transitions.

Keep all services on loopback with the dedicated synthetic accounts and profiles. This workflow uses the local-only media build tag. LiveKit admission revocation remains unresolved, so the demo is unsuitable for LAN, tunnels, public exposure or real employee media. [Media security notes](media-security.md)
