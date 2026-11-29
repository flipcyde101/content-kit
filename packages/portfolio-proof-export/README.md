# portfolio-proof-export

Draft Markdown from supplied, independently verified public PR and test facts.

Use Node.js 24 or later. Run the command with one explicit JSON fixture.

```text
node cli.mjs portfolio-proof-export --help
node cli.mjs portfolio-proof-export examples/portfolio-proof-export.json
node --test
```

The included synthetic example is expected to report `pass`. The fixture tests cover the comparator and its input rules.

SOURCE.json records the source commit, tree and Git blob identities for the files copied from the portfolio toolkit.
