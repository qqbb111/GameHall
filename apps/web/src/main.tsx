import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import './font-faces.css';
import './styles.css';
import './room.css';
import './table-games.css';
import './practice.css';
import './motion.css';

const root = document.getElementById('root');

if (!root) {
  throw new Error('Root element was not found');
}

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
