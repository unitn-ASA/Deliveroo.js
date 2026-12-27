import { execSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const backendPath = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

// Installed as a dependency (e.g. `npx @unitn-asa/deliveroo-js-backend`): keep the .git-revision packed at publish
// time, while `git rev-parse` would describe the host project, if any
const installed = backendPath.split(path.sep).includes('node_modules');

// Never fails: without git or a repository it only warns, keeping any .git-revision written at build time
if (!installed) try {

    // Obtain the git revision hash
    const gitRevision = execSync('git rev-parse HEAD', { cwd: backendPath }).toString().trim();

    // Write the git revision hash to a file, read by src/routes/api.js
    fs.writeFileSync(path.join(backendPath, '.git-revision'), gitRevision, 'utf8');

    // Log the git revision hash
    console.log('generateGitRevision.js Git revision hash', gitRevision.slice(0, 7), 'has been written to .git-revision file!');

} catch (error) {

    console.warn('generateGitRevision.js Failed to generate .git-revision file:', error.message);
    // process.exit(1);

}
