# serializer-golden

Compare synthetic document text and Markdown against separate declared goldens.

Use Node.js 24 or later. Run the command with one explicit JSON fixture.

```text
node cli.mjs serializer-golden --help
node cli.mjs serializer-golden examples/serializer-golden.json
node --test
```

The included synthetic example is expected to report `pass`. The fixture tests cover the comparator and its input rules.

SOURCE.json records the source commit, tree and Git blob identities for the files copied from the portfolio toolkit.
