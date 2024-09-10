import fetch from 'node-fetch' // import fetch from 'node-fetch';

const HOST = process.env.PAAS_HOST || 'https://solver.planning.domains:5001';
const PATH = process.env.PAAS_PATH || '/package/dual-bfws-ffparser/solve';

/**
 * @typedef { {result: {stdout: string, call: string, output: {sas_plan: string, plan: string}}, status: string} } jsonResponse
 */

/**
 * @typedef { { parallel: boolean, action: string, args: string [] } } pddlPlanStep
 */


/**
 * @param {String} pddlDomain 
 * @param {String} pddlProblem 
 * @returns { Promise < pddlPlanStep [] | undefined > }
 */
export default async function onlineSolver (pddlDomain, pddlProblem) {

    var response = await postRequest(pddlDomain, pddlProblem);

    // Synchronous solver: the plan is already in the POST response, no polling.
    var json = response.json || await getResult(response.pollUrl);

    var plan = parsePlan(json);
    
    return plan;
}


/**
 * Posts the planning request. Two kinds of solver are supported:
 * - planning-as-a-service (default): answers `{result: '/check/...'}`, the plan must be polled at that URL;
 * - synchronous solver (e.g. a local one): answers directly `{plan, stdout, ...}`, one request is enough.
 *
 * @param {string} pddlDomain
 * @param {string} pddlProblem
 * @returns { Promise < { json: jsonResponse, pollUrl?: undefined } | { pollUrl: string, json?: undefined } > }
 */
async function postRequest (pddlDomain, pddlProblem) {

    // @ts-ignore
    if ( typeof pddlDomain !== 'string' && ! (pddlDomain instanceof String) )
        throw new Error( 'pddlDomain is not a string' );

    // @ts-ignore
    if ( typeof pddlProblem !== 'string' && ! (pddlProblem instanceof String) )
        throw new Error( 'pddlProblem is not a string' );

    
    console.log( 'POSTING planning request to', HOST + PATH );
    
    var res = await fetch( HOST + PATH, {
        method: "POST",
        headers: {
            'Content-Type': 'application/json'
        },
        body: JSON.stringify( {domain: pddlDomain, problem: pddlProblem, number_of_plans: "1"} )
    })
    
    if ( res.status != 200 ) {
        throw new Error( `Error at ${ HOST + PATH } ${ await res.text() }` );
    }

    var body = /** @type {any} */ (await res.json());

    // Synchronous solver: plan already in the response, normalize it to the polled format.
    if ( typeof body.plan === 'string' && typeof body.stdout === 'string' ) {
        return {
            json: {
                status: 'ok',
                result: {
                    stdout: body.stdout,
                    call: body.call || '',
                    output: { plan: body.plan, sas_plan: body.sas_plan || '' }
                }
            }
        };
    }

    // Asynchronous solver: poll the URL it points to.
    if ( typeof body.result !== 'string' ) {
        console.log(body);
        throw new Error( `No value "result" from ${ HOST + PATH } ` + JSON.stringify(body) );
    }

    return { pollUrl: HOST + body.result };
}


/**
 * 
 * @param {String} responseCheckUrl 
 * @returns {Promise<jsonResponse>}
 */
async function getResult (responseCheckUrl) {

    while (true) {

        console.log('PENDING planning result from', responseCheckUrl);

        let res = await fetch(responseCheckUrl, {
            method: "GET",
            headers: {
                'Content-Type': 'application/json'
            },
            // body: JSON.stringify( {adaptor: "planning_editor_adaptor"} )
        });

        if ( res.status != 200 ) {
            throw new Error( `Received HTTP error from ${ responseCheckUrl } ` + await res.text() );
        }
    
        var json = /** @type {jsonResponse} */ (await res.json());

        if ( json.status == 'PENDING') {
            await new Promise( (res, rej) => setTimeout(res, 100) );
        }
        else
            break;

    }

    // console.log(json);
    // console.log(json.plans[0].result);
    // console.log(json.plans[0].result.plan);

    if ( json.status != 'ok' ) {
        console.log(json);
        throw new Error( `Invalid 'status' in response body from ${responseCheckUrl}` );
    }
    
    if ( ! json.result ) {
        console.log(json);
        throw new Error( `No 'result' in response body from ${responseCheckUrl}` );
    }
    
    if ( ! ('stdout' in json.result) ) {
        console.log(json);
        throw new Error( `No 'result.stdout' in response from ${responseCheckUrl}` );
    }

    return json;

}

/**
 * @param {jsonResponse} json
 * @returns {Promise<pddlPlanStep[] | undefined>}
 */
async function parsePlan (json) {

    /**@type {Array<String|String[]>}*/
    var lines = [];
    if ( json.result.output.plan )
        lines = json.result.output.plan.split('\n');

    // PARSING plan from /package/dual-bfws-ffparser/solve
    if ( json.result.stdout.split('\n').includes(' --- OK.') ) {

        console.log( 'Using parser for /package/dual-bfws-ffparser/solve');

        lines = (/** @type {string[]} */ (lines)).map( line => line.replace('(','').replace(')','').split(' ') );
        lines = lines.slice(0,-1);
    }

    // PARSING plan from /package/delfi/solve
    else if ( json.result.call.split(' ').includes('delfi') && json.result.stdout.split('\n').includes('Solution found.') ) {
        
        console.log( 'Using parser for /package/delfi/solve');

        lines = (/** @type {string[]} */ (lines)).map( line => line.replace('(','').replace(')','').split(' ') );
        lines = lines.slice(0,-1);
    }

    // PARSING plan from /package/enhsp-2020/solve
    else if ( lines.includes('Problem Solved') ) {

        console.log( 'Using parser for /package/enhsp-2020/solve');

        let startIndex = lines.indexOf('Problem Solved') + 1;
        let endIndex = lines.findIndex( (line) => line.includes('Plan-Length') );
        lines = lines.slice( startIndex, endIndex );

        lines = (/** @type {string[]} */ (lines)).map( line => line.replace('(','').replace(')','').split(' ').slice(1) );
    }

    // PARSING plan from /package/optic/solve
    else if ( json.result.call.split(' ').includes('optic') && lines.includes(';;;; Solution Found') ) {
        
        console.log( 'Using parser for /package/optic/solve');
        
        let startIndex = lines.indexOf(';;;; Solution Found') + 1;
        lines = lines.slice( startIndex + 3 );

        lines = (/** @type {string[]} */ (lines)).map( line => line.replace('(','').replace(')','').split(' ').slice(1, -1) );
        lines = lines.slice(0,-1);
    }

    // PARSING plan from /package/lama-first/solve
    else if ( json.result.call.split(' ').includes('lama-first') && json.result.stdout.split('\n').includes('Solution found.') ) {
        
        console.log( 'Using parser for /package/lama-first/solve');

        lines = json.result.output.sas_plan.split(';')[0].split('\n');
        lines = (/** @type {string[]} */ (lines)).map( line => line.replace('(','').replace(')','').split(' ') );
        lines = lines.slice(0,-1);
    }

    // ERROR
    else {
        console.log(json);
        console.error( 'Plan not found!' )
        return;
    }

    var plan = []

    console.log( 'Plan found:' )

    for ( let line of (/**@type {string[][]}*/ (lines)) ) {

        console.log('- ' + line);

        // var number = line.shift()
        var action = line.shift() || '';
        var args = line
        
        plan.push( { parallel: false/*number==previousNumber*/, action: action, args: args } );
    }
    
    return plan;

}
