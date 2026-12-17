import { createHash } from "node:crypto";
import { lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { Plugin, ResolvedConfig } from "vite";
import {
  CHART_CORE_BUNDLE_URL,
  CHART_LIBRARY_ROOT,
  CHART_SAME_ORIGIN_URL,
  CHART_STANDALONE_URL,
} from "../src/lib/chartAssetPaths";

const folder = CHART_LIBRARY_ROOT.replace(/^\//, "").replace(/\/$/, "");
const requiredFiles = [CHART_STANDALONE_URL, CHART_CORE_BUNDLE_URL, CHART_SAME_ORIGIN_URL]
  .map((url) => url.slice(CHART_LIBRARY_ROOT.length));
const supportedRootFiles = new Set([
  "charting_library.standalone.js", "charting_library.js",
  "charting_library.cjs.js", "charting_library.esm.js", "charting_library.d.ts",
  "datafeed-api.d.ts", "sameorigin.html", "package.json",
]);
const supportedBundleFile = /^[A-Za-z0-9][A-Za-z0-9._-]*\.(?:js|css|svg|png|cur|woff2)$/;

type Manifest = Map<string, string>;

function hash(contents: Buffer): string {
  return createHash("sha256").update(contents).digest("hex");
}

function entry(file: string) {
  try {
    return lstatSync(file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

function snapshot(root: string | undefined, label: string): Manifest {
  if (!root || !entry(root)?.isDirectory()) {
    throw new Error(`${label} has no regular ${folder} directory. Set BITDX_CHART_ASSET_DIR to the approved private chart asset drop, or provision public/${folder}.`);
  }
  const result = new Map<string, string>();
  for (const name of readdirSync(root)) {
    if (name === "bundles") {
      const bundles = path.join(root, name);
      if (!entry(bundles)?.isDirectory()) throw new Error(`${label} has no regular bundles directory.`);
      for (const filename of readdirSync(bundles)) {
        if (!supportedBundleFile.test(filename)) throw new Error(`${label} contains an unexpected chart bundle file.`);
        add(`bundles/${filename}`);
      }
    } else {
      if (!supportedRootFiles.has(name)) throw new Error(`${label} contains an unexpected chart asset.`);
      add(name);
    }
  }
  for (const name of requiredFiles) {
    if (!result.has(name)) throw new Error(`${label} is missing ${folder}/${name}.`);
  }
  return result;

  function add(name: string) {
    const file = path.join(root!, name);
    const info = entry(file);
    if (!info?.isFile()) throw new Error(`${label} has a missing or nonregular chart asset.`);
    if (requiredFiles.includes(name) && info.size === 0) throw new Error(`${label} has an empty ${folder}/${name}.`);
    result.set(name, hash(readFileSync(file)));
  }
}

function assertSame(expected: Manifest, actual: Manifest, label: string) {
  if (expected.size !== actual.size || [...expected].some(([name, digest]) => actual.get(name) !== digest)) {
    throw new Error(`${label} does not match the full chart asset input. Use one approved asset drop and a clean output directory.`);
  }
}

function isInside(parent: string, target: string): boolean {
  const relative = path.relative(parent, target);
  return relative === "" || (!path.isAbsolute(relative) && relative !== ".." && !relative.startsWith(`..${path.sep}`));
}

// Vite normally copies public/ automatically. A clean checkout can explicitly
// supply the approved, separately provisioned directory instead; only the
// build output receives those files, never the tracked source or public/.
export function chartAssetGate(): Plugin {
  let config: ResolvedConfig;
  let root: string | undefined;
  let manifest: Manifest | undefined;
  let usesPrivateDrop = false;

  return {
    name: "bitdx-chart-asset-gate",
    apply: "build",
    configResolved(value) { config = value; },
    buildStart() {
      try {
        const localRoot = config.build.copyPublicDir && config.publicDir
          ? path.join(config.publicDir, folder)
          : undefined;
        const suppliedRoot = process.env.BITDX_CHART_ASSET_DIR?.trim();
        if (suppliedRoot && !path.isAbsolute(suppliedRoot)) {
          throw new Error("BITDX_CHART_ASSET_DIR must be the absolute path to the approved private chart asset drop.");
        }
        root = suppliedRoot || localRoot;
        manifest = snapshot(root, suppliedRoot ? "Approved chart input" : "Frontend public assets");
        usesPrivateDrop = Boolean(suppliedRoot && (!localRoot || !entry(localRoot)));
        if (!usesPrivateDrop && suppliedRoot) {
          assertSame(manifest, snapshot(localRoot, "Frontend public assets"), "Frontend public chart bundle");
        }
        const outputOptions = config.build.rollupOptions.output;
        const outputList = Array.isArray(outputOptions) ? outputOptions : [outputOptions];
        for (const out of outputList) {
          const directory = path.resolve(config.root, out?.dir ?? config.build.outDir);
          if (root && isInside(directory, root)) {
            throw new Error("The approved chart input must not be inside the Vite output directory.");
          }
        }
      } catch (error) {
        this.error(error instanceof Error ? error.message : "Could not verify the chart asset input.");
      }
    },
    writeBundle(output) {
      try {
        if (!root || !manifest) throw new Error("No verified chart asset input was recorded.");
        const destination = path.join(path.resolve(config.root, output.dir ?? config.build.outDir), folder);
        if (usesPrivateDrop && !entry(destination)) {
          mkdirSync(destination);
          mkdirSync(path.join(destination, "bundles"));
          for (const [name, digest] of manifest) {
            const sourceFile = path.join(root, name);
            if (!entry(sourceFile)?.isFile()) throw new Error("The approved chart input changed during the build.");
            const contents = readFileSync(sourceFile);
            if (hash(contents) !== digest) throw new Error("The approved chart input changed during the build.");
            writeFileSync(path.join(destination, name), contents, { flag: "wx" });
          }
        }
        assertSame(manifest, snapshot(destination, "Frontend build output"), "Frontend build output");
      } catch (error) {
        this.error(error instanceof Error ? error.message : "Could not verify the published chart assets.");
      }
    },
  };
}
