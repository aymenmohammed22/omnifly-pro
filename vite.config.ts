import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import {defineConfig} from 'vite';

const rootDir = import.meta.dirname ?? path.dirname(fileURLToPath(import.meta.url));

export default defineConfig(() => {
  return {
    plugins: [
      react(),
      tailwindcss(),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(rootDir, 'dist');
          const srcAssets = path.resolve(rootDir, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
    ],
    resolve: {
      dedupe: [
        'react',
        'react-dom',
        'react/jsx-runtime',
        'react/jsx-dev-runtime',
        '@tanstack/react-query',
        'wouter',
      ],
      alias: {
        '@': path.resolve(rootDir, './src'),
        '@workspace/api-client-react': path.resolve(rootDir, './src/api-client-react'),
      },
    },
    optimizeDeps: {
      entries: ['index.html', 'src/main.tsx', 'src/App.tsx', 'src/pages/**/*.tsx'],
      include: [
        'react',
        'react-dom',
        'react-dom/client',
        'react/jsx-runtime',
        'react/jsx-dev-runtime',
        'wouter',
        '@tanstack/react-query',
        'lucide-react',
        'recharts',
        'clsx',
        'tailwind-merge',
        'class-variance-authority',
        'jspdf',
        'html2canvas',
        'pdfjs-dist',
        'qrcode',
        'xlsx',
        '@radix-ui/react-checkbox',
        '@radix-ui/react-dialog',
        '@radix-ui/react-dropdown-menu',
        '@radix-ui/react-label',
        '@radix-ui/react-scroll-area',
        '@radix-ui/react-select',
        '@radix-ui/react-slot',
        '@radix-ui/react-switch',
        '@radix-ui/react-tabs',
        '@radix-ui/react-toast',
        '@radix-ui/react-toggle',
        '@radix-ui/react-tooltip',
      ],
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
      warmup: {
        clientFiles: [
          './src/App.tsx',
          './src/components/admin-layout.tsx',
          './src/pages/login.tsx',
          './src/pages/travel-dashboard.tsx',
          './src/pages/travel-daily-operations.tsx',
          './src/pages/travel-wizard-booking.tsx',
          './src/pages/travel-bookings.tsx',
          './src/pages/travel-visas.tsx',
          './src/pages/travel-hotels.tsx',
          './src/pages/travel-invoices.tsx',
          './src/pages/accounting.tsx',
          './src/pages/hr.tsx',
          './src/pages/customers.tsx',
          './src/pages/passengers.tsx',
          './src/pages/settings.tsx',
        ],
      },
    },
  };
});
