const { createHash } = require("node:crypto");
const { readFileSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");

function versionOf(tag) {
  if (!/^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(tag)) {
    throw new Error(`Expected a stable version tag, got ${tag}`);
  }
  const version = tag.slice(1);
  if (version.split(".").some(n => Number(n) > 65535)) {
    throw new Error("Version exceeds Windows file version limits");
  }
  return version;
}

// Only the runner's checkout is changed. Keep Cargo.lock usable with --locked.
function prepareVersion(tag, root = ".") {
  const version = versionOf(tag);
  const replacements = [
    ["package.json", /("version"\s*:\s*")[^"]+"/],
    ["src-tauri/tauri.conf.json", /("version"\s*:\s*")[^"]+"/],
    ["src-tauri/Cargo.toml", /(^version\s*=\s*")[^"]+"/m],
    ["src-tauri/Cargo.lock", /(\[\[package\]\]\s+name = "ruri-explorer"\s+version = ")[^"]+"/],
  ];
  const files = replacements.map(([name, pattern]) => {
    const path = join(root, name);
    const source = readFileSync(path, "utf8");
    if (!pattern.test(source)) throw new Error(`Missing version in ${name}`);
    const updated = source.replace(pattern, (_, prefix) => prefix + version + '"');
    if (name.endsWith(".json") && JSON.parse(updated).version !== version) {
      throw new Error(`Version mismatch in ${name}`);
    }
    return { path, source, updated };
  });
  for (const { path, source, updated } of files) {
    if (updated !== source) writeFileSync(path, updated);
  }
}

function readAssets(tag, directory = "release") {
  versionOf(tag);
  const files = ["RuriExplorer.exe", "update.json"].map(name => {
    const data = readFileSync(join(directory, name));
    const digest = "sha256:" + createHash("sha256").update(data).digest("hex");
    return { name, data, digest };
  });
  const [exe, json] = files;
  const pe = exe.data.length >= 64 ? exe.data.readUInt32LE(60) : 0;
  if (exe.data.length > 128 * 1024 * 1024 || exe.data.toString("ascii", 0, 2) !== "MZ" ||
      pe < 64 || pe + 6 > exe.data.length || exe.data.readUInt32LE(pe) !== 0x4550 ||
      exe.data.readUInt16LE(pe + 4) !== 0x8664) {
    throw new Error("Expected a Windows x64 EXE within the updater's 128 MiB limit");
  }
  const manifest = JSON.parse(json.data.toString("utf8"));
  const asset = manifest.assets?.[0];
  if (manifest.tag_name !== tag || manifest.draft !== false || manifest.prerelease !== false ||
      !Array.isArray(manifest.assets) || manifest.assets.length !== 1 || asset?.name !== exe.name ||
      asset.size !== exe.data.length || asset.digest !== exe.digest) {
    throw new Error("update.json does not match the release tag and binary");
  }
  return files;
}

if (require.main === module) {
  const tag = process.env.GITHUB_REF_TYPE === "tag" ? process.env.GITHUB_REF_NAME : "v" + require("../package.json").version;
  if (process.argv[2] === "prepare") prepareVersion(tag);
  else if (process.argv[2] === "verify") readAssets(tag);
  else throw new Error("Usage: node tools/release.cjs prepare|verify");
  console.log(`${process.argv[2]} ${tag} OK`);
}

module.exports = { versionOf, prepareVersion, readAssets };
