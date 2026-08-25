// 后处理链（最佳实践 2.3 全屏 Pass 基建 + 3.1 电影感配方）：
// 场景(HDR+深度) -> 散景 DOF -> mip 链泛光 -> ACES 调色 + 暗角 + 颗粒 -> 屏幕

import * as THREE from 'three';
import { U } from './uniforms.js';

// ---------- 全屏 blit / RT 工厂 ----------
const blitScene = new THREE.Scene();
const blitCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
const quadGeo = new THREE.PlaneGeometry(2, 2);
let quadMesh = null;

function blit(renderer, mat, target) {
  if (!quadMesh) {
    quadMesh = new THREE.Mesh(quadGeo, mat);
    quadMesh.frustumCulled = false;
  } else quadMesh.material = mat;
  blitScene.add(quadMesh);
  renderer.setRenderTarget(target);
  renderer.render(blitScene, blitCam);
  renderer.setRenderTarget(null);
  blitScene.remove(quadMesh);
}

function makeRT(w, h) {
  return new THREE.WebGLRenderTarget(Math.max(2, w | 0), Math.max(2, h | 0), {
    type: THREE.HalfFloatType,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    depthBuffer: true,
  });
}

const FULL_TRI = `
  void main() {
    vec2 uv = position.xy * 0.5 + 0.5;
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

// ---------- 着色器 ----------
const DOF_VERT = `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

const DOF_FRAG = `
  precision highp float;
  uniform sampler2D uTex; uniform sampler2D uDepth;
  uniform float uFocus; uniform float uAperture;
  uniform float uNear; uniform float uFar;
  uniform vec2 uRes; uniform int uTaps;
  varying vec2 vUv;

  float viewZ(float d) {
    float ndc = d * 2.0 - 1.0;
    return 2.0 * uNear * uFar / (uFar + uNear - ndc * (uFar - uNear));
  }
  vec2 disc(int i, int n) {
    float a = float(i) * 2.399963;
    float r = sqrt((float(i) + 0.5) / float(n));
    return vec2(cos(a), sin(a)) * r;
  }
  void main() {
    vec2 px = 1.0 / uRes;
    float d0 = texture2D(uDepth, vUv).r;
    float z0 = viewZ(d0);
    float coc0 = clamp((uFocus - z0) * uAperture * 0.05, -1.0, 1.0);
    vec3 col = texture2D(uTex, vUv).rgb;
    if (abs(coc0) > 0.004) {
      vec3 acc = col * 0.5;
      float wsum = 0.5;
      for (int i = 1; i < 24; i++) {
        if (i >= uTaps) break;
        vec2 off = disc(i, uTaps) * coc0 * 12.0 * px;
        vec2 suv = clamp(vUv + off, 0.0, 1.0);
        float sd = texture2D(uDepth, suv).r;
        float sz = viewZ(sd);
        // 逐采样 CoC：清晰邻点保留自身颜色（散景正确性）
        float sc = clamp((uFocus - sz) * uAperture * 0.05, -1.0, 1.0);
        if (abs(sc) < abs(coc0) * 0.9) continue;
        acc += texture2D(uTex, suv).rgb;
        wsum += 1.0;
      }
      col = acc / wsum;
    }
    gl_FragColor = vec4(col, 1.0);
  }
`;

const EXTRACT_FRAG = `
  uniform sampler2D uTex; varying vec2 vUv;
  void main() {
    vec3 c = texture2D(uTex, vUv).rgb;
    float b = max(c.r, max(c.g, c.b));
    // 只让高亮（太阳等）发光：阈值 1.25 起软膝
    float soft = smoothstep(1.25, 1.6, b);
    gl_FragColor = vec4(c * soft, 1.0);
  }
`;

const DOWN_FRAG = `
  uniform sampler2D uTex; varying vec2 vUv;
  void main() {
    vec2 px = 1.0 / vec2(textureSize(uTex, 0));
    vec3 c = texture2D(uTex, vUv).rgb * 0.25;
    c += texture2D(uTex, vUv + vec2(px.x, 0.0)).rgb * 0.25;
    c += texture2D(uTex, vUv + vec2(0.0, px.y)).rgb * 0.25;
    c += texture2D(uTex, vUv + px).rgb * 0.25;
    gl_FragColor = vec4(c, 1.0);
  }
`;

const UP_FRAG = `
  uniform sampler2D uTex; uniform sampler2D uPrev; varying vec2 vUv;
  void main() {
    vec3 c = texture2D(uTex, vUv).rgb;
    vec3 p = texture2D(uPrev, vUv).rgb;
    gl_FragColor = vec4(c + p, 1.0);
  }
`;

const FINAL_FRAG = `
  uniform sampler2D uScene; uniform sampler2D uBloom;
  uniform float uBloomAmt; uniform float uExp; uniform float uTime;
  uniform vec2 uRes; uniform float uGrain;
  varying vec2 vUv;

  vec3 aces(vec3 x) {
    return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
  }
  void main() {
    // 径向色差（RGB 向角落分离）
    vec2 cc = vUv - 0.5;
    vec2 off = cc * 0.0022;
    vec3 c = vec3(
      texture2D(uScene, vUv + off).r,
      texture2D(uScene, vUv).g,
      texture2D(uScene, vUv - off).b
    ) * uExp;
    vec3 b = texture2D(uBloom, vUv).rgb * uBloomAmt;
    vec3 col = aces(c + b);
    // 微调饱和度 / 对比
    float l = dot(col, vec3(0.299, 0.587, 0.114));
    col = mix(vec3(l), col, 1.10);
    col = clamp(col, 0.0, 1.0);
    // 暗角（角落压暗，突出中心）
    vec2 q = vUv - 0.5;
    float vig = smoothstep(0.5, 1.1, length(q) * 1.35);
    col *= 1.0 - 0.4 * vig;
    // sRGB gamma
    col = pow(col, vec3(1.0 / 2.2));
    // 颗粒在 gamma 空间叠加：暗部保持黑，不会把黑抬成灰
    float n = fract(sin(dot(vUv * uRes + uTime, vec2(12.9898, 78.233))) * 43758.5453);
    col += (n - 0.5) * uGrain;
    gl_FragColor = vec4(col, 1.0);
  }
`;

const PREFIX = `
  varying vec2 vUv;
`;

// ---------- 主类 ----------
export function createPostFX(renderer, scene, camera, q) {
  const state = {
    renderer, scene, camera,
    quality: q,
    targetW: 1, targetH: 1,
    sceneRT: null, dofRT: null,
    bloomRTs: [], upRTs: [],
    dofMat: null, bloomMat: null, finalMat: null,
    dofTaps: q.dofTaps,
  };

  state.dofMat = new THREE.ShaderMaterial({
    uniforms: {
      uTex: { value: null }, uDepth: { value: null },
      uFocus: { value: 100 }, uAperture: { value: 0.5 },
      uNear: { value: camera.near }, uFar: { value: camera.far },
      uRes: { value: new THREE.Vector2() }, uTaps: { value: state.dofTaps },
    },
    vertexShader: DOF_VERT, fragmentShader: DOF_FRAG, depthWrite: false, depthTest: false,
  });

  state.extractMat = new THREE.ShaderMaterial({
    uniforms: { uTex: { value: null } },
    vertexShader: DOF_VERT, fragmentShader: EXTRACT_FRAG, depthWrite: false, depthTest: false,
  });
  state.downMat = new THREE.ShaderMaterial({
    uniforms: { uTex: { value: null } },
    vertexShader: DOF_VERT, fragmentShader: DOWN_FRAG, depthWrite: false, depthTest: false,
  });
  state.upMat = new THREE.ShaderMaterial({
    uniforms: { uTex: { value: null }, uPrev: { value: null } },
    vertexShader: DOF_VERT, fragmentShader: UP_FRAG, depthWrite: false, depthTest: false,
  });
  state.finalMat = new THREE.ShaderMaterial({
    uniforms: {
      uScene: { value: null }, uBloom: { value: null },
      uBloomAmt: { value: 1 }, uExp: { value: 1 }, uTime: { value: 0 },
      uRes: { value: new THREE.Vector2() }, uGrain: { value: 0.05 },
    },
    vertexShader: DOF_VERT, fragmentShader: FINAL_FRAG, depthWrite: false, depthTest: false,
  });

  resize();

  function resize() {
    const w = Math.floor(renderer.domElement.clientWidth || window.innerWidth);
    const h = Math.floor(renderer.domElement.clientHeight || window.innerHeight);
    const pr = renderer.getPixelRatio();
    state.targetW = Math.floor(w * pr * state.quality.resScale);
    state.targetH = Math.floor(h * pr * state.quality.resScale);

    const nRT = (w2, h2) => {
      const rt = makeRT(w2, h2);
      // MSAA 抗锯齿（低档关，保性能）
      rt.samples = state.quality.key === 'low' ? 1 : 4;
      return rt;
    };

    // 场景 RT（含深度）
    if (state.sceneRT) state.sceneRT.dispose();
    state.sceneRT = nRT(state.targetW, state.targetH);
    state.sceneRT.depthTexture = new THREE.DepthTexture(state.targetW, state.targetH);
    state.sceneRT.depthTexture.format = THREE.DepthFormat;
    state.sceneRT.depthTexture.type = THREE.UnsignedIntType;
    state.dofMat.uniforms.uDepth.value = state.sceneRT.depthTexture;
    state.dofMat.uniforms.uRes.value.set(state.targetW, state.targetH);

    if (state.dofRT) state.dofRT.dispose();
    state.dofRT = nRT(state.targetW, state.targetH);

    // 泛光链
    for (const rt of [...state.bloomRTs, ...state.upRTs]) if (rt) rt.dispose();
    state.bloomRTs = [];
    state.upRTs = [];
    let bw = state.targetW / 2, bh = state.targetH / 2;
    for (let k = 0; k < state.quality.bloomLevels; k++) {
      state.bloomRTs.push(nRT(bw, bh));
      bw /= 2; bh /= 2;
    }
    for (let k = 0; k < state.quality.bloomLevels - 1; k++) {
      state.upRTs.push(nRT(state.targetW / Math.pow(2, state.quality.bloomLevels - 1 - k), state.targetH / Math.pow(2, state.quality.bloomLevels - 1 - k)));
    }
    state.finalMat.uniforms.uRes.value.set(state.targetW, state.targetH);
  }

  function setFocus(d) { state.dofMat.uniforms.uFocus.value = d; }
  function setAperture(a) { state.dofMat.uniforms.uAperture.value = a; }
  function setQuality(qq) { state.quality = qq; resize(); }

  function render(t) {
    const r = state.renderer;
    // 1) 场景 -> HDR RT
    r.setRenderTarget(state.sceneRT);
    r.clear();
    r.render(state.scene, state.camera);

    // 2) DOF
    state.dofMat.uniforms.uTex.value = state.sceneRT.texture;
    blit(r, state.dofMat, state.dofRT);

    // 3) 泛光 mip 链
    state.extractMat.uniforms.uTex.value = state.dofRT.texture;
    blit(r, state.extractMat, state.bloomRTs[0]);
    for (let k = 1; k < state.bloomRTs.length; k++) {
      state.downMat.uniforms.uTex.value = state.bloomRTs[k - 1].texture;
      blit(r, state.downMat, state.bloomRTs[k]);
    }
    // 上采样加性叠加
    let prev = state.bloomRTs[state.bloomRTs.length - 1].texture;
    for (let k = state.bloomRTs.length - 2; k >= 0; k--) {
      state.upMat.uniforms.uTex.value = state.bloomRTs[k].texture;
      state.upMat.uniforms.uPrev.value = prev;
      blit(r, state.upMat, state.upRTs[k]);
      prev = state.upRTs[k].texture;
    }

    // 4) 最终合成到屏幕
    state.finalMat.uniforms.uScene.value = state.dofRT.texture;
    state.finalMat.uniforms.uBloom.value = prev;
    state.finalMat.uniforms.uBloomAmt.value = U.uBloom.value;
    state.finalMat.uniforms.uExp.value = U.uExp.value;
    state.finalMat.uniforms.uTime.value = t;
    blit(r, state.finalMat, null);
  }

  return { resize, render, setFocus, setAperture, setQuality, get state() { return state; } };
}
