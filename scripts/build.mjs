// Assembles the static site in dist/: the client files, with the rules engine
// copied in as ./shared so the browser can import it with relative paths.
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";

rmSync("dist", { recursive: true, force: true });
cpSync("packages/client", "dist", { recursive: true });
cpSync("packages/rules/src", "dist/shared", { recursive: true });
// assets/models/ (the CC0 creature models, CREDITS.md there) arrives as dist/models/, not dist/assets/: the table server keeps /assets/ for a table's own files.
// The script that made them is not part of the game.
cpSync("assets/models", "dist/models", { recursive: true, filter: (src) => !src.endsWith("pack-models.mjs") });
// packages/client/vendor/ (pinned third-party code, see its README) arrives in dist/vendor/ with the rest of the client.
// Nothing imports it by default; only the Three.js renderer and the load check do, and zip.js only through modulezip.js
// when a module is opened. Fail the build if it did not arrive.
for (const f of ["three.module.js", "three.core.js", "GLTFLoader.js", "BufferGeometryUtils.js", "SkeletonUtils.js", "LICENSE"])
  if (!existsSync(`dist/vendor/three/${f}`)) throw new Error(`dist/vendor/three/${f} is missing: the vendored Three.js did not build in`);
for (const f of ["zip-core.js", "core/zip-reader.js", "core/zip-writer.js", "core/streams/zip-entry-stream.js", "LICENSE"])
  if (!existsSync(`dist/vendor/zip.js/${f}`)) throw new Error(`dist/vendor/zip.js/${f} is missing: the vendored zip.js did not build in`);
if (!existsSync("dist/modulezip.js")) throw new Error("dist/modulezip.js is missing: the module-zip wrapper did not build in");
for (const f of ["kaykit-adventurers/Knight.glb", "kaykit-rig-medium/Rig_Medium.glb", "quaternius-monsters/Big_Orc.glb", "CREDITS.md"])
  if (!existsSync(`dist/models/${f}`)) throw new Error(`dist/models/${f} is missing: the creature models did not build in`);
console.log("Built dist/");

// The example adventure, The Flooded Mill (#2112): its folder built by the module script into dist/adventures/, so Play and Host start it in one tap (millstart.js). The script lints it (a problem fails the
// build) and writes the same bytes for the same folder. The page is told by <meta name="hextable-mill" content="<path>">: with no such line (a build without the folder or the script: the
// Docker image copies neither yet) the two buttons stay hidden, and the build says so.
const MILL = "adventures/flooded-mill.hextable-adventure.zip";
if (existsSync("scripts/adventure.mjs") && existsSync("examples/adventures/flooded-mill/adventure.json")) {
  const { run } = await import("./adventure.mjs");
  mkdirSync("dist/adventures", { recursive: true });
  const r = await run(["build", "examples/adventures/flooded-mill", "-o", `dist/${MILL}`]);
  if (r.code) throw new Error(`The Flooded Mill did not build: ${r.stderr.join(" ")}`);
  const html = readFileSync("dist/index.html", "utf8");
  if (!html.includes('<meta charset="utf-8">')) throw new Error("dist/index.html has no meta charset to put the adventure's address after");
  writeFileSync("dist/index.html", html.replace('<meta charset="utf-8">', () => `<meta charset="utf-8">\n<meta name="hextable-mill" content="${MILL}">`));
  console.log(`Built dist/${MILL}`);
} else console.warn("The Flooded Mill was not built (scripts/adventure.mjs or examples/adventures/flooded-mill is missing): Play and Host will not offer it.");

// dist/build.json says which change this build is: { commit, when, pr?, subject?, source }. The game reads it for About and the feedback
// report; the table server answers /build.json itself from its own environment when it can (packages/server/src/build-info.js).
// From GitHub Actions: GITHUB_SHA, and `git log -1` for the time and subject (the checkout has the head commit). With neither, source is "local".
const git = (...args) => { try { return execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); } catch { return ""; } };
const [logTime = "", logSubject = ""] = git("log", "-1", "--format=%cI%n%s").split("\n");
const sha = (process.env.GITHUB_SHA || git("rev-parse", "HEAD")).trim();
const subject = logSubject.slice(0, 80);
const pr = /^Merge pull request #(\d{1,6})\b/.exec(subject)?.[1] ?? /\(#(\d{1,6})\)$/.exec(subject)?.[1];
const stamp = {
  commit: /^[0-9a-f]{7,40}$/i.test(sha) ? sha.slice(0, 7) : null,
  when: (logTime ? new Date(logTime) : new Date()).toISOString().replace(/\.\d+Z$/, "Z"),
  ...(pr && { pr: Number(pr) }), ...(subject && { subject }),
  source: process.env.GITHUB_ACTIONS ? "pages" : "local",
};
writeFileSync("dist/build.json", JSON.stringify(stamp) + "\n");
console.log(`Build stamp: ${JSON.stringify(stamp)}`);
// The build this page is, in the page itself (#646): <meta name="hextable-build" content="<commit>|<when>">, read by newversion.js, which asks the
// server later whether it is still this build. A page served by a table server is the one the server's files were built as, whatever the server's env says.
{
  const html = readFileSync("dist/index.html", "utf8");
  if (!html.includes('<meta charset="utf-8">')) throw new Error("dist/index.html has no meta charset to put the build stamp after");
  writeFileSync("dist/index.html", html.replace('<meta charset="utf-8">', () => `<meta charset="utf-8">\n<meta name="hextable-build" content="${stamp.commit ?? ""}|${stamp.when}">`));
}

// HEXTABLE_FEEDBACK_URL: the table server the feedback button posts to when this build is not served by one (the solo game on GitHub Pages).
// Only an http(s) address is taken, reduced to its origin; the page gets <meta name="hextable-feedback-url" content="<origin>/feedback">.
const fb = process.env.HEXTABLE_FEEDBACK_URL?.trim();
if (fb) {
  let origin = null;
  try { const u = new URL(fb); if (/^https?:$/.test(u.protocol) && /^[A-Za-z0-9.:\[\]-]+$/.test(u.host)) origin = u.origin; } catch { /* not an address */ }
  if (!origin) throw new Error(`HEXTABLE_FEEDBACK_URL is not an http(s) address: ${fb}`);
  const html = readFileSync("dist/index.html", "utf8");
  if (!html.includes('<meta charset="utf-8">')) throw new Error("dist/index.html has no meta charset to put the feedback address after");
  writeFileSync("dist/index.html", html.replace('<meta charset="utf-8">', () => `<meta charset="utf-8">\n<meta name="hextable-feedback-url" content="${origin}/feedback">`));
  console.log(`Feedback goes to ${origin}/feedback`);
}
