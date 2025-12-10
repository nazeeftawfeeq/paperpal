import React from 'react';
import { createRoot } from 'react-dom/client';
import SidePanel from './SidePanel';
import '../shared/styles.css';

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
