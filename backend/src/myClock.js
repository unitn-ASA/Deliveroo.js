import Clock from '@unitn-asa/deliveroo-js-core/core/Clock.js';
import { config, configEmitter } from './config/config.js';

/** The server clock: its period follows the CLOCK configuration. */
const myClock = new Clock({ base: Number( config.CLOCK ) });

configEmitter.on( 'CLOCK', value => myClock.setBase( value ) );

export default myClock;
