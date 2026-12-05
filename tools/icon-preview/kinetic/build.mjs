// 生成 kinetic-icons.js：node tools/icon-preview/kinetic/build.mjs
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { finalize } from './geometry.mjs';
import { KINETIC_ICONS } from './icons.mjs';
import { KINETIC_V2 } from './icons-v2.mjs';

const icons = KINETIC_ICONS.map(make => finalize(make()));
const v2 = KINETIC_V2.map(make => finalize(make()));
const out = fileURLToPath(new URL('../kinetic-icons.js', import.meta.url));
writeFileSync(out, `// 由 kinetic/build.mjs 生成，请勿手改。\nglobalThis.AIRPKineticIcons = ${JSON.stringify(icons, null, 1)};\nglobalThis.AIRPKineticV2 = ${JSON.stringify(v2, null, 1)};\n`);
console.log(`wrote ${icons.length} + ${v2.length} icons -> ${out}`);
