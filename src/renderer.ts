import { seasonalBlend, solarPosition } from './solar';
import type { MapView } from './map-view';

const WIDTH = 1440;
const HEIGHT = WIDTH / 2;
const RAD = Math.PI / 180;
const PROFILE_WIDTHS = [1440, 1920, 2560, 3200, 3840];
const FAST_GPU_MS = 22;
const MAX_GPU_MS = 70;
const OCEAN_COAST = [38, 112, 132];
const OCEAN_SHELF = [18, 75, 103];
const OCEAN_DEPTH = [6, 39, 67];
const latSin = Float64Array.from({ length: HEIGHT }, (_, y) => Math.sin((90 - (y + 0.5) * 180 / HEIGHT) * RAD));
const latCos = Float64Array.from(latSin, (sine) => Math.sqrt(Math.max(0, 1 - sine * sine)));
const longitudes = Float64Array.from({ length: WIDTH }, (_, x) => (-180 + (x + 0.5) * 360 / WIDTH) * RAD);

function context(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('A 2D canvas is unavailable. Try enabling browser graphics support.');
  return ctx;
}

interface GpuBackend {
  gl: WebGL2RenderingContext;
  program: WebGLProgram;
  textureA: WebGLUniformLocation | null;
  textureB: WebGLUniformLocation | null;
  nightTexture: WebGLUniformLocation | null;
  reliefTexture: WebGLUniformLocation | null;
  resolution: WebGLUniformLocation | null;
  shift: WebGLUniformLocation | null;
  invZoom: WebGLUniformLocation | null;
  centerLatitude: WebGLUniformLocation | null;
  sunOffset: WebGLUniformLocation | null;
  sinDeclination: WebGLUniformLocation | null;
  cosDeclination: WebGLUniformLocation | null;
  blend: WebGLUniformLocation | null;
  brightness: WebGLUniformLocation | null;
  lights: WebGLUniformLocation | null;
  relief: WebGLUniformLocation | null;
  placeholder: WebGLTexture;
  widths: number[];
  targetIndex: number;
  profileIndex: number;
}

const VERTEX_SHADER = `#version 300 es
void main() {
  vec2 position = gl_VertexID == 0 ? vec2(-1.0, -1.0)
    : gl_VertexID == 1 ? vec2(3.0, -1.0) : vec2(-1.0, 3.0);
  gl_Position = vec4(position, 0.0, 1.0);
}`;

const FRAGMENT_SHADER = `#version 300 es
precision highp float;
uniform sampler2D u_textureA;
uniform sampler2D u_textureB;
uniform sampler2D u_nightTexture;
uniform sampler2D u_reliefTexture;
uniform vec2 u_resolution;
uniform float u_shift;
uniform float u_invZoom;
uniform float u_centerLatitude;
uniform float u_sunOffset;
uniform float u_sinDeclination;
uniform float u_cosDeclination;
uniform float u_blend;
uniform float u_brightness;
uniform bool u_lights;
uniform bool u_relief;
out vec4 outColor;
void main() {
  const float PI = 3.141592653589793;
  vec2 offset = (gl_FragCoord.xy / u_resolution - 0.5) * u_invZoom;
  vec2 uv = vec2(fract(0.5 + offset.x + u_shift), 0.5 + offset.y + u_centerLatitude);
  vec3 first = texture(u_textureA, uv).rgb;
  vec3 second = texture(u_textureB, uv).rgb;
  float latitude = (offset.y + u_centerLatitude) * PI;
  float longitude = offset.x * (2.0 * PI) + u_sunOffset;
  float sine = sin(latitude) * u_sinDeclination
    + cos(latitude) * u_cosDeclination * cos(longitude);
  float t = clamp((sine + 0.105) / 0.157, 0.0, 1.0);
  float daylight = t * t * (3.0 - 2.0 * t);
  float surfaceLight = u_brightness + (1.0 - u_brightness) * daylight;
  vec3 color = mix(first, second, u_blend);
  if (u_relief) {
    vec2 texel = 1.0 / vec2(textureSize(u_reliefTexture, 0));
    vec4 reliefSample = texture(u_reliefTexture, uv);
    float depth = reliefSample.r;
    float shallowMix = min(1.0, depth * 4.0);
    float deepMix = max(0.0, (depth - 0.25) / 0.75);
    float west = texture(u_reliefTexture, vec2(fract(uv.x - texel.x), uv.y)).r;
    float east = texture(u_reliefTexture, vec2(fract(uv.x + texel.x), uv.y)).r;
    float north = texture(u_reliefTexture, vec2(uv.x, min(1.0, uv.y + texel.y))).r;
    float south = texture(u_reliefTexture, vec2(uv.x, max(0.0, uv.y - texel.y))).r;
    float shade = clamp(0.96 + (west - east + south - north) * 0.18, 0.86, 1.08);
    vec3 ocean = mix(vec3(38.0, 112.0, 132.0), vec3(18.0, 75.0, 103.0), shallowMix);
    ocean = mix(ocean, vec3(6.0, 39.0, 67.0), deepMix) * shade / 255.0;
    color = mix(color, ocean, reliefSample.a);
  }
  color *= surfaceLight;
  if (u_lights) color += texture(u_nightTexture, uv).rgb * (1.0 - daylight) * 0.9;
  outColor = vec4(min(color, 1.0), 1.0);
}`;

function compileShader(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) throw new Error('WebGL could not create a shader.');
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const message = gl.getShaderInfoLog(shader);
    gl.deleteShader(shader);
    throw new Error(`WebGL shader compilation failed: ${message || 'unknown error'}`);
  }
  return shader;
}

function createGpuBackend(canvas: HTMLCanvasElement): GpuBackend | undefined {
  const gl = canvas.getContext('webgl2', {
    alpha: false,
    antialias: false,
    powerPreference: 'high-performance',
    preserveDrawingBuffer: true,
  });
  if (!gl) return undefined;
  const vertex = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER);
  const fragment = compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER);
  const program = gl.createProgram();
  if (!program) throw new Error('WebGL could not create a render program.');
  gl.attachShader(program, vertex);
  gl.attachShader(program, fragment);
  gl.linkProgram(program);
  gl.deleteShader(vertex);
  gl.deleteShader(fragment);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const message = gl.getProgramInfoLog(program);
    gl.deleteProgram(program);
    throw new Error(`WebGL program linking failed: ${message || 'unknown error'}`);
  }
  const placeholder = gl.createTexture();
  if (!placeholder) throw new Error('WebGL could not create a placeholder texture.');
  gl.bindTexture(gl.TEXTURE_2D, placeholder);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 0]));
  const limits = gl.getParameter(gl.MAX_VIEWPORT_DIMS) as Int32Array;
  const maxWidth = Math.min(3840, limits[0], limits[1] * 2, gl.getParameter(gl.MAX_RENDERBUFFER_SIZE) as number);
  const widths = PROFILE_WIDTHS.filter((width) => width <= maxWidth);
  if (widths.length === 0) widths.push(Math.max(2, Math.floor(maxWidth / 2) * 2));
  const locations = (name: string) => gl.getUniformLocation(program, name);
  return {
    gl, program,
    textureA: locations('u_textureA'),
    textureB: locations('u_textureB'),
    nightTexture: locations('u_nightTexture'),
    reliefTexture: locations('u_reliefTexture'),
    resolution: locations('u_resolution'),
    shift: locations('u_shift'),
    invZoom: locations('u_invZoom'),
    centerLatitude: locations('u_centerLatitude'),
    sunOffset: locations('u_sunOffset'),
    sinDeclination: locations('u_sinDeclination'),
    cosDeclination: locations('u_cosDeclination'),
    blend: locations('u_blend'),
    brightness: locations('u_brightness'),
    lights: locations('u_lights'),
    relief: locations('u_relief'),
    placeholder,
    widths,
    targetIndex: 0,
    profileIndex: 0,
  };
}

export class EarthRenderer {
  private readonly ctx: CanvasRenderingContext2D | undefined;
  private readonly frame: ImageData | undefined;
  private gpu: GpuBackend | undefined;
  private readonly textures = new Map<number, Promise<Uint8ClampedArray>>();
  private readonly gpuTextures = new Map<number, Promise<WebGLTexture>>();
  private oceanRelief: Promise<Uint8ClampedArray> | undefined;
  private generation = 0;

  constructor(private readonly canvas: HTMLCanvasElement) {
    canvas.width = WIDTH;
    canvas.height = HEIGHT;
    this.gpu = createGpuBackend(canvas);
    if (this.gpu) return;
    this.ctx = context(canvas);
    this.frame = new ImageData(WIDTH, HEIGHT);
  }

  get qualityLabel(): string {
    return this.gpu ? `WebGL 2 · ${this.canvas.width} × ${this.canvas.height}`
      : `Canvas 2D · ${WIDTH} × ${HEIGHT}`;
  }

  restore() {
    if (!this.gpu) return;
    this.generation++;
    this.gpuTextures.clear();
    this.currentGpuTextures = [];
    this.gpu = createGpuBackend(this.canvas);
    if (!this.gpu) throw new Error('WebGL 2 could not be restored.');
  }

  private async gpuTexture(key: number, path: string, label: string): Promise<WebGLTexture> {
    const existing = this.gpuTextures.get(key);
    if (existing) return existing;
    const gl = this.gpu!.gl;
    const task = (async () => {
      const response = await fetch(`${import.meta.env.BASE_URL}textures/${path}`);
      if (!response.ok) throw new Error(`${label} could not be loaded (${response.status}). Reconnect and reload.`);
      // WebGL ignores UNPACK_FLIP_Y_WEBGL for ImageBitmap uploads.
      const image = await createImageBitmap(await response.blob(), { imageOrientation: 'flipY' });
      const texture = gl.createTexture();
      if (!texture) {
        image.close();
        throw new Error('WebGL could not allocate a texture. Try a lower display resolution.');
      }
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      image.close();
      return texture;
    })();
    this.gpuTextures.set(key, task);
    task.catch(() => { if (this.gpuTextures.get(key) === task) this.gpuTextures.delete(key); });
    return task;
  }

  private targetProfile() {
    const gpu = this.gpu!;
    const pixelsWide = Math.max(1440, Math.min(3840, Math.ceil((this.canvas.clientWidth || WIDTH) * window.devicePixelRatio)));
    const target = gpu.widths.findIndex((width) => width >= pixelsWide);
    return target < 0 ? gpu.widths.length - 1 : target;
  }

  private renderGpu(date: Date, view: MapView, blend: number, brightness: number, lights: boolean, relief: boolean) {
    const gpu = this.gpu!;
    const { gl } = gpu;
    const sun = solarPosition(date);
    gl.useProgram(gpu.program);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.currentGpuTextures[0]);
    gl.uniform1i(gpu.textureA, 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.currentGpuTextures[1]);
    gl.uniform1i(gpu.textureB, 1);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, lights ? this.currentGpuTextures[2] : gpu.placeholder);
    gl.uniform1i(gpu.nightTexture, 2);
    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D, relief ? this.currentGpuTextures[3] : gpu.placeholder);
    gl.uniform1i(gpu.reliefTexture, 3);
    gl.uniform1f(gpu.shift, view.longitude / 360);
    gl.uniform1f(gpu.invZoom, 1 / view.zoom);
    gl.uniform1f(gpu.centerLatitude, view.latitude / 180);
    gl.uniform1f(gpu.sunOffset, (view.longitude - sun.longitude) * RAD);
    gl.uniform1f(gpu.sinDeclination, Math.sin(sun.latitude * RAD));
    gl.uniform1f(gpu.cosDeclination, Math.cos(sun.latitude * RAD));
    gl.uniform1f(gpu.blend, blend);
    gl.uniform1f(gpu.brightness, brightness);
    gl.uniform1i(gpu.lights, Number(lights));
    gl.uniform1i(gpu.relief, Number(relief));
    gpu.targetIndex = this.targetProfile();
    let profile = Math.min(gpu.profileIndex, gpu.targetIndex);
    for (let attempt = 0; attempt < gpu.widths.length + 1; attempt++) {
      const width = gpu.widths[profile];
      const height = width / 2;
      if (this.canvas.width !== width || this.canvas.height !== height) {
        this.canvas.width = width;
        this.canvas.height = height;
      }
      gl.viewport(0, 0, width, height);
      if (gl.drawingBufferWidth !== width || gl.drawingBufferHeight !== height) {
        if (profile > 0) { profile--; continue; }
        throw new Error('Graphics hardware could not allocate the minimum render profile.');
      }
      gl.uniform2f(gpu.resolution, width, height);
      gl.finish();
      const start = performance.now();
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.finish();
      const elapsed = performance.now() - start;
      if (elapsed > MAX_GPU_MS && profile > 0) { profile--; continue; }
      if (elapsed < FAST_GPU_MS && profile < gpu.targetIndex) { profile++; continue; }
      break;
    }
    gpu.profileIndex = profile;
  }

  private currentGpuTextures: WebGLTexture[] = [];

  private async drawGpu(
    date: Date, view: MapView, lights: boolean, brightness: number, oceanRelief: boolean, generation: number,
  ): Promise<boolean> {
    const blend = seasonalBlend(date);
    const loaded = await Promise.all([
      this.gpuTexture(blend.first, `${String(blend.first).padStart(2, '0')}.jpg`, 'Earth texture'),
      this.gpuTexture(blend.second, `${String(blend.second).padStart(2, '0')}.jpg`, 'Earth texture'),
      lights ? this.gpuTexture(0, 'night.jpg', 'Night lights') : Promise.resolve(this.gpu!.placeholder),
      oceanRelief ? this.gpuTexture(-1, 'ocean-relief.png', 'NOAA ocean relief')
        : Promise.resolve(this.gpu!.placeholder),
    ]).catch((cause: unknown) => {
      if (generation !== this.generation) return null;
      throw cause;
    });
    if (!loaded || generation !== this.generation) return false;
    const [first, second, night, relief] = loaded;
    this.currentGpuTextures = [first, second, night, relief];
    this.renderGpu(date, view, blend.mix, brightness, lights, oceanRelief);
    for (const [key, task] of this.gpuTextures) {
      if (key > 0 && key !== blend.first && key !== blend.second) {
        this.gpuTextures.delete(key);
        void task.then((texture) => this.gpu!.gl.deleteTexture(texture));
      }
    }
    return true;
  }

  private texture(month: number): Promise<Uint8ClampedArray> {
    const existing = this.textures.get(month);
    if (existing) return existing;
    const task = (async () => {
      const path = `${import.meta.env.BASE_URL}textures/${month === 0 ? 'night' : String(month).padStart(2, '0')}.jpg`;
      const response = await fetch(path);
      if (!response.ok) throw new Error(`Earth texture could not be loaded (${response.status}). Reconnect and reload.`);
      const image = await createImageBitmap(await response.blob());
      const canvas = document.createElement('canvas');
      canvas.width = WIDTH;
      canvas.height = HEIGHT;
      const ctx = context(canvas);
      ctx.drawImage(image, 0, 0, WIDTH, HEIGHT);
      image.close();
      return ctx.getImageData(0, 0, WIDTH, HEIGHT).data;
    })();
    this.textures.set(month, task);
    task.catch(() => this.textures.delete(month));
    return task;
  }

  private reliefTexture(): Promise<Uint8ClampedArray> {
    if (!this.oceanRelief) {
      const task = (async () => {
        const response = await fetch(`${import.meta.env.BASE_URL}textures/ocean-relief.png`);
        if (!response.ok) throw new Error(`NOAA ocean relief could not be loaded (${response.status}). Reconnect and reload.`);
        const image = await createImageBitmap(await response.blob());
        const canvas = document.createElement('canvas');
        canvas.width = WIDTH;
        canvas.height = HEIGHT;
        const ctx = context(canvas);
        ctx.drawImage(image, 0, 0, WIDTH, HEIGHT);
        image.close();
        return ctx.getImageData(0, 0, WIDTH, HEIGHT).data;
      })();
      this.oceanRelief = task;
      task.catch(() => { if (this.oceanRelief === task) this.oceanRelief = undefined; });
    }
    return this.oceanRelief;
  }

  async draw(date: Date, view: MapView, lights: boolean, brightness: number, oceanRelief = true): Promise<boolean> {
    const generation = ++this.generation;
    if (this.gpu) return this.drawGpu(date, view, lights, brightness, oceanRelief, generation);
    const blend = seasonalBlend(date);
    const loaded = await Promise.all([
      this.texture(blend.first), this.texture(blend.second), lights ? this.texture(0) : null,
      oceanRelief ? this.reliefTexture() : null,
    ]).catch((cause: unknown) => {
      if (generation !== this.generation) return null;
      throw cause;
    });
    if (!loaded) return false;
    const [first, second, night, relief] = loaded;
    if (generation !== this.generation) return false;
    for (const month of this.textures.keys()) {
      if (month !== 0 && month !== blend.first && month !== blend.second) this.textures.delete(month);
    }
    const sun = solarPosition(date);
    const sinDec = Math.sin(sun.latitude * RAD);
    const cosDec = Math.cos(sun.latitude * RAD);
    const sunOffset = (view.longitude - sun.longitude) * RAD;
    const lonCos = Float64Array.from(longitudes, (longitude) => Math.cos(longitude / view.zoom + sunOffset));
    const textureX0 = new Int32Array(WIDTH);
    const textureX1 = new Int32Array(WIDTH);
    const textureMix = new Float32Array(WIDTH);
    const textureShift = (0.5 + view.longitude / 360) * WIDTH - 0.5;
    for (let x = 0; x < WIDTH; x++) {
      const sample = (x + 0.5 - WIDTH / 2) / view.zoom + textureShift;
      const sourceX = ((sample % WIDTH) + WIDTH) % WIDTH;
      textureX0[x] = Math.floor(sourceX);
      textureX1[x] = (textureX0[x] + 1) % WIDTH;
      textureMix[x] = sourceX - textureX0[x];
    }
    const frame = this.frame!;
    const output = frame.data;
    for (let y = 0; y < HEIGHT; y++) {
      const textureRow = 0.5 - view.latitude / 180 + ((y + 0.5) / HEIGHT - 0.5) / view.zoom;
      const sourceY = Math.min(HEIGHT - 1, Math.max(0, Math.floor(textureRow * HEIGHT)));
      const latitude = (0.5 - textureRow) * Math.PI;
      const a = (view.zoom === 1 ? latSin[y] : Math.sin(latitude)) * sinDec;
      const b = (view.zoom === 1 ? latCos[y] : Math.cos(latitude)) * cosDec;
      for (let x = 0; x < WIDTH; x++) {
        const index = (y * WIDTH + x) * 4;
        const source = (sourceY * WIDTH + textureX0[x]) * 4;
        const nextSource = (sourceY * WIDTH + textureX1[x]) * 4;
        const reliefMix = relief
          ? (relief[source + 3] * (1 - textureMix[x]) + relief[nextSource + 3] * textureMix[x]) / 255
          : 0;
        const depth = relief
          ? (relief[source] * (1 - textureMix[x]) + relief[nextSource] * textureMix[x]) / 255
          : 0;
        const sine = a + b * lonCos[x];
        const t = Math.max(0, Math.min(1, (sine + 0.105) / 0.157));
        const daylight = t * t * (3 - 2 * t);
        const surfaceLight = brightness + (1 - brightness) * daylight;
        const shallowMix = Math.min(1, depth * 4);
        const deepMix = Math.max(0, (depth - 0.25) / 0.75);
        const west = relief ? relief[(sourceY * WIDTH + (textureX0[x] + WIDTH - 1) % WIDTH) * 4] / 255 : 0;
        const east = relief ? relief[(sourceY * WIDTH + (textureX0[x] + 1) % WIDTH) * 4] / 255 : 0;
        const north = relief ? relief[(Math.max(0, sourceY - 1) * WIDTH + textureX0[x]) * 4] / 255 : 0;
        const south = relief ? relief[(Math.min(HEIGHT - 1, sourceY + 1) * WIDTH + textureX0[x]) * 4] / 255 : 0;
        const reliefShade = Math.max(0.86, Math.min(1.08, 0.96 + (west - east + south - north) * 0.18));
        for (let channel = 0; channel < 3; channel++) {
          const firstColor = first[source + channel] * (1 - textureMix[x]) + first[nextSource + channel] * textureMix[x];
          const secondColor = second[source + channel] * (1 - textureMix[x]) + second[nextSource + channel] * textureMix[x];
          let color = firstColor * (1 - blend.mix) + secondColor * blend.mix;
          if (relief && reliefMix > 0.5) {
            const coast = OCEAN_COAST[channel];
            const shelf = OCEAN_SHELF[channel];
            const deep = OCEAN_DEPTH[channel];
            const oceanColor = (coast * (1 - shallowMix) + shelf * shallowMix) * (1 - deepMix)
              + deep * deepMix;
            color = color * (1 - reliefMix) + oceanColor * reliefShade * reliefMix;
          }
          const nightColor = night
            ? night[source + channel] * (1 - textureMix[x]) + night[nextSource + channel] * textureMix[x]
            : 0;
          output[index + channel] = Math.min(255, color * surfaceLight + nightColor * (1 - daylight) * 0.9);
        }
        output[index + 3] = 255;
      }
    }
    this.ctx!.putImageData(frame, 0, 0);
    return true;
  }
}
