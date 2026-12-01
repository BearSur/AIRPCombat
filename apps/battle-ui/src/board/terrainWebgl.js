const lightDirection = (() => {
  const direction = [-0.58, 0.44, 0.95];
  const length = Math.hypot(...direction);
  return direction.map(value => value / length);
})();

export const AMBIENT_LIGHT = 0.67;
export const DIRECTIONAL_LIGHT = 0.50;
export const MAX_REVEALS = 24;

export function faceLight(x, y, z) {
  return AMBIENT_LIGHT + DIRECTIONAL_LIGHT * Math.max(0, x * lightDirection[0] + y * lightDirection[1] + z * lightDirection[2]);
}

let colorContext = null;
const colorCache = new Map();

export function rgba(css) {
  if (!colorCache.has(css)) {
    if (!colorContext) {
      const sample = document.createElement('canvas');
      sample.width = sample.height = 1;
      colorContext = sample.getContext('2d', { willReadFrequently: true });
    }
    colorContext.clearRect(0, 0, 1, 1);
    colorContext.fillStyle = css;
    colorContext.fillRect(0, 0, 1, 1);
    colorCache.set(css, Array.from(colorContext.getImageData(0, 0, 1, 1).data, byte => byte / 255));
  }
  return colorCache.get(css);
}

// 贴合现有暗黑鎏金战斗界面的地形基底色
export const TERRAIN_BASE = Object.freeze({
  floor: '#1f232b',
  ground: '#303642',
  raised: '#383f4c',
  texture: '#343a45',
  wall: '#2e323d',
  wallShadow: '#20232c',
  grid: 'rgba(235, 225, 203, .22)',
  fog: '#5e6f84',
});

export function createGpuTerrain(canvas) {
  const gl = canvas.getContext('webgl2', { alpha: true, antialias: true });
  if (!gl) return null;

  const vertex = `#version 300 es
    in vec3 a_position;
    in vec2 a_cell;
    in vec4 a_fill;
    in vec4 a_border;
    in vec3 a_face;
    in vec4 a_contact;

    uniform vec3 u_pivot;
    uniform vec4 u_angles;
    uniform vec2 u_perspective;
    uniform vec4 u_screen;
    uniform float u_rise;

    out vec2 v_cell;
    out vec2 v_grid;
    out float v_elevation;
    flat out vec4 v_fill;
    flat out vec4 v_border;
    flat out vec3 v_face;
    flat out float v_level;
    flat out vec4 v_contact;

    void main() {
      vec3 p = a_position;
      p.z *= u_rise;
      p -= u_pivot;
      float horizontal = p.x * u_angles.x - p.y * u_angles.y;
      float along = p.x * u_angles.y + p.y * u_angles.x;
      float vertical = along * u_angles.z - p.z * u_angles.w;
      float depth = along * u_angles.w + p.z * u_angles.z;
      float w = 1.0 - u_perspective.x * depth / u_perspective.y;

      gl_Position = vec4(
        horizontal * u_screen.x + u_screen.z * w,
        -vertical * u_screen.y + u_screen.w * w,
        -depth / (2.0 * u_perspective.y),
        w
      );
      v_grid = a_position.xy;
      v_cell = a_cell;
      v_elevation = a_position.z;
      v_fill = a_fill;
      v_border = a_border;
      v_face = a_face;
      v_level = a_position.z;
      v_contact = a_contact;
    }`;

  const fragment = `#version 300 es
    precision highp float;
    in vec2 v_cell;
    in vec2 v_grid;
    in float v_elevation;
    flat in vec4 v_fill;
    flat in vec4 v_border;
    flat in vec3 v_face;
    flat in float v_level;
    flat in vec4 v_contact;

    uniform sampler2D u_texture;
    uniform vec2 u_mapSize;
    uniform vec2 u_facing;
    uniform vec2 u_eye;
    uniform bool u_isPerspective;
    uniform bool u_hasTexture;
    uniform float u_textureOpacity;
    uniform bool u_grid;
    uniform float u_alpha;
    uniform vec3 u_floor;
    uniform vec3 u_ground;
    uniform vec3 u_raised;
    uniform vec3 u_untextured;
    uniform vec3 u_wall;
    uniform vec3 u_wallShadow;
    uniform vec4 u_guide;
    uniform vec3 u_lightDirection;
    uniform float u_lightStrength;
    uniform vec3 u_fogColor;
    uniform float u_fogStrength;
    uniform vec2 u_fogRange;
    uniform int u_revealCount;
    uniform vec4 u_reveals[${MAX_REVEALS}];
    uniform float u_revealLevels[${MAX_REVEALS}];

    out vec4 outColor;

    float faceLight(vec3 normal) {
      return ${AMBIENT_LIGHT} + ${DIRECTIONAL_LIGHT} * max(0.0, dot(normal, u_lightDirection));
    }

    bool cutsAwayTerrain() {
      for (int i = 0; i < ${MAX_REVEALS}; i++) {
        if (i >= u_revealCount) break;
        vec4 reveal = u_reveals[i];
        if (gl_FragCoord.z >= reveal.w - 0.00001 || v_elevation <= u_revealLevels[i] + 0.001) continue;
        vec2 offset = (gl_FragCoord.xy - reveal.xy) / (reveal.z * vec2(1.0, 1.15));
        float distanceToCenter = length(offset);
        if (distanceToCenter >= 1.0) continue;
        float coverage = smoothstep(0.64, 1.0, distanceToCenter);
        float dither = fract(52.9829189 * fract(dot(floor(gl_FragCoord.xy), vec2(0.06711056, 0.00583715))));
        if (coverage <= dither) return true;
      }
      return false;
    }

    void main() {
      vec2 toEye = u_isPerspective ? u_eye - v_grid : u_facing;
      bool exterior = v_face.x == 3.0;
      bool isWall = v_face.x == 1.0 || exterior;
      if (isWall && dot(v_face.yz, toEye) <= 0.0001) discard;

      if (v_face.x == 2.0) {
        outColor = vec4(u_floor, 1.0);
        return;
      }
      if (cutsAwayTerrain()) discard;

      vec2 borderDistance = min(v_cell, 1.0 - v_cell);
      vec2 pixel = max(fwidth(v_cell), vec2(0.00001));
      vec2 strokeWidth = isWall ? pixel * 0.75 : vec2(0.0167);
      vec2 inward = max(vec2(0.0), borderDistance - pixel * 0.5);
      vec2 outward = min(strokeWidth, borderDistance + pixel * 0.5);
      vec2 lineMask = clamp((outward - inward) / pixel, 0.0, 1.0);
      float edge = u_grid ? max(lineMask.x, lineMask.y) : 0.0;

      if (isWall) {
        bool dark = abs(v_face.y) > 0.0;
        float shade = dark ? 0.50 : 0.76;
        vec3 base = dark ? u_wallShadow : u_wall;
        float coloredAlpha = u_alpha * v_fill.a * shade;
        float stepPixel = max(fwidth(v_elevation), 0.00001);
        float stepDistance = abs(v_elevation - round(v_elevation));
        float stepLine = 1.0 - smoothstep(stepPixel * 0.16, stepPixel * 0.68, stepDistance);
        stepLine *= 1.0 - smoothstep(0.24, 0.7, stepPixel);
        // 外缘外墙与底部不绘制格线与分层线
        float guideAlpha = u_grid && !exterior ? max(edge * u_guide.a, stepLine * 0.38) : 0.0;
        float contact = exterior ? 1.0 : 1.0 - 0.14 * smoothstep(0.68, 1.0, v_cell.y);
        float light = mix(1.0, faceLight(vec3(v_face.yz, 0.0)) * contact, u_lightStrength * (exterior ? 0.72 : 1.0));
        vec3 surface = mix(mix(base, v_fill.rgb, coloredAlpha) * light, u_guide.rgb, guideAlpha);
        float fog = exterior ? u_fogStrength * (1.0 - smoothstep(u_fogRange.x, u_fogRange.y, v_elevation)) : 0.0;
        outColor = vec4(mix(surface, u_fogColor, fog * 0.55), 1.0 - fog * 0.97);
        return;
      }

      float border = v_border.a * edge;
      float overlayAlpha = border + v_fill.a * (1.0 - border);
      vec3 overlay = (v_border.rgb * border + v_fill.rgb * v_fill.a * (1.0 - border)) / max(overlayAlpha, 0.0001);
      float opacity = overlayAlpha * u_alpha;
      float guide = edge * u_guide.a * max(0.0, 1.0 - u_alpha / 0.12);
      vec4 contactDistance = vec4(v_cell.y, 1.0 - v_cell.x, 1.0 - v_cell.y, v_cell.x);
      float occlusion = min(0.46, dot(v_contact, 1.0 - smoothstep(vec4(0.02), vec4(0.36), contactDistance)));
      float light = mix(1.0, faceLight(vec3(0.0, 0.0, 1.0)) * (1.0 - occlusion), u_lightStrength);
      vec3 base = v_level == 0.0 ? u_ground : u_raised;
      if (u_textureOpacity > 0.0) {
        vec3 mapColor = u_hasTexture ? texture(u_texture, v_grid / u_mapSize).rgb : u_untextured;
        base = mix(base, mapColor, u_textureOpacity);
      }
      outColor = vec4(mix(mix(base, overlay, opacity) * light, u_guide.rgb, guide), 1.0);
    }`;

  function compile(type, source) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      const message = gl.getShaderInfoLog(shader);
      gl.deleteShader(shader);
      throw new Error(message || 'Shader compile failed');
    }
    return shader;
  }

  const program = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
    const shader = compile(type, source);
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    throw new Error(gl.getProgramInfoLog(program) || 'Program link failed');
  }

  const uniforms = new Map();
  for (let i = 0; i < gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS); i++) {
    const { name } = gl.getActiveUniform(program, i);
    uniforms.set(name, gl.getUniformLocation(program, name));
  }
  const location = name => uniforms.get('u_' + name);
  const buffer = gl.createBuffer();
  const geometry = gl.createVertexArray();
  const attributes = [['position', 3], ['cell', 2], ['fill', 4], ['border', 4], ['face', 3], ['contact', 4]];
  const vertexSize = attributes.reduce((size, [, components]) => size + components, 0);
  gl.bindVertexArray(geometry);
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  let offset = 0;
  for (const [name, size] of attributes) {
    const attribute = gl.getAttribLocation(program, 'a_' + name);
    gl.enableVertexAttribArray(attribute);
    gl.vertexAttribPointer(attribute, size, gl.FLOAT, false, vertexSize * 4, offset * 4);
    offset += size;
  }
  gl.useProgram(program);
  gl.uniform3fv(location('lightDirection'), lightDirection);

  for (const name of ['floor', 'ground', 'raised', 'texture', 'wall', 'wallShadow']) {
    gl.uniform3fv(location(name === 'texture' ? 'untextured' : name), rgba(TERRAIN_BASE[name]).slice(0, 3));
  }
  gl.uniform4fv(location('guide'), rgba(TERRAIN_BASE.grid));
  gl.uniform3fv(location('fogColor'), rgba(TERRAIN_BASE.fog).slice(0, 3));

  const texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255]));
  gl.generateMipmap(gl.TEXTURE_2D);

  const quadOrder = [0, 1, 2, 0, 2, 3];
  const uv = [[0, 0], [1, 0], [1, 1], [0, 1]];
  const clearColor = [0, 0, 0, 0];
  let count = 0;
  let exteriorStart = 0;
  let hasTexture = false;

  function setMap(board) {
    hasTexture = false;
    const data = [];
    const exteriorVertices = [];
    function addQuad(target, points, face, fill, border, contact = clearColor) {
      for (const corner of quadOrder) {
        target.push(...points[corner], ...uv[corner], ...fill, ...border, ...face, ...contact);
      }
    }

    const { width, height, tiles } = board;
    addQuad(data, [[0, 0, 0], [width, 0, 0], [width, height, 0], [0, height, 0]], [2, 0, 0], clearColor, clearColor);
    for (const { x, y, renderLevel, style, walls, contact } of tiles) {
      const fill = rgba(style.fill);
      const border = rgba(style.border);
      const top = [[x, y, renderLevel], [x + 1, y, renderLevel], [x + 1, y + 1, renderLevel], [x, y + 1, renderLevel]];
      addQuad(data, top, [0, 0, 0], fill, border, contact);
      for (const { a, b, bottom, top: topLevel, exterior, dx, dy, tint } of walls) {
        const wallColor = tint ? rgba(tint.fill) : clearColor;
        const target = exterior ? exteriorVertices : data;
        addQuad(target, [[...a, topLevel], [...b, topLevel], [...b, bottom], [...a, bottom]],
          [exterior ? 3 : 1, dx, dy], wallColor, clearColor);
      }
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    exteriorStart = data.length / vertexSize;
    const vertices = new Float32Array(data.concat(exteriorVertices));
    gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STATIC_DRAW);
    count = vertices.length / vertexSize;
  }

  function setImage(image) {
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
    gl.generateMipmap(gl.TEXTURE_2D);
    hasTexture = true;
  }

  function draw(board, scene, options, reveals, w, h, dpr) {
    const pixelWidth = Math.round(w * dpr);
    const pixelHeight = Math.round(h * dpr);
    if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
      canvas.width = pixelWidth;
      canvas.height = pixelHeight;
    }
    gl.viewport(0, 0, pixelWidth, pixelHeight);
    gl.clearColor(0, 0, 0, 0);
    gl.depthMask(true);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.useProgram(program);
    gl.bindVertexArray(geometry);
    gl.bindTexture(gl.TEXTURE_2D, texture);

    const { view, heightScale, perspectiveStrength, textureOpacity, lightStrength, fogStrength, screen } = scene;
    const { width, height } = board;
    const [centerX, centerY, scale] = screen;
    gl.uniform2f(location('mapSize'), width, height);
    gl.uniform3fv(location('pivot'), view.pivot);
    gl.uniform4fv(location('angles'), view.angles);
    gl.uniform2f(location('perspective'), perspectiveStrength, view.distance);
    gl.uniform4f(location('screen'), 2 * scale / w, 2 * scale / h, 2 * centerX / w - 1, 1 - 2 * centerY / h);
    gl.uniform1f(location('rise'), heightScale);
    gl.uniform2fv(location('facing'), view.facing);
    gl.uniform2f(location('eye'), view.eye?.[0] ?? 0, view.eye?.[1] ?? 0);
    gl.uniform1i(location('isPerspective'), Number(Boolean(view.eye)));
    gl.uniform1i(location('hasTexture'), Number(hasTexture));
    gl.uniform1f(location('textureOpacity'), textureOpacity);
    gl.uniform1f(location('lightStrength'), lightStrength);
    gl.uniform1f(location('fogStrength'), fogStrength);
    gl.uniform2f(location('fogRange'), board.floorLevel, board.fogTop);
    gl.uniform1i(location('grid'), Number(options.grid));
    gl.uniform1f(location('alpha'), options.alpha);

    const visibleReveals = reveals.slice(0, MAX_REVEALS);
    gl.uniform1i(location('revealCount'), visibleReveals.length);
    if (visibleReveals.length) {
      gl.uniform4fv(location('reveals[0]'), visibleReveals.flatMap(({ position, opening }) => [
        position[0] * dpr, pixelHeight - opening.y * dpr, opening.radius * dpr, position[3],
      ]));
      gl.uniform1fv(location('revealLevels[0]'), visibleReveals.map(({ renderLevel }) => renderLevel));
    }
    gl.uniform1i(location('texture'), 0);

    if (board.floorLevel === 0 || heightScale === 0) {
      gl.disable(gl.DEPTH_TEST);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
    }
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    const foggedExterior = fogStrength > 0 && count > exteriorStart;
    const terrainEnd = foggedExterior ? exteriorStart : count;
    gl.drawArrays(gl.TRIANGLES, 6, terrainEnd - 6);
    if (foggedExterior) {
      gl.depthFunc(gl.LEQUAL);
      gl.depthMask(false);
      gl.enable(gl.BLEND);
      gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.drawArrays(gl.TRIANGLES, exteriorStart, count - exteriorStart);
      gl.disable(gl.BLEND);
    }
  }

  return { setMap, setImage, draw };
}
