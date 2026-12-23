# JIBRIL FCA engine routing

JIBRIL keeps `fca-nx` as its default engine. The engine is selected inside each isolated session process, so one Facebook session never starts multiple FCA clients.

## Session assignment

Set the Railway variable `JIBRIL_FCA_ENGINE_MAP` to a JSON object keyed by JIBRIL session ID:

```json
{"1":"fca-nx","2":"nexus-fca"}
```

A session without an entry keeps the default `fca-nx`. A single-process override is available through `JIBRIL_FCA_ENGINE`.

## Nexus performance controls

When a session uses `nexus-fca`, JIBRIL applies the bounded parallel send queue:

- `JIBRIL_NEXUS_PARALLEL_SEND`: 1–5, default 3.
- `JIBRIL_NEXUS_FAST_SEND`: defaults to 0. Set to 1 only when queue bypass is deliberately accepted.

The adapter keeps the queue enabled and fast-send disabled by default. The Nexus API exposes health and memory metrics through the authenticated session API; JIBRIL reads them without creating another login.

## Mostakim / E2EE

The `@mostakim-fca/v2` adapter is available for explicit testing, and normalizes its `e2ee_message` and `e2ee_message_reaction` events to GoatBot's event contract. However, its published startup flow automatically checks for updates, runs `npm install @mostakim-fca/v2@latest` when a newer release is found, and restarts the bot. It is therefore blocked unless `JIBRIL_ALLOW_MOSTAKIM_AUTO_UPDATE=1` is explicitly set.

The primary `fca-nx@7.8.0` package already documents E2EE inbox support, including reconnect handling and persistent E2EE thread records. JIBRIL therefore leaves E2EE on the primary engine by default rather than starting a second client on the same account.

Only one FCA engine is loaded per JIBRIL session. To run Nexus and Mostakim as independent live engines at the same time, separate session/account slots are required; do not start duplicate clients with the same AppState.
