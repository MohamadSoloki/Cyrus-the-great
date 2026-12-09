"use strict";

const streamQuality = {
  hd: { width:1280, height:720, fps:30, bitrate:3_500_000 },
  full: { width:1920, height:1080, fps:60, bitrate:9_000_000 },
  quad: { width:2560, height:1440, fps:60, bitrate:16_000_000 },
  ultra: { width:3840, height:2160, fps:60, bitrate:30_000_000 },
};
const mediaSlots = ["mic", "camera", "screen", "screen_audio"];
let voiceCall = null;
const voiceTiles = new Map();

function voiceControls() {
  $("voice-join-mic").addEventListener("click", () => joinVoice(false));
  $("voice-join-muted").addEventListener("click", () => joinVoice(true));
  $("voice-mute").addEventListener("click", toggleMic);
  $("voice-deafen").addEventListener("click", () => {
    if (!voiceCall) return;
    voiceCall.deaf = !voiceCall.deaf;
    applyVoiceAudio(voiceCall);
    publishVoice(voiceCall);
  });
  $("voice-camera").addEventListener("click", toggleCamera);
  $("voice-share").addEventListener("click", toggleShare);
  $("voice-leave").addEventListener("click", () => leaveVoice());
  $("voice-dock-leave").addEventListener("click", () => leaveVoice());
  $("voice-return").addEventListener("click", () => { if (voiceCall) openRoom(voiceCall.room.id); });
  $("voice-enable-audio").addEventListener("click", () => {
    if (!voiceCall) return;
    voiceCall.audioBlocked = false;
    for (const peer of voiceCall.peers.values()) {
      for (const audio of Object.values(peer.audio)) playVoiceAudio(voiceCall, audio);
    }
    paintVoice();
  });
  $("voice-quality").addEventListener("change", () => {
    try { localStorage.setItem("cyrus.voice.quality", $("voice-quality").value); } catch {}
  });
}

function initVoice() {
  voiceControls();
  try {
    const saved = localStorage.getItem("cyrus.voice.quality");
    if (Object.hasOwn(streamQuality, saved)) $("voice-quality").value = saved;
  } catch {}
  window.addEventListener("pagehide", () => leaveVoice());
}

function joinVoice(muted) {
  const room = current?.room;
  if (!room?.voice || voiceCall?.room.id === room.id) return;
  if (!window.isSecureContext || !window.RTCPeerConnection || !navigator.mediaDevices) {
    toast("Open Cyrus on localhost or HTTPS in a browser with WebRTC support.");
    return;
  }
  leaveVoice();
  const call = {
    room, socket:null, id:null, peers:new Map(), tracks:{}, selected:"full", state:"Connecting",
    muted, deaf:false, notice:"", micPending:false, cameraPending:false, sharePending:false,
    audioBlocked:false, retries:0, retryTimer:null, iceServers:[], capacity:4,
  };
  voiceCall = call;
  openVoiceSocket(call);
  if (!muted) requestMic(call);
  paintVoice();
}

function sendVoice(call, data) {
  if (voiceCall === call && call.socket?.readyState === WebSocket.OPEN) {
    call.socket.send(JSON.stringify(data));
  }
}

function openVoiceSocket(call) {
  if (voiceCall !== call) return;
  const protocol = location.protocol === "https:" ? "wss:" : "ws:";
  const socket = new WebSocket(`${protocol}//${location.host}/api/rooms/${call.room.id}/voice`);
  call.socket = socket;
  socket.addEventListener("message", event => {
    if (voiceCall !== call || call.socket !== socket) return;
    let data;
    try { data = JSON.parse(event.data); } catch { return; }
    if (data.type === "ready") {
      call.id = data.id;
      call.iceServers = data.ice_servers;
      call.capacity = data.capacity;
      call.state = "Voice connected";
      call.retries = 0;
      for (const member of data.peers) createVoicePeer(call, member);
      publishVoice(call);
    } else if (data.type === "joined" && call.id) {
      createVoicePeer(call, data.peer);
      publishVoice(call);
    } else if (data.type === "state") {
      const peer = call.peers.get(data.peer.id);
      if (peer) peer.member = data.peer;
    } else if (data.type === "left") {
      dropVoicePeer(call, data.id);
    } else if (data.type === "signal") {
      const peer = call.peers.get(data.from);
      if (peer) enqueueVoice(call, peer, () => readRtc(call, peer, data.data));
    }
    paintVoice();
  });
  socket.addEventListener("close", event => {
    if (voiceCall !== call || call.socket !== socket) return;
    call.id = null;
    dropAllVoicePeers(call);
    if (event.code === 4001 || event.code === 1008 || call.retries >= 4) {
      leaveVoice(event.reason || "Voice connection closed. Open the room to try again.");
      return;
    }
    call.state = "Reconnecting voice";
    call.retryTimer = setTimeout(() => openVoiceSocket(call), 600 * 2 ** call.retries++);
    paintVoice();
  });
}

function leaveVoice(notice) {
  const call = voiceCall;
  if (!call) return;
  voiceCall = null;
  clearTimeout(call.retryTimer);
  call.socket?.close();
  dropAllVoicePeers(call);
  for (const track of Object.values(call.tracks)) track?.stop();
  if (notice) toast(notice);
  paintVoice();
}

function dropAllVoicePeers(call) {
  for (const id of call.peers.keys()) dropVoicePeer(call, id);
}

function dropVoicePeer(call, id) {
  const peer = call.peers.get(id);
  if (!peer) return;
  call.peers.delete(id);
  clearTimeout(peer.recovery);
  peer.pc.close();
  for (const element of Object.values(peer.audio)) {
    element.srcObject = null;
    element.remove();
  }
}

function createVoicePeer(call, member) {
  if (call.peers.has(member.id)) return;
  let pc;
  try { pc = new RTCPeerConnection({ iceServers:call.iceServers }); }
  catch { call.notice = "Could not start WebRTC with this server’s ICE configuration."; return; }
  const peer = {
    member, pc, offerer:call.id < member.id, work:Promise.resolve(), pendingIce:[],
    audio:{}, received:{}, recovery:null, attemptedRestart:false, problem:false,
  };
  call.peers.set(member.id, peer);
  pc.onicecandidate = event => {
    if (event.candidate) relay(call, peer, { kind:"ice", candidate:event.candidate.toJSON() });
  };
  pc.ontrack = event => {
    const index = pc.getTransceivers().indexOf(event.transceiver);
    const slot = mediaSlots[index];
    if (!slot) return;
    const stream = new MediaStream([event.track]);
    peer.received[slot] = stream;
    if (event.track.kind === "audio") {
      const element = peer.audio[slot] || node("audio");
      peer.audio[slot] = element;
      element.autoplay = true;
      element.muted = call.deaf;
      element.srcObject = stream;
      $("voice-audio").append(element);
      playVoiceAudio(call, element);
    } else {
      event.track.onunmute = paintVoice;
    }
    paintVoice();
  };
  pc.onconnectionstatechange = () => {
    clearTimeout(peer.recovery);
    if (pc.connectionState === "connected") {
      peer.problem = false;
      peer.attemptedRestart = false;
    } else if (["failed", "disconnected"].includes(pc.connectionState)) {
      peer.recovery = setTimeout(() => {
        if (voiceCall !== call || !call.peers.has(member.id) || pc.connectionState === "connected") return;
        if (peer.attemptedRestart) { peer.problem = true; paintVoice(); return; }
        peer.attemptedRestart = true;
        if (peer.offerer) enqueueVoice(call, peer, () => offerVoice(call, peer, true));
        else relay(call, peer, { kind:"restart" });
      }, pc.connectionState === "failed" ? 300 : 3500);
    }
    paintVoice();
  };
  if (!peer.offerer) return;
  enqueueVoice(call, peer, async () => {
    for (const slot of mediaSlots) {
      pc.addTransceiver(slot === "mic" || slot === "screen_audio" ? "audio" : "video", { direction:"sendrecv" });
    }
    await replaceVoiceTracks(call, peer);
    await offerVoice(call, peer);
  });
}

function playVoiceAudio(call, element) {
  if (call.deaf) return;
  element.play().catch(error => {
    if (voiceCall !== call || error.name !== "NotAllowedError") return;
    call.audioBlocked = true;
    paintVoice();
  });
}

function enqueueVoice(call, peer, task) {
  peer.work = peer.work.then(async () => {
    if (voiceCall === call && call.peers.get(peer.member.id) === peer) await task();
  }).catch(() => {
    if (voiceCall !== call || call.peers.get(peer.member.id) !== peer) return;
    peer.problem = true;
    paintVoice();
  });
}

function relay(call, peer, data) {
  sendVoice(call, { type:"signal", to:peer.member.id, data });
}

async function offerVoice(call, peer, restart = false) {
  if (peer.pc.signalingState !== "stable") return;
  const offer = await peer.pc.createOffer(restart ? {iceRestart:true} : undefined);
  await peer.pc.setLocalDescription(offer);
  relay(call, peer, { kind:"offer", sdp:peer.pc.localDescription.sdp });
}

async function readRtc(call, peer, data) {
  const pc = peer.pc;
  if (data.kind === "ice") {
    if (!pc.remoteDescription) {
      if (peer.pendingIce.length < 64) peer.pendingIce.push(data.candidate);
    } else {
      await pc.addIceCandidate(data.candidate).catch(() => {});
    }
  } else if (data.kind === "offer" && !peer.offerer && pc.signalingState === "stable") {
    await pc.setRemoteDescription({ type:"offer", sdp:data.sdp });
    const lanes = pc.getTransceivers();
    if (lanes.length !== mediaSlots.length) throw new Error("Unexpected media layout");
    for (const lane of lanes) lane.direction = "sendrecv";
    await replaceVoiceTracks(call, peer);
    await pc.setLocalDescription(await pc.createAnswer());
    relay(call, peer, { kind:"answer", sdp:pc.localDescription.sdp });
    await flushVoiceIce(peer);
    await tuneVoiceSenders(call, peer);
  } else if (data.kind === "answer" && peer.offerer && pc.signalingState === "have-local-offer") {
    await pc.setRemoteDescription({ type:"answer", sdp:data.sdp });
    await flushVoiceIce(peer);
    await tuneVoiceSenders(call, peer);
  } else if (data.kind === "restart" && peer.offerer && pc.connectionState !== "connected") {
    await offerVoice(call, peer, true);
  }
}

async function flushVoiceIce(peer) {
  for (const candidate of peer.pendingIce.splice(0)) {
    await peer.pc.addIceCandidate(candidate).catch(() => {});
  }
}

async function tuneVoiceSenders(call, peer) {
  const quality = streamQuality[call.selected];
  const caps = [
    { maxBitrate:96_000 }, { maxBitrate:4_000_000, maxFramerate:30 },
    { maxBitrate:quality.bitrate, maxFramerate:quality.fps }, { maxBitrate:160_000 },
  ];
  await Promise.all(peer.pc.getTransceivers().map(async (lane, index) => {
    if (!lane.sender.track || !caps[index]) return;
    const parameters = lane.sender.getParameters();
    if (!parameters.encodings?.length) return;
    Object.assign(parameters.encodings[0], caps[index]);
    if (mediaSlots[index] === "screen") parameters.degradationPreference = "maintain-resolution";
    await lane.sender.setParameters(parameters).catch(() => {});
  }));
}

async function replaceVoiceTracks(call, peer) {
  await Promise.all(peer.pc.getTransceivers().map((lane, index) => {
    const next = call.tracks[mediaSlots[index]] || null;
    return lane.sender.track === next ? undefined : lane.sender.replaceTrack(next);
  }));
  await tuneVoiceSenders(call, peer);
}

function publishVoice(call) {
  if (voiceCall !== call) return;
  sendVoice(call, {
    type:"media",
    media:{ mic:Boolean(call.tracks.mic?.enabled), camera:Boolean(call.tracks.camera),
      screen:Boolean(call.tracks.screen), screen_audio:Boolean(call.tracks.screen_audio), deaf:call.deaf },
  });
  paintVoice();
}

function refreshVoiceTracks(call) {
  for (const peer of call.peers.values()) enqueueVoice(call, peer, () => replaceVoiceTracks(call, peer));
  publishVoice(call);
}

function applyVoiceAudio(call) {
  if (call.tracks.mic) call.tracks.mic.enabled = !call.muted && !call.deaf;
  for (const peer of call.peers.values()) {
    for (const audio of Object.values(peer.audio)) {
      audio.muted = call.deaf;
      if (!call.deaf) playVoiceAudio(call, audio);
    }
  }
}

async function requestMic(call) {
  if (call.micPending) return;
  call.micPending = true;
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio:{ echoCancellation:true, noiseSuppression:true, autoGainControl:true, channelCount:{ideal:1} },
    });
    if (voiceCall !== call) { stream.getTracks().forEach(track => track.stop()); return; }
    const track = stream.getAudioTracks()[0];
    if (!track) throw new Error("No microphone");
    call.tracks.mic = track;
    call.muted = false;
    call.notice = "";
    track.contentHint = "speech";
    track.addEventListener("ended", () => {
      if (call.tracks.mic !== track) return;
      delete call.tracks.mic;
      call.muted = true;
      refreshVoiceTracks(call);
    });
    applyVoiceAudio(call);
    refreshVoiceTracks(call);
  } catch {
    call.muted = true;
    call.notice = "Microphone unavailable. You can listen, or try unmuting again.";
  } finally { call.micPending = false; paintVoice(); }
}

function toggleMic() {
  const call = voiceCall;
  if (!call || call.micPending) return;
  if (!call.tracks.mic) { requestMic(call); paintVoice(); return; }
  call.muted = !call.muted;
  applyVoiceAudio(call);
  publishVoice(call);
}

async function toggleCamera() {
  const call = voiceCall;
  if (!call || call.cameraPending) return;
  if (call.tracks.camera) { clearCapture(call, "camera"); return; }
  call.cameraPending = true;
  paintVoice();
  try {
    const stream = await navigator.mediaDevices.getUserMedia({video:{
      width:{ideal:1920,max:1920}, height:{ideal:1080,max:1080}, frameRate:{ideal:30,max:30},
    }});
    if (voiceCall !== call) { stream.getTracks().forEach(track => track.stop()); return; }
    const track = stream.getVideoTracks()[0];
    if (!track) throw new Error("No camera");
    call.tracks.camera = track;
    call.notice = "";
    track.contentHint = "motion";
    track.addEventListener("ended", () => { if (call.tracks.camera === track) clearCapture(call, "camera"); });
    refreshVoiceTracks(call);
  } catch { call.notice = "Camera unavailable. Check your browser permissions and device."; }
  finally { call.cameraPending = false; paintVoice(); }
}

async function toggleShare() {
  const call = voiceCall;
  if (!call || call.sharePending) return;
  if (call.tracks.screen) { clearCapture(call, "screen"); return; }
  if (!navigator.mediaDevices.getDisplayMedia) {
    call.notice = "Screen sharing is available in supported desktop browsers.";
    paintVoice();
    return;
  }
  call.sharePending = true;
  call.selected = $("voice-quality").value;
  const {width,height,fps} = streamQuality[call.selected];
  paintVoice();
  try {
    const stream = await navigator.mediaDevices.getDisplayMedia({
      video:{ width:{ideal:width,max:width}, height:{ideal:height,max:height}, frameRate:{ideal:fps,max:fps} },
      audio:{ channelCount:{ideal:2}, echoCancellation:false, noiseSuppression:false, autoGainControl:false },
      systemAudio:"include", selfBrowserSurface:"exclude",
    });
    if (voiceCall !== call) { stream.getTracks().forEach(track => track.stop()); return; }
    const screen = stream.getVideoTracks()[0];
    if (!screen) throw new Error("No screen");
    const sound = stream.getAudioTracks()[0];
    call.tracks.screen = screen;
    if (sound) {
      call.tracks.screen_audio = sound;
      sound.contentHint = "music";
      sound.addEventListener("ended", () => {
        if (call.tracks.screen_audio === sound) { delete call.tracks.screen_audio; refreshVoiceTracks(call); paintVoice(); }
      });
    }
    screen.contentHint = fps > 30 ? "motion" : "detail";
    screen.addEventListener("ended", () => { if (call.tracks.screen === screen) clearCapture(call, "screen"); });
    call.notice = sound ? "Sharing screen and source audio." : "Sharing screen. This source did not provide audio.";
    refreshVoiceTracks(call);
  } catch (error) {
    call.notice = error.name === "NotAllowedError" ? "Screen sharing was canceled or permission was denied." : "This browser could not capture that screen.";
  } finally { call.sharePending = false; paintVoice(); }
}

function clearCapture(call, kind) {
  const stop = slot => {
    const track = call.tracks[slot];
    delete call.tracks[slot];
    track?.stop();
  };
  stop(kind);
  if (kind === "screen") { stop("screen_audio"); call.notice = ""; }
  refreshVoiceTracks(call);
}

function createVoiceTile(key) {
  const container = node("article", "voice-tile");
  const viewport = node("div", "voice-viewport");
  const video = node("video");
  video.autoplay = true;
  video.playsInline = true;
  video.muted = true;
  const placeholder = node("div", "voice-placeholder");
  viewport.append(video, placeholder);
  const footer = node("div", "voice-tile-label");
  const title = node("strong");
  const caption = node("span");
  const fullscreen = button("Full screen", "small-icon", () => {
    const operation = document.fullscreenElement ? document.exitFullscreen() : container.requestFullscreen?.();
    operation?.catch(() => {});
  }, "fullscreen");
  footer.append(title, caption, fullscreen);
  container.append(viewport, footer);
  container.dataset.voiceTile = key;
  return { container, video, placeholder, title, caption, fullscreen, source:null };
}

function paintVoiceTile(info) {
  let tile = voiceTiles.get(info.key);
  if (!tile) { tile = createVoiceTile(info.key); voiceTiles.set(info.key,tile); }
  tile.container.classList.toggle("voice-stream-tile", info.screen);
  tile.container.dataset.connection = info.state || "";
  tile.title.textContent = info.title;
  tile.caption.textContent = info.caption;
  tile.fullscreen.hidden = !info.screen;
  tile.video.hidden = !info.stream;
  tile.placeholder.hidden = Boolean(info.stream);
  if (!info.stream) {
    if (tile.placeholder.dataset.user !== String(info.user.id)) {
      tile.placeholder.replaceChildren(avatar(info.user.name,info.user.id,"voice-avatar",info.user.avatar));
      tile.placeholder.dataset.user = String(info.user.id);
    }
  }
  if (tile.source !== info.stream) {
    tile.source = info.stream;
    tile.video.srcObject = info.stream;
    if (info.stream) tile.video.play().catch(() => {});
  }
  return tile.container;
}

function voiceControl(id, label, active, iconName) {
  const control = $(id);
  control.setAttribute("aria-label", label);
  control.setAttribute("aria-pressed", String(active));
  control.title = label;
  if (iconName && control.dataset.icon !== iconName) {
    control.dataset.icon = iconName;
    control.replaceChildren(icon(iconName));
  }
}

function paintVoice() {
  const call = voiceCall;
  $("voice-dock").hidden = !call;
  $("voice-dock-label").textContent = call ? `${call.room.name} · ${call.state}` : "";
  const room = current?.room;
  if (!room?.voice) { clearVoiceTiles(); return; }
  const attached = call?.room.id === room.id;
  $("voice-join").hidden = attached;
  $("voice-session").hidden = !attached;
  $("voice-room-title").textContent = room.name;
  $("voice-room-topic").textContent = room.topic || "Talk with people in this room or share your screen.";
  const tiles = $("voice-tiles");
  if (!attached || !home) {
    clearVoiceTiles();
    return;
  }

  $("voice-state").textContent = call.state;
  $("voice-count").textContent = `${call.peers.size + 1} of ${call.capacity}`;
  tiles.dataset.peers = String(call.peers.size + 1);
  $("voice-enable-audio").hidden = !call.audioBlocked || call.deaf;
  const keys = new Set();
  function show(info) {
    keys.add(info.key);
    const tile = paintVoiceTile(info);
    if (tile.parentNode !== tiles) tiles.append(tile);
  }
  for (const peer of call.peers.values()) {
    if (!peer.member.media.screen) continue;
    const {user,media} = peer.member;
    show({key:`${peer.member.id}:screen`,title:`${user.name}’s stream`,user,screen:true,
      stream:peer.received.screen || null, caption:media.screen_audio ? "Live · source audio" : "Live"});
  }
  if (call.tracks.screen) {
    const screen = call.tracks.screen;
    const stats = screen.getSettings();
    call.localScreen ||= new MediaStream([screen]);
    if (call.localScreen.getVideoTracks()[0] !== screen) call.localScreen = new MediaStream([screen]);
    show({key:"local:screen",title:"Your stream",user:home.user,screen:true,stream:call.localScreen,
      caption:stats.width && stats.height ? `${stats.width} × ${stats.height} capture` : "Live preview"});
  }
  if (call.tracks.camera && call.localCamera?.getVideoTracks()[0] !== call.tracks.camera) {
    call.localCamera = new MediaStream([call.tracks.camera]);
  }
  show({key:"local:camera",title:home.user.name,user:home.user,screen:false,stream:call.tracks.camera ? call.localCamera : null,
    caption:call.deaf ? "Deafened · You" : call.tracks.mic?.enabled ? "You" : "Muted · You"});
  for (const peer of call.peers.values()) {
    const {user,media} = peer.member;
    const state = peer.pc.connectionState;
    show({key:`${peer.member.id}:camera`,title:user.name,user,screen:false,stream:media.camera ? peer.received.camera || null : null,
      state, caption:peer.problem ? "Connection failed · try rejoining" : state !== "connected" ? "Connecting" : media.deaf ? "Deafened" : media.mic ? "Voice" : "Muted"});
  }
  for (const [key,tile] of voiceTiles) {
    if (!keys.has(key)) { tile.video.srcObject = null; tile.container.remove(); voiceTiles.delete(key); }
  }
  const mic = Boolean(call.tracks.mic?.enabled);
  voiceControl("voice-mute", mic ? "Mute microphone" : "Unmute microphone", !mic, mic ? "mic" : "mic_off");
  voiceControl("voice-deafen", call.deaf ? "Undeafen" : "Deafen", call.deaf);
  voiceControl("voice-camera", call.tracks.camera ? "Turn off camera" : "Turn on camera", Boolean(call.tracks.camera));
  $("voice-mute").disabled = call.micPending || call.deaf;
  $("voice-camera").disabled = call.cameraPending || !call.id;
  $("voice-quality").disabled = call.sharePending || Boolean(call.tracks.screen);
  $("voice-share").disabled = call.sharePending || !call.id;
  $("voice-share").setAttribute("aria-pressed", String(Boolean(call.tracks.screen)));
  $("voice-share-label").textContent = call.tracks.screen ? "Stop sharing" : "Share screen";
  $("voice-notice").textContent = call.notice;
}

function clearVoiceTiles() {
  for (const tile of voiceTiles.values()) tile.video.srcObject = null;
  voiceTiles.clear();
  $("voice-tiles").replaceChildren();
}
