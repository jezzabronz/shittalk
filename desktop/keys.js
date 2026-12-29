// Watches for the chosen hotkeys everywhere in Windows. Every other key is ignored: nothing is stored or sent anywhere.
const NAMES = { ControlLeft: 'Ctrl', ControlRight: 'CtrlRight', AltLeft: 'Alt', AltRight: 'AltRight', ShiftLeft: 'Shift', ShiftRight: 'ShiftRight', MetaLeft: 'Meta', MetaRight: 'MetaRight' };
module.exports = function keys(tell) {
  let hook, codes, on = false, wanted = {}; const down = new Set();
  const number = code => /^Mouse[45]$/.test(code) ? code : codes[NAMES[code] || code.replace(/^(Key|Digit)/, '')];
  const press = (id, e) => {
    if (down.has(id)) return; down.add(id);   // Windows repeats a held key
    for (const [what, k] of Object.entries(wanted)) {
      if (k.id !== id) continue;
      if (what === 'hold') tell('hold', true);
      else if (!!k.ctrl === e.ctrlKey && !!k.alt === e.altKey && !!k.shift === e.shiftKey) tell(what);
    }
  };
  const release = id => { down.delete(id); if (wanted.hold?.id === id) tell('hold', false); };
  return {
    set(list) {
      if (!hook) { const m = require('uiohook-napi'); hook = m.uIOhook; codes = m.UiohookKey;
        hook.on('keydown', e => press(e.keycode, e)); hook.on('keyup', e => release(e.keycode));
        hook.on('mousedown', e => e.button >= 4 && press('Mouse' + e.button, e)); hook.on('mouseup', e => e.button >= 4 && release('Mouse' + e.button)); }
      wanted = {}; const unknown = [];
      for (const what of ['hold', 'mute', 'deafen']) { const k = list?.[what]; if (typeof k?.code !== 'string') continue; const id = number(k.code); if (id) wanted[what] = { ...k, id }; else unknown.push(what); }
      const need = Object.keys(wanted).length > 0;   // only listen while there is something to listen for
      if (need && !on) { hook.start(); on = true; } else if (!need && on) { hook.stop(); on = false; down.clear(); }
      return unknown;
    },
    stop() { if (on) hook.stop(); on = false; },
  };
};
