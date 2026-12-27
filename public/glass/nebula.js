const canvas = document.querySelector('#nebula');
const motion = matchMedia('(prefers-reduced-motion: reduce)');
let enabled = false;
let draw;
let frame;
let lastPaint = 0;
let time = 0;

const vertex = `
  attribute vec2 position;
  varying vec2 uv;
  void main() {
    uv = position * 0.5 + 0.5;
    gl_Position = vec4(position, 0.0, 1.0);
  }
`;

const fragment = `
  precision mediump float;
  varying vec2 uv;
  uniform vec2 aspect;
  uniform float time;
  uniform float light;

  void main() {
    vec2 p = (uv - 0.5) * aspect;
    vec2 q = p * 2.8;
    float haze = 0.0;
    float weight = 0.5;
    for (int i = 0; i < 4; i++) {
      q += 0.65 * sin(q.yx + vec2(time, -time * 0.73));
      haze += weight * sin(q.x + q.y * 0.72 + time);
      q = mat2(1.51, 1.03, -1.03, 1.51) * q + vec2(1.5, 2.5);
      weight *= 0.5;
    }
    float band = p.y + p.x * 0.42 + 0.3 * haze - 0.12 * sin(time);
    float cloud = exp(-6.0 * band * band) * (0.56 + haze * 0.48);
    vec3 mint = mix(vec3(0.02, 0.29, 0.23), vec3(0.22, 0.74, 0.44), 0.5 + haze * 0.5);
    gl_FragColor = vec4(mint, cloud * mix(0.64, 0.4, light));
  }
`;

function createRenderer() {
  const gl = canvas.getContext('webgl', {
    alpha: true,
    premultipliedAlpha: false,
    depth: false,
    antialias: false,
    powerPreference: 'low-power',
  });
  if (!gl || gl.isContextLost()) return null;

  const program = gl.createProgram();
  for (const [type, source] of [
    [gl.VERTEX_SHADER, vertex],
    [gl.FRAGMENT_SHADER, fragment],
  ]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }

  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    console.warn('Animated canvas unavailable', gl.getProgramInfoLog(program));
    gl.deleteProgram(program);
    return null;
  }
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const position = gl.getAttribLocation(program, 'position');
  gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
  gl.enableVertexAttribArray(position);
  const aspect = gl.getUniformLocation(program, 'aspect');
  const clock = gl.getUniformLocation(program, 'time');
  const light = gl.getUniformLocation(program, 'light');

  return () => {
    // 雾层通过玻璃模糊后不需要设备像素级分辨率。
    const scale = Math.min(1, 520 / Math.max(innerWidth, innerHeight));
    const w = Math.max(1, Math.round(innerWidth * scale));
    const h = Math.max(1, Math.round(innerHeight * scale));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
      gl.viewport(0, 0, w, h);
    }
    const side = Math.min(w, h);
    gl.uniform2f(aspect, w / side, h / side);
    gl.uniform1f(clock, time);
    gl.uniform1f(light, document.documentElement.dataset.theme === 'light' ? 1 : 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };
}

function tick(now) {
  if (now - lastPaint >= 1000 / 24) {
    time += Math.min(now - lastPaint, 100) * 0.00016;
    lastPaint = now;
    draw();
  }
  frame = requestAnimationFrame(tick);
}

function sync() {
  cancelAnimationFrame(frame);
  canvas.hidden = true;
  if (!enabled || motion.matches || document.hidden) return;
  draw ??= createRenderer();
  if (!draw) return;
  canvas.hidden = false;
  frame = requestAnimationFrame(tick);
}

canvas.addEventListener('webglcontextlost', (event) => {
  event.preventDefault();
  cancelAnimationFrame(frame);
  canvas.hidden = true;
  draw = null;
});
canvas.addEventListener('webglcontextrestored', sync);
motion.addEventListener('change', sync);
document.addEventListener('visibilitychange', sync);

export function animate(value) {
  enabled = value;
  sync();
}
