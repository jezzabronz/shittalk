const { contextBridge, ipcRenderer } = require('electron');
const ask = name => (...a) => ipcRenderer.invoke(name, ...a);
const listen = (name, go) => ipcRenderer.on(name, (e, ...a) => go(...a));
if (location.protocol === 'file:') contextBridge.exposeInMainWorld('shell', { server: ask('server'), sources: ask('sources'), choose: ask('choose'), card: ask('card'), shut: ask('shut'), hold: ask('hold'), type: ask('type'), answer: ask('answer'), cards: go => listen('cards', go) });
else contextBridge.exposeInMainWorld('desktop', { popup: ask('popup'), keys: ask('keys'), state: ask('state'), settings: ask('settings'), servers: ask('servers'), idle: ask('idle'), onKey: go => listen('key', go), onOpen: go => listen('open', go), onAnswer: go => listen('answer', go), answered: ask('answered') });
