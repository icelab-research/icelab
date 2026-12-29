# Collab changelog

## 0.4.1

Collab releases now include a public GitHub tag, release notes and links to the public commits. The toolbar, CLI and server are unchanged from 0.4.0.

## 0.4.0

- The toolbar keeps pending comments, moves and resolutions in memory while disconnected and retries when the connection returns. Reloading the page clears pending writes.
- The CLI reports database errors, returns complete comment records and distinguishes confirmed resolutions from requests it could not verify.
- The Worker uses the connected room for comment writes. The toolbar shows a verification badge only when the server confirms the identity.
- The Worker and self-hosted server now share a protocol. If you copy the Worker into your app, include `src/protocol.ts` alongside the `worker/` directory.
- The README explains how persistent agents can receive comment notifications through their own email provider and verify delivery.
