# Changelog

All notable changes to `@trustadd/mcp` are documented here. Follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [3.1.0] — 2026-12-03

### Changed

- `check_agent_trust` now returns `confidence` (level high, medium, low or minimal), the same object `get_trust_report` has at `trustRating.confidence`. The TrustAdd API added it to Quick Check, so this works with any version of the package.
- `agent_trust_gate` checks `confidence.level` from `check_agent_trust` for VERIFIED and TRUSTED, instead of fetching `get_trust_report` first, and always reports the confidence level.

## [3.0.1] — 2026-11-13

### Changed

- `agent_trust_gate` prompt no longer says "proceed confidently" at VERIFIED. The verdict comes from the score alone and `check_agent_trust` returns no confidence, so for VERIFIED and TRUSTED the prompt now has the caller fetch `get_trust_report` for anything beyond a small amount and check `trustRating.confidence.level` before proceeding.
- `agent_trust_gate` describes FLAGGED correctly (a spam or archived listing, whatever the score), not "active negative evidence", and notes that `lookup_agent` can show UNKNOWN for an indexed agent that is not yet scored.
- `lookup_agent` description now lists what it returns (found, name, verdict preview) instead of "basic metadata".
- README: a free API key raises daily ceilings 50–250×, not 10–50×.

## [3.0.0] — 2026-10-23

### BREAKING

- Node.js 20 or newer is now required. The SDK's HTTP adapter (`@hono/node-server` 2.x) no longer supports Node 18, which is past end of life.

### Security

- `@modelcontextprotocol/sdk` raised to `^1.32.2` (GHSA-6qxp-vccf-f47h, GHSA-22jm-h49p-29qw, GHSA-46jr-4wx8-v453).
- `hono` added as a direct dependency at `^4.12.25` (GHSA-88fw-hqm2-52qc), so installs can't keep an older copy through the SDK's wider range.

## [2.0.0] — 2026-05-10

### BREAKING

- **All trust tools are now free.** The x402 payment flow has been removed from `@trustadd/mcp`. The TrustAdd backend no longer emits HTTP 402 for these endpoints (Phase 1 of the x402 rollback, [commit 52e582a](https://github.com/All-The-New/trustadd/commit/52e582a)).
- `paidHandler` is removed from `src/lib/api.ts`. Callers should use `apiHandler` instead.
- The `paymentRequired` / `quickCheckPrice` / `fullReportPrice` / `paymentMethods` fields are no longer present in any tool response.

### Added

- `TRUSTADD_API_KEY` env variable — when set, every request to the TrustAdd API is sent with `Authorization: Bearer <key>` for the registered-tier rate-limit bucket. Register at https://trustadd.com/register (free).
- `readApiKey()` helper in `src/lib/auth.ts` (single source of truth, trims whitespace).
- 429 error messages now include an actionable hint pointing anonymous callers to the registration page.

### Changed

- `paidHandler` + `freeHandler` collapsed into a single `apiHandler(path, opts)` in `src/lib/api.ts`.
- Tool descriptions updated to describe the free + API-key model.
- `agent_trust_gate` prompt updated: step 2 no longer mentions `$0.01` or "verdict 402"; step 5 added pointing rate-limited callers to register.

### Removed

- `paidHandler` export from `src/lib/api.ts`.
- The 402 / payment-required branch from API responses.
- `$0.01` / `$0.05` / `x402 protocol` strings from tool descriptions and prompts (kept where they describe indexed-ecosystem facts, e.g. `mpp_adoption_stats`).
- `x402` from `package.json` keywords.

### Migration

If you were on v1.x and depending on the `paymentRequired` response shape, that branch will never fire against the production API again. The trust tools now return the same data structure they previously returned *after* successful payment — there is no migration step beyond updating the dependency.

To enable the registered-tier rate-limit bucket (10–50× higher daily caps), set `TRUSTADD_API_KEY` in your environment:

```bash
# Get a key at https://trustadd.com/register (free, 30 seconds, magic-link verify)
# The bearer is emailed to you and is a 43-char base64url token with no prefix.
export TRUSTADD_API_KEY=your_bearer_token_here
```

Or in your MCP client config:

```json
{
  "mcpServers": {
    "trustadd": {
      "command": "npx",
      "args": ["-y", "@trustadd/mcp"],
      "env": { "TRUSTADD_API_KEY": "your_bearer_token_here" }
    }
  }
}
```

## [1.1.0] — 2026-04-17

### Added

- 4 MPP tools: `mpp_directory_stats`, `mpp_adoption_stats`, `mpp_chain_stats`, `mpp_search_services`
- 3 free analytics tools: `ecosystem_overview`, `chain_distribution`, `list_supported_chains`
- 1 status tool: `trustadd_status` (exposes API health, pipeline breakers, active API versions)
- 1 MCP prompt: `agent_trust_gate` (guides agent frameworks through a trust-gated transaction flow)
- Modular file structure: `src/lib/`, `src/tools/`, `src/prompts/`
- API version registry (`src/lib/versioning.ts`) with `TRUSTADD_API_VERSION_OVERRIDE` env support
- Vitest test suite covering the API client, versioning layer, and every tool group
- GitHub Actions workflow for automated npm publish on `mcp-v*` tag

### Changed

- `src/index.ts` reduced from 166 lines to a bootstrap-only file
- Address + chainId validation centralized into `src/lib/schemas.ts`
- Chain ID schema now validates against the 10 supported chains (9 EVM + Tempo)

### Removed

- Nothing (all three v1.0.0 tools preserved with identical signatures)

## [1.0.0] — 2026-04-10

### Added

- Initial release with 3 trust tools: `lookup_agent`, `check_agent_trust`, `get_trust_report`
- x402 payment flow (graceful 402 passthrough)
- Stdio transport
