import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { listenToSessions } from './features/terminals/sessions-store';
import { TerminalWindow } from './features/terminals/TerminalWindow';
import './index.css';

const root = document.getElementById('root');
if (!root) throw new Error('missing #root');

// Main loads the terminal window with ?view=terminal. It starts a session only once this page has loaded, so the page
// listens before its first render: a session's first output must not arrive before anything listens for it.
const terminalWindow = new URLSearchParams(window.location.search).get('view') === 'terminal';
if (terminalWindow) listenToSessions();

createRoot(root).render(<StrictMode>{terminalWindow ? <TerminalWindow /> : <App />}</StrictMode>);
