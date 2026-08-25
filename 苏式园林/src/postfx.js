// ============================================================================
// postfx.js —— 后处理链：场景 → HDR RT → 泛光(mip 链) → ACES 调色+颗粒+暗角。
// 同时接管 scene.fog（标准材质用 Three 雾，自定义材质用各自 GLSL_FOG，避免双雾）。
// ============================================================================
import * as THREE from 'three';
import { U, pick } from './uniforms.js';

let renderer, scene, camera, quad, camO;
let sceneRT, brightRT, b1, b2, b3;
let brightMat, blurMats, finalMat;
let fog;

// 全屏大三角形（带 uv：(-1,-1)->(0,0), (3,-1)->(2,0), (-1,3)->(0,2)）
// 注意：着色器用到 uv，几何必须提供该属性，否则 VALIDATE_STATUS 失败。
const TRI = new THREE.BufferGeometry();
TRI.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
TRI.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 2, 0, 0, 2], 2));

function makeRT(w, h) {
  return new THREE.WebGLRenderTarget(Math.max(2, w | 0), Math.max(2, h | 0), {
    type: THREE.HalfFloatType,
    depthBuffer: true,
    colorSpace: THREE.LinearSRGBColorSpace,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
  });
}

const VERT = /* glsl */ `
  varying vec2 vUv;
  void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

function fs(source) {
  return /* glsl */ `
    precision highp float;
    varying vec2 vUv;
    ${source}
  `;
}

const BRIGHT_FS = fs(`
  uniform sampler2D tScene;
  void main(){
    vec3 c = texture2D(tScene, vUv).rgb;
    float l = dot(c, vec3(0.299, 0.587, 0.114));
    float k = smoothstep(0.55, 0.85, l);          // 软阈值
    gl_FragColor = vec4(c * k, 1.0);
  }
`);

const BLUR_FS = fs(`
  uniform sampler2D tSrc;
  uniform vec2 uTexel;
  void main(){
    vec3 s = texture2D(tSrc, vUv).rgb;
    vec3 acc = s * 0.227027;
    vec2 off[4];
    off[0] = vec2(1.384615, 0.0); off[1] = vec2(-1.384615, 0.0);
    off[2] = vec2(0.0, 1.384615); off[3] = vec2(0.0, -1.384615);
    for (int i = 0; i < 4; i++) {
      acc += texture2D(tSrc, vUv + off[i] * uTexel).rgb * 0.1945946;
    }
    gl_FragColor = vec4(acc, 1.0);
  }
`);

const FINAL_FS = fs(`
  uniform sampler2D tScene;
  uniform sampler2D tB1;
  uniform sampler2D tB2;
  uniform sampler2D tB3;
  uniform float uExposure;
  uniform float uSaturation;
  uniform float uBloomK;
  uniform float uGrain;
  uniform float uVignette;

  vec3 aces(vec3 x){
    return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
  }
  // 影调：Reinhard 软肩 + 混合原线性保高光 —— 替代被跳过的 ACES（原 ACES 把
  // 中灰压到死黑），亮部柔收不刺眼、暗部提亮不压抑，整体更通透鲜亮。
  vec3 filmic(vec3 x){
    return mix(x / (x + 0.6), x, 0.35);
  }
  vec3 lin2srgb(vec3 c){ return pow(max(c, vec3(0.0)), vec3(1.0 / 2.2)); }

  void main(){
    vec3 sc = texture2D(tScene, vUv).rgb * uExposure;
    vec3 bl = (texture2D(tB1, vUv).rgb
             + texture2D(tB2, vUv).rgb * 0.7
             + texture2D(tB3, vUv).rgb * 0.45) * uBloomK;
    vec3 c = sc + bl;
    c = filmic(c);
    // 饱和度
    float l = dot(c, vec3(0.299, 0.587, 0.114));
    c = mix(vec3(l), c, uSaturation);
    // 暗角
    vec2 d = vUv - 0.5;
    c *= 1.0 - uVignette * dot(d, d) * 3.2;
    // 颗粒（按亮度反比）
    float n = fract(sin(dot(vUv * 1280.0 + fract(uGrain * 917.3), vec2(12.9898, 78.233))) * 43758.5453);
    c += (n - 0.5) * uGrain * 0.06 * (1.0 - l);
    gl_FragColor = vec4(lin2srgb(c), 1.0);
  }
`);

export function init(ctx) {
  renderer = ctx.renderer;
  scene = ctx.scene;
  camera = ctx.camera;

  // 标准材质用 Three 雾（自定义材质用各自 GLSL_FOG）
  fog = new THREE.Fog(0xdbe6ea, 40, 520);
  scene.fog = fog;

  camO = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  quad = new THREE.Mesh(TRI, new THREE.MeshBasicMaterial());
  quad.frustumCulled = false;

  const size = new THREE.Vector2();
  renderer.getDrawingBufferSize(size);
  sceneRT = makeRT(size.x, size.y);
  brightRT = makeRT(size.x, size.y);
  b1 = makeRT(size.x / 2, size.y / 2);
  b2 = makeRT(size.x / 4, size.y / 4);
  b3 = makeRT(size.x / 8, size.y / 8);

  brightMat = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: BRIGHT_FS, uniforms: { tScene: { value: null } } });
  blurMats = [0, 1, 2].map(() => new THREE.ShaderMaterial({
    vertexShader: VERT, fragmentShader: BLUR_FS,
    uniforms: { tSrc: { value: null }, uTexel: { value: new THREE.Vector2() } },
  }));
  finalMat = new THREE.ShaderMaterial({
    vertexShader: VERT, fragmentShader: FINAL_FS,
    uniforms: Object.assign({
      tScene: { value: null }, tB1: { value: null }, tB2: { value: null }, tB3: { value: null },
    }, pick('post')),
  });
  // 调试句柄：便于外部逐项隔离 postfx（TEMP Phase-1）
  window.__postfx = finalMat;
  window.__rt = { sceneRT, brightRT, b1, b2, b3 };
}

function draw(mat, target, w, h) {
  renderer.setRenderTarget(target);
  renderer.setViewport(0, 0, w, h);
  quad.material = mat;
  renderer.render(quad, camO);
}

function blurInto(srcTex, dstRT, w, h) {
  const m = blurMats[0];
  m.uniforms.tSrc.value = srcTex;
  m.uniforms.uTexel.value.set(1.4 / w, 1.4 / h);
  draw(m, dstRT, w, h);
}

export function render(ctx, dt) {
  // 场景雾参数随 look 更新
  if (fog && U.uFogColor) {
    fog.color.copy(U.uFogColor.value);
    const d = U.uFogDensity.value;
    fog.near = 60 / d;
    fog.far = 460 / d;
  }

  const size = new THREE.Vector2();
  renderer.getDrawingBufferSize(size);
  const W = size.x, H = size.y;

  // 1) 场景 → HDR RT（线性存储，供泛光/ACES）
  renderer.setRenderTarget(sceneRT);
  renderer.setViewport(0, 0, W, H);
  renderer.render(scene, camera);

  // 2) 泛光提取
  brightMat.uniforms.tScene.value = sceneRT.texture;
  draw(brightMat, brightRT, W, H);

  // 3) mip 链模糊降采样
  blurInto(brightRT.texture, b1, W / 2, H / 2);
  blurInto(b1.texture, b2, W / 4, H / 4);
  blurInto(b2.texture, b3, W / 8, H / 8);

  // 4) 合成 → 屏幕（ACES + 饱和度 + 暗角 + 颗粒）
  finalMat.uniforms.tScene.value = sceneRT.texture;
  finalMat.uniforms.tB1.value = b1.texture;
  finalMat.uniforms.tB2.value = b2.texture;
  finalMat.uniforms.tB3.value = b3.texture;
  renderer.setRenderTarget(null);
  renderer.setViewport(0, 0, W, H);
  quad.material = finalMat;
  renderer.render(quad, camO);
}

export function resize(ctx) {
  const size = new THREE.Vector2();
  renderer.getDrawingBufferSize(size);
  const w = size.x, h = size.y;
  [sceneRT, brightRT].forEach(rt => { rt.setSize(w, h); });
  [b1, b2, b3].forEach((rt, i) => { rt.setSize(w / Math.pow(2, i + 1), h / Math.pow(2, i + 1)); });
}
