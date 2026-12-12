---
title: StoryFlow Runtime Upgrade
sidebar_label: StoryFlow Runtime
---

# StoryFlow runtime upgrade

StoryFlow builds and runs on .NET 10 LTS. Keep the SDK selection, four project target frameworks and Docker build/runtime images aligned. The existing Muonroi package version remains pinned; dependency compatibility is verified rather than assumed from the new runtime.

## Build gates

1. Restore with transitive NuGet auditing. Known low-to-critical vulnerability advisories are errors; do not suppress them to obtain a successful build.
2. Build the solution and run the full test project, including isolated real Redis dedupe tests using `STORYFLOW_TEST_REDIS_ENDPOINT`.
3. Publish the host for the target Linux architecture. Exclude machine-local default content so local settings and credentials cannot enter an image. The Docker context also excludes local NuGet caches, environment files and appsettings files.
4. Inspect the published files and capture source/artifact digests. Keep deployment secrets in the host's existing configuration, not in images or build receipts.

## Canary and rollout

Run a candidate on a separate loopback port with the existing deployment configuration. Preserve the application name and existing Data Protection keys; mount those keys read-only during canary checks. Skip startup migrations only for a release that introduces no schema change and after verifying the current schema.

Verify readiness and liveness, real reader JSON, content metadata, trust/bootstrap contracts, frontend assets and unchanged unrelated container identities. A health-only pass is insufficient. Validate existing keys without logging their contents. Preserve the prior image digest and operational override for rollback before replacing the backend.

Deploy only the backend using `--no-deps`. Configure the backend's actual loopback `STORYFLOW_HEALTH_URL` and bounded Docker logging:

```yaml
logging:
  driver: local
  options:
    max-size: "20m"
    max-file: "3"
```

The production workflow carries these settings in its backend override so later image updates retain them. Docker health uses a 30-second interval, six-second timeout, 45-second start period and three retries. A health status does not automatically restart a container; retain the host's service monitoring.

The current deployment preserves `STORYFLOW_SKIP_DB_MIGRATION=1`. A future release with schema changes must include a separately reviewed migration procedure before changing this policy.

After rollout, verify the actual .NET runtime, readiness, Docker health/log settings, functional APIs and unaffected services. Revert to the saved prior image/override if a required check fails. Do not restart the Docker daemon or unrelated databases as part of an application runtime upgrade.

## Continuing maintenance

Retain only the explicitly approved telemetry history using bounded, non-overlapping jobs. Keep filesystem and real-reader monitoring in addition to [application readiness](../05-reference/storyflow-health-endpoints.md). A supported runtime and a clean current vulnerability audit do not imply that every upstream ecosystem provider has undergone a major-version migration.

The capacity check sends the maintenance marker only on its direct loopback reader request. It independently checks `/health/ready`; a failed backend readiness probe makes the operational report critical even if a cached reader page still succeeds. Maintenance attribution remains diagnostic and preserves all security events.
