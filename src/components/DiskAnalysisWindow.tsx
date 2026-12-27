import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  ArrowUp, ChevronLeft, ChevronRight, File, Folder, FolderOpen, HardDrive,
  LoaderCircle, LocateFixed, PanelsTopLeft, RefreshCw, Square,
} from "lucide-react";
import { formatBytes } from "@/utils/format";
import { treemap, type Tile, type UsageItem } from "@/utils/treemap";
import "@/styles/diskAnalysis.css";

interface Report {
  path: string;
  total: { bytes: number; files: number; folders: number; skipped: number };
  count: number;
  pageSize: number;
  rows: UsageItem[];
  tiles: UsageItem[];
  done: boolean;
  current: string;
  stopped: boolean;
  error: string | null;
}

interface Crumb { id: number; name: string }
interface Focus { index: number; item: UsageItem }

const hues = ["#247ca0", "#7560b9", "#158273", "#b26239", "#4269b6", "#aa5071", "#637f39", "#8c5ea1"];
const color = (index: number) => index < 0 ? "#58677b" : hues[index % hues.length];
const number = (value: number) => value.toLocaleString("zh-CN");
const percent = (value: number, total: number) => {
  if (!value || !total) return "0%";
  const ratio = 100 * value / total;
  return ratio < 0.01 ? "<0.01%" : Number(ratio.toFixed(ratio < 1 ? 2 : 1)) + "%";
};

function MapTile({ tile, total, active, onHover, onChoose }: {
  tile: Tile; total: number; active: boolean;
  onHover: (focus: Focus | null) => void;
  onChoose: (focus: Focus) => void;
}) {
  const { item, index, ...rect } = tile;
  const { width, height } = rect;
  const Icon = item.folder !== null ? Folder : index < 0 ? PanelsTopLeft : File;
  const share = percent(item.bytes, total);
  const label = item.name + " · " + formatBytes(item.bytes) + " · " + share;
  const nested = item.children?.length && width >= 132 && height >= 105
    ? treemap(item.children, item.bytes, width - 16, height - 64) : [];
  const showName = width > 44 && height > 24;
  return (
    <button type="button" className={"usage-tile" + (active ? " is-current" : "")}
      style={{ ...rect, background: color(index) }}
      title={label} aria-label={label}
      onMouseEnter={() => onHover({ item, index })} onMouseLeave={() => onHover(null)}
      onClick={() => onChoose({ item, index })}>
      {showName && <span className="usage-tile-name">
        {width > 95 && <Icon size={15} />}<b>{item.name}</b>
      </span>}
      {height > 48 && width > 56 && <span className="usage-tile-value">
        {width >= 135 && <>{formatBytes(item.bytes)}　</>}{share}
      </span>}
      {nested.length > 0 && <span className="usage-inside">
        {nested.map(({ index: childIndex, item: child, ...box }, i) =>
          <span key={childIndex} title={child.name + " · " + formatBytes(child.bytes) + " · " + percent(child.bytes, item.bytes)}
            style={{ ...box, backgroundColor: "rgba(4, 19, 36, " + (0.16 + (i % 4) * 0.09) + ")" }}>
            {box.width > 53 && box.height > 24 && <span>{child.name}</span>}
            {box.width > 64 && box.height > 41 && <small>{formatBytes(child.bytes)}</small>}
          </span>)}
      </span>}
    </button>
  );
}

export function DiskAnalysisWindow() {
  const [report, setReport] = useState<Report>();
  const [rootPath, setRootPath] = useState("");
  const [trail, setTrail] = useState<Crumb[]>([]);
  const [page, setPage] = useState(0);
  const [run, setRun] = useState(0);
  const [selected, setSelected] = useState<Focus | null>(null);
  const [hovered, setHovered] = useState<Focus | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const map = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const pathBar = useRef<HTMLElement>(null);
  const revealRow = useRef<number | null>(null);
  const folder = trail.at(-1)?.id ?? 0;
  const fail = (err: unknown) => setError(String(err));
  useEffect(() => {
    let stale = false;
    let timer = 0;
    const read = async () => {
      try {
        const next = await invoke<Report>("disk_report", { folder, page });
        if (stale) return;
        if (!folder) setRootPath(next.path);
        setReport(next);
        if (!next.done) timer = window.setTimeout(read, 300);
      } catch (err) {
        if (!stale) fail(err);
      }
    };
    void read();
    return () => { stale = true; window.clearTimeout(timer); };
  }, [folder, page, run]);

  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setSize({ width, height });
    });
    observer.observe(map.current!);
    return () => observer.disconnect();
  }, []);
  const ready = !!report?.done && !report.error;
  const running = !report?.done && !error;
  const tiles = report ? treemap(report.tiles, report.total.bytes, size.width, size.height) : [];
  const scrollToRow = (index: number) => {
    list.current?.querySelector<HTMLElement>('[data-index="' + index + '"]')?.scrollIntoView({ block: "nearest" });
  };
  useLayoutEffect(() => {
    if (pathBar.current) pathBar.current.scrollLeft = pathBar.current.scrollWidth;
  }, [trail, rootPath]);
  useLayoutEffect(() => {
    if (!ready || revealRow.current === null) return;
    scrollToRow(revealRow.current);
    revealRow.current = null;
  }, [ready]);
  const change = (steps: Crumb[], nextPage = 0) => {
    setTrail(steps);
    setPage(nextPage);
    setReport(undefined);
    setHovered(null);
    setSelected(null);
    setError("");
    list.current!.scrollTop = 0;
  };
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (ready && trail.length && (e.key === "Backspace" || (e.altKey && e.key === "ArrowLeft"))) {
        e.preventDefault();
        change(trail.slice(0, -1));
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [ready, trail]);

  const control = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await invoke("control_disk_analysis", { restart: !running });
      if (!running) {
        change([]);
        setRun(n => n + 1);
      }
    } catch (err) { fail(err); }
    finally { setBusy(false); }
  };
  const choose = (focus: Focus) => {
    if (!ready || !report) return;
    const { item, index } = focus;
    if (item.folder !== null) {
      change([...trail, { id: item.folder, name: item.name }]);
    } else {
      // Tiny items kept out of the map still have individual rows in size order.
      const row = index < 0 ? tiles.length - 1 : index;
      const nextPage = Math.floor(row / report.pageSize);
      if (page !== nextPage) {
        revealRow.current = row;
        change(trail, nextPage);
      } else {
        scrollToRow(row);
      }
      setSelected(index < 0 ? null : focus);
    }
  };
  const reveal = () => void invoke("reveal_disk_item", { folder, index: selected?.index ?? null }).catch(fail);
  const total = report?.total;
  const pages = report?.pageSize ? Math.ceil(report.count / report.pageSize) : 0;
  const focus = ready ? hovered ?? selected : null;
  const message = error || report?.error;
  const status = message ? "分析失败" : running ? "正在分析" : report?.stopped ? "已停止 · 部分结果" : "分析完成";
  const hint = focus ? [focus.item.name, number(focus.item.bytes) + " 字节", percent(focus.item.bytes, total!.bytes)].join("   ·   ")
    : running ? report?.current || "正在读取目录…" : "点击文件夹查看下一级，选择文件后可在主窗口定位";
  return (
    <main className="usage">
      <header className="usage-top">
        <h1><PanelsTopLeft size={20} />磁盘分析</h1>
        <button className="usage-icon" title="上一级 (Backspace)" disabled={!trail.length || !ready}
          onClick={() => change(trail.slice(0, -1))}><ArrowUp size={17} /></button>
        <nav ref={pathBar} aria-label="分析路径" title={report?.path}>
          <button onClick={() => change([])} disabled={!trail.length || !ready}>
            <HardDrive size={16} />{rootPath || "分析根目录"}
          </button>
          {trail.map(({ id, name }, i) => <span key={id}>
            <ChevronRight size={13} />
            <button disabled={i === trail.length - 1 || !ready} onClick={() => change(trail.slice(0, i + 1))}>
              {name}
            </button>
          </span>)}
        </nav>
        <button className="usage-action" disabled={!ready} onClick={reveal}>
          {selected ? <LocateFixed size={16} /> : <FolderOpen size={16} />}{selected ? "定位文件" : "打开目录"}
        </button>
        <button className="usage-action" disabled={busy || (!report && !error)}
          title={running ? "停止并保留当前结果" : "重新分析 " + rootPath} onClick={() => void control()}>
          {running ? <Square size={13} /> : <RefreshCw size={15} />}{running ? "停止" : "重新分析"}
        </button>
      </header>
      <section className="usage-summary">
        <div>文件总大小<strong title={number(total?.bytes ?? 0) + " 字节"}>{formatBytes(total?.bytes ?? 0)}</strong></div>
        <div>文件<strong>{number(total?.files ?? 0)}</strong></div>
        <div>文件夹<strong>{number(total?.folders ?? 0)}</strong></div>
        <div title="无法读取的项目、链接和重解析点">已跳过<strong>{number(total?.skipped ?? 0)}</strong></div>
        <span className={message || report?.stopped ? "is-warning" : ""}>
          {running ? <LoaderCircle className="usage-spinner" size={15} /> : <i />}{status}
        </span>
      </section>
      <section className="usage-body">
        <section className="usage-chart">
          <div className="usage-heading"><b>空间分布</b><span>面积代表文件大小占比</span></div>
          <div ref={map} className="usage-map">
            {message ? <div className="usage-empty">{message}</div> : tiles.length === 0 ?
              <div className="usage-empty">{running ? "正在统计文件大小…" : report?.count ? "文件总大小为 0 B" : "没有可统计的文件"}</div>
              : tiles.map(tile => <MapTile key={tile.index} tile={tile} total={total!.bytes}
                active={focus?.index === tile.index} onHover={setHovered} onChoose={choose} />)}
          </div>
        </section>
        <section className="usage-detail">
          <div className="usage-heading"><b>名称 · {number(report?.count ?? 0)} 项</b><span>大小 ↓</span><span>占比</span></div>
          <div ref={list} className="usage-list">
            {report?.rows.map((item, i) => {
              const index = page * report.pageSize + i;
              const Icon = item.folder !== null ? Folder : File;
              const share = percent(item.bytes, report.total.bytes);
              return <button key={i} data-index={index}
                className={"usage-row" + (focus?.index === index ? " is-current" : "")}
                onMouseEnter={() => setHovered({ item, index })} onMouseLeave={() => setHovered(null)}
                onClick={() => choose({ item, index })} disabled={!ready}
                title={item.name + " · " + number(item.bytes) + " 字节"}>
                <span><Icon size={15} style={{ color: color(index) }} /><span>{item.name}</span></span>
                <span>{formatBytes(item.bytes)}</span><span>{share}</span>
                <i style={{ width: (report.total.bytes ? item.bytes / report.total.bytes * 100 : 0) + "%", background: color(index) }} />
              </button>;
            })}
          </div>
          {pages > 1 && <div className="usage-pages">
            <button className="usage-icon" title="上一页" disabled={!ready || page === 0}
              onClick={() => change(trail, page - 1)}><ChevronLeft size={15} /></button>
            {page + 1} / {pages}
            <button className="usage-icon" title="下一页" disabled={!ready || page + 1 >= pages}
              onClick={() => change(trail, page + 1)}><ChevronRight size={15} /></button>
          </div>}
        </section>
      </section>
      <footer><span title={hint}>{hint}</span><span>按文件大小统计 · 跳过链接和无法读取的项目</span></footer>
    </main>
  );
}
