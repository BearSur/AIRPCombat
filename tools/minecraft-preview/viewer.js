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

const directions = [[0,1,0], [0,0,-1], [1,0,0], [0,0,1], [-1,0,0]];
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
  function quad(key, points, uv, tint, sky, emit, shade, alpha) {
    if (!groups.has(key)) groups.set(key, []);
    const vertices = groups.get(key);
    for (const j of [0,1,2,0,2,3]) {
      vertices.push(...points[j], ...uv[j], ...tint, sky, emit, shade, alpha);
    }
  }
  const sideUV = [[0,1],[1,1],[1,0],[0,0]];
  for (let y = floor; y < height; y++) for (let z = 0; z < depth; z++) for (let x = 0; x < width; x++) {
    const state = at(x,y,z), name = state.name;
    if (empty(name)) continue;
    const selfLight = light[index(x,y,z)];
    if (plant(name)) {
      for (const [a,b] of [[[x,z],[x+1,z+1]], [[x+1,z],[x,z+1]]]) {
        quad(name, [[a[0],y,a[1]],[b[0],y,b[1]],[b[0],y+1,b[1]],[a[0],y+1,a[1]]],
          sideUV, getTint(name), (selfLight >> 4)/15, (selfLight & 15)/15, .93, 1);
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
      if (next === name || !(empty(next) || plant(next) || next === 'oak_leaves' || next === 'water')) continue;
      const pos = index(x+dx,y+dy,z+dz);
      const faceLight = pos < 0 ? 0xf0 : light[pos];
      const sky = (faceLight >> 4)/15;
      const emit = Math.max(selfLight & 15, faceLight & 15)/15;
      const edge = face-1, end = (edge+1)%4;
      const points = face === 0 ? top : [base[edge],base[end],top[end],top[edge]];
      let key = textureName(name,face === 0);
      let uv = face === 0 ? [[0,0],[1,0],[1,1],[0,1]] : sideUV;
      if (wet) {
        const flowing = face !== 0 || state.level !== 0;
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
      quad(key,points,uv,getTint(wet ? name : key),sky,emit,[1,.76,.87,.86,.73][face],name === 'water' ? .78 : 1);
    }
  }
  return {surface, groups};
}

async function start() {
  const gl = canvas.getContext('webgl2', {alpha:false, antialias:true});
  if (!gl) throw new Error('此预览需要 WebGL 2，请使用开启硬件加速的浏览器。');
  const program = gl.createProgram();
  const shaders = [
    [gl.VERTEX_SHADER, `#version 300 es
      layout(location=0) in vec3 p; layout(location=1) in vec2 uv;
      layout(location=2) in vec3 tint; layout(location=3) in vec4 lighting;
      uniform vec3 center; uniform vec2 angles, scale; uniform float span;
      out vec2 tex; out vec3 color; out vec4 lights;
      void main(){
        vec3 v=p-center;
        float s=sin(angles.x), c=cos(angles.x), a=sin(angles.y), b=cos(angles.y);
        float right=c*v.x-s*v.z, forward=s*v.x+c*v.z;
        gl_Position=vec4(right*scale.x,(v.y*b-forward*a)*scale.y,-(v.y*a+forward*b)/span,1.);
        tex=uv; color=tint; lights=lighting;
      }`],
    [gl.FRAGMENT_SHADER, `#version 300 es
      precision highp float;
      uniform sampler2D atlas; uniform float frame, frames, daylight;
      in vec2 tex; in vec3 color; in vec4 lights; out vec4 frag;
      void main(){
        float row=(frame+clamp(tex.y,0.001,0.999))/frames;
        vec4 pixel=texture(atlas,vec2(clamp(tex.x,0.001,0.999),row));
        if(pixel.a<.1) discard;
        vec3 sun=vec3(.95,.98,1.)*lights.x*daylight;
        vec3 lamp=vec3(1.,.76,.48)*pow(lights.y,1.6);
        vec3 level=min(vec3(1.15),.13+max(sun,lamp))*lights.z;
        frag=vec4(pixel.rgb*color*level,pixel.a*lights.w);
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
  const loc = Object.fromEntries(['center','angles','scale','span','frame','frames','daylight'].map(k=>[k,gl.getUniformLocation(program,k)]));
  const {surface,groups} = makeMesh();
  const batches = await Promise.all([...groups].map(async ([key,vertices]) => {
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
    const vao=gl.createVertexArray();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER,gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(vertices),gl.STATIC_DRAW);
    for (const [id,count,offset] of [[0,3,0],[1,2,3],[2,3,5],[3,4,8]]) {
      gl.enableVertexAttribArray(id);
      gl.vertexAttribPointer(id,count,gl.FLOAT,false,48,offset*4);
    }
    return {key,texture,vao,count:vertices.length/12,frames,order,duration:50*(material.animation.frametime ?? 1)};
  }));
  batches.sort((a,b)=>Number(a.key.startsWith('water_'))-Number(b.key.startsWith('water_')));
  $('meta').textContent = scene.name+' · '+width+' × '+depth+' 格';
  $('status').hidden=true;
  gl.enable(gl.DEPTH_TEST);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA);
  let yaw, pitch, zoom;
  function reset(){ yaw=-.45; pitch=.85; zoom=1; }
  reset();
  $('reset').onclick=reset;
  let running=true, elapsed=0, last=performance.now();
  $('pause').onclick=()=>{running=!running; $('pause').textContent=running?'暂停动画':'继续动画';};
  canvas.onpointerdown=e=>canvas.setPointerCapture(e.pointerId);
  canvas.onpointermove=e=>{
    if (canvas.hasPointerCapture(e.pointerId)) {
      yaw-=e.movementX*.008;
      pitch=Math.min(Math.PI/2,Math.max(.18,pitch+e.movementY*.006));
    }
  };
  canvas.onwheel=e=>{
    e.preventDefault();
    zoom=Math.min(3,Math.max(.5,zoom*Math.exp(-e.deltaY*.001)));
  };
  function draw(now) {
    if (running) elapsed+=now-last;
    last=now;
    const ratio=Math.min(devicePixelRatio||1,2);
    const w=Math.max(1,Math.round(canvas.clientWidth*ratio)), h=Math.max(1,Math.round(canvas.clientHeight*ratio));
    if (canvas.width!==w || canvas.height!==h) {canvas.width=w;canvas.height=h;}
    gl.viewport(0,0,w,h);
    gl.clearColor(.095,.13,.15,1);
    gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
    const span=Math.hypot(width,depth);
    const unit=1.85*zoom/span*Math.min(w,h);
    gl.uniform2f(loc.scale,unit/w,unit/h);
    gl.uniform2f(loc.angles,yaw,pitch);
    gl.uniform3f(loc.center,width/2,surface,depth/2);
    gl.uniform1f(loc.span,height+span);
    gl.uniform1f(loc.daylight,Number($('day').value));
    for (const b of batches) {
      gl.bindVertexArray(b.vao);
      gl.bindTexture(gl.TEXTURE_2D,b.texture);
      gl.uniform1f(loc.frame,b.order[Math.floor(elapsed/b.duration)%b.order.length]);
      gl.uniform1f(loc.frames,b.frames);
      gl.drawArrays(gl.TRIANGLES,0,b.count);
    }
    requestAnimationFrame(draw);
  }
  requestAnimationFrame(draw);
}
start().catch(error=>{$('status').textContent=error.message; console.error(error);});
