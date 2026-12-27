import express from 'express';
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import { BACKEND_ROOT as backendPath } from '../config/paths.js';
const router = express.Router();

const require = createRequire( import.meta.url );

/**
 * Version of a package this server runs with, or 'unavailable'. Looks for the package.json
 * next to the entry point of the package, because the "exports" of the sdk and assets packages
 * do not expose it.
 * @param {string} name
 * @returns {string}
 */
function installedVersion ( name ) {
    try {
        return require( `${name}/package.json` ).version;
    } catch { /* package.json not exported, look for it from the entry point */ }
    try {
        let dir = path.dirname( require.resolve( name ) );
        for ( let parent = path.dirname( dir ); ; dir = parent, parent = path.dirname( dir ) ) {
            const file = path.join( dir, 'package.json' );
            if ( fs.existsSync( file ) ) {
                const data = JSON.parse( fs.readFileSync( file, 'utf8' ) );
                if ( data.name === name ) return data.version;
            }
            if ( parent === dir ) break;
        }
    } catch ( error ) {
        console.warn( 'api.js Cannot read the version of', name, error.message );
    }
    return 'unavailable';
}

const dependencyVersions = Object.fromEntries( [
    '@unitn-asa/deliveroo-js-sdk',
    '@unitn-asa/deliveroo-js-assets',
    '@unitn-asa/deliveroo-js-webapp-dist'
].map( name => [ name, installedVersion( name ) ] ) );

const backendPackage = new Promise( res =>
    fs.readFile(path.join(backendPath, 'package.json'), { encoding: 'utf8'}, (err, data) => {
        
        let packageData = {};
        let packageName = 'no package.json';
        let packageVersion = 'no package.json';
        
        try {
            if ( err )
                throw err;
            else if ( data ) {
                packageData = JSON.parse(data);
                packageName = packageData.name;
                packageVersion = packageData.version;
            }
        } catch (error) {
            console.error('Error while reading package.json', error);
        }
        
        console.log( 'api.js Version', packageVersion, 'has been read from', packageName, 'package.json file' );
        res( { name: packageName, version: packageVersion } )
    } )
);

const commitHash = new Promise( res =>
    fs.readFile(path.join(backendPath, '.git-revision'), { encoding: 'utf8'}, (err, data) => {

        let commitHash = 'no git';

        try {
            if ( err )
                throw err;
            else if ( data )
                commitHash = data.toString().trim();
                console.log( 'api.js Git commit hash', commitHash, 'has been read from .git-revision file' );
        } catch (error) {
            console.warn('api.js No .git-revision file to read git commit hash');
        }
        
        res( commitHash );

    } )
);

/**
 * @swagger
 * /api/:
 *   get:
 *     summary: Get the status of the game
 *     description: Returns the current status of the game including version and git commit.
 *     tags: [General]
 *     responses:
 *       200:
 *         description: Game status retrieved successfully
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 message:
 *                   type: string
 *                 commitHash:
 *                   type: string
 *                   description: Git commit hash
 *                 packageVersion:
 *                   type: string
 *                   description: Version of the backend package
 *                 packages:
 *                   type: object
 *                   description: Versions of the packages this server runs with, by full package name
 *                   additionalProperties:
 *                     type: string
 */
// GET /api
router.get('/', async (req, res) => {

    console.log(`GET /api`);

    const backend = await backendPackage;

    res.status(200).json( {
        message: 'Welcome to the API',
        commitHash: await commitHash,
        packageVersion: backend.version,
        packages: { [backend.name]: backend.version, ...dependencyVersions }
    } );

})

export default router;
