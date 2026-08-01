
  import { createRoot } from "react-dom/client";
  import { BrowserRouter } from "react-router";
  import App from "./app/App.tsx";
  import { initializeSupabaseAuth } from "./app/services/supabase";
  import "./styles/index.css";
  import { initializeClientTelemetry } from "./app/services/telemetry";

  initializeSupabaseAuth();
  initializeClientTelemetry();
  createRoot(document.getElementById("root")!).render(
    <BrowserRouter>
      <App />
    </BrowserRouter>,
  );
  
