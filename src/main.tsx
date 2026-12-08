import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { ToastProvider } from './components/ToastProvider.tsx';
import { ThemeProvider } from './lib/theme.tsx';
import './index.css';

createRoot(document.getElementById('root')!).render(
  <ThemeProvider>
    <ToastProvider>
      <ErrorBoundary fallbackTitle="CampusPulse encountered an unexpected error">
        <App />
      </ErrorBoundary>
    </ToastProvider>
  </ThemeProvider>
);
