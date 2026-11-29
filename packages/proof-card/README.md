# Proof Card

Summarize pass, fail and unverified checks tied to one artifact. Produce stable plain text and optional escaped standalone HTML string.

Use Node 24. Run `node cli.mjs proof-card --input examples/proof-card.json --json`.

Input contract `{artifact:{label,sha256},checks:[{name,status,evidenceDigest?,artifactSha256?}]}`

Run `node --test` for the package checks.
