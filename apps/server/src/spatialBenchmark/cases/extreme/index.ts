import { actionPaths } from './actionPaths.js';
import { demolitions } from './bridge.js';
import { deployments } from './deployment.js';
import { pursuitCases } from './pursuit.js';

export const extremeCases = [...actionPaths, ...pursuitCases, ...demolitions, ...deployments];
