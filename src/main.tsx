
  import { createRoot } from "react-dom/client";
  import { BrowserRouter } from "react-router";
  import App from "./app/App.tsx";
  import { ManagementEntry } from "./app/features/management/ManagementEntry";
  import { presentationDemoEnabled } from "./app/runtime/runtimeMode";
  import { initializeIdentityAuth } from "./app/services/identity";
  import "./styles/index.css";
  import { initializeClientTelemetry } from "./app/services/telemetry";

  if (!presentationDemoEnabled) void initializeIdentityAuth();
  initializeClientTelemetry();
  createRoot(document.getElementById("root")!).render(
    <BrowserRouter>
      {window.location.pathname === "/manage" || window.location.pathname.startsWith("/manage/") ? <ManagementEntry /> : <App />}
    </BrowserRouter>,
  );
  
