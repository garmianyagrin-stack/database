import { createRoot } from 'react-dom/client';
import { initFastAppUpdater } from './lib/appUpdater';
import App from './App.tsx';
import './index.css';

initFastAppUpdater();

createRoot(document.getElementById('root')!).render(<App />);
