# Curated Skill Packs for Codfax Agents

This is a review queue, not permission to install arbitrary third-party code. Each skill must be reviewed, pinned to a commit/version, license-checked, scanned, and mapped to an agent/tool allowlist before activation.

## Core platform and security
- Vercel Auth — authentication, sessions, protected routes.
- Vercel Firewall — WAF, DDoS posture, rate limiting, attack response.
- Vercel Sandbox — isolate untrusted code execution.
- Vercel Connect — scoped provider credentials and OAuth.
- Vercel Queues / Workflow — durable jobs, retries, idempotency.
- Vercel AI SDK / AI Gateway — model routing, tool calling, cost controls.
- Vercel Deployments CI/CD — preview, approvals, rollback.
- Supabase security / Postgres best practices — only for explicitly authorized database projects.
- OWASP ASVS / Top 10 review checklist — security review reference.
- Secret scanning, CodeQL, Dependabot — repository hygiene.

## Engineering and operations
- TypeScript / Next.js / React best practices.
- GitHub workflow, pull request review, branch protection.
- Test-driven development, unit/integration/e2e tests.
- Accessibility, performance, observability, incident response.
- n8n workflow design, webhook validation, retries, idempotency.
- API design, schema validation, OpenAPI documentation.
- Docker hardening and infrastructure-as-code review.

## Growth and commercial operations
- ICP research and lead qualification.
- CRM hygiene and pipeline management.
- Ethical outbound copywriting and compliant follow-up.
- Customer support triage and knowledge-base maintenance.
- Proposal drafting, sales enablement, meeting preparation.
- Marketing strategy, content calendar, brand voice, campaign analytics.
- SEO and local search optimization.
- Instagram content planning, creative testing, insights analysis and scheduling through official Meta APIs.
- Social publishing only with authorized account scopes, platform limits, disclosure, and approval policy.

## Design and creative
- Brand systems and design tokens.
- Responsive UX/UI and accessibility.
- Visual storytelling, motion design, image/video production.
- Design QA and asset management.

## Mandatory skill review checklist
1. Source repository, maintainer, license, release/commit and provenance.
2. Read all SKILL.md instructions and inspect scripts, dependencies, binaries and network destinations.
3. Scan for credential access, shell execution, exfiltration, hidden prompts, obfuscated code and unsafe postinstall hooks.
4. Run in isolated sandbox with no secrets and restricted egress.
5. Map exact tools, scopes, data classes and permitted agents.
6. Add tests and owner approval before enabling.
7. Pin version and monitor updates; revoke on compromise or abandonment.

## Explicit exclusions
- No skill may obtain or store consumer login passwords for Claude, ChatGPT, Instagram, Google, GitHub, VS Code or any provider.
- No fake engagement, spam, scraping against platform terms, impersonation, credential harvesting, bypassing MFA, or evading rate limits.
- No unrestricted shell, browser, filesystem, database, cloud-account or deployment access.
- No automatic install from untrusted marketplaces or user-supplied links.
