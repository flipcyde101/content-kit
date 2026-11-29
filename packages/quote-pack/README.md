# Quote Pack

Validate exact quotations against named source revisions and sections and emit short traceable citations.

Use Node 24. Run `node cli.mjs quote-pack --input examples/quote-pack.json --json`.

Input contract `{sources:[{id,version,sections:[{id,text}]}],quotes:[{source,version,section,text}]}`

Run `node --test` for the package checks.
