import { fileURLToPath, URL } from 'node:url'

import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import commonjs from 'vite-plugin-commonjs'
import { execSync } from 'child_process';
import fs from 'fs';
import path from 'node:path';
import { createRequire } from 'node:module';

/**
 * https://v2.vitejs.dev/config/#define
 * Starting from 2.0.0-beta.70, string values will be used as raw expressions, so if defining a string constant, it needs to be explicitly quoted (e.g. with JSON.stringify).
 */
var commitHash = "no git";
try {
  commitHash = execSync('git rev-parse HEAD').toString().trim();
} catch (error) {
  console.warn( error )
}
const packageVersion = JSON.parse( fs.readFileSync('./package.json', 'utf8') ).version;

/** Version of a package of this monorepo, as the webapp is built with it. */
const monorepoVersion = ( /** @type {string} */ dir ) => {
  try {
    return JSON.parse( fs.readFileSync(`../packages/@unitn-asa/${dir}/package.json`, 'utf8') ).version;
  } catch ( error ) {
    console.warn( `Cannot read the version of ${dir}`, error.message );
    return 'unavailable';
  }
};
const packageVersions = {
  '@unitn-asa/deliveroo-js-webapp': packageVersion,
  '@unitn-asa/deliveroo-js-sdk': monorepoVersion('deliveroo-js-sdk'),
  '@unitn-asa/deliveroo-js-assets': monorepoVersion('deliveroo-js-assets'),
};

/** Folder of the games shipped in @unitn-asa/deliveroo-js-assets, imported by the levels list (alias @games). */
const gamesDir = path.join( path.dirname( createRequire(import.meta.url).resolve('@unitn-asa/deliveroo-js-assets') ), 'assets', 'games' );

// https://vitejs.dev/config/
// https://vite.dev/guide/dep-pre-bundling#monorepos-and-linked-dependencies
export default defineConfig( () => {
  return {
    optimizeDeps: {
      include: [
        '@unitn-asa/deliveroo-js-sdk/*',
        'events',
        // '@unitn-asa/deliveroo-js-client/*',
        // '../deliveroo-js-client/*'
      ],
    },
    build: {
      commonjsOptions: {
        include: [
          // 'events' (CommonJS) stands in for the Node.js module in the browser, for @unitn-asa/deliveroo-js-core
          /node_modules\/events\//,
          // '@unitn-asa/deliveroo-js-sdk/*',
          // '../deliveroo-js-client/ioClientSocket.js'
        ],
      },
    },
    plugins: [
      vue(),
    ],
    resolve: {
      alias: {
        '@': fileURLToPath(new URL('./src', import.meta.url)),
        '@games': gamesDir
      }
    },
    server: {
      host: '0.0.0.0', // Ascolta su tutte le interfacce di rete
      // port: 3000, // Puoi specificare la porta che preferisci
    },
    define: {
      '__COMMIT_HASH__': JSON.stringify( commitHash ),
      '__PACKAGE_VERSION__': JSON.stringify( packageVersion ),
      '__PACKAGE_VERSIONS__': JSON.stringify( packageVersions ),
      'process.env.NODE_ENV': JSON.stringify( process.env.NODE_ENV || 'production' )
    }
  };
})
