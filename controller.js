(function () {
  if (window.__SWIPEXCLOUD_INIT__) {
    if (window.__SWIPEXCLOUD_ENSURE_UI__) window.__SWIPEXCLOUD_ENSURE_UI__();
    return;
  }
  window.__SWIPEXCLOUD_INIT__ = true;

  // Keep touch overlay above stream: app is already native fullscreen
  try {
    const noopFullscreen = function () { return Promise.resolve(); };
    Element.prototype.requestFullscreen = noopFullscreen;
    Element.prototype.webkitRequestFullscreen = noopFullscreen;
  } catch (e) {}

  // --- 1. Virtual Standard Xbox Gamepad ---
  const buttons = Array.from({ length: 17 }, () => ({
    pressed: false,
    touched: false,
    value: 0
  }));

  const virtualGamepad = {
    id: 'Xbox 360 Controller (XInput STANDARD GAMEPAD)',
    index: 0,
    connected: true,
    mapping: 'standard',
    timestamp: performance.now(),
    axes: [0, 0, 0, 0],
    buttons: buttons,
    vibrationActuator: null,
    hapticActuators: []
  };

  function touchStamp() {
    virtualGamepad.timestamp = performance.now();
  }

  function setButton(idx, down) {
    const b = buttons[idx];
    if (!b) return;
    b.pressed = down;
    b.touched = down;
    b.value = down ? 1 : 0;
    touchStamp();
  }

  function setLeftStick(x, y) {
    virtualGamepad.axes[0] = x;
    virtualGamepad.axes[1] = y;
    touchStamp();
  }

  function setRightStick(x, y) {
    virtualGamepad.axes[2] = x;
    virtualGamepad.axes[3] = y;
    touchStamp();
  }

  // Patch navigator.getGamepads before xCloud starts polling
  const nativeGetGamepads = navigator.getGamepads
    ? navigator.getGamepads.bind(navigator)
    : function () { return []; };

  const patchedGetGamepads = function () {
    const real = nativeGetGamepads() || [];
    const out = [virtualGamepad, null, null, null];
    for (let i = 0; i < real.length && i < 3; i++) {
      if (real[i]) out[i + 1] = real[i];
    }
    return out;
  };

  try {
    Object.defineProperty(Navigator.prototype, 'getGamepads', {
      configurable: true,
      value: patchedGetGamepads
    });
  } catch (e) {}
  try {
    Object.defineProperty(navigator, 'getGamepads', {
      configurable: true,
      value: patchedGetGamepads
    });
  } catch (e) {}

  function announceGamepad() {
    try {
      const ev = new Event('gamepadconnected');
      Object.defineProperty(ev, 'gamepad', { value: virtualGamepad });
      window.dispatchEvent(ev);
    } catch (e) {}
  }

  // --- 2. Persistent Settings ---
  let sensitivity = parseFloat(localStorage.getItem('sxc_sens') || '1.4');
  let invertY = localStorage.getItem('sxc_invY') === '1';
  let opacity = parseFloat(localStorage.getItem('sxc_op') || '0.55');
  let overlayVisible = false;

  function saveSettings() {
    try {
      localStorage.setItem('sxc_sens', String(sensitivity));
      localStorage.setItem('sxc_invY', invertY ? '1' : '0');
      localStorage.setItem('sxc_op', String(opacity));
    } catch (e) {}
  }

  // --- 3. Swipe-to-Look Camera Engine (Right Half of Screen) ---
  let lookTouchId = null;
  let lookLastX = 0;
  let lookLastY = 0;
  let lookLastTime = 0;
  let targetRX = 0;
  let targetRY = 0;
  let currentRX = 0;
  let currentRY = 0;

  function clamp(v, min, max) {
    return v < min ? min : (v > max ? max : v);
  }

  function cameraLoop() {
    if (overlayVisible) {
      const now = performance.now();
      if (lookTouchId !== null) {
        if (now - lookLastTime > 40) {
          targetRX *= 0.45;
          targetRY *= 0.45;
          if (Math.abs(targetRX) < 0.02) targetRX = 0;
          if (Math.abs(targetRY) < 0.02) targetRY = 0;
        }
        currentRX += (targetRX - currentRX) * 0.7;
        currentRY += (targetRY - currentRY) * 0.7;
        if (Math.abs(currentRX) < 0.01) currentRX = 0;
        if (Math.abs(currentRY) < 0.01) currentRY = 0;
        setRightStick(currentRX, currentRY);
      } else if (currentRX !== 0 || currentRY !== 0) {
        currentRX = 0;
        currentRY = 0;
        targetRX = 0;
        targetRY = 0;
        setRightStick(0, 0);
      }
    }
    requestAnimationFrame(cameraLoop);
  }
  requestAnimationFrame(cameraLoop);

  // --- 4. Overlay UI ---
  function injectStyles() {
    if (document.getElementById('sxc-styles')) return;
    const style = document.createElement('style');
    style.id = 'sxc-styles';
    style.textContent = `
      #sxc-topbar {
        position: fixed;
        top: 6px;
        left: 50%;
        transform: translateX(-50%);
        z-index: 2147483647;
        display: flex;
        gap: 6px;
        align-items: center;
        user-select: none;
        -webkit-user-select: none;
        touch-action: none;
      }
      .sxc-pill {
        background: rgba(15, 20, 30, 0.75);
        color: #fff;
        border: 1px solid rgba(255, 255, 255, 0.35);
        border-radius: 16px;
        padding: 5px 11px;
        font: 600 12px/1 system-ui, sans-serif;
        backdrop-filter: blur(4px);
      }
      .sxc-pill.active {
        background: rgba(16, 124, 16, 0.9);
        border-color: #7ee787;
      }
      #sxc-layer {
        position: fixed;
        inset: 0;
        z-index: 2147483640;
        pointer-events: none;
        user-select: none;
        -webkit-user-select: none;
        touch-action: none;
        display: none;
      }
      #sxc-layer.visible {
        display: block;
      }
      #sxc-look-zone {
        position: fixed;
        top: 40px;
        right: 0;
        bottom: 0;
        left: 42%;
        pointer-events: auto;
        touch-action: none;
        z-index: 1;
      }
      .sxc-btn {
        position: fixed;
        z-index: 5;
        pointer-events: auto;
        touch-action: none;
        display: flex;
        align-items: center;
        justify-content: center;
        border-radius: 50%;
        background: rgba(20, 24, 34, 0.55);
        border: 2px solid rgba(255, 255, 255, 0.5);
        color: #fff;
        font: 700 15px/1 system-ui, sans-serif;
        box-sizing: border-box;
      }
      .sxc-btn.rect {
        border-radius: 12px;
        font-size: 13px;
      }
      .sxc-btn.pressed {
        background: rgba(16, 180, 70, 0.85);
        transform: scale(0.93);
      }
      #sxc-lstick-base {
        position: fixed;
        left: 28px;
        bottom: 24px;
        width: 132px;
        height: 132px;
        border-radius: 50%;
        background: rgba(255, 255, 255, 0.10);
        border: 2px solid rgba(255, 255, 255, 0.35);
        z-index: 5;
        pointer-events: auto;
        touch-action: none;
      }
      #sxc-lstick-nub {
        position: absolute;
        left: 50%;
        top: 50%;
        width: 54px;
        height: 54px;
        margin-left: -27px;
        margin-top: -27px;
        border-radius: 50%;
        background: rgba(255, 255, 255, 0.55);
        border: 2px solid #fff;
        pointer-events: none;
      }
      #sxc-settings {
        position: fixed;
        top: 44px;
        left: 50%;
        transform: translateX(-50%);
        z-index: 2147483647;
        background: rgba(12, 16, 24, 0.94);
        border: 1px solid rgba(255, 255, 255, 0.3);
        border-radius: 14px;
        padding: 12px 16px;
        color: #fff;
        font: 500 13px/1.4 system-ui, sans-serif;
        display: none;
        min-width: 240px;
        touch-action: auto;
      }
      #sxc-settings.open {
        display: block;
      }
      .sxc-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        margin: 8px 0;
        gap: 10px;
      }
      .sxc-mini {
        background: rgba(255, 255, 255, 0.16);
        color: #fff;
        border: 1px solid rgba(255, 255, 255, 0.35);
        border-radius: 8px;
        padding: 4px 10px;
        font-weight: 700;
      }
    `;
    (document.head || document.documentElement).appendChild(style);
  }

  function makeButton(label, btnIdx, cssObj, isRect) {
    const el = document.createElement('div');
    el.className = 'sxc-btn' + (isRect ? ' rect' : '');
    el.textContent = label;
    Object.assign(el.style, cssObj);

    const activeIds = new Set();

    el.addEventListener('touchstart', function (e) {
      e.preventDefault();
      e.stopPropagation();
      for (const t of e.changedTouches) activeIds.add(t.identifier);
      el.classList.add('pressed');
      setButton(btnIdx, true);
    }, { passive: false });

    const release = function (e) {
      e.preventDefault();
      e.stopPropagation();
      for (const t of e.changedTouches) activeIds.delete(t.identifier);
      if (activeIds.size === 0) {
        el.classList.remove('pressed');
        setButton(btnIdx, false);
      }
    };
    el.addEventListener('touchend', release, { passive: false });
    el.addEventListener('touchcancel', release, { passive: false });
    return el;
  }

  function buildUI() {
    if (!document.body) return;
    if (document.getElementById('sxc-topbar')) return;

    injectStyles();

    const topbar = document.createElement('div');
    topbar.id = 'sxc-topbar';

    const toggleBtn = document.createElement('div');
    toggleBtn.className = 'sxc-pill';
    toggleBtn.textContent = overlayVisible ? '🎮 ON' : '🎮 Controls: OFF';
    if (overlayVisible) toggleBtn.classList.add('active');

    const extraPills = document.createElement('div');
    extraPills.style.display = overlayVisible ? 'flex' : 'none';
    extraPills.style.gap = '6px';
    extraPills.style.alignItems = 'center';

    function makeTopBtn(text, btnIdx) {
      const p = document.createElement('div');
      p.className = 'sxc-pill';
      p.textContent = text;
      p.addEventListener('touchstart', function (e) {
        e.preventDefault();
        e.stopPropagation();
        p.classList.add('active');
        setButton(btnIdx, true);
      }, { passive: false });
      const up = function (e) {
        e.preventDefault();
        e.stopPropagation();
        p.classList.remove('active');
        setButton(btnIdx, false);
      };
      p.addEventListener('touchend', up, { passive: false });
      p.addEventListener('touchcancel', up, { passive: false });
      return p;
    }

    const gearBtn = document.createElement('div');
    gearBtn.className = 'sxc-pill';
    gearBtn.textContent = '⚙️';

    extraPills.appendChild(makeTopBtn('VIEW', 8));
    extraPills.appendChild(makeTopBtn('XBOX', 16));
    extraPills.appendChild(makeTopBtn('MENU', 9));
    extraPills.appendChild(gearBtn);

    topbar.appendChild(toggleBtn);
    topbar.appendChild(extraPills);

    const layer = document.createElement('div');
    layer.id = 'sxc-layer';
    if (overlayVisible) layer.classList.add('visible');
    layer.style.opacity = String(opacity);

    const lookZone = document.createElement('div');
    lookZone.id = 'sxc-look-zone';

    lookZone.addEventListener('touchstart', function (e) {
      e.preventDefault();
      if (lookTouchId === null && e.changedTouches.length > 0) {
        const t = e.changedTouches[0];
        lookTouchId = t.identifier;
        lookLastX = t.clientX;
        lookLastY = t.clientY;
        lookLastTime = performance.now();
      }
    }, { passive: false });

    lookZone.addEventListener('touchmove', function (e) {
      e.preventDefault();
      if (lookTouchId === null) return;
      for (const t of e.changedTouches) {
        if (t.identifier === lookTouchId) {
          const now = performance.now();
          const dt = Math.max(8, now - lookLastTime);
          const dx = t.clientX - lookLastX;
          const dy = t.clientY - lookLastY;
          const vx = (dx / dt) * 16.67;
          const vy = (dy / dt) * 16.67;

          targetRX = clamp(vx * 0.05 * sensitivity, -1, 1);
          targetRY = clamp(vy * 0.05 * sensitivity * (invertY ? -1 : 1), -1, 1);

          lookLastX = t.clientX;
          lookLastY = t.clientY;
          lookLastTime = now;
          break;
        }
      }
    }, { passive: false });

    const endLook = function (e) {
      e.preventDefault();
      for (const t of e.changedTouches) {
        if (t.identifier === lookTouchId) {
          lookTouchId = null;
          targetRX = 0;
          targetRY = 0;
          currentRX = 0;
          currentRY = 0;
          setRightStick(0, 0);
          break;
        }
      }
    };
    lookZone.addEventListener('touchend', endLook, { passive: false });
    lookZone.addEventListener('touchcancel', endLook, { passive: false });
    layer.appendChild(lookZone);

    // Left Virtual Stick
    const lBase = document.createElement('div');
    lBase.id = 'sxc-lstick-base';
    const lNub = document.createElement('div');
    lNub.id = 'sxc-lstick-nub';
    lBase.appendChild(lNub);

    let leftTouchId = null;
    const maxRadius = 48;

    function updateLeftStick(clientX, clientY) {
      const rect = lBase.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      let dx = clientX - cx;
      let dy = clientY - cy;
      const dist = Math.hypot(dx, dy);
      if (dist > maxRadius) {
        dx = (dx / dist) * maxRadius;
        dy = (dy / dist) * maxRadius;
      }
      lNub.style.transform = `translate(${dx}px, ${dy}px)`;
      setLeftStick(dx / maxRadius, dy / maxRadius);
    }

    lBase.addEventListener('touchstart', function (e) {
      e.preventDefault();
      e.stopPropagation();
      if (leftTouchId === null && e.changedTouches.length > 0) {
        const t = e.changedTouches[0];
        leftTouchId = t.identifier;
        updateLeftStick(t.clientX, t.clientY);
      }
    }, { passive: false });

    lBase.addEventListener('touchmove', function (e) {
      e.preventDefault();
      e.stopPropagation();
      for (const t of e.changedTouches) {
        if (t.identifier === leftTouchId) {
          updateLeftStick(t.clientX, t.clientY);
          break;
        }
      }
    }, { passive: false });

    const endLeft = function (e) {
      e.preventDefault();
      e.stopPropagation();
      for (const t of e.changedTouches) {
        if (t.identifier === leftTouchId) {
          leftTouchId = null;
          lNub.style.transform = 'translate(0px, 0px)';
          setLeftStick(0, 0);
          break;
        }
      }
    };
    lBase.addEventListener('touchend', endLeft, { passive: false });
    lBase.addEventListener('touchcancel', endLeft, { passive: false });
    layer.appendChild(lBase);

    // Left Bumpers, Triggers, L3, D-Pad
    layer.appendChild(makeButton('LT', 6, { left: '22px', top: '46px', width: '68px', height: '42px' }, true));
    layer.appendChild(makeButton('LB', 4, { left: '100px', top: '46px', width: '62px', height: '42px' }, true));
    layer.appendChild(makeButton('L3', 10, { left: '172px', bottom: '18px', width: '44px', height: '44px', fontSize: '12px' }, false));

    layer.appendChild(makeButton('▲', 12, { left: '192px', bottom: '122px', width: '38px', height: '38px', fontSize: '13px' }, true));
    layer.appendChild(makeButton('▼', 13, { left: '192px', bottom: '68px', width: '38px', height: '38px', fontSize: '13px' }, true));
    layer.appendChild(makeButton('◀', 14, { left: '156px', bottom: '95px', width: '38px', height: '38px', fontSize: '13px' }, true));
    layer.appendChild(makeButton('▶', 15, { left: '228px', bottom: '95px', width: '38px', height: '38px', fontSize: '13px' }, true));

    // Right Bumpers, Triggers, R3, ABXY
    layer.appendChild(makeButton('RT', 7, { right: '22px', top: '46px', width: '68px', height: '42px' }, true));
    layer.appendChild(makeButton('RB', 5, { right: '100px', top: '46px', width: '62px', height: '42px' }, true));
    layer.appendChild(makeButton('R3', 11, { right: '176px', bottom: '18px', width: '44px', height: '44px', fontSize: '12px' }, false));

    layer.appendChild(makeButton('Y', 3, { right: '76px', bottom: '130px', width: '54px', height: '54px', borderColor: '#f5c542' }, false));
    layer.appendChild(makeButton('X', 2, { right: '132px', bottom: '76px', width: '54px', height: '54px', borderColor: '#4ea1ff' }, false));
    layer.appendChild(makeButton('B', 1, { right: '20px', bottom: '76px', width: '54px', height: '54px', borderColor: '#ff5c5c' }, false));
    layer.appendChild(makeButton('A', 0, { right: '76px', bottom: '22px', width: '54px', height: '54px', borderColor: '#4cd964' }, false));

    // Settings Panel
    const settingsPanel = document.createElement('div');
    settingsPanel.id = 'sxc-settings';
    settingsPanel.innerHTML = `
      <div style="font-weight:700;margin-bottom:6px;">Swipe Camera Settings</div>
      <div class="sxc-row">
        <span>Swipe Speed: <b id="sxc-sens-val">${sensitivity.toFixed(1)}</b></span>
        <div>
          <button class="sxc-mini" id="sxc-sens-dn">-</button>
          <button class="sxc-mini" id="sxc-sens-up">+</button>
        </div>
      </div>
      <div class="sxc-row">
        <span>Opacity: <b id="sxc-op-val">${Math.round(opacity * 100)}%</b></span>
        <div>
          <button class="sxc-mini" id="sxc-op-dn">-</button>
          <button class="sxc-mini" id="sxc-op-up">+</button>
        </div>
      </div>
      <div class="sxc-row">
        <span>Invert Y</span>
        <button class="sxc-mini" id="sxc-invy-btn">${invertY ? 'ON' : 'OFF'}</button>
      </div>
      <div style="font-size:11px;opacity:0.75;margin-top:6px;">Swipe anywhere on the right half of the screen to turn the camera.</div>
    `;

    toggleBtn.addEventListener('click', function () {
      overlayVisible = !overlayVisible;
      layer.classList.toggle('visible', overlayVisible);
      toggleBtn.classList.toggle('active', overlayVisible);
      toggleBtn.textContent = overlayVisible ? '🎮 ON' : '🎮 Controls: OFF';
      extraPills.style.display = overlayVisible ? 'flex' : 'none';
      if (!overlayVisible) {
        settingsPanel.classList.remove('open');
        setLeftStick(0, 0);
        setRightStick(0, 0);
      } else {
        announceGamepad();
      }
    });

    gearBtn.addEventListener('click', function () {
      settingsPanel.classList.toggle('open');
    });

    document.body.appendChild(layer);
    document.body.appendChild(topbar);
    document.body.appendChild(settingsPanel);

    const sensVal = settingsPanel.querySelector('#sxc-sens-val');
    const opVal = settingsPanel.querySelector('#sxc-op-val');
    const invBtn = settingsPanel.querySelector('#sxc-invy-btn');

    settingsPanel.querySelector('#sxc-sens-dn').onclick = function () {
      sensitivity = clamp(Math.round((sensitivity - 0.2) * 10) / 10, 0.4, 4.0);
      sensVal.textContent = sensitivity.toFixed(1);
      saveSettings();
    };
    settingsPanel.querySelector('#sxc-sens-up').onclick = function () {
      sensitivity = clamp(Math.round((sensitivity + 0.2) * 10) / 10, 0.4, 4.0);
      sensVal.textContent = sensitivity.toFixed(1);
      saveSettings();
    };
    settingsPanel.querySelector('#sxc-op-dn').onclick = function () {
      opacity = clamp(Math.round((opacity - 0.1) * 10) / 10, 0.2, 1.0);
      layer.style.opacity = String(opacity);
      opVal.textContent = Math.round(opacity * 100) + '%';
      saveSettings();
    };
    settingsPanel.querySelector('#sxc-op-up').onclick = function () {
      opacity = clamp(Math.round((opacity + 0.1) * 10) / 10, 0.2, 1.0);
      layer.style.opacity = String(opacity);
      opVal.textContent = Math.round(opacity * 100) + '%';
      saveSettings();
    };
    invBtn.onclick = function () {
      invertY = !invertY;
      invBtn.textContent = invertY ? 'ON' : 'OFF';
      saveSettings();
    };

    announceGamepad();
  }

  window.__SWIPEXCLOUD_ENSURE_UI__ = buildUI;

  if (document.body) {
    buildUI();
  } else {
    document.addEventListener('DOMContentLoaded', buildUI);
  }
  setInterval(buildUI, 2000);
})();
