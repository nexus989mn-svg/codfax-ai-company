# Codfax AI Company

A branded, responsive control center for Codfax's AI-operated business.

## Current foundation
- Next.js App Router + TypeScript
- Responsive desktop/mobile shell
- Codfax symbol rendered consistently in navigation, app icon, metadata and login/empty states
- PWA manifest and installable app metadata
- Initial operations dashboard with clearly marked setup/connection states

## Important
This first deployment is the product foundation, not an already-running autonomous company. Agent execution, OAuth connections, CRM persistence, background workers, messaging, booking and billing must be connected and tested before live operation.

## Development
```bash
npm install
npm run dev
```

## Environment
See `.env.example`. Never commit secrets.
