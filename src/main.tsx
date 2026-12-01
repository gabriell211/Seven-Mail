import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import "./styles.css";
import { applyTheme, savedTheme } from "./lib/theme";
import { startDesktopLayout } from "./lib/desktop-layout-native";
import { applyAccent, savedAccent } from "./lib/accent-theme";

// Set before React mounts to avoid a light flash during launch or unlock.
applyTheme(savedTheme(),window.matchMedia("(prefers-color-scheme: dark)").matches);

applyAccent(savedAccent());
const stopDesktopLayout=startDesktopLayout();
if(import.meta.hot)import.meta.hot.dispose(stopDesktopLayout);

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
