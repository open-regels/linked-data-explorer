import './index.css';

import { startApp } from './startApp';

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error('Could not find root element to mount to');
}

void startApp(rootElement);
