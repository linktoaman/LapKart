import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import '@fontsource-variable/cormorant-garamond/wght.css';
import '@fontsource-variable/lora/wght.css';
import App from './App.jsx';
import './styles/tokens.css';
import './styles/app.css';
import './pages/admin/admin.css';

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </StrictMode>,
);
