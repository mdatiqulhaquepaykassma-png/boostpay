# BoostPay Game Control

Standalone, admin-authenticated game-management console intended for `managegame.boostpay.online`.

## Current safety scope

- Saves Ludo, Spin, and Quiz **draft rules** in the main BoostPay API's namespaced `gameManagement` record.
- Uses the existing BoostPay admin login, server-side role checks, MFA guard, and audit-log store.
- The API hard-locks live gameplay, wallet debits, prize settlement, round operations, and player game controls to `false`. A client request cannot switch these on.
- The 80% prize-pool cap is only a draft ceiling before operating costs; it cannot guarantee company-wide profit.
- Do not treat draft settings as active rules. A game engine and settlement ledger are not wired to this console yet.

## Dokploy deployment settings

Create a new Docker application from this repository with the build context/root directory set to `game-admin-app`, Dockerfile `Dockerfile`, and domain `managegame.boostpay.online`. Set `API_PROXY_TARGET` to the **private, reachable URL of the main BoostPay API service on the Dokploy network** (for example, the API service name and port used by the existing admin console). Do not point it at localhost. Configure the DNS A/AAAA record and HTTPS in Dokploy/your DNS provider.

The main API image must also be deployed with the game-management routes from `server.ts`; otherwise the console's game-settings API will return 404. This app alone does not create a Dokploy service or change DNS.

## Local development

```sh
npm ci
npm run dev
```

The Vite dev server proxies `/api` to `API_PROXY_TARGET` (default: `http://boostpay-l2q4ry:3000`). For a local API, set `API_PROXY_TARGET` to its reachable address before starting Vite.
