# document-reading-order

Locate the first captured reading-order divergence across document processing stages.

Use Node.js 24 or later. Run the command with one explicit JSON fixture.

```text
node cli.mjs document-reading-order --help
node cli.mjs document-reading-order examples/document-reading-order.json
node --test
```

The included synthetic example is expected to report `pass`. The fixture tests cover the comparator and its input rules.

SOURCE.json records the source commit, tree and Git blob identities for the files copied from the portfolio toolkit.
