'use strict';
const $ = id => document.getElementById(id);
const canvas = document.querySelector('canvas');
const [width, height, depth] = scene.size;
const states = scene.palette.map(({Name, Properties = {}}) => ({
  name: Name.replace(/^minecraft:/, ''), level: Number(Properties.level || 0),
}));
const light = Uint8Array.from(atob(scene.light), c => c.charCodeAt(0));
const air = {name: 'air', level: 0};
const empty = name => ['air', 'void_air', 'cave_air'].includes(name);
const plant = name => ['short_grass', 'poppy'].includes(name);
const leaves = name => name.endsWith('_leaves');
const decoration = name => plant(name) || leaves(name) ||
  ['nether_portal', 'end_portal', 'end_gateway', 'glow_lichen'].includes(name);
const trunk = name => name.endsWith('_log') || name.endsWith('_wood');
const fluid = name => name === 'water' || name === 'lava';
function index(x, y, z) {
  if (x < 0 || y < 0 || z < 0 || x >= width || y >= height || z >= depth) return -1;
  return x + width * (z + depth * y);
}
function at(x, y, z) {
  return states[scene.cells[index(x, y, z)]] || air;
}
function depthOf(state) {
  return state.level >= 8 ? 8 / 9 : (8 - state.level) / 9;
}
// Each pair of adjacent fluid cells shares the same two edge heights.
function corner(x, y, z, name) {
  let sum = 0, weight = 0;
  for (const dx of [-1, 0]) for (const dz of [-1, 0]) {
    const block = at(x + dx, y, z + dz);
    if (block.name === name) {
      if (at(x + dx, y + 1, z + dz).name === name) return 1;
      const h = depthOf(block), w = h >= 0.8 ? 10 : 1;
      sum += h * w;
      weight += w;
    } else if (empty(block.name)) {
      weight++;
    }
  }
  return sum / Math.max(1, weight);
}
function textureName(name, top) {
  if (name === 'grass_block') return top ? 'grass_block_top' : 'grass_block_side';
  if (name === 'oak_log' && top) return 'oak_log_top';
  return scene.textures[name] ? name : 'stone';
}
function getTint(name) {
  if (name === 'water') return [.27, .52, .95];
  if (['grass_block_top', 'short_grass', 'oak_leaves'].includes(name)) return [.49, .74, .32];
  return [1, 1, 1];
}

const directions = [[0,1,0], [0,0,-1], [1,0,0], [0,0,1], [-1,0,0], [0,-1,0]];
// Sample the three voxels just outside each face corner. Flat, open faces stay bright.
function cornerOcclusion(x, y, z, normal, points) {
  const origin = [x,y,z];
  const outside = origin.map((n,i) => n + normal[i]);
  const axes = [0,1,2].filter(i => normal[i] === 0);
  function solid(offset) {
    const name = at(...offset).name;
    return !empty(name) && !plant(name) && !fluid(name) && name !== 'nether_portal';
  }
  return points.map(point => {
    const edges = axes.map(axis => {
      const cell = [...outside];
      cell[axis] += point[axis] > origin[axis] + .5 ? 1 : -1;
      return cell;
    });
    const diagonal = [...edges[0]];
    diagonal[axes[1]] = edges[1][axes[1]];
    const a = solid(edges[0]), b = solid(edges[1]);
    const count = a && b ? 3 : Number(a) + Number(b) + Number(solid(diagonal));
    return 1 - count * .12;
  });
}

// Humanoid parts use the zombie skin's 64×64 atlas; model units are sixteenths of a block.
function appendZombie(zombie, quad, miniature = false) {
  const [x,y,z] = zombie.position;
  const [yaw,pitch] = zombie.rotation.map(degrees => degrees * Math.PI / 180);
  const scale = (miniature ? .31 : (zombie.baby ? .5 : 1)) / 16;
  const phase = x * 2.31 + z * 1.73;
  const spin = {kind:'spin', pivot:zombie.position, axis:[0,1,0], phase};
  const layer = Math.max(0, Math.min(height-1, Math.floor(y)));
  const clampCell = (n, limit) => Math.max(0, Math.min(limit-1, Math.floor(n)));
  const illumination = light[index(clampCell(x,width),clampCell(y+1,height),clampCell(z,depth))];
  function box(pivot, bounds, dimensions, atlas, tilt = 0, mirrored = false, joint = null) {
    const [w,h,d] = dimensions;
    const [u,v] = atlas;
    const [left,low,back] = bounds;
    const right = left+w, high = low+h, front = back+d;
    function rotate([a,b,c]) {
      if (mirrored) a = -a;
      const up = b*Math.cos(tilt)-c*Math.sin(tilt);
      const forward = b*Math.sin(tilt)+c*Math.cos(tilt);
      return [a*Math.cos(yaw)-forward*Math.sin(yaw),up,a*Math.sin(yaw)+forward*Math.cos(yaw)];
    }
    const origin = [pivot[0]*Math.cos(yaw)-pivot[2]*Math.sin(yaw),pivot[1],
                    pivot[0]*Math.sin(yaw)+pivot[2]*Math.cos(yaw)];
    const corners = [[left,low,back],[right,low,back],[right,low,front],[left,low,front],
                     [left,high,back],[right,high,back],[right,high,front],[left,high,front]]
      .map(point => rotate(point).map((n,i) => zombie.position[i] + (n+origin[i])*scale));
    let motion = miniature ? spin : null;
    if (!miniature && joint) {
      const axis = joint === 'head' ? [0,1,0] : [Math.cos(yaw),0,Math.sin(yaw)];
      const center = origin.map((n,i) => zombie.position[i] + n*scale);
      motion = {kind:joint, pivot:center, axis, phase:phase+(mirrored ? 2.2 : 0)};
    }
    function face(indices,normal,tx,ty,tw,th) {
      const uv = [[tx,ty+th],[tx+tw,ty+th],[tx+tw,ty],[tx,ty]].map(([a,b])=>[a/64,b/64]);
      quad('entity/zombie',indices.map(i=>corners[i]),uv,[1,1,1],
           (illumination>>4)/15,miniature ? 1 : (illumination&15)/15,1,1,layer,'',rotate(normal),undefined,motion);
    }
    face([3,2,6,7],[0,0,1],u+d,v+d,w,h);
    face([1,0,4,5],[0,0,-1],u+2*d+w,v+d,w,h);
    face([0,3,7,4],[-1,0,0],u,v+d,d,h);
    face([2,1,5,6],[1,0,0],u+d+w,v+d,d,h);
    face([7,6,5,4],[0,1,0],u+d,v,w,d);
    face([0,1,2,3],[0,-1,0],u+d+w,v,w,d);
  }
  box([0,24,0],[-4,0,-4],[8,8,8],[0,0],pitch,false,'head');
  box([0,12,0],[-4,0,-2],[8,12,4],[16,16]);
  box([-6,23,0],[-2,-10,-2],[4,12,4],[40,16],-1.45,false,'arm');
  box([6,23,0],[-2,-10,-2],[4,12,4],[40,16],-1.45,true,'arm');
  box([-2,0,0],[-2,0,-2],[4,12,4],[0,16]);
  box([2,0,0],[-2,0,-2],[4,12,4],[0,16],0,true);
}

function appendSpawner(spawner, quad) {
  const [x,y,z] = spawner.position;
  if (spawner.mob === 'minecraft:zombie') {
    appendZombie({position:[x+.5,y+.17,z+.5], rotation:[0,0]}, quad, true);
  }
  for (let i=0; i<7; i++) {
    const smoke = i >= 4;
    const phase = i*.618 + x*.13 + z*.29;
    const pivot = [x+.5+.32*Math.cos(phase*11), y+.18, z+.5+.32*Math.sin(phase*11)];
    const size = smoke ? .095 : .075;
    const points = [[-1,-1],[1,-1],[1,1],[-1,1]].map(([a,b])=>[pivot[0]+a*size,pivot[1]+b*size,pivot[2]]);
    const motion = {kind:smoke ? 'smoke':'flame', pivot, phase};
    quad(smoke ? 'particle/generic_4':'particle/flame', points, [[0,1],[1,1],[1,0],[0,0]],
         smoke ? [.51,.51,.52]:[1,1,1], 0,1,1, smoke ? .72:1,y,'',[0,1,0],undefined,motion);
  }
}

function makeMesh() {
  const tops = [];
  const selectable = new Int32Array(width*depth).fill(-1);
  let lowestGround = height;
  for (let z = 0; z < depth; z++) for (let x = 0; x < width; x++) {
    let y = height - 1;
    while (y >= 0 && empty(at(x,y,z).name)) y--;
    if (y >= 0) tops.push(y);
    const column = x+z*width;
    let hasLeaves = false;
    while (y >= 0) {
      const name = at(x,y,z).name;
      if (leaves(name)) hasLeaves = true;
      if (!empty(name) && !decoration(name)) break;
      y--;
    }
    if (y >= 0 && !(hasLeaves && trunk(at(x,y,z).name))) {
      selectable[column] = y;
      lowestGround = Math.min(lowestGround,y);
    }
  }
  tops.sort((a,b) => a-b);
  const surface = tops[Math.floor(tops.length / 2)] ?? 0;
  const floor = Math.max(0, Math.min(tops[0] ?? 0, surface - 4, lowestGround));
  const groups = new Map();
  const caveCounts = new Uint32Array(height);
  // Vertices are appended bottom-up. Prefix counts let the slider change only draw ranges.
  function quad(key, points, uv, tint, sky, emit, shade, alpha, layer, cap = '', normal = [0,1,0], ao = [1,1,1,1], motion = null, tile = 0) {
    const id = motion || key + ':' + cap;
    if (!groups.has(id)) groups.set(id, {key, cap, motion, vertices: [], ends: new Uint32Array(height + 1)});
    const {vertices, ends} = groups.get(id);
    ends[layer + 1] += 6;
    for (const j of [0,1,2,0,2,3]) {
      vertices.push(...points[j], ...uv[j], ...tint, sky, emit, shade, alpha, ...normal, ao[j], tile);
    }
  }
  const sideUV = [[0,1],[1,1],[1,0],[0,0]];
  for (let y = 0; y < height; y++) for (let z = 0; z < depth; z++) for (let x = 0; x < width; x++) {
    const state = at(x,y,z), name = state.name;
    if (name === 'cave_air') caveCounts[y]++;
    if (empty(name)) continue;
    const column = x + z*width;
    const selectableBlock = selectable[column] === y;
    const selfLight = light[index(x,y,z)];
    // All faces of a selectable block occlude; only its top can produce a pick ID.
    const blockTile = selectableBlock ? 0 : -1;
    if (plant(name)) {
      for (const [a,b] of [[[x,z],[x+1,z+1]], [[x+1,z],[x,z+1]]]) {
        quad(name, [[a[0],y,a[1]],[b[0],y,b[1]],[b[0],y+1,b[1]],[a[0],y+1,a[1]]],
          sideUV, getTint(name), (selfLight >> 4)/15, (selfLight & 15)/15, .93, 1, y,
          '', undefined, undefined, null, blockTile);
      }
      continue;
    }
    const wet = fluid(name);
    const horizontal = [[x,z],[x+1,z],[x+1,z+1],[x,z+1]];
    const top = horizontal.map(([a,b]) => [a, y + (wet ? corner(a,y,b,name) : 1), b]);
    const base = horizontal.map(([a,b]) => [a,y,b]);
    for (let face = 0; face < directions.length; face++) {
      const [dx,dy,dz] = directions[face];
      const next = at(x+dx,y+dy,z+dz).name;
      const pos = index(x+dx,y+dy,z+dz);
      // Keep the boundary of a selectable block when its neighbor can disappear.
      const exposedByReveal = selectableBlock && pos >= 0 && selectable[pos % selectable.length] !== y+dy;
      const covered = !exposedByReveal && (next === name || !(empty(next) || decoration(next) || next === 'water'));
      const bottom = dy === -1;
      const surfaceBase = bottom && y === floor && covered;
      if (covered && face !== 0 && !surfaceBase) continue;
      const faceLight = pos < 0 ? 0xf0 : light[pos];
      const sky = (faceLight >> 4)/15;
      const emit = Math.max(selfLight & 15, faceLight & 15)/15;
      const edge = face-1, end = (edge+1)%4;
      const points = bottom ? base : (face === 0 ? top : [base[edge],base[end],top[end],top[edge]]);
      let key = textureName(name,dy !== 0);
      if (bottom && name === 'grass_block') key = 'dirt';
      let uv = face === 0 ? [[0,0],[1,0],[1,1],[0,1]] : sideUV;
      if (wet) {
        const flowing = !bottom && (face !== 0 || state.level !== 0);
        key = name + (flowing ? '_flow' : '_still');
        if (flowing && face === 0) {
          const downhillX = top[0][1]+top[3][1]-top[1][1]-top[2][1];
          const downhillZ = top[0][1]+top[1][1]-top[3][1]-top[2][1];
          const angle = Math.atan2(downhillX, downhillZ);
          uv = uv.map(([u,v]) => [
            .5 + .5*((u-.5)*Math.cos(angle)-(v-.5)*Math.sin(angle)),
            .5 + .5*((u-.5)*Math.sin(angle)+(v-.5)*Math.cos(angle)),
          ]);
        }
      }
      const cap = surfaceBase ? 'base' : (covered ? 'cut' : '');
      const ao = covered || wet ? undefined : cornerOcclusion(x,y,z,directions[face],points);
      const tile = face === 0 && selectableBlock ? column+1 : blockTile;
      quad(key,points,uv,getTint(wet ? name : key),surfaceBase ? 1 : sky,emit,
        [1,.76,.87,.86,.73,.68][face],name === 'water' ? .78 : 1,y,cap,directions[face],ao,null,tile);
    }
  }
  for (const zombie of [...scene.zombies].sort((a,b)=>a.position[1]-b.position[1])) {
    appendZombie(zombie, quad);
  }
  for (const spawner of scene.spawners) appendSpawner(spawner, quad);
  for (const {ends} of groups.values()) {
    for (let y = 1; y <= height; y++) ends[y] += ends[y-1];
  }
  const caveLayer = caveCounts.indexOf(Math.max(...caveCounts));
  return {surface, floor, groups, selectable, caveLayer: caveCounts[caveLayer] ? caveLayer : null};
}

async function start() {
  const gl = canvas.getContext('webgl2', {alpha:false, antialias:true});
  if (!gl) throw new Error('此预览需要 WebGL 2，请使用开启硬件加速的浏览器。');
  const program = gl.createProgram();
  const shaders = [
    [gl.VERTEX_SHADER, `#version 300 es
      layout(location=4) in vec4 normalAO;
      layout(location=5) in float tile;
      flat out int cellId;
      uniform bool shadowPass;
      uniform vec3 volume;
      out vec3 worldPos, shadowPos;
      out vec4 surfaceInfo;
      layout(location=0) in vec3 p; layout(location=1) in vec2 uv;
      layout(location=2) in vec3 tint; layout(location=3) in vec4 lighting;
      uniform vec3 center; uniform vec2 angles, scale; uniform float span;
      out vec2 tex; out vec3 color; out vec4 lights;
      uniform int motionMode;
      uniform vec3 pivot, axis;
      uniform float motionAngle, life;
      out float opacity;
      vec3 rotateJoint(vec3 v) {
        float c=cos(motionAngle), s=sin(motionAngle);
        return v*c + cross(axis,v)*s + axis*dot(axis,v)*(1.-c);
      }
      void main(){
        cellId=int(tile);
        vec3 pos=p, normal=normalAO.xyz;
        opacity=1.;
        if (motionMode==1) {
          pos=pivot+rotateJoint(p-pivot);
          normal=rotateJoint(normal);
        } else if (motionMode==2) {
          vec3 right=vec3(cos(angles.x),0.,-sin(angles.x));
          vec3 up=vec3(-sin(angles.x)*sin(angles.y),cos(angles.y),-cos(angles.x)*sin(angles.y));
          vec2 offset=(p.xy-pivot.xy)*(.5+.65*life);
          pos=pivot+right*offset.x+up*offset.y;
          pos+=vec3(.07*sin(life*5.+motionAngle),life*axis.y,.05*cos(life*4.+motionAngle));
          opacity=smoothstep(0.,.14,life)*(1.-smoothstep(.65,1.,life));
        }
        vec3 v=pos-center;
        float s=sin(angles.x), c=cos(angles.x), a=sin(angles.y), b=cos(angles.y);
        float right=c*v.x-s*v.z, forward=s*v.x+c*v.z;
        gl_Position=vec4(right*scale.x,(v.y*b-forward*a)*scale.y,-(v.y*a+forward*b)/span,1.);
        // This shear projects every ray toward the fixed sun to one shadow texel.
        vec2 shear = vec2(.72,.50);
        vec2 shadowUV = (pos.xz + pos.y*shear + 1.) / (volume.xz + volume.y*shear + 2.);
        shadowPos = vec3(shadowUV, (volume.y + 1. - pos.y)/(volume.y + 2.));
        if(shadowPass) gl_Position = vec4(shadowPos*2.-1.,1.);
        tex=uv; color=tint; lights=lighting;
        worldPos=pos; surfaceInfo=vec4(normal,normalAO.w);
      }`],
    [gl.FRAGMENT_SHADER, `#version 300 es
      precision highp float;
      precision highp int;
      uniform sampler2D atlas; uniform float frame, frames, daylight, inspection;
      in vec2 tex; in vec3 color; in vec4 lights; out vec4 frag;
      in vec3 worldPos, shadowPos;
      in vec4 surfaceInfo;
      uniform bool shadowPass, enhanced, water;
      uniform highp sampler2DShadow shadowMap;
      uniform vec3 viewDirection, volume;
      uniform float seconds, entityCeiling;
      in float opacity;
      flat in int cellId;
      uniform bool pickPass;
      uniform int hovered;
      uniform vec3 revealCenter;
      uniform float revealWidth;
      bool hiddenInFrontOfGround() {
        if (cellId >= 0 || revealCenter.y < 0. || viewDirection.y <= .00001) return false;
        vec3 offset = worldPos - revealCenter;
        float towardCamera = dot(offset, viewDirection);
        if (offset.y <= .001 || towardCamera <= 0.) return false;
        // Distance to the viewing ray, in blocks, gives a circular screen footprint.
        float extent = length(offset - towardCamera * viewDirection);
        float radius = revealWidth * .5;
        if (extent >= radius) return false;
        float coverage = smoothstep(radius * .73, radius, extent);
        float noise = fract(52.9829189 * fract(dot(floor(gl_FragCoord.xy),vec2(.06711056,.00583715))));
        return coverage <= noise;
      }
      vec4 highlight(vec4 base) {
        if (cellId == 0 || cellId != hovered) return base;
        vec2 uv = fract(worldPos.xz);
        vec2 distancePx = min(uv,1.-uv) / max(fwidth(worldPos.xz),vec2(.00001));
        float border = 1.-smoothstep(.5,2.,min(distancePx.x,distancePx.y));
        float amount = mix(.18,1.,border);
        return vec4(mix(base.rgb,vec3(.851,.710,.424),amount),mix(base.a,1.,amount));
      }

      float sunlight() {
        // Bias each receiver away from its own plane, including the PCF footprint.
        vec2 stepUV = 1. / vec2(textureSize(shadowMap, 0));
        vec2 worldStep = stepUV * (volume.xz + volume.y*vec2(.72,.50) + 2.);
        float bias = .02 + 2.*max(worldStep.x/.72, worldStep.y/.50) * (1.-abs(surfaceInfo.y));
        float reference = shadowPos.z - bias/(volume.y+2.);
        float result = 0.;
        for(int x=-1;x<=1;x++) for(int y=-1;y<=1;y++) {
          result += texture(shadowMap, vec3(shadowPos.xy + vec2(x,y)*stepUV*1.25, reference));
        }
        return result/9.;
      }
      void main(){
        if (!shadowPass && worldPos.y > entityCeiling) discard;
        float row=(frame+clamp(tex.y,0.001,0.999))/frames;
        vec4 pixel=texture(atlas,vec2(clamp(tex.x,0.001,0.999),row));
        pixel.a*=opacity;
        if(pixel.a<.1) discard;
        if(shadowPass) {frag=vec4(1.); return;}
        if(pickPass) {
          // Discard before writing depth so the next surface on this camera ray wins.
          if (cellId < 0) discard;
          frag = vec4(float(cellId & 255),float((cellId >> 8) & 255),float((cellId >> 16) & 255),255.) / 255.;
          return;
        }
        if(hiddenInFrontOfGround()) discard;
        vec3 sun=vec3(.95,.98,1.)*lights.x*daylight;
        vec3 lamp=vec3(1.,.76,.48)*pow(lights.y,1.6);
        vec3 level=min(vec3(1.15),.13+max(max(sun,lamp),vec3(inspection)))*lights.z;
        if(!enhanced) {frag=highlight(vec4(pixel.rgb*color*level,pixel.a*lights.w)); return;}

        vec3 normal = surfaceInfo.xyz;
        vec3 sunDir = normalize(vec3(-.72,1.,-.50));
        float exposure = lights.x * daylight;
        float direct = sunlight() * exposure;
        vec3 ambient = vec3(.085) + vec3(.40,.48,.62)*exposure;
        vec3 beam = vec3(.82,.72,.54)*direct*max(dot(normal,sunDir),0.);
        vec3 indirect = max(max(ambient*lights.z,lamp),vec3(inspection));
        vec3 lit = pixel.rgb*color*(indirect*surfaceInfo.w + beam);
        float alpha = pixel.a*lights.w;
        if(water && normal.y > .5) {
          vec2 q = worldPos.xz;
          vec2 ripple = vec2(sin(dot(q,vec2(2.2,3.7))+seconds*1.5),
                             cos(dot(q,vec2(4.1,-2.3))-seconds*1.1));
          vec3 wave = normalize(vec3(.105*ripple.x,1.,.105*ripple.y));
          float grazing = pow(1.-clamp(dot(wave,viewDirection),0.,1.),3.);
          float sheen = pow(max(dot(wave,normalize(sunDir + viewDirection)),0.),45.);
          lit = mix(lit,vec3(.43,.66,.83),exposure*(.05+.50*grazing));
          lit += vec3(.92,.84,.66)*sheen*direct*.46;
          alpha = mix(alpha,.94,grazing);
        }
        frag=highlight(vec4(lit,alpha));
      }`],
  ];
  for (const [type,src] of shaders) {
    const shader=gl.createShader(type);
    gl.shaderSource(shader,src);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader,gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
    gl.attachShader(program,shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program,gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
  gl.useProgram(program);
  const loc = Object.fromEntries(['center','angles','scale','span','frame','frames','daylight','inspection','shadowPass','volume','enhanced','shadowMap','water','seconds','viewDirection','entityCeiling','motionMode','motionAngle','axis','pivot','life','hovered','pickPass','revealCenter','revealWidth'].map(k=>[k,gl.getUniformLocation(program,k)]));
  const {surface, floor, groups, selectable, caveLayer} = makeMesh();
  const textureCache = new Map();
  const materialKeys = new Set([...groups.values()].map(group => group.key));
  async function loadTexture(material) {
    const img = new Image();
    img.src = 'data:image/png;base64,'+material.png;
    await img.decode();
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D,texture);
    gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,img);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.NEAREST);
    const frames = img.height/img.width;
    const order = material.animation.frames ?? Array.from({length:frames},(_,i)=>i);
    return {texture, frames, order, duration:50*(material.animation.frametime ?? 1)};
  }
  const batches = [...groups.values()].map(({key, cap, vertices, ends, motion}) => {
    const vao=gl.createVertexArray();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER,gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(vertices),gl.STATIC_DRAW);
    for (const [id,count,offset] of [[0,3,0],[1,2,3],[2,3,5],[3,4,8],[4,4,12],[5,1,16]]) {
      gl.enableVertexAttribArray(id);
      gl.vertexAttribPointer(id,count,gl.FLOAT,false,68,offset*4);
    }
    return {key, cap, vao, ends, motion};
  });
  batches.sort((a,b)=>Number(a.key.startsWith('water_'))-Number(b.key.startsWith('water_')));
  // Rebuild shadows from the full selection when a pack changes cutout textures.
  gl.uniform3f(loc.volume,width,height,depth);
  gl.uniform1i(loc.shadowMap,1);
  const shadowSize = Math.min(2048, gl.getParameter(gl.MAX_TEXTURE_SIZE));
  const shadowTexture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D,shadowTexture);
  gl.texStorage2D(gl.TEXTURE_2D,1,gl.DEPTH_COMPONENT24,shadowSize,shadowSize);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_COMPARE_MODE,gl.COMPARE_REF_TO_TEXTURE);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
  const shadowTarget = gl.createFramebuffer();
  function bakeShadows() {
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D,null);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindFramebuffer(gl.FRAMEBUFFER,shadowTarget);
    gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.DEPTH_ATTACHMENT,gl.TEXTURE_2D,shadowTexture,0);
    gl.drawBuffers([gl.NONE]);
    gl.readBuffer(gl.NONE);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error('无法创建太阳阴影贴图');
    gl.enable(gl.DEPTH_TEST);
    gl.viewport(0,0,shadowSize,shadowSize);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.uniform1i(loc.shadowPass,1);
    gl.uniform1i(loc.motionMode,0);
    gl.uniform1f(loc.frame,0);
    for (const batch of batches) {
      if (batch.cap || batch.key.startsWith('particle/') || batch.key.startsWith('water_') || batch.key === 'nether_portal') continue;
      gl.bindVertexArray(batch.vao);
      gl.bindTexture(gl.TEXTURE_2D,batch.texture);
      gl.uniform1f(loc.frames,batch.frames);
      gl.drawArrays(gl.TRIANGLES,0,batch.ends[height]);
    }
    gl.uniform1i(loc.shadowPass,0);
    gl.bindFramebuffer(gl.FRAMEBUFFER,null);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D,shadowTexture);
    gl.activeTexture(gl.TEXTURE0);
  }
  const selector = $('materialPack');
  for (const [index, pack] of scene.packs.entries()) {
    selector.add(new Option(pack.name, String(index)));
  }
  let request = 0, activePack = scene.selectedPack;
  async function selectPack(index) {
    const revision = ++request;
    const pack = scene.packs[index];
    const assets = new Map();
    let matched = 0;
    for (const key of materialKeys) {
      if (pack.overrides[key]) matched++;
      const source = pack.overrides[key] ?? scene.textures[key];
      if (!textureCache.has(source)) textureCache.set(source,loadTexture(source));
      assets.set(key,textureCache.get(source));
    }
    const loaded = new Map(await Promise.all([...assets].map(async ([key, asset]) => [key, await asset])));
    if (revision !== request) return;
    for (const batch of batches) Object.assign(batch,loaded.get(batch.key));
    bakeShadows();
    activePack = index;
    $('packNotice').hidden = index === 0;
    $('packNotice').textContent = matched ? '匹配 '+matched+' 张贴图' : '此选区无匹配贴图，显示原版';
  }
  $('meta').textContent = scene.name+' · '+width+' × '+depth+' 格';
  selector.value = String(activePack);
  await selectPack(activePack);
  selector.disabled = scene.packs.length < 2;
  selector.onchange = () => {
    const index = Number(selector.value);
    selectPack(index).catch(error => {
      if (Number(selector.value) !== index) return;
      selector.value = String(activePack);
      $('packNotice').hidden = false;
      $('packNotice').textContent = '材质切换失败（'+error.message+'）';
    });
  };
  $('status').hidden=true;
  gl.enable(gl.DEPTH_TEST);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA);
  const revealWidth = $('revealWidth');
  const revealValue = $('revealValue');
  function updateRevealWidth() {
    gl.uniform1f(loc.revealWidth, revealWidth.valueAsNumber);
    revealWidth.setAttribute('aria-valuetext', revealWidth.value + ' 格直径');
  }
  revealWidth.oninput = () => {
    revealValue.value = revealWidth.value;
    updateRevealWidth();
  };
  revealValue.oninput = () => {
    if (revealValue.value === '' || !revealValue.validity.valid) return;
    revealWidth.value = revealValue.value;
    updateRevealWidth();
  };
  // Restore the last valid width if editing ended with an empty or invalid value.
  revealValue.onblur = () => { revealValue.value = revealWidth.value; };
  updateRevealWidth();
  const layerControl = $('layer');
  layerControl.max = height;
  function selectLayer(y) {
    layerControl.value = y;
    const label = y === height ? '地表' : 'Y=' + y;
    $('layerValue').textContent = label;
    layerControl.setAttribute('aria-valuetext', label);
    layerControl.title = 'Y 为选区内高度，底部为 0';
  }
  layerControl.oninput = () => selectLayer(Number(layerControl.value));
  $('cave').hidden = caveLayer === null;
  $('cave').onclick = () => selectLayer(caveLayer);
  const halfTurn = Math.PI;
  const quarterTurn = Math.PI / 2;
  const views = {
    front: [0, 0], back: [halfTurn, 0],
    left: [-quarterTurn, 0], right: [quarterTurn, 0],
    top: [0, quarterTurn], bottom: [0, -quarterTurn],
  };
  const viewButtons = [...$('views').querySelectorAll('button')];
  function markView(name) {
    for (const button of viewButtons) button.setAttribute('aria-pressed', String(button.dataset.view === name));
  }
  let yaw, pitch, zoom, offsetX, offsetY, offsetZ;
  function reset() {
    yaw = -.45; pitch = .85; zoom = 1;
    offsetX = offsetY = offsetZ = 0;
    selectLayer(height);
    markView(null);
  }
  reset();
  const zombies = scene.zombies;
  if (zombies.length) {
    const button = $('zombie');
    button.hidden = false;
    button.textContent = '定位僵尸（'+zombies.length+'）';
    let next = 0;
    button.onclick = () => {
      const zombie = zombies[next];
      const [x,y,z] = zombie.position;
      const headHeight = y + (zombie.baby ? 1 : 2);
      const layer = Math.max(0, Math.min(height-1, Math.ceil(headHeight)-1));
      selectLayer(layer);
      offsetX = x-width/2;
      offsetY = (y+headHeight)/2-Math.min(surface,layer);
      offsetZ = z-depth/2;
      pitch = .78;
      yaw = -zombie.rotation[0]*Math.PI/180;
      zoom = 3;
      markView(null);
      button.textContent = '定位僵尸（'+(next+1)+'/'+zombies.length+'）';
      next = (next+1) % zombies.length;
    };
  }
  $('reset').onclick=reset;
  for (const button of viewButtons) {
    button.onclick = () => {
      [yaw, pitch] = views[button.dataset.view];
      markView(button.dataset.view);
      canvas.focus({preventScroll:true});
    };
  }
  let running=true, elapsed=0, last=performance.now();
  $('pause').onclick=()=>{running=!running; $('pause').textContent=running?'暂停动画':'继续动画';};

  // Right and up are the same orthonormal basis as the projection shader.
  function pan(right, up) {
    offsetX += right * Math.cos(yaw) - up * Math.sin(yaw) * Math.sin(pitch);
    offsetY += up * Math.cos(pitch);
    offsetZ -= right * Math.sin(yaw) + up * Math.cos(yaw) * Math.sin(pitch);
  }
  const span = Math.hypot(width, depth);
  const keys = new Set();
  const movementKeys = new Set(['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','KeyA','KeyD','KeyW','KeyS','KeyQ','KeyE']);
  window.addEventListener('keydown', e => {
    if (!movementKeys.has(e.code) || e.ctrlKey || e.metaKey || e.altKey ||
        e.target.matches?.('input,textarea,select,[contenteditable="true"]')) return;
    e.preventDefault();
    keys.add(e.code);
  });
  window.addEventListener('keyup', e => keys.delete(e.code));
  window.addEventListener('blur', () => keys.clear());
  document.addEventListener('visibilitychange', () => keys.clear());
  function moveKeys(seconds) {
    const step = span * .52 * seconds / zoom;
    const down = (...codes) => Number(codes.some(code => keys.has(code)));
    pan(step*(down('ArrowRight','KeyD')-down('ArrowLeft','KeyA')),
        step*(down('ArrowUp','KeyW')-down('ArrowDown','KeyS')));
    offsetY += step*(down('KeyE')-down('KeyQ'));
  }
  // Render the cursor pixel with the same geometry, alpha masks and depth test as the image.
  const pickTarget = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER,pickTarget);
  for (const [format, attachment] of [[gl.RGBA8,gl.COLOR_ATTACHMENT0],[gl.DEPTH_COMPONENT24,gl.DEPTH_ATTACHMENT]]) {
    const buffer = gl.createRenderbuffer();
    gl.bindRenderbuffer(gl.RENDERBUFFER,buffer);
    gl.renderbufferStorage(gl.RENDERBUFFER,format,1,1);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER,attachment,gl.RENDERBUFFER,buffer);
  }
  if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error('无法创建格子拾取缓冲');
  gl.bindFramebuffer(gl.FRAMEBUFFER,null);
  const pixel = new Uint8Array(4);
  let cursor = null, pickState = '', hovered = 0;
  function trackCursor(e) {
    cursor = e.pointerType === 'touch' ? null : [e.clientX,e.clientY];
  }
  canvas.addEventListener('pointerleave', () => { cursor = null; });
  canvas.addEventListener('pointercancel', () => { cursor = null; });
  canvas.addEventListener('pointerup', e => {
    const r = canvas.getBoundingClientRect();
    if (e.clientX>=r.left && e.clientX<r.right && e.clientY>=r.top && e.clientY<r.bottom) trackCursor(e);
  });
  let dragMode;
  canvas.oncontextmenu = e => e.preventDefault();
  canvas.onpointerdown = e => {
    if (!e.isPrimary) return;
    canvas.focus({preventScroll:true});
    cursor = null;
    canvas.setPointerCapture(e.pointerId);
    dragMode = e.button !== 0 || e.shiftKey ? 'pan' : 'orbit';
  };
  canvas.onpointermove = e => {
    if (!canvas.hasPointerCapture(e.pointerId)) {
      trackCursor(e);
      return;
    }
    if (dragMode === 'pan') {
      const pixelsPerBlock = .925 * zoom * Math.min(canvas.clientWidth, canvas.clientHeight) / span;
      pan(-e.movementX/pixelsPerBlock, e.movementY/pixelsPerBlock);
    } else if (e.movementX || e.movementY) {
      yaw -= e.movementX*.008;
      pitch = Math.max(-quarterTurn, Math.min(quarterTurn, pitch+e.movementY*.006));
      markView(null);
    }
  };
  canvas.onwheel=e=>{
    e.preventDefault();
    zoom=Math.min(3,Math.max(.5,zoom*Math.exp(-e.deltaY*.001)));
  };
  function applyMotion(motion, time) {
    if (!motion) {
      gl.uniform1i(loc.motionMode,0);
      return;
    }
    gl.uniform3fv(loc.pivot,motion.pivot);
    if (motion.kind === 'smoke' || motion.kind === 'flame') {
      const smoke = motion.kind === 'smoke';
      gl.uniform1i(loc.motionMode,2);
      gl.uniform1f(loc.life,(time*(smoke ? .58 : .88)+motion.phase)%1);
      gl.uniform3f(loc.axis,0,smoke ? 1.13 : .74,0);
      gl.uniform1f(loc.motionAngle,motion.phase*6.28);
      return;
    }
    let angle;
    if (motion.kind === 'spin') angle = time*1.55 + motion.phase;
    else if (motion.kind === 'head') angle = .22*Math.sin(time*.93+motion.phase);
    else angle = .16*Math.sin(time*1.85+motion.phase);
    gl.uniform1i(loc.motionMode,1);
    gl.uniform3fv(loc.axis,motion.axis);
    gl.uniform1f(loc.motionAngle,angle);
  }
  function renderBatches(layer,cut) {
    for (const b of batches) {
      if ((b.cap === 'cut' && !cut) || (b.cap === 'base' && cut)) continue;
      const first = b.ends[b.cap === 'cut' ? layer : (cut ? 0 : floor)];
      const end = b.ends[cut ? layer + 1 : height];
      if (end === first) continue;
      gl.bindVertexArray(b.vao);
      gl.bindTexture(gl.TEXTURE_2D,b.texture);
      applyMotion(b.motion,elapsed/1000);
      gl.uniform1f(loc.entityCeiling,cut && (b.key.startsWith('particle/') || b.key === 'entity/zombie') ? layer+1 : height+4);
      gl.uniform1i(loc.water,b.key.startsWith('water_'));
      gl.uniform1f(loc.frame,b.order[Math.floor(elapsed/b.duration)%b.order.length]);
      gl.uniform1f(loc.frames,b.frames);
      gl.drawArrays(gl.TRIANGLES,first,end-first);
    }
  }
  function draw(now) {
    moveKeys(Math.min(.05, (now-last)/1000));
    if (running) elapsed+=now-last;
    last=now;
    const ratio=Math.min(devicePixelRatio||1,2);
    const w=Math.max(1,Math.round(canvas.clientWidth*ratio)), h=Math.max(1,Math.round(canvas.clientHeight*ratio));
    if (canvas.width!==w || canvas.height!==h) {canvas.width=w;canvas.height=h;}
    gl.viewport(0,0,w,h);
    gl.clearColor(.095,.13,.15,1);
    gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
    const unit=1.85*zoom/span*Math.min(w,h);
    gl.uniform2f(loc.scale,unit/w,unit/h);
    gl.uniform2f(loc.angles,yaw,pitch);
    const layer = Number(layerControl.value);
    const cut = layer < height;
    gl.uniform3f(loc.center,width/2+offsetX,(cut ? Math.min(surface, layer) : surface)+offsetY,depth/2+offsetZ);
    gl.uniform1f(loc.inspection,cut ? .52 : 0);
    gl.uniform1f(loc.span,height+span+Math.hypot(offsetX,offsetY,offsetZ));
    gl.uniform1i(loc.enhanced,$('effects').checked);
    gl.uniform1f(loc.seconds,elapsed/1000);
    gl.uniform3f(loc.viewDirection,Math.sin(yaw)*Math.cos(pitch),Math.sin(pitch),Math.cos(yaw)*Math.cos(pitch));
    gl.uniform1f(loc.daylight,Number($('day').value));
    if (cursor && pitch > .00001) {
      const rect = canvas.getBoundingClientRect();
      const x = Math.floor((cursor[0]-rect.left)*w/rect.width);
      const y = h-1-Math.floor((cursor[1]-rect.top)*h/rect.height);
      const state = [x,y,w,h,yaw,pitch,zoom,offsetX,offsetY,offsetZ,layer,activePack].join();
      if (state !== pickState) {
        pickState = state;
        hovered = 0;
        if (x>=0 && x<w && y>=0 && y<h) {
          gl.bindFramebuffer(gl.FRAMEBUFFER,pickTarget);
          gl.viewport(-x,-y,w,h);
          gl.disable(gl.BLEND);
          gl.disable(gl.DITHER);
          gl.clearColor(0,0,0,0);
          gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
          gl.uniform1i(loc.pickPass,1);
          renderBatches(layer,cut);
          gl.readPixels(0,0,1,1,gl.RGBA,gl.UNSIGNED_BYTE,pixel);
          hovered = pixel[0] + 256*pixel[1] + 65536*pixel[2];
          const ground = selectable[hovered-1];
          if (ground < 0 || (cut && ground > layer)) hovered = 0;
          gl.uniform1i(loc.pickPass,0);
          gl.bindFramebuffer(gl.FRAMEBUFFER,null);
          gl.viewport(0,0,w,h);
          gl.enable(gl.BLEND);
          gl.enable(gl.DITHER);
        }
      }
    } else {
      hovered = 0;
      pickState = '';
    }
    const column = hovered-1;
    if (hovered) {
      gl.uniform3f(loc.revealCenter,column%width+.5,selectable[column]+1,Math.floor(column/width)+.5);
    } else {
      gl.uniform3f(loc.revealCenter,0,-1,0);
    }
    gl.uniform1i(loc.hovered,hovered);
    renderBatches(layer,cut);
    requestAnimationFrame(draw);
  }
  requestAnimationFrame(draw);
}
start().catch(error=>{$('status').textContent=error.message; console.error(error);});
