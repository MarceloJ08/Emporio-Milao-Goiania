import { vertexSource, fragmentSource } from './materials.js';
import { buildEntrance } from './geometry.js';

const nextFrame = () => new Promise(resolve => requestAnimationFrame(resolve));

export async function prepareFilm(canvas, photo, mark, room, portrait, signal) {
  const gl = canvas.getContext('webgl2', {
    alpha: true, antialias: true, premultipliedAlpha: true, depth: true, stencil: false,
    powerPreference: 'default', preserveDrawingBuffer: false
  });
  if (!gl) throw new Error('graphics-unavailable');
  const textures = [];
  const program = gl.createProgram();
  const buffer = gl.createBuffer();
  const vao = gl.createVertexArray();
  function dispose() {
    for (const texture of textures) gl.deleteTexture(texture);
    gl.deleteBuffer(buffer);
    gl.deleteVertexArray(vao);
    gl.deleteProgram(program);
    // Return the backing store as well as the photographic textures after every exit.
    canvas.width = canvas.height = 1;
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
  signal.addEventListener('abort', dispose, {once: true});
  const parallel = gl.getExtension('KHR_parallel_shader_compile');
  for (const [type, source] of [[gl.VERTEX_SHADER,vertexSource],[gl.FRAGMENT_SHADER,fragmentSource]]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if (parallel) {
    while (!signal.aborted && !gl.isContextLost() && !gl.getProgramParameter(program,parallel.COMPLETION_STATUS_KHR)) await nextFrame();
  }
  signal.throwIfAborted();
  if (!gl.getProgramParameter(program,gl.LINK_STATUS)) throw new Error('shader-unavailable');
  const mesh = buildEntrance(canvas.clientWidth,canvas.clientHeight,photo,portrait);
  const pixelBudget = portrait ? 2600000 : 1900000;
  const dpr = Math.min(devicePixelRatio, portrait ? 3 : 2, Math.sqrt(pixelBudget / (mesh.width * mesh.height)));
  canvas.width = Math.round(mesh.width*dpr);
  canvas.height = Math.round(mesh.height*dpr);
  gl.viewport(0,0,canvas.width,canvas.height);
  gl.useProgram(program);
  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER,buffer);
  gl.bufferData(gl.ARRAY_BUFFER,mesh.vertices,gl.STATIC_DRAW);
  const stride = 7 * Float32Array.BYTES_PER_ELEMENT;
  for (const [name,components,offset] of [['position',3,0],['uv',2,3],['material',1,5],['leaf',1,6]]) {
    const location = gl.getAttribLocation(program,name);
    gl.enableVertexAttribArray(location);
    gl.vertexAttribPointer(location,components,gl.FLOAT,false,stride,offset*4);
  }
  const uniform = name => gl.getUniformLocation(program,name);
  const angleLoc = uniform('angles'), lensLoc = uniform('lens');
  const engravingLoc = uniform('engraving'), gapLoc = uniform('gap');
  gl.uniform2f(uniform('viewport'),mesh.width,mesh.height);
  gl.uniform2f(uniform('resolution'),canvas.width,canvas.height);
  gl.uniform4fv(uniform('markBox'),mesh.markBox);
  gl.uniform1f(uniform('hinge'),mesh.hinge);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
  let unit = 0;
  for (const [name,image] of [['timber',photo],['hallmark',mark],['cellar',room]]) {
    const texture = gl.createTexture();
    textures.push(texture);
    gl.activeTexture(gl.TEXTURE0+unit);
    gl.bindTexture(gl.TEXTURE_2D,texture);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
    gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,image);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.uniform1i(uniform(name),unit++);
  }
  gl.enable(gl.DEPTH_TEST);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE,gl.ONE_MINUS_SRC_ALPHA);
  gl.clearColor(0,0,0,0);
  if (gl.getError() !== gl.NO_ERROR) throw new Error('texture-unavailable');
  const count = mesh.vertices.length / 7;
  // Distance of the inner, rear corner of each lock stile from the optical axis.
  function projectedEdge(angle, eye) {
    const s = Math.sin(angle), c = Math.cos(angle);
    const x = mesh.hinge*(1-c) - mesh.thickness*s;
    const z = mesh.hinge*s - mesh.thickness*c;
    if (eye <= z) return 3;
    return Math.min(3,Math.max(0,2*x*mesh.focal / ((eye-z)*mesh.width)));
  }
  function render(state) {
    const left = state.left*Math.PI/180, right = state.right*Math.PI/180;
    const distance = mesh.travel*(state.approach+state.crossing);
    const eye = mesh.focal-distance;
    gl.uniform2f(angleLoc,left,right);
    gl.uniform2f(lensLoc,mesh.focal,distance);
    gl.uniform2f(engravingLoc,state.exposure,state.reflection);
    gl.uniform2f(gapLoc,projectedEdge(left,eye),projectedEdge(right,eye));
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.drawArrays(gl.TRIANGLES,0,count);
    return (mesh.rearDistance-mesh.travel)/(mesh.rearDistance-distance);
  }

  async function warm() {
    // Texture uploads and the first draw are asynchronous GPU work. Two rAFs alone
    // can still present the first moving frame while the driver is compiling it.
    const fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    if (!fence) throw new Error('graphics-unavailable');
    gl.flush();
    try {
      let status;
      do {
        await nextFrame();
        signal.throwIfAborted();
        status = gl.clientWaitSync(fence, 0, 0);
        if (status === gl.WAIT_FAILED) throw new Error('graphics-unavailable');
      } while (status === gl.TIMEOUT_EXPIRED);
    } finally {
      if (!signal.aborted) gl.deleteSync(fence);
    }
  }

  return {render, warm};
}
