# Cryptographic inventory and post-quantum readiness

Reviewed 13 December 2026.

**How this was produced.** Every `node:crypto` and Web Crypto call in `src/` was found and each call site read. Production configuration, stored keys and live traffic were **not** examined. TLS is terminated by the hosting provider and was not inspected.

## Summary

- **No post-quantum algorithm is used in production code.** ML-KEM (FIPS 203), ML-DSA (FIPS 204) and SLH-DSA (FIPS 205) do not appear anywhere in `src/lib` or in any endpoint. ML-DSA is named only on the Akasha-Q product page, and that page describes a design study. Its copy now says so.
- **The symmetric primitives are sound at their sizes.** AES-256-GCM, HMAC-SHA-256, SHA-256 and scrypt are not materially weakened by any known quantum algorithm. Grover's search roughly halves their effective strength, and they keep a large margin.
- **Every public-key primitive is classical**, and a large quantum computer running Shor's algorithm could break each of them:
  - ECDSA P-256 for passkeys
  - Ed25519 for credentials and ID cards
  - ECDH P-256 for end-to-end messages
  - RSA for DKIM
- **The most urgent finding is not a quantum one.** The private key that signs credentials is stored in plain text in the database (finding 1).

Until the work below is done, no page may describe EduRankAI's platform as quantum-safe, quantum-resistant or post-quantum.

## Inventory

| Use | Where | Algorithm | Key held in | Quantum exposure | Action |
|---|---|---|---|---|---|
| Password storage | `src/lib/auth/password.ts` | scrypt, 16-byte random salt, 64-byte output, constant-time comparison | per-password salt | Grover only; adequate | None |
| Authenticator-app codes | `src/lib/auth/twofactor.ts` | HOTP/TOTP with HMAC-SHA-1 (RFC 6238) | per-user secret | Symmetric; HMAC-SHA-1 remains sound for this use | None |
| Passkeys | `src/lib/auth/webauthn.ts` | ECDSA P-256 signature verification | the user's authenticator | Breakable by Shor | Accept post-quantum WebAuthn algorithms once browsers and authenticators offer them. The server cannot do this alone. |
| Credential certificates, evidence and progress records | `src/lib/certificates.ts`, used by `evidence-graph.ts` and `learning-progress.ts` | Ed25519 signatures over a SHA-256 hash chain | `CERT_PRIVATE_KEY_PEM` if set; otherwise a key generated and stored in `cert_signing_keys` | Breakable by Shor. Credentials are meant to verify for decades. | Finding 1 first, then finding 3 |
| ID cards | `src/lib/hr/id-card-crypto.ts` | Ed25519, key derived with HKDF-SHA-256 from a 32-byte data key | environment data key, never stored | Breakable by Shor; tokens are short-lived | Hybrid signature after finding 3 |
| Data at rest | `src/lib/crypto/envelope.ts` | AES-256-GCM, random 96-bit IV, key id on every ciphertext so keys can rotate | environment data keys (`DATA_ENCRYPTION_KEY_<id>`; `ACTIVE_DATA_KEY_ID` selects one) | Grover only; adequate | None. Recording a rotation (`/api/admin/security/keys`) is refused until the deployment already encrypts under the new key; nothing re-encrypts existing data. |
| Mail connector credentials | `src/lib/mailint/credentials.ts` | AES-256-GCM, random 96-bit IV, key id on every row | `MAILINT_VAULT_KEY`, with `MAILINT_VAULT_KEY_PREVIOUS` during a rotation. Separate from the data keys: the key registry and `/api/admin/security/keys` do not cover it. | Grover only; adequate | Hold a random 32-byte key there. A value that is not 32 bytes of hex or Base64 is hashed with plain SHA-256, which does nothing to protect a guessable passphrase. |
| Proctoring activity log | `src/lib/activity-log.ts` | AES-256-GCM, random 96-bit IV | SHA-256 of `ACTIVITY_ENC_KEY`, else of `SESSION_SECRET`; with neither set nothing is written. No key id is stored, so it cannot rotate. | Grover only; adequate | Move to the envelope (key id per ciphertext) so the key can rotate and stops sharing the session secret. |
| Course credentials, calendar feed links | `src/lib/credential.ts`, `src/lib/calendar.ts` | HMAC-SHA-256, constant-time comparison | `CREDENTIAL_SIGNING_SECRET` / `CALENDAR_TOKEN_SECRET`, else `SESSION_SECRET`; with neither set nothing is signed or verified | Adequate | Give each its own secret so one leak does not reach the others. |
| Webhooks, signed links, API keys, payment verification | `src/lib/mailapi/webhooks.ts`, `src/lib/mailplatform/webhooks.ts`, `src/lib/razorpay.ts`, `src/lib/storage.ts`, `src/lib/api-keys.ts`, `src/lib/talent/gate-pass.ts` and 13 more | HMAC-SHA-256, constant-time comparison | shared secrets | Adequate | None |
| Official-record fingerprints, hashed recovery tokens | `src/lib/public-announcements.ts`, `src/lib/auth/recovery.ts` | SHA-256 | none | Adequate | None. A record fingerprint proves integrity, not authorship; it is not a signature. |
| Random values | 48 files (`randomBytes`), 17 files (`randomUUID`) | operating-system CSPRNG | none | n/a | None |
| Passphrase-encrypted mail drafts (in the browser) | `src/pages/portal/mail.astro` | PBKDF2-HMAC-SHA-256, 100,000 iterations, then AES-GCM-256 | the user's passphrase | Symmetric; adequate | Finding 4 |
| End-to-end messages (in the browser) | `src/pages/portal/messages.astro` | ECDH P-256 key agreement, AES-GCM-256, SHA-256 fingerprints | the user's device | **Harvest now, decrypt later.** Ciphertext recorded today can be decrypted once P-256 falls. | Finding 2 |
| Outgoing mail (DKIM) | `src/lib/mailplatform/domains/dkim.ts` | RSA-SHA-256 by default, Ed25519-SHA-256 optional | generated per domain | Breakable by Shor, but a DKIM signature only matters for days | None until a post-quantum DKIM standard exists. Rotate keys. |
| LTI 1.1 launches | `src/lib/lti.ts` | OAuth 1.0a with HMAC-SHA-1 | consumer secret | Symmetric; adequate | Move to LTI 1.3 when partners need it |
| Transport (TLS) | hosting provider | not visible from source | provider | Unknown. Whether a hybrid group such as X25519MLKEM768 is negotiated depends on the provider and the browser. | Check with a client that reports the negotiated key-exchange group |

## Findings, in order of urgency

### 1. The credential signing key is stored in plain text in the database

`getSigningKey()` in `src/lib/certificates.ts` keeps the Ed25519 private key in `cert_signing_keys.private_key_pem`.

- **When the environment provides the key** (`CERT_PRIVATE_KEY_PEM`), the code still copies the private key into that table.
- **When it does not**, a key is generated and stored there.

Either way, anyone who can read the database, or a backup of it, can sign credentials that verify as genuine.

**Do not fix this blind.** Blanking the column while production depends on it would stop credentials being issued. In this order:

1. Find out whether production sets `CERT_PRIVATE_KEY_PEM` and `CERT_PUBLIC_KEY_PEM`. Only someone with access to the hosting settings can check.
2. If it does not, generate an Ed25519 key pair offline and set both variables.
3. Change `getSigningKey()` to store only the public key. This is a small code change, ready to make once step 1 is answered.
4. Blank `private_key_pem` for every row, by hand.
5. Treat any key that was in the table as exposed. Publish the new public key, and re-sign existing certificates under it.

### 2. End-to-end messages need a hybrid key agreement

Replace the ECDH P-256 agreement with a hybrid one: ECDH (P-256 or X25519) **and** ML-KEM-768 (FIPS 203). Combine both shared secrets with HKDF, so the result stays secure as long as either one holds.

- Web Crypto has no ML-KEM yet, so this needs an implementation of the published standard that has been independently audited.
- Never use a custom construction.
- Version the protocol so old conversations remain readable.

### 3. Long-lived signatures need a post-quantum companion

Add a second signature with ML-DSA-65 (FIPS 204), or SLH-DSA (FIPS 205) where signature size does not matter, next to Ed25519. A credential is valid only if both verify. Publish both public keys, and re-sign the existing chain. ID-card tokens follow later; they expire quickly.

### 4. Raise PBKDF2 iterations for passphrase-encrypted drafts

100,000 iterations of PBKDF2-HMAC-SHA-256 is below current guidance of 600,000 or more.

- Store the iteration count with each ciphertext.
- Raise it for new drafts.
- Keep decrypting old drafts with the count they carry.

## What may be said publicly

- **Accurate today:** EduRankAI encrypts sensitive data at rest with AES-256-GCM, stores passwords with scrypt, and signs credentials with Ed25519. It does not yet use post-quantum cryptography in production. Its plan is in this document.
- **Not accurate until findings 2 and 3 ship and are reviewed:** "quantum-safe", "quantum-resistant", "post-quantum secure", or any statement that the platform as a whole resists quantum attack.
