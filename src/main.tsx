import '@fontsource-variable/literata/wght.css';
import '@fontsource-variable/literata/wght-italic.css';
import '@fontsource-variable/golos-text';
import '@fontsource/atkinson-hyperlegible/400.css';
import '@fontsource/atkinson-hyperlegible/400-italic.css';
import '@fontsource/atkinson-hyperlegible/700.css';
import '@fontsource/cormorant/600.css';
import '@fontsource/cormorant/600-italic.css';
import '@fontsource/cormorant/700.css';
import '@fontsource-variable/sofia-sans-extra-condensed';
import './ui/styles.css';
import './ui/reader.css';
import './ui/work.css';
import { createRoot } from 'react-dom/client';
import { App } from './ui/App';

createRoot(document.getElementById('root')!).render(<App />);

if (import.meta.env.PROD && !__SINGLE__ && 'serviceWorker' in navigator) {
  void navigator.serviceWorker.register('./sw.js');
}
