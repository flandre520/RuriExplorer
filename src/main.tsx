import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { homeDir } from "@tauri-apps/api/path";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { OrganizeProgressWindow } from "./components/OrganizeProgressWindow";
import { applySkinToDocument } from "./skins/skinEngine";
import { isNativeFsEnabled } from "./services/fsService";
import { loadSkinLibrary } from "./skins/skinStorage";
import { takeFolders } from "./services/folderRequests";
import App from "./App";
import "./styles/app.css";

async function start() {
  if (isNativeFsEnabled() && getCurrentWindow().label.startsWith("organize-")) {
    createRoot(document.getElementById("root")!).render(<OrganizeProgressWindow />);
    void loadSkinLibrary(false).then(({ active }) => applySkinToDocument(active));
    return;
  }
  const [initialPath, initialSkins, folders] = await Promise.all([
    isNativeFsEnabled() ? homeDir().catch(() => "C:\\") : undefined,
    loadSkinLibrary(),
    isNativeFsEnabled() ? takeFolders().catch(() => []) : [],
  ]);
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <App initialPath={initialPath} initialSkins={initialSkins} initialFolders={folders} />
    </StrictMode>,
  );
}

void start();
