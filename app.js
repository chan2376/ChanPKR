const sessionState = {
  device: null,
  gameMode: 'holdem',
  gameTitle: '텍사스 홀덤',
  stackPreset: '10,000 / 50-100'
};

// 멀티플레이 네트워크 및 플레이어 상태
const netState = {
  peer: null,
  isHost: false,
  gameMode: 'holdem',   // 'holdem' | 'omaha' | 'seven'
  roomCode: '',
  hostConn: null,
  connections: [],      // 방장이 관리하는 게스트 연결 목록
  players: [],          // { id, name, stack, isHost, isBot, bet, totalHandBet, role, folded, acted, openCards, studChosen }
  myId: null,
  startingStack: 10000,
  sb: 50,
  bb: 100
};

// 게임 진행 상태
const gameState = {
  isPlaying: false,
  isTension: false,      // 올인 런아웃(심장박동 텐션 모드) 여부
  tensionStep: 0,
  phase: 'WAITING',
  pot: 0,
  dealerIndex: -1,
  turnIndex: -1,
  turnSeq: 0,
  highestBet: 0,
  minRaise: 100,
  myCards: [],
  communityCards: [],
  revealedHands: {},     // 쇼다운 시 공개된 생존자 패 { playerId: [...] }
  winners: [],           // 승자 ID 배열
  handRanks: {},         // { playerId: '풀하우스' }
  lastAction: null       // { seq, playerId, type, label, amount, isOverbet, isAllIn }
};

// 방장 전용 비공개 데이터 및 타이머
const hostSecret = {
  deck: [],
  hands: {},
  botTimer: null,
  turnTimer: null,
  tensionTimer: null,
  actionSeq: 0
};

// 세븐포커 초구 4장 선택 UI 로컬 상태
const studPickState = {
  discardIdx: null,
  openIdx: null
};

const TURN_LIMIT_SEC = 25;
let localTimerState = {
  seq: -1,
  deadline: 0,
  intervalId: null
};

let isJoiningRoom = false;
let localFxState = {
  lastActionSeq: 0,
  lastTensionStep: 0,
  displayedPot: 0,
  potAnimFrame: null
};

// =========================================
// 실시간 열린 방 목록 디렉터리 (Serverless PeerJS Hub)
// =========================================
const LOBBY_HUB_ID = 'chanstable-lobby-hub-v1';
const lobbyDirectory = {
  hubPeer: null,
  isHubOwner: false,
  clientPeer: null,
  hubConn: null,
  rooms: {},             // { [code]: { code, hostName, gameMode, playerCount, maxPlayers, sb, bb, isPlaying, updatedAt } }
  heartbeatTimer: null,
  cleanupTimer: null
};

function initLobbyDirectory() {
  injectOpenRoomsPanel();
  fetchOpenRoomsList();
}

function injectOpenRoomsPanel() {
  const screen2 = document.getElementById('screen-2');
  if (!screen2 || document.getElementById('open-rooms-panel')) return;

  const panel = document.createElement('div');
  panel.id = 'open-rooms-panel';
  panel.className = 'open-rooms-panel';
  panel.innerHTML = `
    <div class="open-rooms-header">
      <div class="open-rooms-title">🟢 현재 열려 있는 테이블</div>
      <button type="button" class="open-rooms-refresh" onclick="fetchOpenRoomsList()">🔄 새로고침</button>
    </div>
    <div id="open-rooms-list" class="open-rooms-list">
      <div class="open-rooms-empty">열린 방 목록을 불러오는 중입니다...</div>
    </div>
  `;

  const firstChild = screen2.firstElementChild;
  if (firstChild && firstChild.nextSibling) {
    screen2.insertBefore(panel, firstChild.nextSibling);
  } else {
    screen2.appendChild(panel);
  }
}

function renderOpenRoomsList(roomsObj) {
  const listEl = document.getElementById('open-rooms-list');
  if (!listEl) return;

  const now = Date.now();
  const validRooms = Object.values(roomsObj || {}).filter(r => (now - (r.updatedAt || 0)) < 9000);

  if (validRooms.length === 0) {
    listEl.innerHTML = `<div class="open-rooms-empty">현재 열려 있는 공개 방이 없습니다. 아래에서 종목을 선택해 첫 테이블을 열어보세요!</div>`;
    return;
  }

  const modeNames = { holdem: '텍사스 홀덤', omaha: '오마하', seven: '세븐포커' };
  listEl.innerHTML = '';

  validRooms.forEach(room => {
    const isFull = room.playerCount >= (room.maxPlayers || 7);
    const item = document.createElement('div');
    item.className = 'open-room-item';

    const info = document.createElement('div');
    info.className = 'open-room-info';

    const top = document.createElement('div');
    top.className = 'open-room-top';

    const modeBadge = document.createElement('span');
    modeBadge.className = 'open-room-mode';
    modeBadge.textContent = modeNames[room.gameMode] || '텍사스 홀덤';

    const hostText = document.createElement('span');
    hostText.className = 'open-room-host';
    hostText.textContent = `[${room.code}] ${room.hostName} 님의 방`;

    top.append(modeBadge, hostText);

    const meta = document.createElement('div');
    meta.className = 'open-room-meta';
    const stateLabel = room.isPlaying ? '게임 진행중' : '대기중';
    meta.textContent = `인원 ${room.playerCount}/${room.maxPlayers || 7}명 · 블라인드 ${room.sb}/${room.bb} · ${stateLabel}`;

    info.append(top, meta);

    const joinBtn = document.createElement('button');
    joinBtn.type = 'button';
    joinBtn.className = 'open-room-join-btn';
    joinBtn.disabled = isFull;
    joinBtn.textContent = isFull ? '만석' : '바로 입장';
    joinBtn.onclick = () => quickJoinFromLobby(room.code, room.gameMode);

    item.append(info, joinBtn);
    listEl.appendChild(item);
  });
}

function unregisterCurrentRoom() {
  if (lobbyDirectory.heartbeatTimer) {
    clearInterval(lobbyDirectory.heartbeatTimer);
    lobbyDirectory.heartbeatTimer = null;
  }

  const code = netState.roomCode;
  if (!code) return;

  if (lobbyDirectory.isHubOwner) {
    delete lobbyDirectory.rooms[code];
    renderOpenRoomsList(lobbyDirectory.rooms);
  } else if (lobbyDirectory.hubConn && lobbyDirectory.hubConn.open) {
    lobbyDirectory.hubConn.send({ type: 'UNREGISTER_ROOM', code });
  }
}

function quickJoinFromLobby(code, gameMode) {
  const nameInput = document.getElementById('player-name');
  let nick = nameInput ? nameInput.value.trim() : '';

  if (!nick) {
    const entered = prompt('테이블에서 사용할 닉네임을 입력해 주세요:');
    if (!entered || !entered.trim()) return;
    nick = entered.trim();
    if (nameInput) nameInput.value = nick;
  }

  const codeInput = document.getElementById('invite-code');
  if (codeInput) codeInput.value = code;

  const modeLabelMap = { holdem: '텍사스 홀덤', omaha: '오마하 홀덤', seven: '세븐포커' };
  sessionState.gameMode = gameMode || 'holdem';
  sessionState.gameTitle = modeLabelMap[sessionState.gameMode] || '텍사스 홀덤';

  handleJoinRoom();
}

function fetchOpenRoomsList() {
  injectOpenRoomsPanel();

  if (lobbyDirectory.isHubOwner) {
    renderOpenRoomsList(lobbyDirectory.rooms);
    return;
  }

  if (lobbyDirectory.clientPeer && !lobbyDirectory.clientPeer.destroyed) {
    lobbyDirectory.clientPeer.destroy();
  }

  const client = new Peer();
  lobbyDirectory.clientPeer = client;

  client.on('open', () => {
    const conn = client.connect(LOBBY_HUB_ID);
    lobbyDirectory.hubConn = conn;

    const fallbackTimer = setTimeout(() => {
      renderOpenRoomsList({});
    }, 2500);

    conn.on('open', () => {
      conn.send({ type: 'GET_ROOMS' });
    });

    conn.on('data', (data) => {
      if (data.type === 'ROOM_LIST') {
        clearTimeout(fallbackTimer);
        renderOpenRoomsList(data.rooms || {});
      }
    });

    conn.on('error', () => {
      clearTimeout(fallbackTimer);
      renderOpenRoomsList({});
    });
  });

  client.on('error', () => {
    renderOpenRoomsList({});
  });
}

function broadcastDirectoryToClients(hubPeer) {
  if (!hubPeer || hubPeer.destroyed) return;
  const now = Date.now();
  Object.keys(lobbyDirectory.rooms).forEach(code => {
    if (now - (lobbyDirectory.rooms[code].updatedAt || 0) > 9000) {
      delete lobbyDirectory.rooms[code];
    }
  });
  renderOpenRoomsList(lobbyDirectory.rooms);
}

function startHostLobbyRegistration() {
  if (!netState.isHost || !netState.roomCode) return;

  const buildRoomSnapshot = () => {
    const hostPlayer = netState.players.find(p => p.isHost) || netState.players[0];
    return {
      code: netState.roomCode,
      hostName: hostPlayer ? hostPlayer.name : '방장',
      gameMode: netState.gameMode,
      playerCount: netState.players.length,
      maxPlayers: 7,
      sb: netState.sb,
      bb: netState.bb,
      isPlaying: gameState.isPlaying,
      updatedAt: Date.now()
    };
  };

  const tryClaimOrRegister = () => {
    if (!netState.isHost || !netState.roomCode) return;

    if (lobbyDirectory.isHubOwner && lobbyDirectory.hubPeer && !lobbyDirectory.hubPeer.destroyed) {
      lobbyDirectory.rooms[netState.roomCode] = buildRoomSnapshot();
      broadcastDirectoryToClients(lobbyDirectory.hubPeer);
      return;
    }

    const probePeer = new Peer(LOBBY_HUB_ID);
    probePeer.on('open', () => {
      lobbyDirectory.hubPeer = probePeer;
      lobbyDirectory.isHubOwner = true;
      lobbyDirectory.rooms[netState.roomCode] = buildRoomSnapshot();

      probePeer.on('connection', (conn) => {
        conn.on('data', (msg) => {
          if (msg.type === 'GET_ROOMS') {
            broadcastDirectoryToClients(probePeer);
            conn.send({ type: 'ROOM_LIST', rooms: lobbyDirectory.rooms });
          } else if (msg.type === 'REGISTER_ROOM' && msg.room) {
            lobbyDirectory.rooms[msg.room.code] = { ...msg.room, updatedAt: Date.now() };
          } else if (msg.type === 'UNREGISTER_ROOM' && msg.code) {
            delete lobbyDirectory.rooms[msg.code];
            renderOpenRoomsList(lobbyDirectory.rooms);
          }
        });
      });
    });

    probePeer.on('error', (err) => {
      if (err.type === 'unavailable-id') {
        if (!lobbyDirectory.clientPeer || lobbyDirectory.clientPeer.destroyed) {
          lobbyDirectory.clientPeer = new Peer();
          lobbyDirectory.clientPeer.on('open', () => {
            const conn = lobbyDirectory.clientPeer.connect(LOBBY_HUB_ID);
            lobbyDirectory.hubConn = conn;
            conn.on('open', () => {
              conn.send({ type: 'REGISTER_ROOM', room: buildRoomSnapshot() });
            });
          });
        } else if (lobbyDirectory.hubConn && lobbyDirectory.hubConn.open) {
          lobbyDirectory.hubConn.send({ type: 'REGISTER_ROOM', room: buildRoomSnapshot() });
        } else if (lobbyDirectory.clientPeer.open) {
          const conn = lobbyDirectory.clientPeer.connect(LOBBY_HUB_ID);
          lobbyDirectory.hubConn = conn;
          conn.on('open', () => {
            conn.send({ type: 'REGISTER_ROOM', room: buildRoomSnapshot() });
          });
        }
      }
    });
  };

  tryClaimOrRegister();
  if (lobbyDirectory.heartbeatTimer) clearInterval(lobbyDirectory.heartbeatTimer);
  lobbyDirectory.heartbeatTimer = setInterval(tryClaimOrRegister, 3000);
}

// =========================================
// Web Audio API 카지노 효과음 엔진
// =========================================
const SoundFX = {
  ctx: null,
  enabled: true,

  init() {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx) this.ctx = new AudioCtx();
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  },

  deal() {
    if (!this.enabled) return;
    this.init();
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(520, now);
    osc.frequency.exponentialRampToValueAtTime(140, now + 0.06);
    gain.gain.setValueAtTime(0.14, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.06);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.065);
  },

  fold() {
    if (!this.enabled) return;
    this.init();
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    [0, 0.055].forEach((delay, idx) => {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(idx === 0 ? 390 : 320, now + delay);
      osc.frequency.exponentialRampToValueAtTime(95, now + delay + 0.11);
      gain.gain.setValueAtTime(0.13, now + delay);
      gain.gain.exponentialRampToValueAtTime(0.001, now + delay + 0.12);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(now + delay);
      osc.stop(now + delay + 0.125);
    });
  },

  chip() {
    if (!this.enabled) return;
    this.init();
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    [1850, 2420].forEach((freq, idx) => {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + idx * 0.035);
      gain.gain.setValueAtTime(0.1, now + idx * 0.035);
      gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.035 + 0.08);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(now + idx * 0.035);
      osc.stop(now + idx * 0.035 + 0.085);
    });
  },

  allIn() {
    if (!this.enabled) return;
    this.init();
    if (!this.ctx) return;
    const now = this.ctx.currentTime;

    const subOsc = this.ctx.createOscillator();
    const subGain = this.ctx.createGain();
    subOsc.type = 'sawtooth';
    subOsc.frequency.setValueAtTime(135, now);
    subOsc.frequency.exponentialRampToValueAtTime(38, now + 0.36);
    subGain.gain.setValueAtTime(0.24, now);
    subGain.gain.exponentialRampToValueAtTime(0.001, now + 0.38);
    subOsc.connect(subGain);
    subGain.connect(this.ctx.destination);
    subOsc.start(now);
    subOsc.stop(now + 0.4);

    [1600, 2100, 2650, 3100].forEach((freq, idx) => {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, now + idx * 0.04);
      gain.gain.setValueAtTime(0.1, now + idx * 0.04);
      gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.04 + 0.14);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(now + idx * 0.04);
      osc.stop(now + idx * 0.04 + 0.15);
    });
  },

  heartbeat() {
    if (!this.enabled) return;
    this.init();
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    [0, 0.16].forEach((delay, idx) => {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(idx === 0 ? 78 : 64, now + delay);
      osc.frequency.exponentialRampToValueAtTime(34, now + delay + 0.12);
      gain.gain.setValueAtTime(idx === 0 ? 0.24 : 0.18, now + delay);
      gain.gain.exponentialRampToValueAtTime(0.001, now + delay + 0.13);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(now + delay);
      osc.stop(now + delay + 0.14);
    });
  },

  check() {
    if (!this.enabled) return;
    this.init();
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    [0, 0.09].forEach((delay) => {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(260, now + delay);
      osc.frequency.exponentialRampToValueAtTime(110, now + delay + 0.045);
      gain.gain.setValueAtTime(0.15, now + delay);
      gain.gain.exponentialRampToValueAtTime(0.001, now + delay + 0.05);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(now + delay);
      osc.stop(now + delay + 0.055);
    });
  },

  myTurn() {
    if (!this.enabled) return;
    this.init();
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    [587.33, 880].forEach((freq, idx) => {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + idx * 0.1);
      gain.gain.setValueAtTime(0.12, now + idx * 0.1);
      gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.1 + 0.22);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(now + idx * 0.1);
      osc.stop(now + idx * 0.1 + 0.24);
    });
  },

  win() {
    if (!this.enabled) return;
    this.init();
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    [523.25, 659.25, 783.99, 1046.5].forEach((freq, idx) => {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, now + idx * 0.08);
      gain.gain.setValueAtTime(0.14, now + idx * 0.08);
      gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.08 + 0.35);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(now + idx * 0.08);
      osc.stop(now + idx * 0.08 + 0.38);
    });
  }
};

function toggleSound() {
  SoundFX.enabled = !SoundFX.enabled;
  if (SoundFX.enabled) SoundFX.init();
  const pill = document.getElementById('pill-sound');
  const icon = document.getElementById('pill-sound-icon');
  const text = document.getElementById('pill-sound-text');
  pill.classList.toggle('selected', SoundFX.enabled);
  icon.textContent = SoundFX.enabled ? '🔊' : '🔇';
  text.textContent = SoundFX.enabled ? '효과음 ON' : '음소거';
}

let prevAudioSnapshot = {
  isPlaying: false,
  pot: 0,
  commCount: 0,
  myCardCount: 0,
  turnSeq: -1,
  phase: '',
  actionSeq: 0
};

function triggerAudioFromStateChange() {
  const isNewAction = gameState.lastAction && gameState.lastAction.seq !== prevAudioSnapshot.actionSeq;
  const isNewAllIn = isNewAction && gameState.lastAction.isAllIn;
  const isNewFold = isNewAction && gameState.lastAction.type === 'FOLD';

  if (!prevAudioSnapshot.isPlaying && gameState.isPlaying) {
    SoundFX.deal();
  } else if (isNewAllIn) {
    SoundFX.allIn();
  } else if (isNewFold) {
    SoundFX.fold();
  } else if (gameState.communityCards.length > prevAudioSnapshot.commCount || gameState.myCards.length > prevAudioSnapshot.myCardCount) {
    SoundFX.deal();
  } else if (gameState.isPlaying && gameState.pot > prevAudioSnapshot.pot) {
    SoundFX.chip();
  } else if (gameState.isPlaying && gameState.turnSeq !== prevAudioSnapshot.turnSeq && gameState.pot === prevAudioSnapshot.pot && prevAudioSnapshot.turnSeq !== -1) {
    SoundFX.check();
  }

  if (!gameState.isPlaying && (gameState.phase.includes('승리') || gameState.phase.includes('분배')) && prevAudioSnapshot.phase !== gameState.phase) {
    SoundFX.win();
  }

  if (gameState.isPlaying && !gameState.isTension && gameState.turnSeq !== prevAudioSnapshot.turnSeq) {
    const turnPlayer = netState.players[gameState.turnIndex];
    if (turnPlayer && turnPlayer.id === netState.myId) {
      SoundFX.myTurn();
    }
  }

  prevAudioSnapshot = {
    isPlaying: gameState.isPlaying,
    pot: gameState.pot,
    commCount: gameState.communityCards.length,
    myCardCount: gameState.myCards.length,
    turnSeq: gameState.turnSeq,
    phase: gameState.phase,
    actionSeq: gameState.lastAction ? gameState.lastAction.seq : 0
  };
}

// =========================================
// 1~3단계 연출: 칩 비행 · 올인 쉐이크 · 폴드 카드 날리기
// =========================================
function triggerAllInDramaticFX() {
  const screen4 = document.getElementById('screen-4');
  if (screen4) {
    screen4.classList.remove('table-shake');
    void screen4.offsetWidth;
    screen4.classList.add('table-shake');
    setTimeout(() => screen4.classList.remove('table-shake'), 520);
  }

  const vignette = document.createElement('div');
  vignette.className = 'allin-vignette';
  document.body.appendChild(vignette);
  setTimeout(() => vignette.remove(), 1100);
}

function triggerFoldCardToss(seatEl) {
  if (!seatEl) return;
  const seatRect = seatEl.getBoundingClientRect();
  const centerTarget = document.getElementById('pot-badge') || document.getElementById('table-status-text');
  const targetRect = centerTarget
    ? centerTarget.getBoundingClientRect()
    : { left: window.innerWidth / 2, top: window.innerHeight / 2, width: 0, height: 0 };

  const startX = seatRect.left + seatRect.width / 2;
  const startY = seatRect.top + seatRect.height * 0.35;
  const endX = targetRect.left + targetRect.width / 2;
  const endY = targetRect.top + targetRect.height / 2;

  const tossCount = netState.gameMode === 'omaha' ? 3 : 2;
  const baseAngle = Math.atan2(endY - startY, endX - startX) * (180 / Math.PI);

  for (let i = 0; i < tossCount; i++) {
    const card = document.createElement('div');
    card.className = 'muck-flying-card';
    card.style.left = `${startX}px`;
    card.style.top = `${startY}px`;
    document.body.appendChild(card);

    const spreadAngle = (i - (tossCount - 1) / 2) * 14;
    const endOffsetX = (i - (tossCount - 1) / 2) * 14;
    const endOffsetY = (i - (tossCount - 1) / 2) * 6;
    const spinEnd = (i % 2 === 0 ? 1 : -1) * (240 + i * 55) + baseAngle * 0.25;

    const anim = card.animate([
      {
        left: `${startX}px`,
        top: `${startY}px`,
        transform: `translate(-50%, -50%) rotate(${spreadAngle}deg) scale(1)`,
        opacity: 1
      },
      {
        left: `${(startX + endX) / 2}px`,
        top: `${(startY + endY) / 2 - 18}px`,
        transform: `translate(-50%, -50%) rotate(${spinEnd * 0.55}deg) scale(0.86)`,
        opacity: 0.9,
        offset: 0.55
      },
      {
        left: `${endX + endOffsetX}px`,
        top: `${endY + endOffsetY}px`,
        transform: `translate(-50%, -50%) rotate(${spinEnd}deg) scale(0.55)`,
        opacity: 0
      }
    ], {
      duration: 430,
      delay: i * 55,
      easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
      fill: 'forwards'
    });

    anim.onfinish = () => card.remove();
  }
}

function triggerBettingVisualFX() {
  const action = gameState.lastAction;
  const potAmountEl = document.getElementById('pot-amount');
  const potBadgeEl = document.getElementById('pot-badge');

  if (gameState.isTension && gameState.tensionStep !== localFxState.lastTensionStep) {
    localFxState.lastTensionStep = gameState.tensionStep;
    SoundFX.heartbeat();
  } else if (!gameState.isTension) {
    localFxState.lastTensionStep = 0;
  }

  if (!action || action.seq === localFxState.lastActionSeq) {
    if (potAmountEl) potAmountEl.textContent = gameState.pot.toLocaleString();
    localFxState.displayedPot = gameState.pot;
    return;
  }

  localFxState.lastActionSeq = action.seq;
  const startPot = localFxState.displayedPot;
  const targetPot = gameState.pot;

  if (action.isAllIn) {
    triggerAllInDramaticFX();
  }

  const seatEl = document.querySelector(`.seat[data-player-id="${action.playerId}"]`);

  if (action.type === 'FOLD') {
    triggerFoldCardToss(seatEl);
  }

  if (seatEl && action.label) {
    const stamp = document.createElement('div');
    const typeClass = action.isAllIn ? 'allin' : action.type.toLowerCase();
    stamp.className = `action-stamp ${typeClass}${!action.isAllIn && action.isOverbet ? ' overbet' : ''}`;
    stamp.textContent = action.label;
    seatEl.appendChild(stamp);
    setTimeout(() => stamp.remove(), action.isAllIn ? 1100 : 950);
  }

  if (action.amount > 0 && seatEl && potBadgeEl && (gameState.isPlaying || targetPot > 0)) {
    const seatRect = seatEl.getBoundingClientRect();
    const potRect = potBadgeEl.getBoundingClientRect();
    const startX = seatRect.left + seatRect.width / 2;
    const startY = seatRect.top + seatRect.height / 2;
    const endX = potRect.left + potRect.width / 2;
    const endY = potRect.top + potRect.height / 2;

    const chipCount = action.isAllIn ? 12 : (action.type === 'RAISE' ? 5 : 3);
    const flightDuration = action.isAllIn ? 440 : 360;

    for (let i = 0; i < chipCount; i++) {
      const chip = document.createElement('div');
      chip.className = `flying-chip ${i % 2 === 0 ? 'gold' : 'red'}`;
      chip.style.left = `${startX}px`;
      chip.style.top = `${startY}px`;
      document.body.appendChild(chip);

      const spreadX = action.isAllIn
        ? (Math.sin(i * 1.4) * 34)
        : ((i - (chipCount - 1) / 2) * 12);
      const midX = (startX + endX) / 2 + spreadX;
      const midY = Math.min(startY, endY) - (action.isAllIn ? 55 + (i % 4) * 10 : 42 + i * 5);

      const anim = chip.animate([
        { left: `${startX}px`, top: `${startY}px`, transform: 'translate(-50%, -50%) scale(0.85)', opacity: 0.95 },
        { left: `${midX}px`, top: `${midY}px`, transform: 'translate(-50%, -50%) scale(1.18)', opacity: 1, offset: 0.55 },
        { left: `${endX}px`, top: `${endY}px`, transform: 'translate(-50%, -50%) scale(0.75)', opacity: 0.2 }
      ], {
        duration: flightDuration,
        delay: i * (action.isAllIn ? 26 : 45),
        easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
        fill: 'forwards'
      });

      anim.onfinish = () => chip.remove();
    }

    if (potAmountEl) {
      potAmountEl.textContent = startPot.toLocaleString();
    }

    setTimeout(() => {
      if (potBadgeEl) {
        potBadgeEl.classList.remove('pot-pump');
        void potBadgeEl.offsetWidth;
        potBadgeEl.classList.add('pot-pump');
      }
      animatePotCounter(startPot, targetPot);
    }, flightDuration - 30);
  } else {
    if (potAmountEl) potAmountEl.textContent = targetPot.toLocaleString();
    localFxState.displayedPot = targetPot;
  }
}

function animatePotCounter(fromVal, toVal) {
  const potAmountEl = document.getElementById('pot-amount');
  if (!potAmountEl) return;

  if (localFxState.potAnimFrame) {
    cancelAnimationFrame(localFxState.potAnimFrame);
  }

  if (fromVal === toVal || toVal <= 0) {
    potAmountEl.textContent = toVal.toLocaleString();
    localFxState.displayedPot = toVal;
    return;
  }

  const duration = 260;
  const startTime = performance.now();

  const step = (now) => {
    const progress = Math.min(1, (now - startTime) / duration);
    const eased = 1 - Math.pow(1 - progress, 3);
    const current = Math.round(fromVal + (toVal - fromVal) * eased);
    potAmountEl.textContent = current.toLocaleString();

    if (progress < 1) {
      localFxState.potAnimFrame = requestAnimationFrame(step);
    } else {
      potAmountEl.textContent = toVal.toLocaleString();
      localFxState.displayedPot = toVal;
      localFxState.potAnimFrame = null;
    }
  };

  localFxState.potAnimFrame = requestAnimationFrame(step);
}

window.addEventListener('DOMContentLoaded', () => {
  if (window.innerWidth <= 768) {
    document.body.classList.add('mode-mobile');
    document.getElementById('pill-device-icon').textContent = '📱';
    document.getElementById('pill-device-text').textContent = 'Mobile 감지';
  }
  initLobbyDirectory();
  initDraggableBettingDock();
  startLocalTimerLoop();
});

document.addEventListener('pointerdown', () => SoundFX.init(), { once: true });

function chooseDevice(device) {
  sessionState.device = device;
  document.body.className = `mode-${device}`;

  const pill = document.getElementById('pill-device');
  pill.classList.add('selected');
  document.getElementById('pill-device-icon').textContent = device === 'pc' ? '🖥️' : '📱';
  document.getElementById('pill-device-text').textContent = device === 'pc' ? 'PC 모드' : 'Mobile 모드';

  navigateTo(2);
}

function chooseGame(mode, title) {
  sessionState.gameMode = mode;
  sessionState.gameTitle = title;

  const gamePill = document.getElementById('pill-game');
  gamePill.style.display = 'flex';
  gamePill.classList.add('selected');
  document.getElementById('pill-game-text').textContent = title;

  const deviceLabel = sessionState.device === 'pc' ? '🖥️ PC' : '📱 Mobile';
  document.getElementById('selected-summary').textContent = `${deviceLabel} · ${title}`;

  navigateTo(3);
}

function selectPreset(btn, presetValue) {
  document.querySelectorAll('.preset-btn').forEach(el => el.classList.remove('active'));
  btn.classList.add('active');

  const customBox = document.getElementById('custom-stake-box');
  if (presetValue === 'CUSTOM') {
    customBox.classList.add('open');
    sessionState.stackPreset = 'CUSTOM';
  } else {
    customBox.classList.remove('open');
    sessionState.stackPreset = presetValue;
  }
}

function syncBigBlind(sbValue) {
  const sb = parseInt(sbValue, 10);
  if (!isNaN(sb) && sb > 0) {
    document.getElementById('custom-bb').value = sb * 2;
  }
}

function navigateTo(step) {
  if (step !== 4 && netState.roomCode) {
    if (netState.isHost) {
      unregisterCurrentRoom();
    }
    if (netState.peer && !netState.peer.destroyed) {
      netState.peer.destroy();
    }
    netState.peer = null;
    netState.isHost = false;
    netState.roomCode = '';
    netState.players = [];
    netState.connections = [];
    gameState.isPlaying = false;
  }

  document.querySelectorAll('.screen').forEach(el => el.classList.remove('active'));
  document.getElementById(`screen-${step}`).classList.add('active');
  if (step === 2) {
    fetchOpenRoomsList();
  }
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

window.addEventListener('beforeunload', () => {
  if (netState.isHost && netState.roomCode) {
    unregisterCurrentRoom();
  }
  if (netState.peer && !netState.peer.destroyed) {
    netState.peer.destroy();
  }
});

function generateRoomCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 5; i++) {
    code += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return code;
}

function createShuffledDeck() {
  const suits = ['s', 'h', 'd', 'c'];
  const ranks = ['2', '3', '4', '5', '6', '7', '8', '9', 'T', 'J', 'Q', 'K', 'A'];
  const deck = [];
  for (const s of suits) {
    for (const r of ranks) {
      deck.push(r + s);
    }
  }
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

function createCardElement(code, isHolePeek = false, hasGroupGap = false) {
  const card = document.createElement('div');
  const suitMap = {
    's': { symbol: '♠', color: 'black' },
    'c': { symbol: '♣', color: 'black' },
    'h': { symbol: '♥', color: 'red' },
    'd': { symbol: '♦', color: 'red' }
  };
  if (!code) {
    card.className = `poker-card back${hasGroupGap ? ' group-gap' : ''}`;
    return card;
  }

  const rawRank = code[0];
  const rawSuit = code[1];
  const suit = suitMap[rawSuit];
  if (!suit || !'23456789TJQKA'.includes(rawRank)) {
    card.className = `poker-card back${hasGroupGap ? ' group-gap' : ''}`;
    return card;
  }

  card.className = `poker-card ${suit.color}${isHolePeek ? ' hole-peek' : ''}${hasGroupGap ? ' group-gap' : ''}`;
  const rank = document.createElement('span');
  rank.textContent = rawRank === 'T' ? '10' : rawRank;
  const suitSymbol = document.createElement('span');
  suitSymbol.textContent = suit.symbol;
  card.append(rank, suitSymbol);
  return card;
}

function parseStakeSettings() {
  if (sessionState.stackPreset === 'CUSTOM') {
    netState.startingStack = parseInt(document.getElementById('custom-stack').value, 10) || 20000;
    netState.sb = parseInt(document.getElementById('custom-sb').value, 10) || 100;
    netState.bb = parseInt(document.getElementById('custom-bb').value, 10) || 200;
  } else if (sessionState.stackPreset.startsWith('30,000')) {
    netState.startingStack = 30000; netState.sb = 100; netState.bb = 200;
  } else if (sessionState.stackPreset.startsWith('100,000')) {
    netState.startingStack = 100000; netState.sb = 500; netState.bb = 1000;
  } else {
    netState.startingStack = 10000; netState.sb = 50; netState.bb = 100;
  }
}

function getHoleCardCount() {
  return netState.gameMode === 'omaha' ? 4 : 2;
}

function getMaxAllowedTotalBet(player) {
  const stackLimit = player.bet + player.stack;
  if (netState.gameMode !== 'omaha') {
    return stackLimit;
  }
  const toCall = Math.max(0, gameState.highestBet - player.bet);
  const potLimitTotal = gameState.highestBet + gameState.pot + toCall;
  return Math.min(stackLimit, potLimitTotal);
}

// =========================================
// [세븐포커 전용] 오픈 패 점수 및 선 베팅 계산
// =========================================
function evaluateStudOpenCards(openCards) {
  if (!openCards || openCards.length === 0) return -1;
  const rankVal = { '2':2,'3':3,'4':4,'5':5,'6':6,'7':7,'8':8,'9':9,'T':10,'J':11,'Q':12,'K':13,'A':14 };
  const suitVal = { 'c':1, 'd':2, 'h':3, 's':4 };
  const parsed = openCards.map(c => ({ r: rankVal[c[0]], s: suitVal[c[1]] }));

  if (parsed.length === 1) {
    return parsed[0].r * 10 + parsed[0].s;
  }

  const counts = {};
  parsed.forEach(c => counts[c.r] = (counts[c.r] || 0) + 1);
  const groups = Object.entries(counts)
    .map(([r, cnt]) => ({ r: Number(r), cnt }))
    .sort((a, b) => b.cnt - a.cnt || b.r - a.r);

  let category = 0;
  if (groups[0].cnt === 4) category = 4;
  else if (groups[0].cnt === 3) category = 3;
  else if (groups[0].cnt === 2 && groups.length >= 2 && groups[1].cnt === 2) category = 2;
  else if (groups[0].cnt === 2) category = 1;

  const tie = groups.reduce((acc, g) => acc * 15 + g.r, 0);
  const maxSuit = Math.max(...parsed.filter(c => c.r === groups[0].r).map(c => c.s));
  return category * 1000000 + tie * 10 + maxSuit;
}

function findStudHighestOpenPlayerIndex() {
  let highestScore = -1;
  let targetIdx = -1;
  netState.players.forEach((p, idx) => {
    if (!p.folded && p.stack > 0 && p.openCards && p.openCards.length > 0) {
      const sc = evaluateStudOpenCards(p.openCards);
      if (sc > highestScore) {
        highestScore = sc;
        targetIdx = idx;
      }
    }
  });
  return targetIdx;
}

function sendPrivateHandsToPlayers() {
  gameState.myCards = hostSecret.hands[netState.myId] || [];
  netState.connections.forEach(conn => {
    if (conn.open && hostSecret.hands[conn.peer]) {
      conn.send({
        type: 'DEAL_HAND',
        cards: hostSecret.hands[conn.peer]
      });
    }
  });
}

// =========================================
// [정통 한국식 세븐포커] 초구 4장 버리기 & 선택 오픈 처리
// =========================================
function handleStudCardPick(index) {
  if (studPickState.discardIdx === index) {
    studPickState.discardIdx = null;
  } else if (studPickState.openIdx === index) {
    studPickState.openIdx = null;
  } else if (studPickState.discardIdx === null) {
    studPickState.discardIdx = index;
  } else if (studPickState.openIdx === null) {
    studPickState.openIdx = index;
  } else {
    studPickState.openIdx = index;
  }
  updateStudChoiceDock();
}

function submitStudChoice() {
  if (studPickState.discardIdx === null || studPickState.openIdx === null) return;
  if (studPickState.discardIdx === studPickState.openIdx) return;

  const { discardIdx, openIdx } = studPickState;
  studPickState.discardIdx = null;
  studPickState.openIdx = null;

  if (netState.isHost) {
    processStudChoice(netState.myId, discardIdx, openIdx);
  } else if (netState.hostConn && netState.hostConn.open) {
    netState.hostConn.send({
      type: 'STUD_CHOICE',
      discardIdx,
      openIdx
    });
  }
}

function processStudChoice(playerId, discardIdx, openIdx) {
  if (!netState.isHost || !gameState.isPlaying || gameState.phase !== 'STUD_CHOOSE') return;
  const player = netState.players.find(p => p.id === playerId);
  if (!player || player.folded || player.studChosen) return;

  const fourCards = hostSecret.hands[playerId];
  if (!fourCards || fourCards.length !== 4) return;
  if (discardIdx < 0 || discardIdx > 3 || openIdx < 0 || openIdx > 3 || discardIdx === openIdx) return;

  const hiddenIndices = [0, 1, 2, 3].filter(i => i !== discardIdx && i !== openIdx);
  const keptHidden1 = fourCards[hiddenIndices[0]];
  const keptHidden2 = fourCards[hiddenIndices[1]];
  const chosenOpen = fourCards[openIdx];

  hostSecret.hands[playerId] = [keptHidden1, keptHidden2, chosenOpen];
  player.openCards = [chosenOpen];
  player.studChosen = true;
  player.role = '선택완료';

  sendPrivateHandsToPlayers();

  const allReady = netState.players.every(p => p.folded || p.studChosen);
  if (allReady) {
    startStudFourthStreet();
  } else {
    broadcastRoomState();
  }
}

function startStudFourthStreet() {
  gameState.phase = '4구 (4TH ST)';
  gameState.highestBet = 0;
  gameState.minRaise = netState.bb;

  netState.players.forEach(p => {
    p.bet = 0;
    p.acted = p.stack <= 0;
    p.role = '';
    if (!p.folded) {
      const fourthCard = hostSecret.deck.pop();
      hostSecret.hands[p.id].push(fourthCard);
      p.openCards.push(fourthCard);
    }
  });

  sendPrivateHandsToPlayers();

  const playable = netState.players.filter(p => !p.folded && p.stack > 0);
  if (playable.length <= 1) {
    proceedToNextStudStreet(playable.length);
  } else {
    const leaderIdx = findStudHighestOpenPlayerIndex();
    if (leaderIdx !== -1) {
      netState.players[leaderIdx].role = '선';
      gameState.turnIndex = leaderIdx;
      gameState.turnSeq += 1;
    }
  }

  broadcastRoomState();
}

// [방장] 새 테이블 만들기
function handleCreateRoom() {
  const name = document.getElementById('player-name').value.trim();
  if (!name) {
    alert('테이블에서 사용할 닉네임을 입력해 주세요.');
    document.getElementById('player-name').focus();
    return;
  }

  const createBtn = document.getElementById('btn-create-room');
  createBtn.disabled = true;
  createBtn.textContent = '⏳ 테이블 서버 연결 중...';

  parseStakeSettings();
  const code = generateRoomCode();
  netState.isHost = true;
  netState.gameMode = sessionState.gameMode || 'holdem';
  netState.roomCode = code;

  const connTimeout = setTimeout(() => {
    if (!netState.myId) {
      createBtn.disabled = false;
      createBtn.textContent = '♠ 새 테이블 만들기 (방장)';
      alert('PeerJS 중계 서버 응답이 지연되고 있습니다. 다시 클릭해 주세요.');
    }
  }, 6000);

  const peer = new Peer(`chanstable-${code}`);
  netState.peer = peer;

  peer.on('open', (id) => {
    clearTimeout(connTimeout);
    createBtn.disabled = false;
    createBtn.textContent = '♠ 새 테이블 만들기 (방장)';

    netState.myId = id;
    netState.players = [{
      id: id,
      name: name,
      stack: netState.startingStack,
      isHost: true,
      isBot: false,
      bet: 0,
      totalHandBet: 0,
      role: '',
      folded: false,
      acted: false,
      openCards: [],
      studChosen: false
    }];

    startHostLobbyRegistration();
    enterTableScreen(code);
    renderTable();
  });

  peer.on('connection', (conn) => {
    conn.on('data', (data) => {
      if (data.type === 'JOIN_REQUEST') {
        if (netState.players.some(p => p.id === conn.peer)) return;
        if (netState.players.length >= 7) {
          conn.send({ type: 'ROOM_FULL' });
          return;
        }
        netState.connections.push(conn);
        netState.players.push({
          id: conn.peer,
          name: data.name,
          stack: netState.startingStack,
          isHost: false,
          isBot: false,
          bet: 0,
          totalHandBet: 0,
          role: '',
          folded: false,
          acted: false,
          openCards: [],
          studChosen: false
        });
        broadcastRoomState();
      } else if (data.type === 'PLAYER_ACTION') {
        processPlayerAction(conn.peer, data.action, data.totalBet);
      } else if (data.type === 'STUD_CHOICE') {
        processStudChoice(conn.peer, data.discardIdx, data.openIdx);
      } else if (data.type === 'REBUY_REQUEST') {
        const p = netState.players.find(pl => pl.id === conn.peer);
        if (p && p.stack <= 0 && !gameState.isPlaying) {
          p.stack = netState.startingStack;
          broadcastRoomState();
        }
      }
    });

    conn.on('close', () => {
      netState.connections = netState.connections.filter(c => c.peer !== conn.peer);
      const leavingIdx = netState.players.findIndex(p => p.id === conn.peer);
      if (leavingIdx !== -1) {
        if (gameState.isPlaying) {
          netState.players[leavingIdx].folded = true;
          netState.players[leavingIdx].acted = true;
          netState.players[leavingIdx].studChosen = true;
          if (gameState.phase === 'STUD_CHOOSE') {
            netState.players.splice(leavingIdx, 1);
            const activeLeft = netState.players.filter(p => !p.folded);
            if (activeLeft.length <= 1) {
              advanceTurnOrRound();
            } else if (activeLeft.every(p => p.studChosen)) {
              startStudFourthStreet();
              return;
            }
            broadcastRoomState();
            return;
          }
          if (gameState.turnIndex === leavingIdx) {
            advanceTurnOrRound();
          }
        }
        netState.players.splice(leavingIdx, 1);
        if (gameState.turnIndex >= netState.players.length) {
          gameState.turnIndex = 0;
        }
      }
      broadcastRoomState();
    });
  });

  peer.on('error', (err) => {
    clearTimeout(connTimeout);
    createBtn.disabled = false;
    createBtn.textContent = '♠ 새 테이블 만들기 (방장)';
    alert('연결 오류가 발생했습니다: ' + err.type);
  });
}

// [게스트] 코드로 테이블 입장 (연타 방지 적용)
function handleJoinRoom() {
  if (isJoiningRoom) return;

  const name = document.getElementById('player-name').value.trim();
  const code = document.getElementById('invite-code').value.trim().toUpperCase();
  if (!name || !code) {
    alert('닉네임과 초대 코드를 모두 입력해 주세요.');
    return;
  }

  const joinBtn = document.getElementById('btn-join-room') || document.querySelector('button[onclick*="handleJoinRoom"]');
  const originalText = joinBtn ? joinBtn.textContent : '';

  const resetJoinState = () => {
    isJoiningRoom = false;
    if (joinBtn) {
      joinBtn.disabled = false;
      joinBtn.textContent = originalText;
    }
  };

  isJoiningRoom = true;
  if (joinBtn) {
    joinBtn.disabled = true;
    joinBtn.textContent = '⏳ 테이블 입장 중...';
  }

  if (netState.peer && !netState.peer.destroyed) {
    netState.peer.destroy();
  }

  netState.isHost = false;
  netState.roomCode = code;

  const joinTimeout = setTimeout(() => {
    if (isJoiningRoom) {
      if (netState.peer && !netState.peer.destroyed) netState.peer.destroy();
      resetJoinState();
      alert('방장 응답이 지연되고 있습니다. 방 코드를 확인한 뒤 다시 시도해 주세요.');
    }
  }, 6000);

  const peer = new Peer();
  netState.peer = peer;

  peer.on('open', (id) => {
    netState.myId = id;
    const conn = peer.connect(`chanstable-${code}`);
    netState.hostConn = conn;

    conn.on('open', () => {
      conn.send({ type: 'JOIN_REQUEST', name: name });
    });

    conn.on('data', (data) => {
      if (data.type === 'ROOM_FULL') {
        clearTimeout(joinTimeout);
        resetJoinState();
        alert('테이블 정원(7명)이 가득 찼습니다.');
        peer.destroy();
      } else if (data.type === 'SYNC_STATE') {
        clearTimeout(joinTimeout);
        resetJoinState();

        netState.players = data.players;
        netState.gameMode = data.gameMode || 'holdem';
        netState.sb = data.sb;
        netState.bb = data.bb;
        gameState.isPlaying = data.isPlaying;
        gameState.isTension = Boolean(data.isTension);
        gameState.tensionStep = data.tensionStep || 0;
        gameState.phase = data.phase;
        gameState.pot = data.pot;
        gameState.dealerIndex = data.dealerIndex;
        gameState.turnIndex = data.turnIndex;
        gameState.turnSeq = data.turnSeq || 0;
        gameState.highestBet = data.highestBet;
        gameState.minRaise = data.minRaise;
        gameState.communityCards = data.communityCards || [];
        gameState.revealedHands = data.revealedHands || {};
        gameState.winners = data.winners || [];
        gameState.handRanks = data.handRanks || {};
        gameState.lastAction = data.lastAction || null;

        const modeLabelMap = { holdem: '텍사스 홀덤', omaha: '오마하 홀덤', seven: '세븐포커' };
        const gamePill = document.getElementById('pill-game');
        gamePill.style.display = 'flex';
        gamePill.classList.add('selected');
        document.getElementById('pill-game-text').textContent = modeLabelMap[netState.gameMode] || '텍사스 홀덤';

        enterTableScreen(code);
        renderTable();
      } else if (data.type === 'DEAL_HAND') {
        gameState.myCards = data.cards;
        renderTable();
      }
    });

    conn.on('close', () => {
      clearTimeout(joinTimeout);
      resetJoinState();
    });
  });

  peer.on('error', () => {
    clearTimeout(joinTimeout);
    resetJoinState();
    alert('존재하지 않는 방 코드이거나 방장이 오프라인 상태입니다.');
  });
}

// [테스트 편의] 방장이 1인 테스트용 가상 봇 추가
function addTestBot() {
  if (!netState.isHost || netState.players.length >= 7) return;
  const botNum = netState.players.length;
  netState.players.push({
    id: `bot-${Date.now()}-${botNum}`,
    name: `Bot ${botNum}`,
    stack: netState.startingStack,
    isHost: false,
    isBot: true,
    bet: 0,
    totalHandBet: 0,
    role: '',
    folded: false,
    acted: false,
    openCards: [],
    studChosen: false
  });
  broadcastRoomState();
}

// 방장이 모든 플레이어에게 공용 테이블 상태 전송 (+ 봇 자동 진행 및 25초 턴 타이머 관리)
function broadcastRoomState() {
  renderTable();
  const payload = {
    type: 'SYNC_STATE',
    players: netState.players,
    gameMode: netState.gameMode,
    sb: netState.sb,
    bb: netState.bb,
    isPlaying: gameState.isPlaying,
    isTension: gameState.isTension,
    tensionStep: gameState.tensionStep,
    phase: gameState.phase,
    pot: gameState.pot,
    dealerIndex: gameState.dealerIndex,
    turnIndex: gameState.turnIndex,
    turnSeq: gameState.turnSeq,
    highestBet: gameState.highestBet,
    minRaise: gameState.minRaise,
    communityCards: gameState.communityCards,
    revealedHands: gameState.revealedHands,
    winners: gameState.winners,
    handRanks: gameState.handRanks,
    lastAction: gameState.lastAction
  };
  netState.connections.forEach(conn => {
    if (conn.open) conn.send(payload);
  });

  if (hostSecret.botTimer) clearTimeout(hostSecret.botTimer);
  if (hostSecret.turnTimer) clearTimeout(hostSecret.turnTimer);

  if (!netState.isHost || !gameState.isPlaying || gameState.isTension) return;

  if (gameState.phase === 'STUD_CHOOSE') {
    const currentSeq = gameState.turnSeq;
    const unchosenBots = netState.players.filter(p => !p.folded && p.isBot && !p.studChosen);

    if (unchosenBots.length > 0) {
      hostSecret.botTimer = setTimeout(() => {
        if (gameState.isPlaying && gameState.phase === 'STUD_CHOOSE' && gameState.turnSeq === currentSeq) {
          unchosenBots.forEach(bot => {
            const cards = hostSecret.hands[bot.id] || [];
            if (cards.length === 4) {
              const rankVal = { '2':2,'3':3,'4':4,'5':5,'6':6,'7':7,'8':8,'9':9,'T':10,'J':11,'Q':12,'K':13,'A':14 };
              const indexed = cards.map((c, idx) => ({ idx, r: rankVal[c[0]] })).sort((a, b) => a.r - b.r);
              processStudChoice(bot.id, indexed[0].idx, indexed[3].idx);
            }
          });
        }
      }, 750);
    }

    hostSecret.turnTimer = setTimeout(() => {
      if (gameState.isPlaying && gameState.phase === 'STUD_CHOOSE' && gameState.turnSeq === currentSeq) {
        netState.players.forEach(p => {
          if (!p.folded && !p.studChosen) {
            processStudChoice(p.id, 0, 1);
          }
        });
      }
    }, TURN_LIMIT_SEC * 1000);
    return;
  }

  if (gameState.turnIndex >= 0) {
    const turnPlayer = netState.players[gameState.turnIndex];
    const currentSeq = gameState.turnSeq;

    if (turnPlayer && turnPlayer.isBot) {
      hostSecret.botTimer = setTimeout(() => {
        if (gameState.isPlaying && gameState.turnSeq === currentSeq && netState.players[gameState.turnIndex]?.id === turnPlayer.id) {
          processPlayerAction(turnPlayer.id, 'CALL', 0);
        }
      }, 800);
    } else if (turnPlayer) {
      hostSecret.turnTimer = setTimeout(() => {
        if (gameState.isPlaying && gameState.turnSeq === currentSeq && netState.players[gameState.turnIndex]?.id === turnPlayer.id) {
          const toCall = Math.max(0, gameState.highestBet - turnPlayer.bet);
          processPlayerAction(turnPlayer.id, toCall === 0 ? 'CALL' : 'FOLD', 0);
        }
      }, TURN_LIMIT_SEC * 1000);
    }
  }
}

// 방장이 핸드 시작 (텍사스 홀덤 / 오마하 / 정통 한국식 세븐포커 자동 분기)
function startHoldemGame() {
  if (!netState.isHost) return;

  if (hostSecret.tensionTimer) {
    clearTimeout(hostSecret.tensionTimer);
    hostSecret.tensionTimer = null;
  }

  netState.players.forEach(p => {
    if (p.isBot && p.stack <= 0) {
      p.stack = netState.startingStack;
    }
  });

  const playablePlayers = netState.players.filter(p => p.stack > 0);
  if (playablePlayers.length < 2) {
    alert('칩을 보유한 플레이어가 최소 2명 이상이어야 시작할 수 있습니다. (칩 리바인을 눌러주세요)');
    return;
  }

  hostSecret.deck = createShuffledDeck();
  hostSecret.hands = {};
  studPickState.discardIdx = null;
  studPickState.openIdx = null;
  gameState.isPlaying = true;
  gameState.isTension = false;
  gameState.tensionStep = 0;
  gameState.pot = 0;
  gameState.communityCards = [];
  gameState.revealedHands = {};
  gameState.winners = [];
  gameState.handRanks = {};
  gameState.lastAction = null;
  gameState.turnSeq += 1;

  if (netState.gameMode === 'seven') {
    gameState.phase = 'STUD_CHOOSE';
    gameState.dealerIndex = -1;
    gameState.turnIndex = -1;
    gameState.highestBet = 0;
    gameState.minRaise = netState.bb;
    const ante = Math.max(1, Math.floor(netState.sb / 2));

    netState.players.forEach(p => {
      p.bet = 0;
      p.totalHandBet = 0;
      p.folded = p.stack <= 0;
      p.acted = p.stack <= 0;
      p.studChosen = p.stack <= 0;
      p.role = p.folded ? '' : '선택중...';
      p.openCards = [];

      if (!p.folded) {
        const antePaid = Math.min(p.stack, ante);
        p.stack -= antePaid;
        p.totalHandBet += antePaid;
        gameState.pot += antePaid;

        hostSecret.hands[p.id] = [
          hostSecret.deck.pop(),
          hostSecret.deck.pop(),
          hostSecret.deck.pop(),
          hostSecret.deck.pop()
        ];
      } else {
        hostSecret.hands[p.id] = [];
      }
    });

    sendPrivateHandsToPlayers();
    broadcastRoomState();
    return;
  }

  const total = netState.players.length;
  const holeCount = getHoleCardCount();
  gameState.phase = 'PREFLOP';
  gameState.dealerIndex = (gameState.dealerIndex + 1) % total;
  gameState.highestBet = netState.bb;
  gameState.minRaise = netState.bb;

  const sbIndex = (total === 2) ? gameState.dealerIndex : (gameState.dealerIndex + 1) % total;
  const bbIndex = (total === 2) ? (gameState.dealerIndex + 1) % total : (gameState.dealerIndex + 2) % total;
  gameState.turnIndex = (bbIndex + 1) % total;

  netState.players.forEach((p, idx) => {
    p.bet = 0;
    p.totalHandBet = 0;
    p.openCards = [];
    p.studChosen = false;
    p.folded = p.stack <= 0;
    p.acted = p.stack <= 0;
    p.role = (idx === gameState.dealerIndex) ? 'D' : '';

    if (!p.folded && idx === sbIndex) {
      const sbPaid = Math.min(p.stack, netState.sb);
      p.stack -= sbPaid;
      p.bet += sbPaid;
      p.totalHandBet += sbPaid;
      gameState.pot += sbPaid;
      p.role = p.role ? 'D / SB' : 'SB';
    }
    if (!p.folded && idx === bbIndex) {
      const bbPaid = Math.min(p.stack, netState.bb);
      p.stack -= bbPaid;
      p.bet += bbPaid;
      p.totalHandBet += bbPaid;
      gameState.pot += bbPaid;
      p.role = 'BB';
    }

    if (p.folded) {
      hostSecret.hands[p.id] = [];
    } else {
      const dealt = [];
      for (let c = 0; c < holeCount; c++) {
        dealt.push(hostSecret.deck.pop());
      }
      hostSecret.hands[p.id] = dealt;
    }
  });

  sendPrivateHandsToPlayers();
  broadcastRoomState();
}

// 베팅 액션 전송
function sendAction(actionType) {
  const sliderVal = parseInt(document.getElementById('raise-slider').value, 10) || 0;
  if (netState.isHost) {
    processPlayerAction(netState.myId, actionType, sliderVal);
  } else if (netState.hostConn && netState.hostConn.open) {
    netState.hostConn.send({
      type: 'PLAYER_ACTION',
      action: actionType,
      totalBet: sliderVal
    });
  }
}

// [방장 전용] 플레이어 액션 처리 및 턴 순환
function processPlayerAction(playerId, actionType, targetTotalBet) {
  if (!netState.isHost || !gameState.isPlaying || gameState.isTension || gameState.phase === 'STUD_CHOOSE') return;
  const currentPlayer = netState.players[gameState.turnIndex];
  if (!currentPlayer || currentPlayer.id !== playerId) return;

  const potBeforeAction = gameState.pot;
  hostSecret.actionSeq += 1;

  if (actionType === 'FOLD') {
    currentPlayer.folded = true;
    currentPlayer.acted = true;
    gameState.lastAction = {
      seq: hostSecret.actionSeq,
      playerId,
      type: 'FOLD',
      label: 'FOLD',
      amount: 0,
      isOverbet: false,
      isAllIn: false
    };
  } else if (actionType === 'CALL') {
    const toCall = Math.max(0, gameState.highestBet - currentPlayer.bet);
    const actualPay = Math.min(currentPlayer.stack, toCall);
    currentPlayer.stack -= actualPay;
    currentPlayer.bet += actualPay;
    currentPlayer.totalHandBet += actualPay;
    gameState.pot += actualPay;
    currentPlayer.acted = true;

    const isCheck = actualPay === 0;
    const isAllIn = !isCheck && currentPlayer.stack === 0;
    gameState.lastAction = {
      seq: hostSecret.actionSeq,
      playerId,
      type: isCheck ? 'CHECK' : 'CALL',
      label: isCheck ? 'CHECK' : (isAllIn ? `🔥 ALL-IN ${actualPay.toLocaleString()}` : `CALL ${actualPay.toLocaleString()}`),
      amount: actualPay,
      isOverbet: false,
      isAllIn
    };
  } else if (actionType === 'RAISE') {
    const maxAllowedTotal = getMaxAllowedTotalBet(currentPlayer);
    const minAllowedTotal = Math.min(maxAllowedTotal, gameState.highestBet + gameState.minRaise);
    const finalTotalBet = Math.min(maxAllowedTotal, Math.max(targetTotalBet, minAllowedTotal));
    const additionalPay = Math.max(0, finalTotalBet - currentPlayer.bet);

    if (additionalPay > 0) {
      const raiseDiff = finalTotalBet - gameState.highestBet;
      const isFullRaise = raiseDiff >= gameState.minRaise;

      if (isFullRaise) {
        gameState.minRaise = raiseDiff;
      }
      currentPlayer.stack -= additionalPay;
      currentPlayer.bet += additionalPay;
      currentPlayer.totalHandBet += additionalPay;
      gameState.pot += additionalPay;

      if (currentPlayer.bet > gameState.highestBet) {
        gameState.highestBet = currentPlayer.bet;
      }

      if (isFullRaise) {
        netState.players.forEach(p => {
          if (!p.folded && p.stack > 0) p.acted = false;
        });
      }
      currentPlayer.acted = true;

      const isOverbet = potBeforeAction > 0 && additionalPay >= potBeforeAction * 2;
      const isAllIn = currentPlayer.stack === 0;
      gameState.lastAction = {
        seq: hostSecret.actionSeq,
        playerId,
        type: 'RAISE',
        label: isAllIn ? `🔥 ALL-IN ${finalTotalBet.toLocaleString()}` : `RAISE ${finalTotalBet.toLocaleString()}`,
        amount: additionalPay,
        isOverbet,
        isAllIn
      };
    }
  }

  advanceTurnOrRound();
  broadcastRoomState();
}

// 다음 생존자에게 턴을 넘기거나 다음 스트릿으로 진행
function advanceTurnOrRound() {
  const total = netState.players.length;
  const activePlayers = netState.players.filter(p => !p.folded);

  if (activePlayers.length <= 1) {
    if (hostSecret.tensionTimer) {
      clearTimeout(hostSecret.tensionTimer);
      hostSecret.tensionTimer = null;
    }
    gameState.isTension = false;
    const winner = activePlayers[0];
    if (winner) {
      winner.stack += gameState.pot;
      gameState.winners = [winner.id];
      gameState.phase = `🏆 ${winner.name} 승리! (전원 폴드 · +${gameState.pot.toLocaleString()})`;
    }
    gameState.pot = 0;
    gameState.turnIndex = -1;
    gameState.isPlaying = false;
    return;
  }

  const playersWhoCanBet = activePlayers.filter(p => p.stack > 0);
  const allSettled = playersWhoCanBet.every(p => p.acted && p.bet === gameState.highestBet);

  if (allSettled) {
    if (netState.gameMode === 'seven') {
      proceedToNextStudStreet(playersWhoCanBet.length);
    } else {
      proceedToNextStreet(playersWhoCanBet.length);
    }
    return;
  }

  for (let step = 1; step <= total; step++) {
    const nextIdx = (gameState.turnIndex + step) % total;
    const candidate = netState.players[nextIdx];
    if (!candidate.folded && candidate.stack > 0 && (!candidate.acted || candidate.bet < gameState.highestBet)) {
      gameState.turnIndex = nextIdx;
      gameState.turnSeq += 1;
      return;
    }
  }
}

// [올인 쇼다운 텐션 런아웃] 남은 카드를 심장박동 리듬으로 한 단계씩 공개
function startAllInTensionRunout(mode) {
  gameState.isTension = true;
  gameState.turnIndex = -1;
  gameState.tensionStep += 1;

  netState.players.forEach(p => {
    if (!p.folded) {
      gameState.revealedHands[p.id] = hostSecret.hands[p.id] || [];
    }
  });

  const stepRunout = () => {
    if (!gameState.isPlaying || !gameState.isTension) return;

    if (mode === 'seven') {
      const needsMore = netState.players.some(p => !p.folded && (hostSecret.hands[p.id]?.length || 0) < 7);
      if (needsMore) {
        const currentLen = hostSecret.hands[netState.players.find(p => !p.folded).id].length;
        const phaseNames = { 3: '4구 (4TH ST)', 4: '5구 (5TH ST)', 5: '6구 (6TH ST)', 6: '7구 (히든)' };
        gameState.phase = phaseNames[currentLen] || gameState.phase;

        netState.players.forEach(p => {
          if (!p.folded && hostSecret.hands[p.id].length < 7) {
            const card = hostSecret.deck.pop();
            const idx = hostSecret.hands[p.id].length;
            hostSecret.hands[p.id].push(card);
            if (idx >= 2 && idx <= 5) {
              p.openCards.push(card);
            }
            gameState.revealedHands[p.id] = [...hostSecret.hands[p.id]];
          }
        });

        gameState.tensionStep += 1;
        sendPrivateHandsToPlayers();
        broadcastRoomState();
        hostSecret.tensionTimer = setTimeout(stepRunout, 850);
      } else {
        gameState.isTension = false;
        hostSecret.tensionTimer = null;
        resolveShowdown();
        broadcastRoomState();
      }
    } else {
      if (gameState.communityCards.length < 5) {
        if (gameState.communityCards.length === 0) {
          gameState.phase = 'FLOP';
          gameState.communityCards.push(hostSecret.deck.pop(), hostSecret.deck.pop(), hostSecret.deck.pop());
        } else if (gameState.communityCards.length === 3) {
          gameState.phase = 'TURN';
          gameState.communityCards.push(hostSecret.deck.pop());
        } else {
          gameState.phase = 'RIVER';
          gameState.communityCards.push(hostSecret.deck.pop());
        }
        gameState.tensionStep += 1;
        broadcastRoomState();
        hostSecret.tensionTimer = setTimeout(stepRunout, 850);
      } else {
        gameState.isTension = false;
        hostSecret.tensionTimer = null;
        resolveShowdown();
        broadcastRoomState();
      }
    }
  };

  hostSecret.tensionTimer = setTimeout(stepRunout, 900);
}

function proceedToNextStudStreet(bettableCount) {
  netState.players.forEach(p => {
    p.bet = 0;
    p.acted = false;
    p.role = '';
  });
  gameState.highestBet = 0;
  gameState.minRaise = netState.bb;

  if (bettableCount <= 1 && gameState.phase !== '7구 (히든)') {
    startAllInTensionRunout('seven');
    return;
  }

  const studNextPhaseMap = {
    '4구 (4TH ST)': { next: '5구 (5TH ST)', isOpen: true },
    '5구 (5TH ST)': { next: '6구 (6TH ST)', isOpen: true },
    '6구 (6TH ST)': { next: '7구 (히든)', isOpen: false }
  };

  const stepInfo = studNextPhaseMap[gameState.phase];
  if (!stepInfo) {
    resolveShowdown();
    return;
  }

  gameState.phase = stepInfo.next;
  netState.players.forEach(p => {
    if (!p.folded) {
      const card = hostSecret.deck.pop();
      hostSecret.hands[p.id].push(card);
      if (stepInfo.isOpen) {
        p.openCards.push(card);
      }
    }
  });

  sendPrivateHandsToPlayers();

  const leaderIdx = findStudHighestOpenPlayerIndex();
  if (leaderIdx !== -1) {
    netState.players[leaderIdx].role = '선';
    gameState.turnIndex = leaderIdx;
    gameState.turnSeq += 1;
  }
}

function proceedToNextStreet(bettableCount) {
  const total = netState.players.length;

  netState.players.forEach(p => {
    p.bet = 0;
    p.acted = false;
  });
  gameState.highestBet = 0;
  gameState.minRaise = netState.bb;

  if (bettableCount <= 1 && gameState.phase !== 'RIVER') {
    startAllInTensionRunout('board');
    return;
  }

  if (gameState.phase === 'PREFLOP') {
    gameState.phase = 'FLOP';
    gameState.communityCards.push(
      hostSecret.deck.pop(),
      hostSecret.deck.pop(),
      hostSecret.deck.pop()
    );
  } else if (gameState.phase === 'FLOP') {
    gameState.phase = 'TURN';
    gameState.communityCards.push(hostSecret.deck.pop());
  } else if (gameState.phase === 'TURN') {
    gameState.phase = 'RIVER';
    gameState.communityCards.push(hostSecret.deck.pop());
  } else if (gameState.phase === 'RIVER') {
    resolveShowdown();
    return;
  }

  for (let step = 1; step <= total; step++) {
    const idx = (gameState.dealerIndex + step) % total;
    const p = netState.players[idx];
    if (!p.folded && p.stack > 0) {
      gameState.turnIndex = idx;
      gameState.turnSeq += 1;
      break;
    }
  }
}

function evaluatePlayerShowdownHand(holeCards, boardCards) {
  if (netState.gameMode === 'omaha') {
    return evaluateOmahaHand(holeCards, boardCards);
  }
  if (netState.gameMode === 'seven') {
    return evaluate7CardHand(holeCards);
  }
  return evaluate7CardHand([...holeCards, ...boardCards]);
}

function evaluateOmahaHand(holeCards, boardCards) {
  const rankVal = { '2':2,'3':3,'4':4,'5':5,'6':6,'7':7,'8':8,'9':9,'T':10,'J':11,'Q':12,'K':13,'A':14 };
  const parsedHole = holeCards.map(c => ({ r: rankVal[c[0]], s: c[1] }));
  const parsedBoard = boardCards.map(c => ({ r: rankVal[c[0]], s: c[1] }));

  let best = { score: -1, label: '' };

  for (let h1 = 0; h1 < parsedHole.length - 1; h1++) {
    for (let h2 = h1 + 1; h2 < parsedHole.length; h2++) {
      for (let b1 = 0; b1 < parsedBoard.length - 2; b1++) {
        for (let b2 = b1 + 1; b2 < parsedBoard.length - 1; b2++) {
          for (let b3 = b2 + 1; b3 < parsedBoard.length; b3++) {
            const five = [
              parsedHole[h1],
              parsedHole[h2],
              parsedBoard[b1],
              parsedBoard[b2],
              parsedBoard[b3]
            ];
            const res = evaluate5CardHand(five);
            if (res.score > best.score) {
              best = res;
            }
          }
        }
      }
    }
  }
  return best;
}

function resolveShowdown() {
  gameState.phase = 'SHOWDOWN';
  gameState.turnIndex = -1;
  gameState.isPlaying = false;
  gameState.isTension = false;

  const activePlayers = netState.players.filter(p => !p.folded);
  const scores = {};

  activePlayers.forEach(p => {
    const hole = hostSecret.hands[p.id] || [];
    gameState.revealedHands[p.id] = hole;
    const evalResult = evaluatePlayerShowdownHand(hole, gameState.communityCards);
    scores[p.id] = evalResult.score;
    gameState.handRanks[p.id] = evalResult.label;
  });

  const contributors = netState.players.filter(p => p.totalHandBet > 0);
  const betLevels = [...new Set(contributors.map(p => p.totalHandBet))].sort((a, b) => a - b);

  let prevLevel = 0;
  const potWinTotals = {};
  let contestedPotCount = 0;

  betLevels.forEach(level => {
    const sliceAmount = level - prevLevel;
    const sliceParticipants = contributors.filter(p => p.totalHandBet >= level);
    const sliceTotal = sliceAmount * sliceParticipants.length;
    const eligibleWinners = sliceParticipants.filter(p => !p.folded);

    if (eligibleWinners.length > 0 && sliceTotal > 0) {
      if (eligibleWinners.length > 1) contestedPotCount += 1;

      let bestScore = -1;
      let sliceWinners = [];
      eligibleWinners.forEach(p => {
        const sc = scores[p.id];
        if (sc > bestScore) {
          bestScore = sc;
          sliceWinners = [p];
        } else if (sc === bestScore) {
          sliceWinners.push(p);
        }
      });

      const share = Math.floor(sliceTotal / sliceWinners.length);
      const remainder = sliceTotal % sliceWinners.length;
      sliceWinners.forEach((w, idx) => {
        const gain = share + (idx === 0 ? remainder : 0);
        w.stack += gain;
        if (sliceParticipants.length > 1) {
          potWinTotals[w.id] = (potWinTotals[w.id] || 0) + gain;
        }
      });
    }
    prevLevel = level;
  });

  const winnerIds = Object.keys(potWinTotals);
  gameState.winners = winnerIds.length > 0 ? winnerIds : [activePlayers[0].id];

  const mainWinner = netState.players.find(p => p.id === gameState.winners[0]);
  const winRank = gameState.handRanks[mainWinner.id];
  const sidePotTag = contestedPotCount > 1 ? ' · 사이드팟 정산' : '';

  if (gameState.winners.length === 1) {
    const gained = potWinTotals[mainWinner.id] || gameState.pot;
    gameState.phase = `🏆 ${mainWinner.name} 승리! (${winRank} · +${gained.toLocaleString()}${sidePotTag})`;
  } else {
    const summary = gameState.winners
      .map(id => {
        const p = netState.players.find(pl => pl.id === id);
        return `${p.name}(+${potWinTotals[id].toLocaleString()})`;
      })
      .join(', ');
    gameState.phase = `🏆 ${summary} 팟 분배! (${winRank}${sidePotTag})`;
  }

  gameState.pot = 0;
}

function evaluate7CardHand(cards) {
  const rankVal = { '2':2,'3':3,'4':4,'5':5,'6':6,'7':7,'8':8,'9':9,'T':10,'J':11,'Q':12,'K':13,'A':14 };
  const parsed = cards.map(c => ({ r: rankVal[c[0]], s: c[1] }));

  if (parsed.length < 5) {
    const sorted = [...parsed].sort((a, b) => b.r - a.r);
    const ranks = sorted.map(c => c.r);
    const counts = {};
    ranks.forEach(r => counts[r] = (counts[r] || 0) + 1);
    const groups = Object.entries(counts)
      .map(([r, cnt]) => ({ r: Number(r), cnt }))
      .sort((a, b) => b.cnt - a.cnt || b.r - a.r);

    const tie = groups.reduce((acc, g) => acc * 15 + g.r, 0);
    if (groups[0].cnt === 4) return { score: 7000000 + tie, label: '포카드' };
    if (groups[0].cnt === 3) return { score: 3000000 + tie, label: '트리플' };
    if (groups[0].cnt === 2 && groups.length >= 2 && groups[1].cnt === 2) return { score: 2000000 + tie, label: '투페어' };
    if (groups[0].cnt === 2) return { score: 1000000 + tie, label: '원페어' };
    return { score: tie, label: '하이카드' };
  }

  let best = { score: -1, label: '' };
  for (let i = 0; i < parsed.length - 4; i++) {
    for (let j = i + 1; j < parsed.length - 3; j++) {
      for (let k = j + 1; k < parsed.length - 2; k++) {
        for (let l = k + 1; l < parsed.length - 1; l++) {
          for (let m = l + 1; m < parsed.length; m++) {
            const res = evaluate5CardHand([parsed[i], parsed[j], parsed[k], parsed[l], parsed[m]]);
            if (res.score > best.score) best = res;
          }
        }
      }
    }
  }
  return best;
}

function evaluate5CardHand(five) {
  const suitVal = { 'c': 1, 'd': 2, 'h': 3, 's': 4 };
  const sorted = [...five].sort((a, b) => b.r - a.r || (suitVal[b.s] || 0) - (suitVal[a.s] || 0));
  const ranks = sorted.map(c => c.r);
  const isFlush = sorted.every(c => c.s === sorted[0].s);

  let isStraight = false;
  let straightHigh = ranks[0];
  let straightTopSuit = suitVal[sorted[0].s] || 0;

  if (ranks[0] - ranks[4] === 4 && new Set(ranks).size === 5) {
    isStraight = true;
  } else if (ranks[0] === 14 && ranks[1] === 5 && ranks[2] === 4 && ranks[3] === 3 && ranks[4] === 2) {
    isStraight = true;
    straightHigh = 5;
    straightTopSuit = suitVal[sorted[1].s] || 0;
  }

  const counts = {};
  ranks.forEach(r => counts[r] = (counts[r] || 0) + 1);
  const groups = Object.entries(counts)
    .map(([r, cnt]) => {
      const numR = Number(r);
      const maxSuit = Math.max(...sorted.filter(c => c.r === numR).map(c => suitVal[c.s] || 0));
      return { r: numR, cnt, maxSuit };
    })
    .sort((a, b) => b.cnt - a.cnt || b.r - a.r || b.maxSuit - a.maxSuit);

  const tieBreaker = groups.reduce((acc, g) => acc * 15 + g.r, 0);
  const studSuitBonus = netState.gameMode === 'seven'
    ? (isStraight ? straightTopSuit : groups[0].maxSuit) * 0.1
    : 0;

  if (isFlush && isStraight) {
    return {
      score: 8000000 + straightHigh + studSuitBonus,
      label: straightHigh === 14 ? '로열 스트레이트 플러시' : '스트레이트 플러시'
    };
  }
  if (groups[0].cnt === 4) return { score: 7000000 + tieBreaker + studSuitBonus, label: '포카드' };
  if (groups[0].cnt === 3 && groups[1].cnt === 2) return { score: 6000000 + tieBreaker + studSuitBonus, label: '풀하우스' };
  if (isFlush) return { score: 5000000 + tieBreaker + studSuitBonus, label: '플러시' };
  if (isStraight) return { score: 4000000 + straightHigh + studSuitBonus, label: '스트레이트' };
  if (groups[0].cnt === 3) return { score: 3000000 + tieBreaker + studSuitBonus, label: '트리플' };
  if (groups[0].cnt === 2 && groups[1].cnt === 2) return { score: 2000000 + tieBreaker + studSuitBonus, label: '투페어' };
  if (groups[0].cnt === 2) return { score: 1000000 + tieBreaker + studSuitBonus, label: '원페어' };
  return { score: tieBreaker + studSuitBonus, label: '하이카드' };
}

function getMyRealtimeHandText() {
  if (netState.gameMode === 'seven') {
    if (!gameState.myCards || gameState.myCards.length < 3) return '';
    return evaluate7CardHand(gameState.myCards).label;
  }

  const requiredHole = getHoleCardCount();
  if (!gameState.myCards || gameState.myCards.length < requiredHole) return '';

  const rankNameMap = {
    '2': '2', '3': '3', '4': '4', '5': '5', '6': '6', '7': '7',
    '8': '8', '9': '9', 'T': '10', 'J': 'J', 'Q': 'Q', 'K': 'K', 'A': 'A'
  };
  const rankVal = { '2':2,'3':3,'4':4,'5':5,'6':6,'7':7,'8':8,'9':9,'T':10,'J':11,'Q':12,'K':13,'A':14 };

  if (!gameState.communityCards || gameState.communityCards.length === 0) {
    if (netState.gameMode === 'omaha') {
      const counts = {};
      gameState.myCards.forEach(c => { counts[c[0]] = (counts[c[0]] || 0) + 1; });
      const pairs = Object.keys(counts)
        .filter(r => counts[r] >= 2)
        .sort((a, b) => rankVal[b] - rankVal[a]);

      if (pairs.length >= 2) return `포켓 투페어 (${rankNameMap[pairs[0]]}, ${rankNameMap[pairs[1]]})`;
      if (pairs.length === 1) return `포켓 원페어 (${rankNameMap[pairs[0]]})`;
      const high = [...gameState.myCards].sort((a, b) => rankVal[b[0]] - rankVal[a[0]])[0][0];
      return `하이카드 (${rankNameMap[high]})`;
    }

    const c1 = gameState.myCards[0][0];
    const c2 = gameState.myCards[1][0];
    if (c1 === c2) return `원페어 (${rankNameMap[c1]})`;
    const high = rankVal[c1] >= rankVal[c2] ? c1 : c2;
    return `하이카드 (${rankNameMap[high]})`;
  }

  return evaluatePlayerShowdownHand(gameState.myCards, gameState.communityCards).label;
}

function updateMyHandHUD() {
  const hud = document.getElementById('my-hand-hud');
  const rankText = document.getElementById('my-hand-rank-text');
  if (!hud || !rankText) return;

  const me = netState.players.find(p => p.id === netState.myId);
  const minCards = netState.gameMode === 'seven' ? 3 : getHoleCardCount();
  const hasCards = gameState.myCards && gameState.myCards.length >= minCards;
  const shouldShow = hasCards && me && !me.folded && (gameState.isPlaying || gameState.phase.includes('승리') || gameState.phase.includes('분배'));

  if (!shouldShow) {
    hud.classList.remove('visible');
    return;
  }

  rankText.textContent = getMyRealtimeHandText();
  hud.classList.add('visible');
}

function requestRebuy() {
  if (netState.isHost) {
    const me = netState.players.find(p => p.id === netState.myId);
    if (me) me.stack = netState.startingStack;
    broadcastRoomState();
  } else if (netState.hostConn && netState.hostConn.open) {
    netState.hostConn.send({ type: 'REBUY_REQUEST' });
  }
}

function startLocalTimerLoop() {
  if (localTimerState.intervalId) clearInterval(localTimerState.intervalId);
  localTimerState.intervalId = setInterval(() => {
    const remainingMs = Math.max(0, localTimerState.deadline - Date.now());
    const pct = Math.min(100, (remainingMs / (TURN_LIMIT_SEC * 1000)) * 100);

    const bar = document.getElementById('active-turn-timer-bar');
    if (bar && gameState.isPlaying && !gameState.isTension && gameState.turnIndex >= 0) {
      bar.style.width = `${pct}%`;
      bar.classList.toggle('urgent', remainingMs <= 6000);
    }

    const studBar = document.getElementById('stud-choice-timer-bar');
    if (studBar && gameState.isPlaying && gameState.phase === 'STUD_CHOOSE') {
      studBar.style.width = `${pct}%`;
      studBar.classList.toggle('urgent', remainingMs <= 6000);
    }
  }, 150);
}

function syncMobileDockSpacing() {
  const bettingVisible = document.getElementById('betting-dock')?.classList.contains('visible');
  const studVisible = document.getElementById('stud-choice-dock')?.classList.contains('visible');
  document.body.classList.toggle('has-active-dock', Boolean(bettingVisible || studVisible));
}

function updateStudChoiceDock() {
  let dock = document.getElementById('stud-choice-dock');
  if (!dock) {
    dock = document.createElement('div');
    dock.id = 'stud-choice-dock';
    dock.className = 'stud-choice-dock';
    document.body.appendChild(dock);
  }

  const me = netState.players.find(p => p.id === netState.myId);
  const shouldShow = (
    netState.gameMode === 'seven' &&
    gameState.isPlaying &&
    gameState.phase === 'STUD_CHOOSE' &&
    me &&
    !me.folded &&
    !me.studChosen &&
    gameState.myCards &&
    gameState.myCards.length === 4
  );

  if (!shouldShow) {
    dock.classList.remove('visible');
    syncMobileDockSpacing();
    return;
  }

  dock.innerHTML = '';

  const title = document.createElement('div');
  title.className = 'stud-choice-title';
  title.textContent = '🃏 초구 4장 선택 (1장 버리기 · 1장 오픈 · 2장 히든)';

  const sub = document.createElement('div');
  sub.className = 'stud-choice-sub';
  if (studPickState.discardIdx === null) {
    sub.textContent = '① 먼저 버릴 카드 1장을 클릭하세요';
  } else if (studPickState.openIdx === null) {
    sub.textContent = '② 다음으로 오픈할 카드 1장을 클릭하세요 (나머지 2장은 히든)';
  } else {
    sub.textContent = '선택 완료! 확인 버튼을 누르면 히든 2장 + 오픈 1장으로 시작합니다';
  }

  const cardsWrap = document.createElement('div');
  cardsWrap.className = 'stud-choice-cards';

  gameState.myCards.forEach((code, idx) => {
    const item = document.createElement('div');
    item.className = 'stud-pick-item';
    if (studPickState.discardIdx === idx) item.classList.add('is-discard');
    if (studPickState.openIdx === idx) item.classList.add('is-open');
    item.onclick = () => handleStudCardPick(idx);

    if (studPickState.discardIdx === idx) {
      const badge = document.createElement('span');
      badge.className = 'stud-pick-badge discard';
      badge.textContent = '🗑️ 버리기';
      item.appendChild(badge);
    } else if (studPickState.openIdx === idx) {
      const badge = document.createElement('span');
      badge.className = 'stud-pick-badge open';
      badge.textContent = '👁️ 오픈';
      item.appendChild(badge);
    }

    item.appendChild(createCardElement(code));
    cardsWrap.appendChild(item);
  });

  const confirmBtn = document.createElement('button');
  confirmBtn.className = 'stud-confirm-btn';
  const ready = studPickState.discardIdx !== null && studPickState.openIdx !== null;
  confirmBtn.disabled = !ready;
  confirmBtn.textContent = ready ? '✓ 선택 확정 (버리기 & 오픈)' : '버릴 카드와 오픈할 카드를 선택하세요';
  confirmBtn.onclick = submitStudChoice;

  const timerWrap = document.createElement('div');
  timerWrap.className = 'turn-timer-wrap';
  const timerBar = document.createElement('div');
  timerBar.id = 'stud-choice-timer-bar';
  timerBar.className = 'turn-timer-bar';
  timerWrap.appendChild(timerBar);

  dock.append(title, sub, cardsWrap, confirmBtn, timerWrap);
  dock.classList.add('visible');
  syncMobileDockSpacing();
}

function updateBettingDock() {
  const dock = document.getElementById('betting-dock');
  if (!gameState.isPlaying || gameState.isTension || gameState.phase === 'STUD_CHOOSE' || gameState.turnIndex === -1) {
    dock.classList.remove('visible');
    syncMobileDockSpacing();
    return;
  }

  const currentPlayer = netState.players[gameState.turnIndex];
  const isMyTurn = currentPlayer && currentPlayer.id === netState.myId;

  if (!isMyTurn) {
    dock.classList.remove('visible');
    syncMobileDockSpacing();
    return;
  }

  dock.classList.add('visible');
  syncMobileDockSpacing();

  const toCall = Math.max(0, gameState.highestBet - currentPlayer.bet);
  const maxAllowedTotal = getMaxAllowedTotalBet(currentPlayer);
  const minRaiseTotal = Math.min(maxAllowedTotal, gameState.highestBet + gameState.minRaise);

  const callBtn = document.getElementById('btn-call');
  if (toCall === 0) {
    callBtn.textContent = '체크 (Check)';
  } else if (toCall >= currentPlayer.stack) {
    callBtn.textContent = `🔥 올인 콜 (${currentPlayer.stack.toLocaleString()})`;
  } else {
    callBtn.textContent = `콜 ${toCall.toLocaleString()}`;
  }

  const allinPresetBtn = document.querySelector('.r-preset[onclick*="ALLIN"]');
  if (allinPresetBtn) {
    allinPresetBtn.textContent = netState.gameMode === 'omaha' ? 'MAX POT' : 'ALL-IN';
  }

  const slider = document.getElementById('raise-slider');
  const raiseBtn = document.getElementById('btn-raise');

  if (maxAllowedTotal <= gameState.highestBet) {
    raiseBtn.disabled = true;
    raiseBtn.textContent = '레이즈 불가';
  } else {
    raiseBtn.disabled = false;
    slider.min = minRaiseTotal;
    slider.max = maxAllowedTotal;
    slider.step = Math.max(1, netState.sb);
    slider.value = minRaiseTotal;
    updateRaiseLabel(minRaiseTotal);
  }
}

function updateRaiseLabel(val) {
  const num = parseInt(val, 10);
  const me = netState.players.find(p => p.id === netState.myId);
  const stackAllinTotal = me ? me.bet + me.stack : num;
  const btn = document.getElementById('btn-raise');

  if (num >= stackAllinTotal) {
    btn.textContent = `🔥 올인 ${num.toLocaleString()}`;
  } else if (netState.gameMode === 'omaha' && me && num >= getMaxAllowedTotalBet(me)) {
    btn.textContent = `팟 맥스 ${num.toLocaleString()}`;
  } else {
    btn.textContent = `레이즈 ${num.toLocaleString()}`;
  }
}

function setRaisePreset(type) {
  const slider = document.getElementById('raise-slider');
  const minVal = parseInt(slider.min, 10);
  const maxVal = parseInt(slider.max, 10);
  const me = netState.players.find(p => p.id === netState.myId);
  const toCall = me ? Math.max(0, gameState.highestBet - me.bet) : 0;
  let target = minVal;

  if (type === 'MIN') {
    target = minVal;
  } else if (type === 'HALF') {
    target = Math.floor(gameState.highestBet + (gameState.pot + toCall) * 0.5);
  } else if (type === 'POT') {
    target = gameState.highestBet + gameState.pot + toCall;
  } else if (type === 'ALLIN') {
    target = maxVal;
  }

  target = Math.min(maxVal, Math.max(minVal, target));
  slider.value = target;
  updateRaiseLabel(target);
}

function enterTableScreen(code) {
  document.getElementById('display-room-code').textContent = code;
  navigateTo(4);
}

// 테이블 전체 렌더링
function renderTable() {
  triggerAudioFromStateChange();

  if (gameState.isPlaying && localTimerState.seq !== gameState.turnSeq) {
    localTimerState.seq = gameState.turnSeq;
    localTimerState.deadline = Date.now() + TURN_LIMIT_SEC * 1000;
  }

  const container = document.getElementById('seats-container');
  container.innerHTML = '';

  const myIndex = netState.players.findIndex(p => p.id === netState.myId);
  const total = netState.players.length;
  const isStud = netState.gameMode === 'seven';
  const holeCount = getHoleCardCount();
  const activePlayerId = (gameState.isPlaying && !gameState.isTension && gameState.turnIndex >= 0 && netState.players[gameState.turnIndex])
    ? netState.players[gameState.turnIndex].id
    : null;

  for (let i = 0; i < 7; i++) {
    const seatDiv = document.createElement('div');
    seatDiv.className = `seat seat-${i}${isStud ? ' stud-seat' : ''}`;

    const player = (myIndex !== -1 && i < total)
      ? netState.players[(myIndex + i) % total]
      : null;

    if (player) {
      seatDiv.dataset.playerId = player.id;
      const isMe = player.id === netState.myId;
      const isWinner = gameState.winners.includes(player.id);
      const isAllInPlayer = gameState.isPlaying && !player.folded && player.stack === 0;
      const isActiveTurn = player.id === activePlayerId || (gameState.phase === 'STUD_CHOOSE' && !player.folded && !player.studChosen);
      const revealed = gameState.revealedHands[player.id];

      seatDiv.classList.add('occupied');
      if (isMe) seatDiv.classList.add('is-me');
      if (player.folded) seatDiv.classList.add('folded');
      if (isAllInPlayer) seatDiv.classList.add('is-allin');
      if (isActiveTurn) seatDiv.classList.add('active-turn');
      if (isWinner) seatDiv.classList.add('winner');

      const hasDealer = player.role && player.role.includes('D');
      const blindTag = player.role ? player.role.replace('D / ', '') : '';

      if (hasDealer) {
        const dealerChip = document.createElement('div');
        dealerChip.className = 'dealer-chip';
        dealerChip.textContent = 'D';
        seatDiv.appendChild(dealerChip);
      }

      if (blindTag && blindTag !== 'D') {
        const badge = document.createElement('span');
        badge.className = 'seat-badge';
        badge.textContent = blindTag;
        seatDiv.appendChild(badge);
      } else if (player.isHost && !gameState.isPlaying && !isWinner) {
        const badge = document.createElement('span');
        badge.className = 'seat-badge';
        badge.textContent = 'HOST';
        seatDiv.appendChild(badge);
      }

      if ((gameState.isPlaying || revealed) && !player.folded) {
        if (isStud) {
          const cards = document.createElement('div');
          cards.className = 'seat-cards seven';

          if (revealed && revealed.length > 0) {
            revealed.forEach((code, idx) => {
              const isHiddenPos = idx === 0 || idx === 1 || idx === 6;
              const hasGap = idx === 2 || idx === 6;
              cards.appendChild(createCardElement(code, isHiddenPos, hasGap));
            });
          } else if (gameState.phase === 'STUD_CHOOSE') {
            if (isMe && gameState.myCards.length === 4) {
              gameState.myCards.forEach(code => cards.appendChild(createCardElement(code, true, false)));
            } else if (player.studChosen) {
              cards.appendChild(createCardElement(null, false, false));
              cards.appendChild(createCardElement(null, false, false));
              (player.openCards || []).forEach((code, idx) => {
                cards.appendChild(createCardElement(code, false, idx === 0));
              });
            } else {
              for (let b = 0; b < 4; b++) {
                cards.appendChild(createCardElement(null, false, false));
              }
            }
          } else if (isMe && gameState.myCards.length >= 3) {
            gameState.myCards.forEach((code, idx) => {
              const isHiddenPos = idx === 0 || idx === 1 || idx === 6;
              const hasGap = idx === 2 || idx === 6;
              cards.appendChild(createCardElement(code, isHiddenPos, hasGap));
            });
          } else {
            const openList = player.openCards || [];
            cards.appendChild(createCardElement(null, false, false));
            cards.appendChild(createCardElement(null, false, false));
            openList.forEach((code, idx) => {
              cards.appendChild(createCardElement(code, false, idx === 0));
            });
            if (gameState.phase === '7구 (히든)') {
              cards.appendChild(createCardElement(null, false, true));
            }
          }
          seatDiv.appendChild(cards);
        } else {
          const cards = document.createElement('div');
          cards.className = `seat-cards ${netState.gameMode === 'omaha' ? 'omaha' : ''}`;
          for (let cardIndex = 0; cardIndex < holeCount; cardIndex++) {
            let cardCode = null;
            if (revealed && revealed.length === holeCount) {
              cardCode = revealed[cardIndex];
            } else if (isMe && gameState.myCards.length === holeCount) {
              cardCode = gameState.myCards[cardIndex];
            }
            cards.appendChild(createCardElement(cardCode));
          }
          seatDiv.appendChild(cards);
        }
      }

      const name = document.createElement('div');
      name.className = 'seat-name';
      name.textContent = player.name;
      seatDiv.appendChild(name);

      const stack = document.createElement('div');
      stack.className = 'seat-stack';
      stack.textContent = isAllInPlayer
        ? '🔥 ALL-IN'
        : `🪙 ${player.stack.toLocaleString()}`;
      seatDiv.appendChild(stack);

      if (gameState.handRanks[player.id] && !player.folded) {
        const rankBadge = document.createElement('div');
        rankBadge.className = 'seat-hand-rank';
        rankBadge.textContent = gameState.handRanks[player.id];
        seatDiv.appendChild(rankBadge);
      } else if (player.folded) {
        const status = document.createElement('div');
        status.className = 'seat-status-tag';
        status.textContent = 'FOLD';
        seatDiv.appendChild(status);
      } else if (player.bet > 0) {
        const bet = document.createElement('div');
        bet.className = 'seat-bet';
        bet.textContent = `BET ${player.bet.toLocaleString()}`;
        seatDiv.appendChild(bet);
      }

      if (player.id === activePlayerId && !player.isBot && gameState.phase !== 'STUD_CHOOSE') {
        const timerWrap = document.createElement('div');
        timerWrap.className = 'turn-timer-wrap';
        const timerBar = document.createElement('div');
        timerBar.id = 'active-turn-timer-bar';
        timerBar.className = 'turn-timer-bar';
        timerWrap.appendChild(timerBar);
        seatDiv.appendChild(timerWrap);
      }
    } else {
      const name = document.createElement('div');
      name.className = 'seat-name';
      name.style.color = '#64748b';
      name.style.fontWeight = '500';
      name.textContent = '빈 좌석';
      seatDiv.appendChild(name);

      const stack = document.createElement('div');
      stack.className = 'seat-stack';
      stack.style.color = '#475569';
      stack.textContent = '-';
      seatDiv.appendChild(stack);
    }
    container.appendChild(seatDiv);
  }

  const startBtn = document.getElementById('btn-start-game');
  const botBtn = document.getElementById('btn-add-bot');
  const rebuyBtn = document.getElementById('btn-rebuy');
  const statusText = document.getElementById('table-status-text');
  const potBadge = document.getElementById('pot-badge');
  const commBox = document.getElementById('community-cards');

  commBox.innerHTML = '';
  for (let c = 0; c < 5; c++) {
    if (gameState.communityCards[c]) {
      commBox.appendChild(createCardElement(gameState.communityCards[c]));
    } else {
      const slot = document.createElement('div');
      slot.className = 'card-slot';
      commBox.appendChild(slot);
    }
  }

  const me = netState.players.find(p => p.id === netState.myId);
  const isFinished = gameState.phase.includes('승리') || gameState.phase.includes('분배');
  const modeTagMap = { holdem: '', omaha: '[PLO 오마하] ', seven: '[7-STUD] ' };
  const modeTag = modeTagMap[netState.gameMode] || '';

  statusText.classList.toggle('status-tension', gameState.isTension);

  if (gameState.isPlaying) {
    potBadge.style.display = 'inline-flex';
    commBox.style.display = isStud ? 'none' : 'flex';

    if (gameState.isTension) {
      statusText.textContent = `💓 ALL-IN SHOWDOWN · ${gameState.phase} 카드 오픈 중...`;
    } else if (gameState.phase === 'STUD_CHOOSE') {
      const waitingCount = netState.players.filter(p => !p.folded && !p.studChosen).length;
      statusText.textContent = `${modeTag}초구 4장 중 버리기 & 오픈 선택 중 (${waitingCount}명 대기)`;
    } else {
      const turnPlayer = netState.players[gameState.turnIndex];
      statusText.textContent = turnPlayer
        ? `${modeTag}${gameState.phase} · [${turnPlayer.name}] 님의 차례`
        : `${modeTag}${gameState.phase}`;
    }

    startBtn.style.display = 'none';
    if (botBtn) botBtn.style.display = 'none';
    if (rebuyBtn) rebuyBtn.style.display = 'none';
  } else {
    potBadge.style.display = 'none';
    commBox.style.display = (!isStud && gameState.communityCards.length > 0) ? 'flex' : 'none';
    statusText.textContent = isFinished
      ? gameState.phase
      : `${modeTag}현재 ${total} / 7명 착석 완료 (블라인드 ${netState.sb}/${netState.bb})`;

    startBtn.textContent = isFinished ? '♠ 다음 핸드 시작' : '♠ 게임 시작하기';
    startBtn.style.display = (netState.isHost && total >= 2) ? 'inline-block' : 'none';
    if (botBtn) botBtn.style.display = (netState.isHost && total < 7) ? 'inline-block' : 'none';
    if (rebuyBtn) rebuyBtn.style.display = (me && me.stack <= 0) ? 'inline-block' : 'none';
  }

  triggerBettingVisualFX();
  updateStudChoiceDock();
  updateBettingDock();
  updateMyHandHUD();
}

function copyRoomCode() {
  navigator.clipboard.writeText(netState.roomCode);
  alert(`방 코드 [${netState.roomCode}]가 클립보드에 복사되었습니다!`);
}

function initDraggableBettingDock() {
  const dock = document.getElementById('betting-dock');
  const handle = document.getElementById('dock-drag-handle');
  if (!dock || !handle) return;

  let isDragging = false;
  let offsetX = 0;
  let offsetY = 0;

  handle.addEventListener('pointerdown', (e) => {
    if (window.innerWidth <= 768) return;
    if (e.target.closest('button')) return;
    e.preventDefault();

    const rect = dock.getBoundingClientRect();
    offsetX = e.clientX - rect.left;
    offsetY = e.clientY - rect.top;

    dock.classList.add('custom-pos');
    dock.style.left = `${rect.left}px`;
    dock.style.top = `${rect.top}px`;

    isDragging = true;
    handle.setPointerCapture(e.pointerId);
  });

  handle.addEventListener('pointermove', (e) => {
    if (!isDragging) return;
    const maxLeft = window.innerWidth - dock.offsetWidth - 8;
    const maxTop = window.innerHeight - dock.offsetHeight - 8;
    const nextLeft = Math.min(Math.max(8, e.clientX - offsetX), Math.max(8, maxLeft));
    const nextTop = Math.min(Math.max(68, e.clientY - offsetY), Math.max(68, maxTop));

    dock.style.left = `${nextLeft}px`;
    dock.style.top = `${nextTop}px`;
  });

  const stopDrag = (e) => {
    if (!isDragging) return;
    isDragging = false;
    if (handle.hasPointerCapture(e.pointerId)) {
      handle.releasePointerCapture(e.pointerId);
    }
  };

  handle.addEventListener('pointerup', stopDrag);
  handle.addEventListener('pointercancel', stopDrag);
}

function resetBettingDockPosition() {
  const dock = document.getElementById('betting-dock');
  if (!dock) return;
  dock.classList.remove('custom-pos');
  dock.style.left = '';
  dock.style.top = '';
}