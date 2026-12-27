import { useRef, useState } from "react";
import {
  X,
  Settings,
  Power,
  Upload,
  Download,
  RotateCcw,
  Sparkles,
  Sliders,
  Code,
  Check,
} from "lucide-react";
import type {
  DensityMode,
  RadiusStyle,
  SkinConfig,
  WindowMaterial,
} from "@/types/skin";
import {
  ACCENT_SWATCHES,
  BUILTIN_SKINS,
  BUILTIN_WALLPAPERS,
  DEFAULT_SKIN_ID,
} from "@/skins/presets";
import { deriveAccentTokens, getWallpaperBackgroundStyle, normalizeSkin } from "@/skins/skinEngine";

interface SkinStudioDrawerProps {
  initialTab: "general" | "presets";
  general: React.ReactNode;
  presets: SkinConfig[];
  skin: SkinConfig;
  onChangeSkin: (next: SkinConfig) => void;
  onClose: () => void;
  onNotify: (message: string, tone?: "info" | "success" | "warning" | "error") => void;
}

type StudioTab = "general" | "presets" | "customize" | "pack";

export function SkinStudioDrawer({
  initialTab,
  general,
  presets,
  skin,
  onChangeSkin,
  onClose,
  onNotify,
}: SkinStudioDrawerProps) {
  const [tab, setTab] = useState<StudioTab>(initialTab);
  const wallpaperInputRef = useRef<HTMLInputElement>(null);
  const skinImportRef = useRef<HTMLInputElement>(null);

  const updateSkin = (patch: Partial<SkinConfig>) => {
    onChangeSkin({ ...skin, ...patch });
  };

  const applyAccent = (hex: string) => {
    const derived = deriveAccentTokens(hex, skin.mode);
    onChangeSkin({
      ...skin,
      palette: {
        ...skin.palette,
        ...derived,
      },
    });
  };

  const handleWallpaperUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        onChangeSkin({
          ...skin,
          wallpaperMode: "custom",
          wallpaperValue: reader.result,
          panelOpacity: Math.min(skin.panelOpacity, 0.72),
          blurPx: Math.max(skin.blurPx, 18),
        });
        onNotify(`已应用自定义壁纸：${file.name}`, "success");
      }
    };
    reader.readAsDataURL(file);
    e.target.value = "";
  };

  const handleExportSkin = () => {
    const blob = new Blob([JSON.stringify(skin, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${skin.id || "custom"}.ruri-skin.json`;
    a.click();
    URL.revokeObjectURL(url);
    onNotify("皮肤配置已导出为 .ruri-skin.json", "success");
  };

  const handleImportSkin = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = normalizeSkin(JSON.parse(String(reader.result)));
        if (!parsed) {
          throw new Error("缺少皮肤字段");
        }
        onChangeSkin(parsed);
        onNotify(`已导入皮肤「${parsed.name}」`, "success");
      } catch {
        onNotify("皮肤 JSON 格式无效，请检查文件内容", "error");
      }
    };
    reader.readAsText(file);
    e.target.value = "";
  };

  const original = tab === "customize" && BUILTIN_SKINS.find(s => s.id === skin.id);
  const handleReset = () => {
    const def = original || BUILTIN_SKINS.find(s => s.id === DEFAULT_SKIN_ID) || BUILTIN_SKINS[0];
    onChangeSkin(def);
    onNotify(`已恢复「${def.name}」的默认设置`, "info");
  };

  return (
    <div className="ruri-studio-backdrop" onClick={onClose}>
      <aside
        className="ruri-studio-drawer"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="设置"
        onKeyDown={e => { if (e.key === "Escape" && !e.nativeEvent.isComposing) onClose(); }}
      >
        <div className="ruri-studio-head">
          <div className="ruri-studio-title-wrap">
            <Settings size={17} style={{ color: "var(--ruri-accent)" }} />
            <div>
              <div className="ruri-studio-title">设置</div>
              <div className="ruri-studio-sub">更改自动保存 · 每套皮肤独立保留微调</div>
            </div>
          </div>
          <button
            type="button"
            className="ruri-icon-btn"
            onClick={onClose}
            aria-label="关闭设置"
          >
            <X size={15} />
          </button>
        </div>

        <div className="ruri-studio-tabs">
          <button
            type="button"
            autoFocus={initialTab === "general"}
            className={`ruri-studio-tab ${tab === "general" ? "is-active" : ""}`}
            onClick={() => setTab("general")}
          >
            <Power size={13} />
            <span>常规</span>
          </button>
          <button
            type="button"
            autoFocus={initialTab === "presets"}
            className={`ruri-studio-tab ${tab === "presets" ? "is-active" : ""}`}
            onClick={() => setTab("presets")}
          >
            <Sparkles size={13} />
            <span>精选皮肤</span>
          </button>
          <button
            type="button"
            className={`ruri-studio-tab ${tab === "customize" ? "is-active" : ""}`}
            onClick={() => setTab("customize")}
          >
            <Sliders size={13} />
            <span>微调与壁纸</span>
          </button>
          <button
            type="button"
            className={`ruri-studio-tab ${tab === "pack" ? "is-active" : ""}`}
            onClick={() => setTab("pack")}
          >
            <Code size={13} />
            <span>导入 / CSS</span>
          </button>
        </div>

        <div className="ruri-studio-body" key={tab}>
          {tab === "general" && general}
          {tab === "presets" && (
            <div className="ruri-preset-grid">
              {presets.map((preset) => {
                const active = preset.id === skin.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    className={`ruri-preset-card ${active ? "is-active" : ""}`}
                    onClick={() => {
                      onChangeSkin(preset);
                      onNotify(`已切换皮肤：${preset.name}`, "info");
                    }}
                  >
                    <div
                      className="ruri-preset-thumb"
                        style={{ background: getWallpaperBackgroundStyle(preset) }}
                    >
                      <div
                        className="ruri-mini-win"
                        style={{
                          background: preset.palette.surfaceBg,
                          borderColor: preset.palette.borderStrong,
                        }}
                      >
                        <div
                          className="ruri-mini-side"
                          style={{ background: preset.palette.sidebarBg }}
                        >
                          <span style={{ background: preset.palette.accent }} />
                          <span style={{ background: preset.palette.borderStrong }} />
                          <span style={{ background: preset.palette.borderStrong }} />
                        </div>
                        <div className="ruri-mini-main">
                          <div
                            className="ruri-mini-row"
                            style={{ background: preset.palette.selectedBg }}
                          />
                          <div
                            className="ruri-mini-row"
                            style={{ background: preset.palette.hoverBg }}
                          />
                          <div
                            className="ruri-mini-row is-short"
                            style={{ background: preset.palette.hoverBg }}
                          />
                        </div>
                      </div>
                      {active && (
                        <span className="ruri-preset-check">
                          <Check size={11} />
                        </span>
                      )}
                    </div>
                    <div className="ruri-preset-meta">
                      <div className="ruri-preset-name">{preset.name}</div>
                      <div className="ruri-preset-desc">{preset.subtitle}</div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}

          {tab === "customize" && (
            <div className="ruri-custom-stack">
              <div className="ruri-field-group">
                <div className="ruri-field-label">
                  <span>强调色</span>
                  <span className="ruri-field-val">{skin.palette.accent.toUpperCase()}</span>
                </div>
                <div className="ruri-swatch-row">
                  {ACCENT_SWATCHES.map((sw) => (
                    <button
                      key={sw.value}
                      type="button"
                      className={`ruri-swatch ${
                        skin.palette.accent.toLowerCase() === sw.value.toLowerCase()
                          ? "is-active"
                          : ""
                      }`}
                      style={{ backgroundColor: sw.value }}
                      onClick={() => applyAccent(sw.value)}
                      title={sw.name}
                      aria-label={sw.name}
                    />
                  ))}
                  <label className="ruri-swatch-picker" title="自定义十六进制颜色">
                    <input
                      type="color"
                      value={skin.palette.accent}
                      onChange={(e) => applyAccent(e.target.value)}
                    />
                  </label>
                </div>
              </div>

              <div className="ruri-field-group">
                <div className="ruri-field-label">
                  <span>背景壁纸</span>
                  <button
                    type="button"
                    className="ruri-link-btn"
                    onClick={() => wallpaperInputRef.current?.click()}
                  >
                    <Upload size={12} />
                    <span>选择本地图片</span>
                  </button>
                  <input
                    ref={wallpaperInputRef}
                    type="file"
                    accept="image/*"
                    hidden
                    onChange={handleWallpaperUpload}
                  />
                </div>
                <div className="ruri-wallpaper-grid">
                  <button
                    type="button"
                    className={`ruri-wp-chip ${skin.wallpaperMode === "none" ? "is-active" : ""}`}
                    onClick={() => updateSkin({ wallpaperMode: "none" })}
                  >
                    <span className="ruri-wp-preview is-none">纯色</span>
                  </button>
                  {BUILTIN_WALLPAPERS.map((wp) => (
                    <button
                      key={wp.id}
                      type="button"
                      className={`ruri-wp-chip ${
                        skin.wallpaperMode === "preset" && skin.wallpaperValue === wp.value
                          ? "is-active"
                          : ""
                      }`}
                      onClick={() =>
                        updateSkin({
                          wallpaperMode: "preset",
                          wallpaperValue: wp.value,
                        })
                      }
                      title={wp.name}
                    >
                      <span
                        className="ruri-wp-preview"
                        style={{ background: wp.value }}
                      >
                        {wp.name}
                      </span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="ruri-field-group">
                <label className="ruri-slider-row">
                  <div className="ruri-field-label">
                    <span>面板不透明度</span>
                    <span className="ruri-field-val">
                      {Math.round(skin.panelOpacity * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0.38}
                    max={0.98}
                    step={0.02}
                    value={skin.panelOpacity}
                    onChange={(e) =>
                      updateSkin({ panelOpacity: Number(e.target.value) })
                    }
                  />
                </label>

                <label className="ruri-slider-row">
                  <div className="ruri-field-label">
                    <span>毛玻璃模糊度</span>
                    <span className="ruri-field-val">{skin.blurPx} px</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={32}
                    step={2}
                    value={skin.blurPx}
                    onChange={(e) => updateSkin({ blurPx: Number(e.target.value) })}
                  />
                </label>

                <label className="ruri-slider-row">
                  <div className="ruri-field-label">
                    <span>壁纸压暗蒙层</span>
                    <span className="ruri-field-val">
                      {Math.round(skin.wallpaperDim * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={0.75}
                    step={0.03}
                    value={skin.wallpaperDim}
                    onChange={(e) =>
                      updateSkin({ wallpaperDim: Number(e.target.value) })
                    }
                  />
                </label>
              </div>

              <div className="ruri-field-group">
                <div className="ruri-field-label">
                  <span>圆角风格</span>
                </div>
                <div className="ruri-choice-row">
                  {(
                    [
                      ["sharp", "锐利"],
                      ["balanced", "均衡"],
                      ["rounded", "圆润"],
                    ] as Array<[RadiusStyle, string]>
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      className={`ruri-choice-btn ${skin.radiusStyle === val ? "is-active" : ""}`}
                      onClick={() => updateSkin({ radiusStyle: val })}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="ruri-field-group">
                <div className="ruri-field-label">
                  <span>列表密度</span>
                </div>
                <div className="ruri-choice-row">
                  {(
                    [
                      ["compact", "紧凑"],
                      ["standard", "标准"],
                      ["comfortable", "舒展"],
                    ] as Array<[DensityMode, string]>
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      className={`ruri-choice-btn ${skin.density === val ? "is-active" : ""}`}
                      onClick={() => updateSkin({ density: val })}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="ruri-field-group">
                <div className="ruri-field-label">
                  <span>Windows 窗口材质（Tauri 原生生效）</span>
                </div>
                <div className="ruri-choice-row">
                  {(
                    [
                      ["mica", "Mica"],
                      ["acrylic", "Acrylic"],
                      ["tabbed", "Tabbed"],
                      ["none", "关闭"],
                    ] as Array<[WindowMaterial, string]>
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      className={`ruri-choice-btn ${skin.windowMaterial === val ? "is-active" : ""}`}
                      onClick={() => updateSkin({ windowMaterial: val })}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <label className="ruri-slider-row">
                <div className="ruri-field-label">
                  <span>界面字号</span>
                  <span className="ruri-field-val">{skin.fontSizePx} px</span>
                </div>
                <input
                  type="range"
                  min={12}
                  max={15}
                  step={1}
                  value={skin.fontSizePx}
                  onChange={(e) => updateSkin({ fontSizePx: Number(e.target.value) })}
                />
              </label>
            </div>
          )}

          {tab === "pack" && (
            <div className="ruri-custom-stack">
              <div className="ruri-pack-actions">
                <button
                  type="button"
                  className="ruri-btn-primary"
                  onClick={handleExportSkin}
                >
                  <Download size={14} />
                  <span>导出当前皮肤包</span>
                </button>
                <button
                  type="button"
                  className="ruri-btn-secondary"
                  onClick={() => skinImportRef.current?.click()}
                >
                  <Upload size={14} />
                  <span>导入 .ruri-skin.json</span>
                </button>
                <input
                  ref={skinImportRef}
                  type="file"
                  accept=".json,.ruri-skin.json"
                  hidden
                  onChange={handleImportSkin}
                />
              </div>

              <div className="ruri-field-group">
                <div className="ruri-field-label">
                  <span>高级自定义 CSS 注入</span>
                </div>
                <textarea
                  className="ruri-css-textarea"
                  rows={10}
                  spellCheck={false}
                  placeholder={`/* 例如自定义文件行样式或玻璃高光 */\n.ruri-file-row.is-selected {\n  box-shadow: inset 2px 0 0 var(--ruri-accent);\n}`}
                  value={skin.customCss ?? ""}
                  onChange={(e) => updateSkin({ customCss: e.target.value })}
                />
              </div>
            </div>
          )}
        </div>

        <div className="ruri-studio-foot">
          {tab !== "general" && <button type="button" className="ruri-btn-ghost" onClick={handleReset}>
            <RotateCcw size={13} />
            <span>{original ? "重置当前皮肤" : "恢复默认皮肤"}</span>
          </button>}
          <button type="button" className="ruri-btn-primary" onClick={onClose}>
            完成
          </button>
        </div>
      </aside>
    </div>
  );
}
