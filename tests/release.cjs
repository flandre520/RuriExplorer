const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { tmpdir } = require("node:os");
const { createHash } = require("node:crypto");
const { versionOf, prepareVersion, readAssets } = require("../tools/release.cjs");
const { publishRelease } = require("../tools/publish-release.cjs");

const tag = "v1.2.10";
const digest = data => "sha256:" + createHash("sha256").update(data).digest("hex");

function tempDir(t) {
  const root = fs.mkdtempSync(path.join(tmpdir(), "ruri-release-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

test("only stable Windows version tags are accepted and all build versions follow the tag", t => {
  for (const invalid of ["1.0.0", "v1.2", "v1.2.0-rc.1", "v1.02.3", "v1.2.65536"]) {
    assert.throws(() => versionOf(invalid));
  }
  const root = tempDir(t);
  fs.mkdirSync(path.join(root, "src-tauri"));
  for (const file of ["package.json", "src-tauri/tauri.conf.json", "src-tauri/Cargo.toml", "src-tauri/Cargo.lock"]) {
    fs.copyFileSync(path.join(__dirname, "..", file), path.join(root, file));
  }
  prepareVersion(tag, root);
  const read = file => fs.readFileSync(path.join(root, file), "utf8");
  assert.equal(JSON.parse(read("package.json")).version, "1.2.10");
  assert.equal(JSON.parse(read("src-tauri/tauri.conf.json")).version, "1.2.10");
  assert.match(read("src-tauri/Cargo.toml"), /^version = "1\.2\.10"$/m);
  assert.match(read("src-tauri/Cargo.lock"), /name = "ruri-explorer"\s+version = "1\.2\.10"/);
});

function fixture(t) {
  const dir = tempDir(t);
  const exe = Buffer.alloc(128);
  exe.write("MZ");
  exe.writeUInt32LE(64, 60);
  exe.writeUInt32LE(0x4550, 64);
  exe.writeUInt16LE(0x8664, 68);
  const manifest = {
    tag_name: tag, draft: false, prerelease: false,
    assets: [{ name: "RuriExplorer.exe", size: exe.length, digest: digest(exe) }],
  };
  fs.writeFileSync(path.join(dir, "RuriExplorer.exe"), exe);
  fs.writeFileSync(path.join(dir, "update.json"), JSON.stringify(manifest));
  return dir;
}

test("the updater must receive matching tag, binary and digest", t => {
  const dir = fixture(t);
  assert.equal(readAssets(tag, dir).length, 2);
  assert.throws(() => readAssets("v1.2.11", dir), /update.json/);
  fs.appendFileSync(path.join(dir, "RuriExplorer.exe"), "changed");
  assert.throws(() => readAssets(tag, dir), /update.json/);
});

// Model GitHub's draft and asset API. The tests never access a real repository.
function fakeRepo(t, latest = "v1.2.9") {
  const dir = fixture(t);
  const releases = [];
  const repos = {
    getCommit: async () => ({ data: { sha: "abc" } }),
    getLatestRelease: async () => ({ data: { tag_name: latest } }),
    listReleases: async () => ({ data: releases }),
    createRelease: async options => {
      assert.equal(options.draft, true);
      releases.push({ ...options, id: 42, assets: [] });
      return { data: releases[0] };
    },
    uploadReleaseAsset: async ({ name, data }) => {
      assert.equal(releases[0].draft, true);
      assert.ok(!releases[0].assets.some(asset => asset.name === name));
      releases[0].assets.push({ name, id: name, size: data.length, digest: digest(data), state: "uploaded" });
    },
    deleteReleaseAsset: async ({ asset_id }) => {
      assert.equal(releases[0].draft, true);
      releases[0].assets = releases[0].assets.filter(asset => asset.id !== asset_id);
    },
    getRelease: async () => ({ data: releases[0] }),
    updateRelease: async changes => {
      assert.equal(releases[0].assets.length, 2);
      assert.equal(changes.draft, false);
      return { data: Object.assign(releases[0], changes, { html_url: "test-release" }) };
    },
  };
  return { repos, releases, run: () => publishRelease(repos, {}, tag, "abc", dir) };
}

test("a corrupt upload stays in draft, retries safely and never replaces a public release", async t => {
  const { repos, releases, run } = fakeRepo(t);
  const upload = repos.uploadReleaseAsset;
  repos.uploadReleaseAsset = async args => {
    await upload(args);
    if (args.name === "RuriExplorer.exe") releases[0].assets[0].digest = "bad";
  };
  await assert.rejects(run, /did not match/);
  assert.equal(releases[0].draft, true);
  repos.uploadReleaseAsset = upload;
  await run();
  assert.equal(releases[0].draft, false);
  assert.equal(releases[0].make_latest, "true");
  const published = structuredClone(releases);
  await run();
  assert.deepEqual(releases, published);
});

test("publishing an older tag does not replace Latest", async t => {
  const { releases, run } = fakeRepo(t, "v1.3.0");
  await run();
  assert.equal(releases[0].make_latest, "false");
});

test("retry after an interrupted upload reuses the verified EXE", async t => {
  const { repos, releases, run } = fakeRepo(t);
  const upload = repos.uploadReleaseAsset;
  const attempts = [];
  repos.uploadReleaseAsset = async args => {
    attempts.push(args.name);
    if (attempts.length === 2) throw new Error("interrupted");
    await upload(args);
  };
  await assert.rejects(run, /interrupted/);
  assert.equal(releases[0].draft, true);
  await run();
  assert.deepEqual(attempts, ["RuriExplorer.exe", "update.json", "update.json"]);
  assert.equal(releases.length, 1);
  assert.equal(releases[0].draft, false);
});

test("a moved tag and a manual draft stop publication", async t => {
  const { repos, releases, run } = fakeRepo(t);
  releases.push({ draft: true, tag_name: tag, body: "manual" });
  await assert.rejects(run, /unrelated draft/);
  repos.getCommit = async () => ({ data: { sha: "other" } });
  await assert.rejects(run, /moved/);
  assert.equal(releases[0].body, "manual");
});
