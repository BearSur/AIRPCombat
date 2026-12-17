import type { SpatialCase } from '../../types.js';
import { diagnostics, scaleControls } from './controls.js';
import { footprints } from './footprints.js';
import { distribution, mobility, reading } from './reading.js';
import { regions } from './regions.js';
import { coordination } from './team.js';

export const spatialCases: readonly SpatialCase[] = [
    ...reading, ...distribution, ...regions, ...coordination, ...mobility, ...footprints,
    ...diagnostics, ...scaleControls,
];
