
  import { createRoot } from "react-dom/client";
  import App from "./app/App";
  import { AppErrorBoundary } from "./app/components/AppErrorBoundary";
  import { apiBaseUrl, presentationDemoRequest } from "./app/services/api/client";
  import { initializeSupabaseAuth } from "./app/services/supabase";
  import {
    configureClientTelemetry,
    initializeClientTelemetry,
  } from "./app/services/telemetry";
  import "./styles/index.css";

  configureClientTelemetry({
    enabled:import.meta.env.PROD && !presentationDemoRequest,
    endpoint:`${apiBaseUrl}/api/telemetry/client`,
  });
  initializeClientTelemetry();
  initializeSupabaseAuth();
  createRoot(document.getElementById("root")!).render(
    <AppErrorBoundary>
      <App />
    </AppErrorBoundary>,
  );
  
