/** Private WebRTC mesh for human teammates. Microphone tracks are disabled except while PTT is held. */
export class TeamVoiceChat {
  constructor({ client, playerId, team, onStatus = () => {}, mediaDevices = globalThis.navigator?.mediaDevices, peerConnectionFactory = (config) => new RTCPeerConnection(config) } = {}) {
    this.client = client;
    this.playerId = playerId;
    this.team = team;
    this.onStatus = onStatus;
    this.mediaDevices = mediaDevices;
    this.peerConnectionFactory = peerConnectionFactory;
    this.stream = null;
    this.peers = new Map();
    this.senders = new Map();
    this.pendingCandidates = new Map();
    this.audioElements = new Map();
    this.eligiblePeers = new Set();
    this.pollTimer = null;
    this.polling = false;
    this.disposed = false;
    this.starting = null;
    this.pttPressed = false;
  }

  syncPeers(players = [], phase = 'playing') {
    const activeMatch = phase === 'playing' || phase === 'halftime';
    const eligible = new Set((activeMatch ? players : []).filter(player =>
      player && player.id !== this.playerId && player.team === this.team &&
      player.isBot !== true && player.connected === true && player.aiControlled !== true
    ).map(player => player.id));
    this.eligiblePeers = eligible;
    if (!activeMatch) this.stopCapture();
    for (const [id, connection] of this.peers) {
      if (!eligible.has(id)) {
        connection.close();
        this.peers.delete(id);
        this.senders.delete(id);
        this.pendingCandidates.delete(id);
        this.audioElements.get(id)?.remove();
        this.audioElements.delete(id);
      }
    }
    for (const id of eligible) this.ensurePeer(id);
    if (eligible.size && !this.pollTimer && !this.disposed) this.pollTimer = setInterval(() => { void this.pollSignals(); }, 300);
  }

  async start() {
    if (this.disposed) throw new Error('VOICE_CHAT_DISPOSED');
    if (this.stream) return true;
    if (this.starting) return this.starting;
    this.starting = (async () => {
      if (!this.mediaDevices?.getUserMedia) throw new Error('VOICE_MICROPHONE_UNAVAILABLE');
      this.stream = await this.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }, video: false });
      for (const track of this.stream.getAudioTracks()) track.enabled = false;
      for (const [id, sender] of this.senders) {
        const track = this.stream.getAudioTracks()[0] || null;
        await sender.replaceTrack(track);
      }
      if (!this.pollTimer) this.pollTimer = setInterval(() => { void this.pollSignals(); }, 300);
      this.onStatus('Micro prêt · maintenez pour parler');
      return true;
    })().catch(error => { this.stopCapture(); throw error; }).finally(() => { this.starting = null; });
    return this.starting;
  }

  async beginTalking() {
    this.pttPressed = true;
    try { await this.start(); }
    catch (error) { this.pttPressed = false; throw error; }
    if (this.disposed || !this.pttPressed) { this.stopCapture(); return false; }
    for (const track of this.stream.getAudioTracks()) track.enabled = true;
    this.onStatus('Transmission à votre équipe');
    return true;
  }

  endTalking() {
    this.pttPressed = false;
    this.stopCapture();
    if (!this.disposed) this.onStatus('Micro coupé');
  }

  stopCapture() {
    const tracks = this.stream?.getAudioTracks?.() || [];
    for (const track of tracks) { track.enabled = false; track.stop(); }
    this.stream = null;
    for (const sender of this.senders.values()) void sender.replaceTrack(null).catch(() => {});
  }

  ensurePeer(peerId) {
    if (this.peers.has(peerId) || !this.eligiblePeers.has(peerId) || this.disposed) return this.peers.get(peerId) || null;
    const pc = this.peerConnectionFactory({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] });
    this.peers.set(peerId, pc);
    const audioTransceiver = pc.addTransceiver('audio', { direction: 'sendrecv' });
    this.senders.set(peerId, audioTransceiver.sender);
    pc.onicecandidate = event => {
      if (event.candidate) void this.sendSignal(peerId, 'ice-candidate', event.candidate.toJSON?.() || event.candidate);
    };
    pc.ontrack = event => {
      let audio = this.audioElements.get(peerId);
      if (!audio) {
        audio = document.createElement('audio');
        audio.autoplay = true;
        audio.playsInline = true;
        audio.setAttribute('aria-hidden', 'true');
        audio.style.display = 'none';
        document.body.appendChild(audio);
        this.audioElements.set(peerId, audio);
      }
      audio.srcObject = event.streams?.[0] || new MediaStream([event.track]);
      void audio.play().catch(() => this.onStatus('Touchez le bouton vocal pour autoriser le son'));
    };
    if (this.playerId < peerId) {
      void pc.createOffer().then(offer => pc.setLocalDescription(offer)).then(() =>
        this.sendSignal(peerId, 'offer', pc.localDescription)
      ).catch(() => this.onStatus('Connexion vocale indisponible'));
    }
    return pc;
  }

  async sendSignal(targetId, type, signal) {
    try { await this.client.sendTeamVoiceSignal({ targetId, type, signal }); }
    catch { this.onStatus('Connexion vocale interrompue'); }
  }

  async pollSignals() {
    if (this.polling || this.disposed) return;
    this.polling = true;
    try {
      const result = await this.client.pollTeamVoiceSignals();
      for (const item of result?.signals || []) await this.applySignal(item);
    } catch { /* Transient polling errors are retried on the next interval. */ }
    finally { this.polling = false; }
  }

  async applySignal(item) {
    const peerId = item?.fromId;
    if (!this.eligiblePeers.has(peerId) || !['offer', 'answer', 'ice-candidate'].includes(item.type)) return false;
    const pc = this.ensurePeer(peerId);
    if (!pc) return false;
    try {
      if (item.type === 'offer') {
        await pc.setRemoteDescription(item.signal);
        await this.flushCandidates(peerId, pc);
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        await this.sendSignal(peerId, 'answer', pc.localDescription);
      } else if (item.type === 'answer') {
        if (pc.signalingState === 'have-local-offer') {
          await pc.setRemoteDescription(item.signal);
          await this.flushCandidates(peerId, pc);
        }
      } else if (pc.remoteDescription) {
        await pc.addIceCandidate(item.signal);
      } else {
        const pending = this.pendingCandidates.get(peerId) || [];
        if (pending.length < 32) pending.push(item.signal);
        this.pendingCandidates.set(peerId, pending);
      }
      return true;
    } catch { return false; }
  }

  async flushCandidates(peerId, pc) {
    const pending = this.pendingCandidates.get(peerId) || [];
    this.pendingCandidates.delete(peerId);
    for (const candidate of pending) {
      try { await pc.addIceCandidate(candidate); } catch { /* Ignore invalid or stale ICE candidates. */ }
    }
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.pttPressed = false;
    clearInterval(this.pollTimer);
    for (const pc of this.peers.values()) pc.close();
    this.peers.clear();
    this.senders.clear();
    this.pendingCandidates.clear();
    for (const audio of this.audioElements.values()) { audio.pause?.(); audio.srcObject = null; audio.remove(); }
    this.audioElements.clear();
    for (const track of this.stream?.getTracks?.() || []) track.stop();
    this.stream = null;
  }
}
