# Mobile anonymous WebFetch provider

Own implementation of the npm 0.2.2-rc.5 WebFetchProvider contract, using globalThis.fetch. No upstream plugin source is copied, no undici is imported, and WebRuntime continues to own registration, selection, duplicate ids and disposal.

The public entry is [src/index.ts](src/index.ts), package name @dshm/provider-mobile-web-fetch, provider id http. Replace the existing web-fetch-http row in the actual mobile composition; do not register both providers. Existing configuration keys and defaults remain supported. Peer dependencies are @deepseek-ai/dsh-web 0.2.2-rc.5, @deepseek-ai/cordis ~4.1.0 and @deepseek-ai/schemastery ~3.19.0. Integration, layout and package inclusion belong to the integrating agent.

## Security contract and native transport evidence

The installed npm provider explicitly permits local/intranet addresses. Its executable policy restricts schemes to HTTP(S), prohibits embedded credentials, caps URLs at 2048 characters and follows only individually validated same-origin redirect hops. Its policy comment mentions public-address resolution/pinning, but the installed implementation contains no such resolution/pinning. This provider preserves the executable policy; it does not claim public-only SSRF protection.

Read-only inspection of txiki sources confirmed that fetch sets HttpClient.redirectMode from Request.redirect, creates a streaming response, aborts native I/O on stream cancellation and signal abort, and enables cookies only for credentials=include. HttpClient follows redirects only in its follow branch; manual responses expose their headers/status. Requests here explicitly use manual and omit, and pass string URLs because txiki's fetch does not accept URL objects as inputs. No allowInsecure option is enabled.

An opaque redirect, an auto-follow flag or an unexpected final URL is rejected with WEB_REDIRECT_BLOCKED. This is defensive detection; a broken transport that already followed a redirect cannot be made safe after contact. The target APK runtime must therefore pass the manual redirect test before activation. If it fails, the required bridge is a single-hop anonymous HTTP(S) GET exposing status/Location and a cancellable bounded byte stream before any redirect is contacted. If a future public-address-only policy is adopted, its bridge must additionally validate all DNS results and pin the validated address to the actual TLS connection while preserving hostname/SNI/certificate verification; JavaScript fetch cannot provide that control.

Timeout applies across hops and body reads. Oversized Content-Length rejects with WEB_FETCH_TOO_LARGE; an unknown-size stream is cut at the provider's retained-byte cap and flagged truncated; an exactly-at-cap body is not marked truncated. This cap limits bytes retained after the native response is delivered, not bytes temporarily buffered by the native HTTP client before delivery. The current txiki client has no request-level receive/decompression budget, so it must not be described as a hard network-memory limit; the regression evidence for that gap is in `tests/regression/fetch-limit-patch.test.mjs`. Text decoding and malformed UTF-8 declaration recovery preserve the npm behavior, including fatal EOF versus deliberate truncation. Native fetch must preserve TLS verification and native proxy policy; it does not inherit the desktop process-wide undici dispatcher.

## Verification and limits

Run:

```sh
node --test packages/providers/mobile-web-fetch/test/provider.test.mjs
node node_modules/typescript/bin/tsc --noEmit --strict --skipLibCheck --target es2022 --module nodenext --allowImportingTsExtensions packages/providers/mobile-web-fetch/src/index.ts
```

Node 24.18.1: 11 tests passed, zero skipped. Tests exercise real npm Cordis/WebRuntime registration and provider selection, URL and redirect rejection before a second request, anonymous request options, decoding/errors, stalled request/body cancellation, limits, and a local HTTP server with same-origin redirects, Set-Cookie isolation and a blocked cross-origin target. Repository layering, upstream-pristine, alias coverage, profile rows/composition and link checks passed before and after changes.

The configured txiki executable is available and the host/engine specs run on Android, but this provider still lacks a real HTTPS trust/failure/hostname validation run, native proxy behavior coverage, and a provider-specific APK composition check. HTTPS request options in the provider suite are exercised through mocks, not a real TLS handshake. The native receive/decompression budget is explicitly unimplemented; do not close GAP-07 or mark device acceptance complete on these results. No external API or paid service was used. The workspace has no root .git metadata, so final review uses scoped file lists and tests rather than git diff. Worklog integration is owned by the lead agent as requested.
