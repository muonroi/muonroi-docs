---
title: StoryFlow Health Endpoints
sidebar_label: StoryFlow Health
---

# StoryFlow health endpoints

StoryFlow exposes dependency-aware readiness separately from process liveness. These endpoints return a plain health status and never include provider exceptions or connection strings.

| Endpoint | Checks | Success | Dependency failure |
|---|---|---|---|
| `GET /health` | All registered checks, including databases and the existing operational edge contract | 200 | 503 |
| `GET /health/ready` | Checks tagged `ready` | 200 | 503 |
| `GET /health/live` | Process responsiveness, no dependency probes | 200 | Remains independent of database availability |

Database checks authenticate to the configured `storyflow-state` PostgreSQL and `storyflow-story` MySQL databases and execute a read-only `SELECT 1`. Each registration has a three-second cancellation budget and each command has a two-second timeout. A missing configuration, provider error, unexpected result or cancelled probe is unhealthy. Readiness is not a substitute for schema validation, filesystem capacity checks or functional reader monitoring.

Container probes use `STORYFLOW_HEALTH_URL`, defaulting to `http://127.0.0.1:8080/health/ready`. Override this URL when the application listens on another port. Keep infrastructure probes on the private application listener; adding readiness does not require exposing a new public reverse-proxy route.

## Maintenance telemetry attribution

An infrastructure reader probe may send:

```http
X-StoryFlow-Maintenance-Probe: capacity-v1
```

The telemetry source becomes `maintenance_probe` only for a direct-loopback GET with no `X-Forwarded-For`, `Forwarded`, `CF-Connecting-IP`, `X-StoryFlow-SSR-Auth` or `X-StoryFlow-Forwarded-For` header. Forwarded and external callers retain normal attribution. This marker does not bypass authentication, grants, rate limits or abuse scoring and does not suppress event persistence.

The telemetry table also supplies anti-abuse feature windows. Separate maintenance rows in analytics without sampling or deleting live feature input arbitrarily. Browser-family labels, actor hashes, HTTP outcomes and total event counts are not unique-reader metrics.

See [the runtime upgrade runbook](../04-operations/storyflow-runtime-upgrade.md).
