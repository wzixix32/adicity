import assert from "node:assert/strict";
import test, { after } from "node:test";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const VERIFY_SCRIPT = fileURLToPath(new URL("../scripts/verify_release.py", import.meta.url));
const temporaryDirectories = [];
after(() => {
  for (const directory of temporaryDirectories) rmSync(directory, { recursive: true, force: true });
});

const ZIP_HELPER = [
  "import json, sys, zipfile",
  "path, manifest = sys.argv[1], json.loads(sys.argv[2])",
  "with zipfile.ZipFile(path, 'w') as archive:",
  "    archive.writestr('manifest.json', json.dumps(manifest))",
  "    for name in ['background.js', 'approval.js', 'content.js', 'inpage.js', 'popup.html', 'popup.js', 'approval.html']:",
  "        archive.writestr(name, '')",
].join("\n");

function writeJson(path, value) {
  writeFileSync(path, JSON.stringify(value, null, 2));
}

function writeZip(path, manifest) {
  execFileSync("python3", ["-c", ZIP_HELPER, path, JSON.stringify(manifest)]);
}

function makeFixture(options = {}) {
  const directory = mkdtempSync(join(tmpdir(), "adicity-release-verify-"));
  temporaryDirectories.push(directory);
  const version = options.version ?? "1.2.3";
  const manifest = { manifest_version: 3, name: "Fixture", version: options.manifestVersion ?? version };
  const firefoxManifest = { manifest_version: 3, name: "Fixture", version: options.firefoxVersion ?? version };
  writeJson(join(directory, "package.json"), { name: "fixture", version });
  writeJson(join(directory, "package-lock.json"), {
    name: "fixture",
    version: options.lockVersion ?? version,
    lockfileVersion: 3,
    packages: { "": { name: "fixture", version: options.lockRootVersion ?? version } },
  });
  writeJson(join(directory, "manifest.json"), manifest);
  writeJson(join(directory, "manifest.firefox.json"), firefoxManifest);
  if (options.zips !== false) {
    writeZip(join(directory, "adicity.zip"), { ...manifest, version: options.zipVersion ?? manifest.version });
    writeZip(join(directory, "adicity-firefox.zip"), {
      ...firefoxManifest,
      version: options.firefoxZipVersion ?? firefoxManifest.version,
    });
  }
  return { directory, version, manifest, firefoxManifest };
}

function runVerifier(directory, extraArgs = []) {
  const result = spawnSync("python3", [VERIFY_SCRIPT, "--root", directory, ...extraArgs], { encoding: "utf8" });
  return { status: result.status, stdout: result.stdout || "", stderr: result.stderr || "", error: result.error };
}

function git(directory, args) {
  const result = spawnSync("git", ["-C", directory, ...args], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}

function initGitFixture(directory, tag) {
  git(directory, ["init", "-q"]);
  git(directory, ["add", "."]);
  git(directory, ["-c", "user.email=fixture@example.com", "-c", "user.name=Fixture", "commit", "-q", "-m", "initial"]);
  if (tag) git(directory, ["tag", tag]);
}

test("release verification accepts aligned versions and packaged archives", () => {
  const { directory } = makeFixture();
  const result = runVerifier(directory);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Release verification passed for 1\.2\.3/);
});

test("release verification reports version and archive mismatches", () => {
  const manifestMismatch = makeFixture({ manifestVersion: "1.2.4" });
  let result = runVerifier(manifestMismatch.directory);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /manifest\.json version/);
  assert.match(result.stderr, /adicity\.zip manifest\.json version/);

  const lockMismatch = makeFixture({ lockVersion: "1.2.4" });
  result = runVerifier(lockMismatch.directory);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /package-lock\.json version/);

  const zipMismatch = makeFixture({ firefoxZipVersion: "9.9.9" });
  result = runVerifier(zipMismatch.directory);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /adicity-firefox\.zip manifest\.json version/);
});

test("release verification rejects missing or malformed archives", () => {
  const missing = makeFixture({ zips: false });
  let result = runVerifier(missing.directory);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Missing adicity\.zip/);

  const malformed = makeFixture();
  writeFileSync(join(malformed.directory, "adicity.zip"), "not a zip");
  result = runVerifier(malformed.directory);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /not a valid zip archive/);
});

test("release tag verification requires a clean tree with the tag at HEAD", () => {
  const { directory } = makeFixture();
  initGitFixture(directory, "v1.2.3");
  let result = runVerifier(directory, ["--tag"]);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /and release tag/);

  writeFileSync(join(directory, "dirty.txt"), "dirty");
  result = runVerifier(directory, ["--tag"]);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Working tree is not clean/);
  rmSync(join(directory, "dirty.txt"));

  git(directory, ["tag", "-d", "v1.2.3"]);
  result = runVerifier(directory, ["--tag"]);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Missing release tag v1\.2\.3/);
});

test("release tag verification rejects a tag on a previous commit", () => {
  const { directory } = makeFixture();
  initGitFixture(directory, null);
  writeFileSync(join(directory, "notes.txt"), "later commit");
  git(directory, ["add", "notes.txt"]);
  git(directory, ["-c", "user.email=fixture@example.com", "-c", "user.name=Fixture", "commit", "-q", "-m", "later"]);
  git(directory, ["tag", "v1.2.3", "HEAD~1"]);
  const result = runVerifier(directory, ["--tag"]);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Release tag v1\.2\.3 does not point at HEAD/);
});
