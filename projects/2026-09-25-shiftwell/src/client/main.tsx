import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import App from "./App";
import "./styles.css";

const container = document.getElementById("root");

if (!container) {
  throw new Error("Shiftwell could not find a #root element to mount the dashboard into.");
}

createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
