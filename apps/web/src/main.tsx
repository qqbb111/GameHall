import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { ThemeProvider } from './Theme';
import './font-faces.css';
import './styles.css';
import './room.css';
import './table-games.css';
import './gomoku-room.css';
import './texas-holdem.css';
import './waiting-room.css';
import './room-voice.css';
import './friend-room.css';
import './room-message-preview.css';
import './practice.css';
import './solo-gomoku.css';
import './motion.css';
import './poker-desktop.css';
import './poker-mobile.css';
import './poker-mobile-seats.css';
import './poker-showdown.css';

const root = document.getElementById('root');

if (!root) {
  throw new Error('Root element was not found');
}

createRoot(root).render(
  <StrictMode>
    <ThemeProvider><App /></ThemeProvider>
  </StrictMode>,
);
