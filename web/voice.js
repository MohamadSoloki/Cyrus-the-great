"use strict";

// Resolution (by height) and frame rate are chosen separately; the bitrate follows from both.
const resolutions = {
  720: { width:1280, bitrate:3_500_000 },
  1080: { width:1920, bitrate:6_000_000 },
  1440: { width:2560, bitrate:10_700_000 },
  2160: { width:3840, bitrate:20_000_000 },
};
const frameRates = { 15:0.7, 30:1, 60:1.5 };

function streamSpec(height, fps) {
  return { width:resolutions[height].width, height:Number(height), fps:Number(fps), bitrate:Math.round(resolutions[height].bitrate * frameRates[fps]) };
}

const mediaSlots = ["mic", "camera", "screen", "screen_audio"];
const speakingLevel = 0.045;
let voiceCall = null;
let voiceAudioContext = null;
let voiceSettings = readVoiceSettings();
let voiceVolumes = readVoiceVolumes();
const voiceTiles = new Map();

function readVoiceSettings() {
  const settings = { mic:"", speaker:"", ptt:false, pttKey:"", pttLabel:"" };
  try {
    const saved = JSON.parse(localStorage.getItem("cyrus.voice.settings"));
    for (const key of ["mic", "speaker", "pttKey", "pttLabel"]) if (typeof saved?.[key] === "string") settings[key] = saved[key].slice(0, 200);
    settings.ptt = saved?.ptt === true && Boolean(settings.pttKey);
  } catch {}
  return settings;
}

function saveVoiceSettings(changes) {
  voiceSettings = { ...voiceSettings, ...changes };
  if (!voiceSettings.pttKey) voiceSettings.ptt = false;
  try { localStorage.setItem("cyrus.voice.settings", JSON.stringify(voiceSettings)); } catch {}
}

function readVoiceVolumes() {
  try {
    const saved = JSON.parse(localStorage.getItem("cyrus.voice.volumes"));
    return saved && typeof saved === "object" ? saved : {};
  } catch { return {}; }
}

function volumeFor(user) {
  const value = Number(voiceVolumes[user]);
  return Number.isFinite(value) ? Math.min(100, Math.max(0, value)) : 100;
}

function applyPeerAudio(peer) {
  for (const element of Object.values(peer.audio)) {
    element.volume = volumeFor(peer.member.user.id) / 100;
    if (voiceSettings.speaker && element.setSinkId) element.setSinkId(voiceSettings.speaker).catch(() => saveVoiceSettings({ speaker:"" }));
  }
}

function audioContext() {
  voiceAudioContext ||= new (window.AudioContext || window.webkitAudioContext)();
  if (voiceAudioContext.state === "suspended") voiceAudioContext.resume().catch(() => {});
  return voiceAudioContext;
}

function makeMeter(stream) {
  try {
    const context = audioContext();
    const source = context.createMediaStreamSource(stream);
    const analyser = context.createAnalyser();
    analyser.fftSize = 512;
    source.connect(analyser);
    return { source, analyser, data:new Uint8Array(analyser.fftSize), until:0 };
  } catch { return null; }
}

function stopMeter(meter) {
  try { meter?.source.disconnect(); } catch {}
}

function isSpeaking(meter, now) {
  if (!meter) return false;
  meter.analyser.getByteTimeDomainData(meter.data);
  let peak = 0;
  for (const sample of meter.data) peak = Math.max(peak, Math.abs(sample - 128));
  if (peak / 128 > speakingLevel) meter.until = now + 350;
  return now < meter.until;
}

function paintSpeaking() {
  const call = voiceCall;
  const speaking = new Set();
  if (call?.id) {
    const now = performance.now();
    const me = call.tracks.mic?.enabled && isSpeaking(call.meter, now);
    voiceTiles.get("local:camera")?.container.classList.toggle("speaking", Boolean(me));
    if (me) speaking.add(String(home.user.id));
    for (const peer of call.peers.values()) {
      const talking = !peer.member.media.deaf && isSpeaking(peer.meter, now);
      voiceTiles.get(`${peer.member.id}:camera`)?.container.classList.toggle("speaking", talking);
      if (talking) speaking.add(String(peer.member.user.id));
    }
  }
  paintVoiceTimer();
  // The same green ring on people in the sidebar's voice channel list (only people in your call can be heard).
  for (const entry of document.querySelectorAll(".voice-member")) entry.classList.toggle("speaking", speaking.has(entry.dataset.user));
}

// The channel you are in turns green and shows how long you have been connected.
function paintVoiceTimer() {
  const joined = voiceCall?.joined && voiceCall.room.id;
  for (const row of document.querySelectorAll("#voice-list button[data-room]")) {
    const here = joined === Number(row.dataset.room);
    row.classList.toggle("in-call", here);
    let timer = row.querySelector(".voice-timer");
    if (!here) { timer?.remove(); continue; }
    if (!timer) { timer = node("span", "voice-timer"); row.append(timer); }
    const seconds = Math.floor((Date.now() - voiceCall.joined) / 1000);
    const text = seconds >= 3600
      ? `${Math.floor(seconds / 3600)}:${String(Math.floor(seconds / 60) % 60).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`
      : `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
    if (timer.textContent !== text) timer.textContent = text;
  }
}

function setPushToTalk(call, down) {
  if (call.pttDown === down) return;
  call.pttDown = down;
  applyVoiceAudio(call);
  paintVoice();
}

function pttChanged() {
  const call = voiceCall;
  if (!call) return;
  call.pttDown = false;
  applyVoiceAudio(call);
  publishVoice(call);
}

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
  // The dock under the room list repeats four controls by pressing the matching stage button.
  for (const [dock, stage] of [["dock-camera", "voice-camera"], ["dock-share", "voice-share"], ["dock-mute", "voice-mute"], ["dock-deafen", "voice-deafen"]]) $(dock).addEventListener("click", () => $(stage).click());
  $("voice-return").addEventListener("click", () => { if (voiceCall) openRoom(voiceCall.room.id); });
  $("voice-enable-audio").addEventListener("click", () => {
    if (!voiceCall) return;
    voiceCall.audioBlocked = false;
    for (const peer of voiceCall.peers.values()) {
      for (const audio of Object.values(peer.audio)) playVoiceAudio(voiceCall, audio);
    }
    paintVoice();
  });
  $("voice-settings").addEventListener("click", showVoiceSettings);
  $("voice-join-settings").addEventListener("click", showVoiceSettings);
  for (const id of ["voice-share-settings", "dock-share-settings"]) $(id).addEventListener("click", showShareSettings);
  for (const [id, key] of [["voice-quality", "quality"], ["voice-fps", "fps"]]) {
    $(id).addEventListener("change", () => {
      try { localStorage.setItem(`cyrus.voice.${key}`, $(id).value); } catch {}
    });
  }
}

function initVoice() {
  voiceControls();
  try {
    // Earlier versions saved one preset name for both settings.
    const presets = { hd:["720", "30"], full:["1080", "60"], quad:["1440", "60"], ultra:["2160", "60"] };
    const saved = localStorage.getItem("cyrus.voice.quality");
    const [height, rate] = presets[saved] ?? [saved, localStorage.getItem("cyrus.voice.fps")];
    if (Object.hasOwn(resolutions, height)) $("voice-quality").value = height;
    if (Object.hasOwn(frameRates, rate)) $("voice-fps").value = rate;
  } catch {}
  window.addEventListener("pagehide", () => leaveVoice());
  const editable = target => target instanceof Element && target.closest("input, textarea, select, [contenteditable='true']");
  document.addEventListener("keydown", event => {
    const call = voiceCall;
    if (!call || !voiceSettings.ptt || event.code !== voiceSettings.pttKey || event.repeat || editable(event.target) || $("dialog").open) return;
    setPushToTalk(call, true);
  });
  document.addEventListener("keyup", event => {
    if (voiceCall && event.code === voiceSettings.pttKey) setPushToTalk(voiceCall, false);
  });
  window.addEventListener("blur", () => { if (voiceCall) setPushToTalk(voiceCall, false); });
  setInterval(paintSpeaking, 100);
  setInterval(paintShareStats, 2000);
}

// H.264 is the codec graphics cards encode, so prefer it when this device reports hardware support.
// Software H.264 is no cheaper than VP8, so without it the browser's default order stays.
let hardwareH264 = null;

function hasHardwareH264() {
  hardwareH264 ??= (async () => {
    try {
      const info = await navigator.mediaCapabilities.encodingInfo({
        type: "webrtc",
        video: { contentType: "video/H264;profile-level-id=42e01f;packetization-mode=1", width: 1920, height: 1080, bitrate: 9_000_000, framerate: 60 },
      });
      return Boolean(info.supported && info.powerEfficient);
    } catch { return false; }
  })();
  return hardwareH264;
}

async function preferVideoCodecs(pc) {
  if (!window.RTCRtpReceiver?.getCapabilities || !(await hasHardwareH264())) return;
  const codecs = RTCRtpReceiver.getCapabilities("video")?.codecs ?? [];
  const h264 = codecs.filter(codec => codec.mimeType === "video/H264");
  if (!h264.length) return;
  const order = [...h264, ...codecs.filter(codec => codec.mimeType !== "video/H264")];
  for (const lane of pc.getTransceivers()) {
    if (lane.receiver.track.kind !== "video") continue;
    try { lane.setCodecPreferences(order); } catch { /* The default order still works. */ }
  }
}

// Reads what the browser really does with the shared screen: codec, encoder type and what limits quality.
async function shareStats(call) {
  const screen = mediaSlots.indexOf("screen");
  let summary = null;
  for (const peer of call.peers.values()) {
    const lane = peer.pc.getTransceivers()[screen];
    if (!lane?.sender.track) continue;
    const report = await peer.pc.getStats(lane.sender.track).catch(() => null);
    if (!report) continue;
    for (const entry of report.values()) {
      if (entry.type !== "outbound-rtp" || !entry.frameWidth) continue;
      const hardware = entry.powerEfficientEncoder ?? !/openh264|libvpx|libaom|dav1d|simulcast/i.test(entry.encoderImplementation || "software");
      const limit = entry.qualityLimitationReason && entry.qualityLimitationReason !== "none" ? entry.qualityLimitationReason : "";
      const codec = (report.get(entry.codecId)?.mimeType || "video").replace("video/", "");
      const next = { width: entry.frameWidth, height: entry.frameHeight, fps: Math.round(entry.framesPerSecond || 0), codec, hardware, limit };
      // Report the viewer who costs the most: a CPU limit first, then a network limit.
      const weight = { cpu: 2, bandwidth: 1, "": 0 }[limit] ?? 0;
      if (!summary || weight > summary.weight) summary = { ...next, weight };
    }
  }
  return summary;
}

let sharePolling = false;

async function paintShareStats() {
  const line = $("voice-stats");
  const call = voiceCall;
  if (!call?.tracks.screen) { line.textContent = ""; return; }
  if (sharePolling) return;
  sharePolling = true;
  try {
    const stats = await shareStats(call);
    if (voiceCall !== call) return;
    if (!stats) { line.textContent = ""; return; }
    const reason = { cpu: " · CPU is limiting quality, lower the stream quality", bandwidth: " · network is limiting quality" }[stats.limit] ?? "";
    line.textContent = `Your screen: ${stats.width}×${stats.height} · ${stats.fps} fps · ${stats.codec} · ${stats.hardware ? "graphics card encoder" : "CPU encoder"}${reason}`;
  } finally { sharePolling = false; }
}

function joinVoice(muted) {
  const room = current?.room;
  if (!room || !(room.voice || room.space_id === null) || voiceCall?.room.id === room.id) return;
  if (!window.isSecureContext || !window.RTCPeerConnection || !navigator.mediaDevices) {
    toast("Open Cyrus on localhost or HTTPS in a browser with WebRTC support.");
    return;
  }
  leaveVoice();
  const call = {
    room, socket:null, id:null, peers:new Map(), tracks:{}, resolution:"1080", fps:"60", state:"Connecting",
    muted, deaf:false, pttDown:false, meter:null, notice:"", micPending:false, cameraPending:false, sharePending:false,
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
      call.joined ??= Date.now();
      call.retries = 0;
      for (const member of data.peers) createVoicePeer(call, member);
      publishVoice(call);
      refreshHome().catch(() => {});
    } else if (data.type === "joined" && call.id) {
      createVoicePeer(call, data.peer);
      publishVoice(call);
      refreshHome().catch(() => {});
    } else if (data.type === "state") {
      const peer = call.peers.get(data.peer.id);
      if (peer) peer.member = data.peer;
    } else if (data.type === "left") {
      dropVoicePeer(call, data.id);
      refreshHome().catch(() => {});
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
  stopMeter(call.meter);
  setTimeout(() => refreshHome().catch(() => {}), 700);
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
  stopMeter(peer.meter);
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
    meter:null, viewerCap:{}, viewHeight:"auto", viewFps:"auto",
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
      applyPeerAudio(peer);
      playVoiceAudio(call, element);
      if (slot === "mic") { stopMeter(peer.meter); peer.meter = makeMeter(stream); }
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
    await preferVideoCodecs(pc);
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
    await preferVideoCodecs(pc);
    await replaceVoiceTracks(call, peer);
    await pc.setLocalDescription(await pc.createAnswer());
    relay(call, peer, { kind:"answer", sdp:pc.localDescription.sdp });
    await flushVoiceIce(peer);
    await tuneVoiceSenders(call, peer);
  } else if (data.kind === "answer" && peer.offerer && pc.signalingState === "have-local-offer") {
    await pc.setRemoteDescription({ type:"answer", sdp:data.sdp });
    await flushVoiceIce(peer);
    await tuneVoiceSenders(call, peer);
  } else if (data.kind === "quality") {
    peer.viewerCap = {
      height: Object.hasOwn(resolutions, String(data.height)) ? Number(data.height) : null,
      fps: Object.hasOwn(frameRates, String(data.fps)) ? Number(data.fps) : null,
    };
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
  const quality = streamSpec(Math.min(call.resolution, peer.viewerCap.height ?? Infinity), Math.min(call.fps, peer.viewerCap.fps ?? Infinity));
  const caps = [
    { maxBitrate:96_000 }, { maxBitrate:4_000_000, maxFramerate:30 },
    { maxBitrate:quality.bitrate, maxFramerate:quality.fps }, { maxBitrate:160_000 },
  ];
  await Promise.all(peer.pc.getTransceivers().map(async (lane, index) => {
    if (!lane.sender.track || !caps[index]) return;
    const parameters = lane.sender.getParameters();
    if (!parameters.encodings?.length) return;
    Object.assign(parameters.encodings[0], caps[index]);
    if (mediaSlots[index] === "screen") {
      const height = call.tracks.screen?.getSettings().height;
      parameters.encodings[0].scaleResolutionDownBy = height && height > quality.height ? height / quality.height : 1;
      parameters.degradationPreference = "maintain-resolution";
    }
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
    media:{ mic:Boolean(call.tracks.mic) && !call.muted && !call.deaf, camera:Boolean(call.tracks.camera),
      screen:Boolean(call.tracks.screen), screen_audio:Boolean(call.tracks.screen_audio), deaf:call.deaf },
  });
  paintVoice();
}

function refreshVoiceTracks(call) {
  for (const peer of call.peers.values()) enqueueVoice(call, peer, () => replaceVoiceTracks(call, peer));
  publishVoice(call);
}

function applyVoiceAudio(call) {
  if (call.tracks.mic) call.tracks.mic.enabled = !call.muted && !call.deaf && (!voiceSettings.ptt || call.pttDown);
  for (const peer of call.peers.values()) {
    for (const audio of Object.values(peer.audio)) {
      audio.muted = call.deaf;
      if (!call.deaf) playVoiceAudio(call, audio);
    }
  }
}

async function requestMic(call, keepMuted = false) {
  if (call.micPending) return;
  call.micPending = true;
  try {
    const audio = { echoCancellation:true, noiseSuppression:true, autoGainControl:true, channelCount:{ideal:1} };
    if (voiceSettings.mic) audio.deviceId = { exact:voiceSettings.mic };
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio }); }
    catch (error) {
      if (!audio.deviceId || error.name !== "OverconstrainedError") throw error;
      saveVoiceSettings({ mic:"" });
      delete audio.deviceId;
      stream = await navigator.mediaDevices.getUserMedia({ audio });
    }
    if (voiceCall !== call) { stream.getTracks().forEach(track => track.stop()); return; }
    const track = stream.getAudioTracks()[0];
    if (!track) throw new Error("No microphone");
    call.tracks.mic = track;
    call.muted = keepMuted;
    stopMeter(call.meter);
    call.meter = makeMeter(new MediaStream([track]));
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

function restartMic(call) {
  const old = call.tracks.mic;
  if (!old) return;
  delete call.tracks.mic;
  old.stop();
  requestMic(call, call.muted);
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
  call.resolution = $("voice-quality").value;
  call.fps = $("voice-fps").value;
  const {width,height,fps} = streamSpec(call.resolution, call.fps);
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
  const tools = node("div", "voice-tile-tools");
  const volume = node("input", "voice-volume");
  volume.type = "range";
  volume.min = "0";
  volume.max = "100";
  const makeSelect = (name, choices) => {
    const select = node("select", name);
    for (const [value, label] of choices) select.append(Object.assign(node("option", "", label), { value }));
    return select;
  };
  const quality = makeSelect("voice-view-quality", [["auto", "Quality: Auto"], ["720", "720p"], ["1080", "1080p"], ["1440", "1440p"], ["2160", "4K"]]);
  const rate = makeSelect("voice-view-fps", [["auto", "FPS: Auto"], ["15", "15 fps"], ["30", "30 fps"], ["60", "60 fps"]]);
  tools.append(icon("speaker"), volume, quality, rate);
  container.append(viewport, footer, tools);
  container.dataset.voiceTile = key;
  const tile = { container, video, placeholder, title, caption, fullscreen, tools, volume, quality, rate, source:null, peer:null, userId:null };
  volume.addEventListener("input", () => {
    voiceVolumes[tile.userId] = Number(volume.value);
    try { localStorage.setItem("cyrus.voice.volumes", JSON.stringify(voiceVolumes)); } catch {}
    volume.title = `${volume.value}%`;
    for (const peer of voiceCall?.peers.values() ?? []) if (peer.member.user.id === tile.userId) applyPeerAudio(peer);
  });
  for (const select of [quality, rate]) select.addEventListener("change", () => {
    if (!tile.peer || !voiceCall) return;
    tile.peer.viewHeight = quality.value;
    tile.peer.viewFps = rate.value;
    relay(voiceCall, tile.peer, { kind:"quality", height:quality.value, fps:rate.value });
  });
  return tile;
}

function paintVoiceTile(info) {
  let tile = voiceTiles.get(info.key);
  if (!tile) { tile = createVoiceTile(info.key); voiceTiles.set(info.key,tile); }
  tile.container.classList.toggle("voice-stream-tile", info.screen);
  tile.container.dataset.connection = info.state || "";
  tile.title.textContent = info.title;
  tile.caption.textContent = info.caption;
  tile.fullscreen.hidden = !info.screen;
  tile.peer = info.peer || null;
  tile.userId = info.user.id;
  tile.volume.hidden = !info.peer || info.screen;
  tile.quality.hidden = tile.rate.hidden = !info.peer || !info.screen;
  tile.tools.hidden = tile.volume.hidden && tile.quality.hidden;
  if (!tile.volume.hidden) {
    if (document.activeElement !== tile.volume) tile.volume.value = String(volumeFor(info.user.id));
    tile.volume.title = `${tile.volume.value}%`;
    tile.volume.setAttribute("aria-label", `Volume for ${info.user.name}`);
  }
  if (!tile.quality.hidden) {
    if (document.activeElement !== tile.quality) tile.quality.value = info.peer.viewHeight;
    if (document.activeElement !== tile.rate) tile.rate.value = info.peer.viewFps;
    tile.quality.setAttribute("aria-label", `Stream quality for ${info.user.name}`);
    tile.rate.setAttribute("aria-label", `Stream frame rate for ${info.user.name}`);
  }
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

function paintVoiceDock(call) {
  const space = home?.spaces.find(item => item.id === call.room.space_id);
  $("voice-dock-state").textContent = call.state;
  $("voice-dock").classList.toggle("connected", Boolean(call.id));
  $("voice-dock-label").textContent = space ? `${call.room.name} / ${space.name}` : call.room.name;
  const mic = Boolean(call.tracks.mic) && !call.muted && !call.deaf;
  voiceControl("dock-mute", mic ? "Mute microphone" : "Unmute microphone", !mic, mic ? "mic" : "mic_off");
  voiceControl("dock-deafen", call.deaf ? "Undeafen" : "Deafen", call.deaf);
  voiceControl("dock-camera", call.tracks.camera ? "Turn off camera" : "Turn on camera", Boolean(call.tracks.camera));
  voiceControl("dock-share", call.tracks.screen ? "Stop sharing" : "Share screen", Boolean(call.tracks.screen));
  $("dock-mute").disabled = call.micPending || call.deaf;
  $("dock-camera").disabled = call.cameraPending || !call.id;
  $("dock-share").disabled = call.sharePending || !call.id;
}

function paintVoice() {
  const call = voiceCall;
  $("voice-dock").hidden = !call;
  if (call) paintVoiceDock(call);
  const room = current?.room;
  // Voice rooms always show the stage; a direct or group chat shows it only while a call is live.
  const direct = Boolean(room) && room.space_id === null;
  const attached = Boolean(room) && call?.room.id === room.id;
  const others = direct ? (room.voice_users || []).filter(person => person.id !== home?.user.id) : [];
  const stage = Boolean(room) && (room.voice || (direct && (attached || room.voice_users?.length > 0)));
  $("voice-stage").hidden = !stage;
  $("voice-stage").classList.toggle("compact", direct);
  $("call-button").hidden = !direct;
  $("call-button").disabled = attached;
  if (!stage) { clearVoiceTiles(); return; }
  $("voice-join").hidden = attached;
  $("voice-session").hidden = !attached;
  $("voice-room-title").textContent = direct ? (others.length ? `${others.map(person => person.name).join(", ")} ${others.length > 1 ? "are" : "is"} in a call` : `Call ${room.name}`) : room.name;
  $("voice-room-topic").textContent = direct ? "Join to talk or share your screen." : room.topic || "Talk with people in this room or share your screen.";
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
      stream:peer.received.screen || null, peer, caption:media.screen_audio ? "Live · source audio" : "Live"});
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
    caption:call.deaf ? "Deafened · You" : !call.tracks.mic || call.muted ? "Muted · You" : voiceSettings.ptt ? (call.pttDown ? "Talking · You" : "Push to talk · You") : "You"});
  for (const peer of call.peers.values()) {
    const {user,media} = peer.member;
    const state = peer.pc.connectionState;
    show({key:`${peer.member.id}:camera`,title:user.name,user,screen:false,peer,stream:media.camera ? peer.received.camera || null : null,
      state, caption:peer.problem ? (call.iceServers.some(server => server.urls.some(url => /^turns?:/.test(url))) ? "Connection failed · try rejoining" : "Connection failed · this server has no TURN relay") : state !== "connected" ? "Connecting" : media.deaf ? "Deafened" : media.mic ? "Voice" : "Muted"});
  }
  for (const [key,tile] of voiceTiles) {
    if (!keys.has(key)) { tile.video.srcObject = null; tile.container.remove(); voiceTiles.delete(key); }
  }
  const mic = Boolean(call.tracks.mic) && !call.muted && !call.deaf;
  voiceControl("voice-mute", mic ? "Mute microphone" : "Unmute microphone", !mic, mic ? "mic" : "mic_off");
  voiceControl("voice-deafen", call.deaf ? "Undeafen" : "Deafen", call.deaf);
  voiceControl("voice-camera", call.tracks.camera ? "Turn off camera" : "Turn on camera", Boolean(call.tracks.camera));
  $("voice-mute").disabled = call.micPending || call.deaf;
  $("voice-camera").disabled = call.cameraPending || !call.id;
  $("voice-quality").disabled = $("voice-fps").disabled = call.sharePending || Boolean(call.tracks.screen);
  $("voice-share").disabled = call.sharePending || !call.id;
  $("voice-share").setAttribute("aria-pressed", String(Boolean(call.tracks.screen)));
  $("voice-share-label").textContent = call.tracks.screen ? "Stop sharing" : "Share screen";
  $("voice-notice").textContent = call.notice || (voiceSettings.ptt ? `Push to talk: hold ${voiceSettings.pttLabel}` : "");
}

function clearVoiceTiles() {
  for (const tile of voiceTiles.values()) tile.video.srcObject = null;
  voiceTiles.clear();
  $("voice-tiles").replaceChildren();
}


// Resolution and frame rate live in two hidden selects (they hold the saved choice); the gear next to Share screen edits them here.
function showShareSettings() {
  const sharing = Boolean(voiceCall?.tracks.screen);
  const field = (label, store) => {
    const select = node("select");
    for (const option of $(store).options) select.append(Object.assign(node("option", "", option.textContent), { value: option.value }));
    select.value = $(store).value;
    select.disabled = sharing;
    select.addEventListener("change", () => {
      $(store).value = select.value;
      $(store).dispatchEvent(new Event("change"));
    });
    const row = node("label", "", label);
    row.append(select);
    return row;
  };
  const note = node("p", "dialog-description", sharing ? "Stop sharing to change these." : "These apply the next time you start sharing.");
  dialog("Screen share settings", [field("Resolution", "voice-quality"), field("Frame rate", "voice-fps"), note]);
}

async function showVoiceSettings() {
  let devices = [];
  try { devices = await navigator.mediaDevices.enumerateDevices(); } catch {}
  const picker = (label, kind, current, fallback, change) => {
    const field = node("label", "", label);
    const select = node("select");
    const base = node("option", "", "System default");
    base.value = "";
    select.append(base);
    devices.filter(device => device.kind === kind && device.deviceId && device.deviceId !== "default").forEach((device, index) => {
      const option = node("option", "", device.label || `${fallback} ${index + 1}`);
      option.value = device.deviceId;
      select.append(option);
    });
    select.value = [...select.options].some(option => option.value === current) ? current : "";
    select.addEventListener("change", () => change(select.value));
    field.append(select);
    return field;
  };
  const content = node("div", "voice-settings");
  content.append(picker("Microphone", "audioinput", voiceSettings.mic, "Microphone", value => {
    saveVoiceSettings({ mic:value });
    if (voiceCall) restartMic(voiceCall);
  }));
  if ("setSinkId" in HTMLMediaElement.prototype) {
    content.append(picker("Speaker", "audiooutput", voiceSettings.speaker, "Speaker", value => {
      saveVoiceSettings({ speaker:value });
      for (const peer of voiceCall?.peers.values() ?? []) applyPeerAudio(peer);
    }));
  } else {
    content.append(node("p", "dialog-description", "This device always plays voice through its system output."));
  }
  const group = node("div", "ptt-setting");
  const toggle = node("label", "ptt-toggle");
  const box = node("input");
  box.type = "checkbox";
  box.checked = voiceSettings.ptt;
  toggle.append(box, node("span", "", "Push to talk"));
  const key = node("button", "secondary");
  key.type = "button";
  const paintKey = () => { key.textContent = voiceSettings.pttKey ? `Key: ${voiceSettings.pttLabel}` : "Set key"; };
  const capture = () => {
    key.textContent = "Press a key…";
    const listen = event => {
      event.preventDefault();
      event.stopPropagation();
      document.removeEventListener("keydown", listen, true);
      if (event.code !== "Escape") {
        const label = event.code === "Space" ? "Space" : event.key.length === 1 ? event.key.toUpperCase() : event.key;
        saveVoiceSettings({ pttKey:event.code, pttLabel:label });
        box.checked = true;
        saveVoiceSettings({ ptt:true });
        pttChanged();
      }
      paintKey();
    };
    document.addEventListener("keydown", listen, true);
  };
  box.addEventListener("change", () => {
    if (box.checked && !voiceSettings.pttKey) { box.checked = false; capture(); return; }
    saveVoiceSettings({ ptt:box.checked });
    pttChanged();
  });
  key.addEventListener("click", capture);
  paintKey();
  group.append(toggle, key);
  content.append(group, node("p", "dialog-description", "Push to talk works while the Cyrus window is focused. Hold the key to speak; your microphone stays silent otherwise."));
  dialog("Voice settings", [content]);
}
