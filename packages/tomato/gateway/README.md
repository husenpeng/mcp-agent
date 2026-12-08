---
description: "Tomato's same-origin local gateway: auth_service session routes, a fixed service forwarding table, verified-user injection, and the Host's signed-in account."
kind: "package-reference"
---

# @tomato/gateway

English | [中文](README.zh.md)

## Summary

`@tomato/gateway` mounts in the tomato Web Host beside Connection's `/api` prefix. It gives the browser a same-origin `/api/auth/*` surface for Feishu login, session projection, and logout, and a fixed-table `/api/services/<service>/*` forwarder for company services. Every protected request is verified with auth_service and carries the verified user id; the browser never supplies a target host. Host plugins read the signed-in account from `ctx.tomatoAccount`. Host RPC, model requests, tool egress, and OTLP telemetry stay outside this package.

## Table of Contents

- [Use this package](#use-this-package)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

<a id="use-this-package"></a>

## Use this package

Mount it in a browser-facing Host with `webServer` and `connection` available:

```yaml
- id: tomato-gateway
  name: '@tomato/gateway'
  config:
    authServiceUrl: http://127.0.0.1:8003
    companyWebUrl: https://test.tomatoai.vip
    services:
      demo:
        baseURL: http://127.0.0.1:8010
        userIdInjection: query
```

| Field | Default | Meaning |
|---|---|---|
| `authServiceUrl` | `''` | auth_service base URL; empty keeps login unavailable |
| `companyWebUrl` | `''` | Company BFF base URL; empty keeps login unavailable |
| `services` | `{}` | Fixed table keyed by the URL's service segment; each entry needs `baseURL` |
| `verifyTimeoutMs` | `2000` | Session-verification timeout |
| `requestTimeoutMs` | `30000` | Upstream request timeout |
| `maxRequestBodyBytes` | `10485760` | Buffered-body cap for body injection |
| `stateTtlMs` | `600000` | Login-attempt lifetime |
| `sessionCookieMaxAgeMs` | `2592000000` | Browser `tomato_session` lifetime; mirrors auth_service's 30-day absolute cap |

The browser routes are `/api/auth/start`, `/api/auth/callback`, `/api/auth/session`, `POST /api/auth/logout`, and `/api/services/<service>/<path>`. Auth routes are owner-only through Connection admission; `/api/auth/callback` is exempt because the BFF redirects to it without a Host session, and its state/verifier/code pair is the authority. The callback writes `tomato_session` with `Max-Age` and `Expires` from `sessionCookieMaxAgeMs`, so a browser restart keeps the login until auth_service stops honoring the session; that session stays the authority for revocation. The `auth` service is not a table entry and `/api/services/auth/*` returns 404.

Forwarding preserves methods, query, JSON, SSE, multipart, and binary bodies; it refuses upstream redirects and strips browser cookies, authorization, forwarded-address headers, and identity headers before adding `X-Tomato-User-Id`. When an entry declares `userIdInjection`, the gateway overwrites that query or JSON-body field with the verified user id.

### Signed-in account on the Host

When `authServiceUrl` is set, the gateway provides `ctx.tomatoAccount`, a read-only view of the account the latest browser session names. `current()` returns `signed-in` with the verified user, `signed-out`, or `unknown` before the first verification; `watch(listener)` reports each change and returns its disposer, and a failing listener does not affect the others. A valid `/api/auth/session` verification records its user; an invalid session, a logout, or a session request without a session records `signed-out`; an unreachable auth_service changes nothing. Without `authServiceUrl` the service is absent, so consumers read it with `ctx.get('tomatoAccount')` and treat absence as a Host without accounts. [`@tomato/experimental-memory`](../../experimental/memory/README.md) scopes memory records by this account.

## Model Experience

None, as the package only carries browser authentication and service forwarding; model requests remain between the Host and the configured provider.

#### KV Cache effect

None; this package neither assembles nor sends a provider request.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Server handoff is not implemented here** — auth_service mint/redeem and the BFF `clientState`/`returnTo` extension are external contracts; until they ship, login reports unavailable and no mock fallback exists.
- **HTTP only** — WebSocket forwarding to business services is unsupported; Connection's own `/api/remote.mux` stays direct.
- **No response-size cap on streaming** — buffered body injection is bounded, but streamed responses rely on upstream and client backpressure.
- **Identity injection buffers JSON** — body injection reads the whole request up to the cap; multipart identity injection is unsupported.
- **Auth routes bypass the Connection request waterfall** — exact Web routes are registered on the Host webserver, so the Desktop install lock does not cover them.
- **One account per Host** — `ctx.tomatoAccount` follows the latest verification, not each browser; Desktop runs one Host per installation, but a Host shared by browsers signed in to different accounts names whichever verified last.

<a id="dev-note"></a>

### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

The gateway uses Host webserver exact/prefix routes because Connection's exact Fetch registry supports only GET, HEAD, and POST and has no prefix match; the admission call is still Connection's own trust and browser-auth check.

</details>