import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router';
import { ManagementEntry } from './app/features/management/ManagementEntry';
import { initializeIdentityAuth } from './app/services/identity';
import { initializeClientTelemetry } from './app/services/telemetry';
import './styles/management.css';
import './app/features/management/management-document.css';

void initializeIdentityAuth();
initializeClientTelemetry();
createRoot(document.getElementById('root')!).render(
  <BrowserRouter><ManagementEntry /></BrowserRouter>,
);
