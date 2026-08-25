// WS.Post：后处理链（HDR → 亮部提取 → 高斯模糊 → ACES + 暗角合成）
(function (WS) {
  'use strict';
  const T = THREE;
  const Post = {
    enabled: true,
    rtScene: null, rtBright: null, rtBlur: null,
    matBright: null, matBlur: null, matComp: null,
    quad: null, scene: null, camera: null,
    build() {
      Post.camera = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1);
      const geo = new T.BufferGeometry();
      geo.setAttribute('position', new T.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
      Post.quad = new T.Mesh(geo, null);
      Post.quad.frustumCulled = false;
      const scene = new T.Scene();
      scene.add(Post.quad);
      Post.scene = scene;
      Post.rtScene = Post._makeRT();
      Post.rtBright = Post._makeRT();
      Post.rtBlur = Post._makeRT();
      Post.matBright = new T.ShaderMaterial({
        uniforms: { tDiffuse: { value: null }, thresh: { value: 0.6 } },
        vertexShader: Post._vsh(),
        fragmentShader:
          'uniform sampler2D tDiffuse; uniform float thresh; varying vec2 vUv;' +
          'void main(){ vec4 c = texture2D(tDiffuse, vUv);' +
          'float l = dot(c.rgb, vec3(0.299,0.587,0.114));' +
          'float k = smoothstep(thresh, thresh+0.3, l);' +
          'gl_FragColor = vec4(c.rgb * k, 1.0); }',
      });
      Post.matBlur = new T.ShaderMaterial({
        uniforms: { tDiffuse: { value: null }, dir: { value: new T.Vector2(1, 0) }, res: { value: new T.Vector2(1, 1) } },
        vertexShader: Post._vsh(),
        fragmentShader:
          'uniform sampler2D tDiffuse; uniform vec2 dir; uniform vec2 res; varying vec2 vUv;' +
          'void main(){ vec2 px = dir / res; vec3 c = texture2D(tDiffuse, vUv).rgb * 0.2270270270;' +
          'c += texture2D(tDiffuse, vUv + px*1.3846153846).rgb * 0.3162162162;' +
          'c += texture2D(tDiffuse, vUv - px*1.3846153846).rgb * 0.3162162162;' +
          'c += texture2D(tDiffuse, vUv + px*3.2307692308).rgb * 0.0702702703;' +
          'c += texture2D(tDiffuse, vUv - px*3.2307692308).rgb * 0.0702702703;' +
          'gl_FragColor = vec4(c, 1.0); }',
      });
      Post.matComp = new T.ShaderMaterial({
        uniforms: {
          tScene: { value: null }, tBloom: { value: null },
          intensity: { value: 0.5 }, vignette: { value: 0.3 },
        },
        vertexShader: Post._vsh(),
        fragmentShader:
          'uniform sampler2D tScene; uniform sampler2D tBloom;' +
          'uniform float intensity; uniform float vignette; varying vec2 vUv;' +
          'vec3 aces(vec3 x){ return clamp((x*(2.51*x+0.03))/(x*(2.43*x+0.59)+0.14), 0.0, 1.0); }' +
          'void main(){ vec3 col = texture2D(tScene, vUv).rgb + texture2D(tBloom, vUv).rgb * intensity;' +
          'col = aces(col); col = pow(col, vec3(1.0/2.2));' +
          'vec2 d = vUv - 0.5; float v = 1.0 - vignette * dot(d, d) * 2.0;' +
          'gl_FragColor = vec4(col * v, 1.0); }',
      });
      Post.resize(window.innerWidth, window.innerHeight);
    },
    _makeRT() {
      return new T.WebGLRenderTarget(8, 8, {
        type: T.HalfFloatType, minFilter: T.LinearFilter, magFilter: T.LinearFilter, format: T.RGBAFormat,
      });
    },
    _vsh() {
      // 大三角形技巧：几何无 uv 属性，由 position 推导 vUv（r152 下几何无 uv 时前缀不声明 attribute vec2 uv）
      return 'varying vec2 vUv; void main(){ vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }';
    },
    resize(w, h) {
      if (!Post.quad) return;
      const rs = WS.Quality ? WS.Quality.resScale : 1;
      const W = Math.max(2, Math.floor(w * rs));
      const H = Math.max(2, Math.floor(h * rs));
      Post.rtScene.setSize(W, H);
      Post.rtBright.setSize(W, H);
      Post.rtBlur.setSize(W, H);
      Post.matBlur.uniforms.res.value.set(W, H);
    },
    render(renderer, scene, camera) {
      if (!Post.enabled || !Post.quad) { renderer.render(scene, camera); return; }
      const q = Post.quad;
      // 1) 场景 → HDR RT（线性）
      renderer.setRenderTarget(Post.rtScene);
      renderer.render(scene, camera);
      // 2) 亮部提取
      Post.matBright.uniforms.tDiffuse.value = Post.rtScene.texture;
      q.material = Post.matBright;
      renderer.setRenderTarget(Post.rtBright);
      renderer.render(Post.scene, Post.camera);
      // 3) 模糊 H → V
      Post.matBlur.uniforms.tDiffuse.value = Post.rtBright.texture;
      Post.matBlur.uniforms.dir.value.set(1, 0);
      q.material = Post.matBlur;
      renderer.setRenderTarget(Post.rtBlur);
      renderer.render(Post.scene, Post.camera);
      Post.matBlur.uniforms.tDiffuse.value = Post.rtBlur.texture;
      Post.matBlur.uniforms.dir.value.set(0, 1);
      q.material = Post.matBlur;
      renderer.setRenderTarget(Post.rtBright);
      renderer.render(Post.scene, Post.camera);
      // 4) 合成 → 屏幕（ACES + 伽马 + 暗角）
      Post.matComp.uniforms.tScene.value = Post.rtScene.texture;
      Post.matComp.uniforms.tBloom.value = Post.rtBright.texture;
      q.material = Post.matComp;
      renderer.setRenderTarget(null);
      renderer.render(Post.scene, Post.camera);
    },
    probe() { return { asserts: { built: !!Post.quad } }; },
  };
  WS.Post = Post;
})(window.WS = window.WS || {});
