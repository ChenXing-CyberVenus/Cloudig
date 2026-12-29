# Cloudig 1.0.16 source snapshot

The Windows application is built from cdbbdbcd829047fde6de646709b7b2ecd0a51f90. Release tools, tests and README links include the publishing changes through da385b346a350646f319d84b2ad2db3eb4c2a243. The 34 shipped bookmarklets are from set 2026.12.29.4. Use the Full installer for a new installation. The Setup asset serves the upgrade path used by earlier Windows releases.

This is an inspectable source snapshot, without local development history, personal libraries, private test inputs, or platform examples. Public product documents and examples remain available at https://chenxing-cybervenus.github.io/Cloudig/.

## Development

Use Node.js 24 and run `npm ci`, then `npm run check:v1:types`. Reader and Engine components can be built and checked with the corresponding scripts in `scripts/`. Windows desktop source is in `src/desktop/` and targets .NET 10 / Windows x64 with WebView2.

The internal full-installer assembly scripts also depend on omitted document manuscripts, private acceptance evidence, artwork provenance, and locally provisioned runtimes. They are included for reference, not advertised as a one-command reproduction of the signed installer from this reduced snapshot. Signing keys and signatures are not source inputs.

`SOURCE_FILES.json` records the SHA-256 and origin of every included file except the manifest itself.
