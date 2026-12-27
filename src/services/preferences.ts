import type { SortConfig, SortField, ViewMode } from "@/types/explorer";
import type { GroupField } from "@/utils/groupEntries";
import { isRecycleBin } from "@/utils/format";

export interface ViewSettings {
  group: GroupField;
  viewMode: ViewMode;
  gridScale: number;
  sort: SortConfig;
  showHidden: boolean;
}

export interface Layout {
  view: ViewSettings;
  previewOpen: boolean;
  sidebarWidth: number;
  previewWidth: number;
}

const KEY = "ruri-explorer.layout.v1";
const TABS_KEY = "ruri-explorer.tabs.v1";
const fields: SortField[] = ["name", "modifiedAt", "kind", "size"];

function bounded(value: unknown, min: number, max: number, fallback: number) {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.max(min, Math.min(max, Math.round(value))) : fallback;
}

function readView(view?: Partial<ViewSettings>): ViewSettings {
  return {
    viewMode: view?.viewMode === "grid" || view?.viewMode === "compact" ? view.viewMode : "details",
    gridScale: bounded(view?.gridScale, 116, 208, 152),
    sort: {
      field: view?.sort && fields.includes(view.sort.field) ? view.sort.field : "name",
      direction: view?.sort?.direction === "desc" ? "desc" : "asc",
    },
    group: view?.group && view.group !== "none" && fields.includes(view.group) ? view.group : "none",
    showHidden: view?.showHidden === true,
  };
}

export function loadLayout(): Layout {
  let saved: Partial<Layout> = {};
  try {
    saved = JSON.parse(localStorage.getItem(KEY) ?? "{}") ?? {};
  } catch {
    // A damaged preference must not prevent the file manager from opening.
  }
  return {
    view: readView(saved.view),
    previewOpen: saved.previewOpen !== false,
    sidebarWidth: bounded(saved.sidebarWidth, 176, 320, 226),
    previewWidth: bounded(saved.previewWidth, 260, 480, 328),
  };
}

export function saveLayout(layout: Layout) {
  localStorage.setItem(KEY, JSON.stringify(layout));
}

interface SavedTab { path: string; view: ViewSettings }

export function loadTabs(fallback: ViewSettings) {
  const tabs: SavedTab[] = [];
  let activeIndex = 0;
  try {
    const saved = JSON.parse(localStorage.getItem(TABS_KEY) ?? "null");
    if (Array.isArray(saved?.tabs)) {
      for (const [index, tab] of saved.tabs.entries()) {
        const path = tab?.path;
        if (typeof path !== "string" || path.includes("\0") ||
            !(isRecycleBin(path) || /^[a-z]:[\\/]/i.test(path) || /^\\\\[^\\.?][^\\]*\\[^\\]+/.test(path))) continue;
        if (index === saved.activeIndex) activeIndex = tabs.length;
        tabs.push({ path, view: tab.view ? readView(tab.view) : fallback });
      }
    }
  } catch {
    // Missing or invalid storage should never block startup.
  }
  return { tabs, activeIndex };
}

export function saveTabs(tabs: SavedTab[], activeIndex: number) {
  // Do not persist external requests, selection tokens or clipboard state.
  localStorage.setItem(TABS_KEY, JSON.stringify({
    activeIndex, tabs: tabs.map(({ path, view }) => ({ path, view })),
  }));
}
