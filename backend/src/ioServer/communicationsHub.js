import { CommunicationsHub } from '@unitn-asa/deliveroo-js-core/connection/CommunicationsHub.js';

/**
 * Shared singleton so communication handlers and plugins resolve the same
 * hub without import cycles.
 * @type {CommunicationsHub}
 */
const communicationsHub = new CommunicationsHub();

export { communicationsHub, CommunicationsHub };
