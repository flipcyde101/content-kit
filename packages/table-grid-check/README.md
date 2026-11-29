# table-grid-check

Check captured table coordinates, spans, coverage conflicts, and cell provenance.

Use Node.js 24 or later. Run the command with one explicit JSON fixture.

```text
node cli.mjs table-grid-check --help
node cli.mjs table-grid-check examples/table-grid-check.json
node --test
```

The included synthetic example is expected to report `pass`. The fixture tests cover the comparator and its input rules.

SOURCE.json records the source commit, tree and Git blob identities for the files copied from the portfolio toolkit.
