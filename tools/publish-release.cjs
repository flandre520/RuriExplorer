const { readAssets, versionOf } = require("./release.cjs");

function matches(asset, file) {
  return asset.state === "uploaded" && asset.name === file.name &&
    asset.size === file.data.length && asset.digest === file.digest;
}

async function publishRelease(repos, repo, tag, sha, directory) {
  const files = readAssets(tag, directory);
  const marker = `<!-- RuriExplorer release ${sha} -->`;
  const checkTag = async () => {
    const { data } = await repos.getCommit({ ...repo, ref: `refs/tags/${tag}` });
    if (data.sha !== sha) throw new Error(`${tag} has moved since the build`);
  };
  await checkTag();

  // The public by-tag endpoint can miss drafts left by an interrupted run.
  let draft;
  for (let page = 1; !draft; page++) {
    const { data } = await repos.listReleases({ ...repo, per_page: 100, page });
    draft = data.find(release => release.tag_name === tag);
    if (data.length < 100) break;
  }
  if (draft) {
    if (!draft.draft) {
      console.log(`${tag} is already published. Leaving it unchanged.`);
      return;
    }
    if (!draft.body?.includes(marker) || draft.prerelease) {
      throw new Error(`Refusing to modify an unrelated draft for ${tag}`);
    }
  } else {
    const body = [
      marker,
      "## Windows x64 便携版",
      "下载 **RuriExplorer.exe** 即可运行。**update.json** 供程序检查更新使用，无需手动下载。",
      "在 **设置 → 常规 → 软件更新** 中检查并下载新版。v0.3.1 及以上版本可点击 **更新并重启** 完成升级。",
    ].join("\n\n");
    ({ data: draft } = await repos.createRelease({
      ...repo, tag_name: tag, target_commitish: sha, name: `RuriExplorer ${tag}`,
      draft: true, prerelease: false, generate_release_notes: true, body,
    }));
  }

  const release = { ...repo, release_id: draft.id };
  for (const file of files) {
    const previous = draft.assets.find(a => a.name === file.name);
    if (previous && matches(previous, file)) continue;
    // Rebuilding the same commit can change the PE timestamp and checksum.
    if (previous) await repos.deleteReleaseAsset({ ...repo, asset_id: previous.id });
    await repos.uploadReleaseAsset({
      ...release, name: file.name, data: file.data,
      headers: { "content-type": file.name === "update.json" ? "application/json" : "application/octet-stream" },
    });
  }

  const { data: checked } = await repos.getRelease(release);
  if (!checked.draft || checked.prerelease || checked.tag_name !== tag ||
      checked.assets.length !== files.length || !files.every(f => checked.assets.some(a => matches(a, f)))) {
    throw new Error("Uploaded files did not match the build. Release left unpublished.");
  }

  // Builds run in parallel. An older tag finishing late must not roll back updates.
  const latest = await repos.getLatestRelease(repo).catch(error => {
    if (error.status !== 404) throw error;
    return null;
  });
  const makeLatest = !latest || versionOf(tag).localeCompare(
    versionOf(latest.data.tag_name), "en", { numeric: true }) > 0;
  await checkTag();
  const { data: published } = await repos.updateRelease({
    ...release, draft: false, prerelease: false, make_latest: String(makeLatest),
    body: `${checked.body}\n\n**RuriExplorer.exe SHA-256**  \n\`${files[0].digest.slice(7)}\``,
  });
  console.log(`Published ${published.html_url} (latest: ${makeLatest})`);
}

module.exports = { publishRelease };
