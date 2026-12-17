# Chart assets in frontend builds

The Spot and Futures crypto charts use the licensed Advanced Charting vendor
drop. The app loads `/charting_library/charting_library.standalone.js`; it also
preloads the pinned core chunk. A production build API or other service cannot
supply these static files.

In the original frontend repository, `public/charting_library/` remains
untracked intentionally. A clean checkout or Git archive needs the complete
approved vendor directory as a separate private build input. The DEX-AI mirror
can keep using its existing `public/charting_library/`. This change does not
add, fetch, publish, or change the license of any vendor asset.

## Build from a clean original checkout

1. Have the project owner verify that the vendor drop is approved for this
   application's intended deployment and provide it via the private build
   input already authorized for that workspace. Use the complete
   `charting_library` directory, not the JavaScript entrypoint alone.
2. Point the build at the absolute path to that directory:

   ```sh
   BITDX_CHART_ASSET_DIR="/path/to/approved/charting_library" npm run build
   ```

   Alternatively, have the approved private preparation step put the full
   folder in the checkout's `public/charting_library/` before running
   `npm run build`. Do not force-add the original repository's ignored assets
   or put the vendor files in a new public repository.

The build requires the standalone script, the configured core chunk, and
`sameorigin.html`. It verifies the full supplied tree against the emitted
`dist/charting_library` tree; a missing or changed asset fails the build.
Explicit private input is copied only into the output directory when there is
no chart directory in Vite's public input. Where both are present they must
match. Only the existing vendor file layout is accepted; no symlinks or
unrelated files are packaged. This check does not replace the owner's review
of the completeness and licensing of the private input.

After a deliberate vendor upgrade, update the pinned core preload URL in
`src/lib/chartAssetPaths.ts` to match the newly approved drop, run the build,
and then verify chart rendering and symbol changes in a browser. A successful
static build is not a browser or wallet integration test.
