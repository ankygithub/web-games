// 输入系统：把物理按键翻译成动作，游戏逻辑只读动作状态
import { KEYMAP } from './config.js';

export class Input {
  constructor() {
    this.pressed = new Set();   // 当前按住的动作
    this.justPressed = new Set(); // 本帧新按下的动作（边沿触发，如投弹/暂停）
    this.anyKey = false;        // 是否已点击/按键（用于开启声音等）
    this._mute = false;
    this._keyMap = {};
    for (const [code, action] of Object.entries(KEYMAP)) this._keyMap[code] = action;

    window.addEventListener('keydown', (e) => {
      if (e.repeat) { this.anyKey = true; return; }
      const action = this._keyMap[e.code];
      if (action) {
        e.preventDefault();
        this.pressed.add(action);
        this.justPressed.add(action);
      }
      this.anyKey = true;
    });
    window.addEventListener('keyup', (e) => {
      const action = this._keyMap[e.code];
      if (action) this.pressed.delete(action);
    });
    window.addEventListener('blur', () => this.pressed.clear());
    document.addEventListener('pointerdown', () => { this.anyKey = true; }, { once: false });
  }

  // 每帧结束调用，清除边沿触发
  endFrame() {
    this.justPressed.clear();
  }

  down(action) {
    return this.pressed.has(action);
  }

  hit(action) {
    return this.justPressed.has(action);
  }

  get muted() { return this._mute; }

  toggleMute() {
    this._mute = !this._mute;
    return this._mute;
  }
}
