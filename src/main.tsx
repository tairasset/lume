import '@fontsource-variable/literata/wght.css';
import '@fontsource-variable/literata/wght-italic.css';
import '@fontsource-variable/golos-text';
import '@fontsource/atkinson-hyperlegible/400.css';
import '@fontsource/atkinson-hyperlegible/400-italic.css';
import '@fontsource/atkinson-hyperlegible/700.css';
import '@fontsource/cormorant/600.css';
import '@fontsource/cormorant/600-italic.css';
import '@fontsource/cormorant/700.css';
import '@fontsource-variable/onest';
import '@fontsource-variable/source-serif-4/wght.css';
import '@fontsource-variable/source-serif-4/wght-italic.css';
import '@fontsource/alegreya-sans/400.css';
import '@fontsource/alegreya-sans/500.css';
import '@fontsource/alegreya-sans/700.css';
import '@fontsource/alegreya-sans/800.css';
import '@fontsource-variable/nunito';
import '@fontsource-variable/caveat';
import '@fontsource-variable/geologica';
import './ui/styles.css';
import './ui/reader.css';
import './ui/player.css';
import './ui/looks/shared.css';
import './ui/looks/cover.css';
import './ui/looks/room.css';
import './ui/looks/diary.css';
import './ui/looks/peak.css';
import { createRoot } from 'react-dom/client';
import { App } from './ui/App';

createRoot(document.getElementById('root')!).render(<App />);

if (import.meta.env.PROD && !__SINGLE__ && 'serviceWorker' in navigator) {
  void navigator.serviceWorker.register('./sw.js');
}
