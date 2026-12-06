import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { installLanFetchInterceptor } from '@/lib/lan-client';

installLanFetchInterceptor();

createRoot(document.getElementById('root')!).render(<App />);
