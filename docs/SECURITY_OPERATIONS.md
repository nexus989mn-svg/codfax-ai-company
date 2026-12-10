# Codfax Security Operations & Incident Response

## Security objective
Prevent unauthorized access, credential exposure, data exfiltration, destructive agent actions, account takeover, abuse, and service disruption. No design can guarantee zero risk; controls must be layered, monitored, tested, and recoverable.

## Emergency controls (implementation requirement)
The owner-facing control plane must provide:
- **Global kill switch:** immediately stop new agent runs, revoke active tool sessions, pause scheduled jobs and outbound campaigns, and disable high-risk integrations. It must not delete data or workflows.
- **Scoped kill switch:** stop one agent, one provider connection, one project, or one workflow.
- **Credential response:** revoke/rotate the affected token at its provider. A kill switch cannot invalidate an external provider token unless revocation is explicitly implemented and tested.
- **Safe mode:** allow read-only diagnostics and evidence collection while blocking writes, deployments, outbound messages, payments, and workflow activation.
- **Recovery:** require owner MFA, a fresh security review, credential rotation where indicated, and explicit resume approval.

The kill switch must be server-side, authenticated, audited, idempotent, and independent of the AI model. Do not implement it as a frontend-only button.

## Alerting
Send high-severity alerts to the owner's WhatsApp through the configured, authorized provider (e.g. Evolution API). Do not hardcode phone numbers or tokens. Use:
- Severity levels: critical, high, medium, informational.
- Deduplication/cooldowns to avoid alert storms.
- Signed webhook delivery, retries with bounded backoff, dead-letter handling.
- Message content limited to incident ID, severity, affected service, timestamp, safe summary, and dashboard link. Never include secrets, tokens, full customer records, or raw request bodies.
- Secondary alert channel (email or push) because WhatsApp delivery can fail.
- Delivery status and acknowledgement tracking.
- Test alert button and documented escalation path.

Critical events: repeated auth failures, unexpected privilege changes, secret-scan findings, unusual API spikes, suspicious outbound activity, unexpected production deployment, WAF attack alerts, agent policy violations, data access anomalies, provider token failures, and kill-switch activation.

## Incident playbook
1. Detect and classify severity.
2. Trigger safe mode / pause affected agents and schedules.
3. Preserve sanitized logs, audit events, deployment IDs, and timestamps.
4. Revoke the compromised credential at the source; rotate dependent credentials.
5. Restrict affected account/project integration scopes and invalidate sessions.
6. Check GitHub audit/security events, Vercel deployments/logs/firewall traffic, n8n execution history, and provider access logs.
7. Determine the affected data and time window. Do not delete evidence.
8. Restore from a known-good commit/backup; deploy to preview, test, then obtain owner approval for production.
9. Notify affected parties when legally/contractually required.
10. Write a post-incident report with root cause, scope, remediation, and preventive actions.

## Account and project connections
- Connect each provider using OAuth or provider-issued scoped tokens.
- Never request or store the user's Claude, ChatGPT, GitHub, Vercel, Google, Meta, or VS Code passwords.
- Prefer OAuth authorization-code flow with PKCE, state/nonce validation, exact redirect URI allowlists, short-lived access tokens, refresh-token rotation, and revocation.
- Store secrets in encrypted server-side storage; never expose them to the browser or model context.
- Each integration must display owner, granted scopes, connected account, last use, expiration, revoke action, and test status.
- Claude and ChatGPT are not interchangeable generic account credentials. Use official APIs or supported OAuth/MCP integrations; a paid consumer chat subscription does not automatically grant API access.
- VS Code integration should use a controlled extension/MCP bridge or local companion with explicit tool allowlists, not remote desktop credentials or unrestricted terminal access.

## Network and application hardening
- Enforce MFA/passkeys for owner and administrators.
- RBAC with per-project and per-agent scopes.
- Server-side authorization on every route and object (prevent IDOR).
- CSRF protection for cookie-authenticated mutations; strict CORS allowlist.
- Rate limits by IP, user, token, route, and tenant; body-size and timeout limits.
- Validate all inputs with schemas; parameterize SQL; escape output; avoid unsafe HTML rendering.
- SSRF protection: block loopback, link-local, private, metadata-service and non-allowlisted destinations from server-side fetch tools; validate DNS and redirects.
- Security headers, CSP, HSTS, secure cookies, TLS, dependency pinning, and patch cadence.
- Separate preview/test/production environments and credentials.
- No production secrets in preview; no secrets in Git, issue comments, prompts, agent memory, or logs.
- Restrict webhook methods, signatures, timestamps, replay windows, and payload size.
- Use WAF managed rules and rate limits staged in log mode before enforcing. Avoid blanket blocks that lock out legitimate users.
- Keep platform DDoS mitigation enabled. Never pause system DDoS mitigation as an automated response.

## Agent safety and skills
Every skill is untrusted capability metadata, not a permission grant. Install only reviewed skills from trusted sources, pin versions/commits, inspect scripts and network access, scan for secrets and malicious instructions, record provenance and license, and assign least-privilege tools. Skills may suggest actions but cannot override policy. Block skill installation or updates from arbitrary URLs without review.

## Required tests before live autonomy
Authentication/session tests; authorization matrix; IDOR; CSRF; SSRF; XSS; SQL injection; prompt injection; webhook signature/replay; rate limits; secret scanning; dependency audit; tenant isolation; kill-switch tests; backup restore; alert delivery and failover; production rollback. Record results and owner sign-off.

## Current status
This document is a design and operating requirement. The current Codfax repository does not yet implement the global kill switch, WhatsApp alerts, MFA/RBAC, encrypted integration vault, persistent audit log, WAF policy, or agent runtime. Do not connect production accounts or enable autonomous write access until those controls are implemented and verified.
