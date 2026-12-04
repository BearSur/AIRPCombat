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

function makeMesh() {
  const tops = [];
  for (let z = 0; z < depth; z++) for (let x = 0; x < width; x++) {
    let y = height - 1;
    while (y >= 0 && empty(at(x,y,z).name)) y--;
    if (y >= 0) tops.push(y);
  }
  tops.sort((a,b) => a-b);
  const surface = tops[Math.floor(tops.length / 2)] ?? 0;
  const floor = Math.max(0, Math.min(tops[0] ?? 0, surface - 4));
  const groups = new Map();
  const caveCounts = new Uint32Array(height);
  // Vertices are appended bottom-up. Prefix counts let the slider change only draw ranges.
  function quad(key, points, uv, tint, sky, emit, shade, alpha, layer, cap = '', normal = [0,1,0], ao = [1,1,1,1]) {
    const id = key + ':' + cap;
    if (!groups.has(id)) groups.set(id, {key, cap, vertices: [], ends: new Uint32Array(height + 1)});
    const {vertices, ends} = groups.get(id);
    ends[layer + 1] += 6;
    for (const j of [0,1,2,0,2,3]) {
      vertices.push(...points[j], ...uv[j], ...tint, sky, emit, shade, alpha, ...normal, ao[j]);
    }
  }
  const sideUV = [[0,1],[1,1],[1,0],[0,0]];
  for (let y = 0; y < height; y++) for (let z = 0; z < depth; z++) for (let x = 0; x < width; x++) {
    const state = at(x,y,z), name = state.name;
    if (name === 'cave_air') caveCounts[y]++;
    if (empty(name)) continue;
    const selfLight = light[index(x,y,z)];
    if (plant(name)) {
      for (const [a,b] of [[[x,z],[x+1,z+1]], [[x+1,z],[x,z+1]]]) {
        quad(name, [[a[0],y,a[1]],[b[0],y,b[1]],[b[0],y+1,b[1]],[a[0],y+1,a[1]]],
          sideUV, getTint(name), (selfLight >> 4)/15, (selfLight & 15)/15, .93, 1, y);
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
      const covered = next === name || !(empty(next) || plant(next) || next === 'oak_leaves' || next === 'water');
      const bottom = dy === -1;
      const surfaceBase = bottom && y === floor && covered;
      if (covered && face !== 0 && !surfaceBase) continue;
      const pos = index(x+dx,y+dy,z+dz);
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
      quad(key,points,uv,getTint(wet ? name : key),surfaceBase ? 1 : sky,emit,
        [1,.76,.87,.86,.73,.68][face],name === 'water' ? .78 : 1,y,cap,directions[face],ao);
    }
  }
  for (const {ends} of groups.values()) {
    for (let y = 1; y <= height; y++) ends[y] += ends[y-1];
  }
  const caveLayer = caveCounts.indexOf(Math.max(...caveCounts));
  return {surface, floor, groups, caveLayer: caveCounts[caveLayer] ? caveLayer : null};
}

async function start() {
  const gl = canvas.getContext('webgl2', {alpha:false, antialias:true});
  if (!gl) throw new Error('此预览需要 WebGL 2，请使用开启硬件加速的浏览器。');
  const program = gl.createProgram();
  const shaders = [
    [gl.VERTEX_SHADER, `#version 300 es
      layout(location=4) in vec4 normalAO;
      uniform bool shadowPass;
      uniform vec3 volume;
      out vec3 worldPos, shadowPos;
      out vec4 surfaceInfo;
      layout(location=0) in vec3 p; layout(location=1) in vec2 uv;
      layout(location=2) in vec3 tint; layout(location=3) in vec4 lighting;
      uniform vec3 center; uniform vec2 angles, scale; uniform float span;
      out vec2 tex; out vec3 color; out vec4 lights;
      void main(){
        vec3 v=p-center;
        float s=sin(angles.x), c=cos(angles.x), a=sin(angles.y), b=cos(angles.y);
        float right=c*v.x-s*v.z, forward=s*v.x+c*v.z;
        gl_Position=vec4(right*scale.x,(v.y*b-forward*a)*scale.y,-(v.y*a+forward*b)/span,1.);
        // This shear projects every ray toward the fixed sun to one shadow texel.
        vec2 shear = vec2(.72,.50);
        vec2 shadowUV = (p.xz + p.y*shear + 1.) / (volume.xz + volume.y*shear + 2.);
        shadowPos = vec3(shadowUV, (volume.y + 1. - p.y)/(volume.y + 2.));
        if(shadowPass) gl_Position = vec4(shadowPos*2.-1.,1.);
        tex=uv; color=tint; lights=lighting;
        worldPos=p; surfaceInfo=normalAO;
      }`],
    [gl.FRAGMENT_SHADER, `#version 300 es
      precision highp float;
      uniform sampler2D atlas; uniform float frame, frames, daylight, inspection;
      in vec2 tex; in vec3 color; in vec4 lights; out vec4 frag;
      in vec3 worldPos, shadowPos;
      in vec4 surfaceInfo;
      uniform bool shadowPass, enhanced, water;
      uniform highp sampler2DShadow shadowMap;
      uniform vec3 viewDirection, volume;
      uniform float seconds;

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
        float row=(frame+clamp(tex.y,0.001,0.999))/frames;
        vec4 pixel=texture(atlas,vec2(clamp(tex.x,0.001,0.999),row));
        if(pixel.a<.1) discard;
        if(shadowPass) {frag=vec4(1.); return;}
        vec3 sun=vec3(.95,.98,1.)*lights.x*daylight;
        vec3 lamp=vec3(1.,.76,.48)*pow(lights.y,1.6);
        vec3 level=min(vec3(1.15),.13+max(max(sun,lamp),vec3(inspection)))*lights.z;
        if(!enhanced) {frag=vec4(pixel.rgb*color*level,pixel.a*lights.w); return;}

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
        frag=vec4(lit,alpha);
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
  const loc = Object.fromEntries(['center','angles','scale','span','frame','frames','daylight','inspection','shadowPass','volume','enhanced','shadowMap','water','seconds','viewDirection'].map(k=>[k,gl.getUniformLocation(program,k)]));
  const {surface, floor, groups, caveLayer} = makeMesh();
  const materials = new Map();
  const materialKeys = new Set([...groups.values()].map(group => group.key));
  await Promise.all([...materialKeys].map(async key => {
    const material = scene.textures[key];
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
    materials.set(key, {texture, frames, order, duration:50*(material.animation.frametime ?? 1)});
  }));
  const batches = [...groups.values()].map(({key, cap, vertices, ends}) => {
    const vao=gl.createVertexArray();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER,gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(vertices),gl.STATIC_DRAW);
    for (const [id,count,offset] of [[0,3,0],[1,2,3],[2,3,5],[3,4,8],[4,4,12]]) {
      gl.enableVertexAttribArray(id);
      gl.vertexAttribPointer(id,count,gl.FLOAT,false,64,offset*4);
    }
    return {key, cap, vao, ends, ...materials.get(key)};
  });
  batches.sort((a,b)=>Number(a.key.startsWith('water_'))-Number(b.key.startsWith('water_')));
  // Bake once using the full, uncut selection; changing the inspection layer cannot move the sun.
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
  gl.bindFramebuffer(gl.FRAMEBUFFER,shadowTarget);
  gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.DEPTH_ATTACHMENT,gl.TEXTURE_2D,shadowTexture,0);
  gl.drawBuffers([gl.NONE]);
  gl.readBuffer(gl.NONE);
  if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error('无法创建太阳阴影贴图');
  gl.enable(gl.DEPTH_TEST);
  gl.viewport(0,0,shadowSize,shadowSize);
  gl.clear(gl.DEPTH_BUFFER_BIT);
  gl.uniform1i(loc.shadowPass,1);
  for (const batch of batches) {
    if (batch.cap || batch.key.startsWith('water_') || batch.key === 'nether_portal') continue;
    gl.bindVertexArray(batch.vao);
    gl.bindTexture(gl.TEXTURE_2D,batch.texture);
    gl.uniform1f(loc.frames,batch.frames);
    gl.drawArrays(gl.TRIANGLES,0,batch.ends[height]);
  }
  gl.uniform1i(loc.shadowPass,0);
  gl.bindFramebuffer(gl.FRAMEBUFFER,null);
  gl.deleteFramebuffer(shadowTarget);
  gl.activeTexture(gl.TEXTURE1);
  gl.bindTexture(gl.TEXTURE_2D,shadowTexture);
  gl.activeTexture(gl.TEXTURE0);
  $('meta').textContent = [scene.name, width+' × '+depth+' 格', scene.materialName].join(' · ');
  $('status').hidden=true;
  gl.enable(gl.DEPTH_TEST);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA);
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
  let dragMode;
  canvas.oncontextmenu = e => e.preventDefault();
  canvas.onpointerdown = e => {
    if (!e.isPrimary) return;
    canvas.focus({preventScroll:true});
    canvas.setPointerCapture(e.pointerId);
    dragMode = e.button !== 0 || e.shiftKey ? 'pan' : 'orbit';
  };
  canvas.onpointermove = e => {
    if (!canvas.hasPointerCapture(e.pointerId)) return;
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
    for (const b of batches) {
      if ((b.cap === 'cut' && !cut) || (b.cap === 'base' && cut)) continue;
      const first = b.ends[b.cap === 'cut' ? layer : (cut ? 0 : floor)];
      const end = b.ends[cut ? layer + 1 : height];
      if (end === first) continue;
      gl.bindVertexArray(b.vao);
      gl.bindTexture(gl.TEXTURE_2D,b.texture);
      gl.uniform1i(loc.water,b.key.startsWith('water_'));
      gl.uniform1f(loc.frame,b.order[Math.floor(elapsed/b.duration)%b.order.length]);
      gl.uniform1f(loc.frames,b.frames);
      gl.drawArrays(gl.TRIANGLES,first,end-first);
    }
    requestAnimationFrame(draw);
  }
  requestAnimationFrame(draw);
}
start().catch(error=>{$('status').textContent=error.message; console.error(error);});
