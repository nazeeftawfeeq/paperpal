import React from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/inter';
import '@fontsource-variable/newsreader';
import './../shared/styles.css';
import { initTheme } from '../shared/theme';
import SidePanel from './SidePanel';

initTheme();

const container = document.getElementById('root');
if (!container) {
  throw new Error('Root element not found');
}

const root = createRoot(container);
root.render(
  <React.StrictMode>
    <SidePanel />
  </React.StrictMode>
);
