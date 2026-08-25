// 共享 Uniform = 单一事实来源（最佳实践 2.1）
// 所有材质 / 后处理 / 音频 / 相机共享同一实例，状态写一处、处处读到

import * as THREE from 'three';

export const U = {
  uTime: { value: 0 },                 // 全局时间（秒）
  uFocus: { value: 100 },              // DOF 对焦距离（相机到目标）
  uAperture: { value: 0.5 },           // DOF 光圈（聚焦特写时张开）
  uSunDir: { value: new THREE.Vector3(0, 0, 1) },
  uBloom: { value: 0.75 },             // 泛光强度（HUD 可调）
  uDof: { value: 1.0 },                // 景深强度（HUD 可调）
  uExp: { value: 1.0 },                // 曝光（HUD 可调）
  uFogDensity: { value: 0.0032 },      // 深空雾气
};

// 相机控制接口（由 camera.js 维护，其他系统只读）
export const CamState = {
  mode: 'free',               // free | orbit(聚焦星球) | cruise
  target: null,               // 当前聚焦的天体对象 {id, radius, position}
  focusDist: 100,             // 相机到目标距离（DOF 用）
};
