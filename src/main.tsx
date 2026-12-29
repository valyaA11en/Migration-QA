import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { App } from './App';
import './style.css';

const root = document.getElementById('root');
if (!root) throw new Error('Missing root element');

createRoot(root).render(
  <QueryClientProvider client={new QueryClient()}>
    <BrowserRouter><App /></BrowserRouter>
  </QueryClientProvider>,
);
