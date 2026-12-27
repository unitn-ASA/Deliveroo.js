import path from 'path';
import { fileURLToPath } from 'url';

/** Root folder of the backend package, wherever the server is started from. */
export const BACKEND_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

/** Folder scanned for plugins: one subfolder per plugin, each with a `*.manifest.json`. */
export const PLUGINS_DIR = path.join(BACKEND_ROOT, 'src', 'plugins');
