import fs from 'node:fs';
import path from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

const VIRTUAL_JOURNAL_PAGES_ID = 'virtual:journal-pages';
const RESOLVED_VIRTUAL_JOURNAL_PAGES_ID = `\0${VIRTUAL_JOURNAL_PAGES_ID}`;
const JOURNAL_PAGE_PATTERN = /^page-\d+\.png$/i;

function listAvailableJournalPngs(journalDir: string): string[] {
  if (!fs.existsSync(journalDir)) {
    fs.mkdirSync(journalDir, { recursive: true });
    return [];
  }

  return fs
    .readdirSync(journalDir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && JOURNAL_PAGE_PATTERN.test(entry.name))
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }));
}

function journalPagesManifestPlugin(): Plugin {
  const journalDir = path.resolve(__dirname, 'public/journal');

  return {
    name: 'journal-pages-manifest',
    resolveId(id) {
      if (id === VIRTUAL_JOURNAL_PAGES_ID) {
        return RESOLVED_VIRTUAL_JOURNAL_PAGES_ID;
      }
      return undefined;
    },
    load(id) {
      if (id === RESOLVED_VIRTUAL_JOURNAL_PAGES_ID) {
        const files = listAvailableJournalPngs(journalDir);
        return `export const AVAILABLE_JOURNAL_PNGS = ${JSON.stringify(files)};\n`;
      }
      return undefined;
    },
    configureServer(server) {
      if (!fs.existsSync(journalDir)) {
        fs.mkdirSync(journalDir, { recursive: true });
      }
      server.watcher.add(journalDir);

      const handleJournalDirChange = (changedPath: string) => {
        const resolved = path.resolve(changedPath);
        if (
          path.dirname(resolved) !== journalDir ||
          !JOURNAL_PAGE_PATTERN.test(path.basename(resolved))
        ) {
          return;
        }
        const mod = server.moduleGraph.getModuleById(RESOLVED_VIRTUAL_JOURNAL_PAGES_ID);
        if (mod) {
          server.moduleGraph.invalidateModule(mod);
        }
        server.ws.send({ type: 'full-reload' });
      };

      server.watcher.on('add', handleJournalDirChange);
      server.watcher.on('unlink', handleJournalDirChange);
    },
  };
}

export default defineConfig({
  plugins: [react(), journalPagesManifestPlugin()],
  build: {
    target: 'es2020',
    sourcemap: false,
    chunkSizeWarningLimit: 700,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (/[\\/]node_modules[\\/](react|react-dom|scheduler)[\\/]/.test(id)) {
            return 'react';
          }
          if (/[\\/]node_modules[\\/]three[\\/]/.test(id)) {
            return 'three';
          }
          return undefined;
        },
      },
    },
  },
});
