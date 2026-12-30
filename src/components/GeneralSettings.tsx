import type { ExplorerWindow } from "@/App";
import type { ViewMode } from "@/types/explorer";
import { useSyncExternalStore } from "react";
import { Download, FolderOpen, RefreshCw } from "lucide-react";
import { formatBytes } from "@/utils/format";
import { version } from "../../package.json";

const modes: [ViewMode, string][] = [["details", "详细列表"], ["grid", "缩略图网格"], ["compact", "紧凑多列"]];

function Setting({ name, hint, checked, disabled, onToggle }: {
  name: string;
  hint: string;
  checked: boolean;
  disabled?: boolean;
  onToggle: () => void;
}) {
  return (
    <button type="button" className="ruri-setting" role="switch" aria-label={name}
      aria-checked={checked} disabled={disabled} onClick={onToggle}>
      <span>{name}<small>{hint}</small></span>
      <span className="ruri-toggle-track" aria-hidden="true" />
    </button>
  );
}

function UpdateSettings({ shared }: { shared: ExplorerWindow }) {
  const { updates, revealUpdate } = shared;
  const { automatic, phase, release, received, error } = useSyncExternalStore(updates.subscribe, updates.snapshot);
  const installing = phase === "installing";
  const busy = phase === "checking" || phase === "downloading" || installing;
  const percent = release ? Math.floor(received * 100 / release.size) : 0;
  return (
    <section className="ruri-field-group ruri-updates" aria-label="软件更新">
      <div className="ruri-field-label">
        <span>软件更新 · 当前版本 v{version}</span>
        <button className="ruri-btn-secondary" disabled={busy} onClick={() => void updates.check()}>
          <RefreshCw size={14} />{phase === "checking" ? "检查中…" : "检查更新"}
        </button>
      </div>
      <Setting name="自动检查并下载" checked={automatic} disabled={installing} onToggle={updates.toggle}
        hint="启动时及每 24 小时检查 GitHub 正式版。新版保存到“下载”文件夹，点击更新后才会重启。" />
      <div role="status" className="ruri-update-result">
        {phase === "current" && <span>当前已是最新版本</span>}
        {release && <>
          <div className="ruri-update-row">
            <strong>{installing ? "正在安装 " : release.path ? "已下载并校验 " : "发现新版 "}{release.version}</strong>
            <span>{formatBytes(release.size)}</span>
          </div>
          {phase === "downloading" && <>
            <progress value={received} max={release.size} aria-label="下载更新" />
            <span>正在下载 {percent}% · {formatBytes(received)} / {formatBytes(release.size)}</span>
          </>}
        </>}
        {error && <span className="ruri-update-error">{error}</span>}
      </div>
      {phase === "available" && (
        <button className="ruri-btn-primary" onClick={() => void updates.download()}>
          <Download size={15} />{error ? "重试下载" : "下载新版"}
        </button>
      )}
      {release?.path && <>
        <p className="ruri-settings-note">{release.path}<br />更新会备份并替换当前程序，重启后恢复标签页。</p>
        <div className="ruri-update-actions">
          <button className="ruri-btn-primary" disabled={installing} onClick={() => void updates.install()}>
            <RefreshCw size={15} />{installing ? "正在更新并重启…" : "更新并重启"}
          </button>
          <button className="ruri-btn-secondary" disabled={installing} onClick={() => revealUpdate(release.path!)}>
            <FolderOpen size={15} />打开所在目录
          </button>
        </div>
      </>}
    </section>
  );
}

export function GeneralSettings({ shared }: { shared: ExplorerWindow }) {
  const { activeTab: { view }, updateView, autostart, savingStartup, toggleAutostart,
    folderDefault, savingFolderDefault, toggleFolderDefault,
    winE, savingWinE, toggleWinE, autoRename, toggleAutoRename, previewOpen, setPreviewOpen, fs } = shared;
  return (
    <div className="ruri-custom-stack">
      {fs.backendKind === "tauri" && <UpdateSettings shared={shared} />}
      <section className="ruri-field-group">
        <div className="ruri-field-label">启动与文件操作</div>
        <Setting name="开机自启动" checked={autostart === true}
          disabled={autostart === null || savingStartup} onToggle={toggleAutostart}
          hint={fs.backendKind !== "tauri" ? "请在 Windows 桌面版中设置" :
            autostart === null ? "暂时无法获取 Windows 启动状态" :
            "登录 Windows 后在后台启动，按 Alt+W 唤出窗口"} />
        <Setting name="用 Win+E 打开 RuriExplorer" checked={winE === true}
          disabled={winE === null || savingWinE} onToggle={toggleWinE}
          hint={winE === null ? "仅 Windows 桌面版可用" :
            "运行时按 Win+E 唤出当前窗口。关闭此项或退出后恢复系统资源管理器。"} />
        <Setting name="设为默认文件管理器" checked={folderDefault === true}
          disabled={folderDefault === null || savingFolderDefault} onToggle={toggleFolderDefault}
          hint={folderDefault === null ? "仅 Windows 桌面版可用" :
            "用 RuriExplorer 打开普通文件夹和磁盘，运行时兼容 QQ 个人文件夹。关闭后恢复原设置。"} />
        <Setting name="自动更名" hint="粘贴或拖入文件时，按日期和时间命名"
          checked={autoRename} onToggle={toggleAutoRename} />
        <div className="ruri-field-label">自动更名范围</div>
        <div className="ruri-choice-row" role="group" aria-label="自动更名范围">
          {[true, false].map(qq => (
            <button key={String(qq)} type="button" aria-pressed={shared.qqOnly === qq}
              className={"ruri-choice-btn" + (shared.qqOnly === qq ? " is-active" : "")}
              onClick={() => shared.changeRenameScope(qq)}>{qq ? "仅 QQ 图片" : "全部文件"}</button>
          ))}
        </div>
        <p className="ruri-settings-note">{shared.qqOnly
          ? "只处理从 QQ 拖入或粘贴的图片文件。无法识别来源时保留原名。"
          : "所有来源的文件都会更名，文件夹保留原名。"}右下角的手动更名按钮独立生效。</p>
      </section>
      <section className="ruri-field-group">
        <div className="ruri-field-label">文件视图</div>
        <div className="ruri-choice-row" role="group" aria-label="视图模式">
          {modes.map(([mode, label]) => (
            <button type="button" key={mode} aria-pressed={view.viewMode === mode}
              className={"ruri-choice-btn" + (view.viewMode === mode ? " is-active" : "")}
              onClick={() => updateView({ viewMode: mode })}>{label}</button>
          ))}
        </div>
        <Setting name="显示隐藏项目" hint="在当前页签显示隐藏文件和文件夹"
          checked={view.showHidden} onToggle={() => updateView({ showHidden: !view.showHidden })} />
        <Setting name="快速预览" hint="在右侧预览选中项，也可以按空格键切换"
          checked={previewOpen} onToggle={() => setPreviewOpen(!previewOpen)} />
        <p className="ruri-settings-note">下次启动时恢复所有标签页和上次选中的标签，各页的视图、排序、分组和缩略图大小也会保留。</p>
      </section>
    </div>
  );
}
