// Writes dist/: the JavaScript with Node's own type stripper, which a test
// compares with suggest.ts, and the declarations with tsc.
//
//   node scripts/build.mjs
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
mkdirSync(join(root, "dist"), { recursive: true });
writeFileSync(join(root, "dist", "suggest.js"), stripTypeScriptTypes(readFileSync(join(root, "suggest.ts"), "utf8")));
execFileSync(
	"npx",
	["-y", "-p", "typescript@5", "tsc", "--noEmit", "false", "--declaration", "--emitDeclarationOnly", "--outDir", "dist"],
	{ cwd: root, stdio: "inherit", shell: process.platform === "win32" },
);
