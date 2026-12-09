# Changelog

All notable changes to this project are recorded here.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/)
and the project adheres to [Semantic Versioning](https://semver.org/).

## [1.0.0] - unpublished

### Added

- MCP server over stdio exposing exactly two tools:
  `request_human_approval` (human approval request with delivery
  by email, subjects limited to the allowed list) and
  `wait_for_approval_decision` (read or bounded wait for the decision,
  0 to 120 seconds).
- The server never approves or rejects, never forwards the approval
  link, never reads or verifies any proof, and executes nothing.
- Strict configuration validation at startup; the API key
  never appears in stdout, stderr or the results.
- Bounded HTTP client: 10 s per request, 64 KiB per response, no
  redirect followed, no retry; 429 and 503 returned with
  their delay.
- Clean shutdown on SIGINT, SIGTERM and stdin close.
- Chain of trust: strict TypeScript, full coverage, lint with
  zero warnings, audit, SBOM, publishing through OIDC trusted publishing
  with provenance.

## [Unreleased]

### Added

- A3.1 skeleton in development: strict TypeScript toolchain, surface
  contracts for the two planned tools, local fake API for tests, CI, audit and
  SBOM generation. No version is published.
- A3.2 batch in development: strict configuration validation, errors
  projected without sensitive detail, Witness HTTP client bounded to 10 s and 64 KiB,
  with no retry and no redirect followed, and tests that the key does not
  leak. No MCP tool is registered yet.
