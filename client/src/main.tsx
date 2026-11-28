import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './theme/global.css';
import './i18n';

// Remove connection credentials saved by older versions.
try {
  localStorage.removeItem('connection');
} catch {
  // Storage may be unavailable in restricted browser contexts.
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
