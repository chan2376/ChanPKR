const sessionState = {
  device: null,
  gameMode: 'holdem',
  gameTitle: '텍사스 홀덤',
  stackPreset: '10,000 / 50-100',
  uiScale: 100,
  theme: 'default'
};

// 멀티플레이 네트워크 및 플레이어 상태
const netState = {
  peer: null,
  isHost: false,
  gameMode: 'holdem',   // 'holdem' | 'omaha' | 'seven' | 'augment'
  roomCode: '',
  hostConn: null,
  connections: [],
  players: [],          // { id, name, stack, isHost, isBot, botStyle, bet, totalHandBet, role, folded, acted, openCards, studChosen, augments, cardCount }
  myId: null,
  startingStack: 10000,
  sb: 50,
  bb: 100
};

// =========================================
// 🃏 증강 포커 카탈로그 (패시브 5종 · 액티브 5종)
// =========================================
const AUGMENT_CATALOG = [
  {
    id: 'erebus',
    name: '에레보스',
    icon: '🌑',
    type: 'passive',
    maxUses: 0,
    desc: '소유자가 레이즈를 선언하면 이번 턴(현재 베팅 라운드)이 끝날 때까지 본인 포함 모든 플레이어의 홀카드와 보드카드가 검게 가려집니다.'
  },
  {
    id: 'compound_interest',
    name: '복리 이자',
    icon: '📈',
    type: 'passive',
    maxUses: 0,
    desc: '폴드하지 않고 핸드 끝까지 생존하면 현재 보유 칩의 7%를 보너스로 획득합니다.'
  },
  {
    id: 'four_card_flush',
    name: '4장 플러시',
    icon: '♠',
    type: 'passive',
    maxUses: 0,
    desc: '같은 무늬 카드를 5장이 아닌 4장만 모아도 플러시로 인정받습니다.'
  },
  {
    id: 'resurrection',
    name: '부활',
    icon: '🧟',
    type: 'passive',
    maxUses: 0,
    desc: '보유 칩이 0개가 되는 즉시 칩 100개를 가지고 테이블에 부활합니다.'
  },
  {
    id: 'mo_or_do',
    name: '"모" 아니면 도',
    icon: '🎲',
    type: 'passive',
    maxUses: 0,
    desc: '쇼다운 시 실제 패와 무관하게 하이카드(35%)~스티플(0.5%) 사이의 족보가 확률적으로 강제 배정됩니다.'
  },
  {
    id: 'pickpocket',
    name: '좀도둑',
    icon: '🦝',
    type: 'active',
    maxUses: 1,
    desc: '[게임당 1회] 내 턴에 사용 시 무작위 상대의 홀카드 1장을 뺏어와 이번 핸드를 카드 3장으로 플레이합니다. (상대는 1장)'
  },
  {
    id: 'communism',
    name: '공산주의',
    icon: '☭',
    type: 'active',
    maxUses: 2,
    desc: '[게임당 2회] 사용 즉시 모든 플레이어가 추가 레이즈·폴드 없이 현재 최고 베팅액에 맞춰 강제 콜하고 다음 카드로 넘어갑니다.'
  },
  {
    id: 'self_destruct',
    name: '자폭',
    icon: '💣',
    type: 'active',
    maxUses: 3,
    desc: '[게임당 3회] 내가 폴드하는 대신 내 다음 차례의 상대까지 강제로 동반 폴드시킵니다. (3인 이상 생존 시 사용 가능)'
  },
  {
    id: 'trade',
    name: '거래',
    icon: '🔄',
    type: 'active',
    maxUses: 2,
    desc: '[게임당 2회] 내 턴에 사용 즉시 내 홀카드와 무작위 상대 1명의 홀카드를 통째로 맞바꿉니다.'
  },
  {
    id: 'hypnosis',
    name: '문품번의 최면술',
    icon: '🌀',
    type: 'active',
    maxUses: 3,
    desc: '[게임당 3회] 해당 핸드 동안 본인을 제외한 모든 상대 플레이어의 홀카드 중 무작위 1장을 전원에게 공개합니다.'
  },
  {
    id: 'sabotage',
    name: '분탕',
    icon: '🔥',
    type: 'active',
    maxUses: 3,
    desc: '[게임당 3회] 내 핸드에 불을 붙여 보드에 던집니다. 내가 폴드하는 대신 판의 모든 커뮤니티 카드가 사라지며, 이번 핸드는 각자의 홀카드로만 족보를 겨룹니다.'
  }
];

function getAugmentMeta(augId) {
  return AUGMENT_CATALOG.find(a => a.id === augId) || null;
}

function playerHasAugment(player, augId) {
  return Boolean(player && Array.isArray(player.augments) && player.augments.some(a => a.id === augId));
}

// 게임 진행 상태
const gameState = {
  isPlaying: false,
  isTension: false,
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
  revealedHands: {},
  winners: [],
  handRanks: {},
  lastAction: null,
  // 증강 포커 전용 상태
  handNumber: 0,
  erebusActive: false,
  boardBurned: false,
  hypnosisCards: {},      // { playerId: cardCode }
  myAugmentOffer: [],     // 현재 선택 대기 중인 3개 증강 ID
  augmentChosenCount: 0,
  augmentTotalCount: 0,
  passiveEvents: []       // [{ seq, playerId, augId, text }]
};

// 방장 전용 비공개 데이터 및 타이머
const hostSecret = {
  deck: [],
  hands: {},
  augmentOffers: {},      // { playerId: [augId1, augId2, augId3] }
  augmentChosen: {},      // { playerId: boolean }
  botTimer: null,
  turnTimer: null,
  tensionTimer: null,
  actionSeq: 0,
  passiveSeq: 0
};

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
let isHandlingHostDisconnect = false;
let localFxState = {
  lastActionSeq: 0,
  lastPassiveSeq: 0,
  lastTensionStep: 0,
  displayedPot: 0,
  potAnimFrame: null
};

// =========================================
// 인게임 & 로비 공용 설정 모달 (UI 크기 · 테마 · 나가기)
// =========================================
function initSettingsUI() {
  const savedScale = parseInt(localStorage.getItem('chanstable_ui_scale'), 10);
  if (!isNaN(savedScale) && savedScale >= 75 && savedScale <= 125) {
    sessionState.uiScale = savedScale;
  }

  const savedTheme = localStorage.getItem('chanstable_theme');
  sessionState.theme = (savedTheme === 'glass') ? 'glass' : 'default';

  const headerPillContainer =
    document.querySelector('#pill-sound')?.parentElement ||
    document.querySelector('header') ||
    document.querySelector('.top-bar');

  if (headerPillContainer && !document.getElementById('pill-settings')) {
    const refPill = document.getElementById('pill-sound');
    const settingsBtn = document.createElement('div');
    settingsBtn.id = 'pill-settings';
    settingsBtn.className = refPill ? refPill.className.replace('selected', '').trim() : 'status-pill pill';
    settingsBtn.setAttribute('role', 'button');
    settingsBtn.setAttribute('tabindex', '0');
    settingsBtn.innerHTML = `<span>⚙️</span><span>설정</span>`;
    settingsBtn.onclick = openSettingsModal;
    headerPillContainer.appendChild(settingsBtn);
  }

  if (headerPillContainer && !document.getElementById('pill-leave')) {
    const leaveBtn = document.createElement('div');
    leaveBtn.id = 'pill-leave';
    leaveBtn.setAttribute('role', 'button');
    leaveBtn.setAttribute('tabindex', '0');
    leaveBtn.innerHTML = `<span>🚪</span><span>나가기</span>`;
    leaveBtn.onclick = leaveTableGame;
    headerPillContainer.appendChild(leaveBtn);
  }

  if (!document.getElementById('settings-overlay')) {
    const overlay = document.createElement('div');
    overlay.id = 'settings-overlay';
    overlay.className = 'settings-overlay';
    overlay.onclick = (e) => {
      if (e.target === overlay) closeSettingsModal();
    };

    overlay.innerHTML = `
      <div class="settings-modal" role="dialog" aria-modal="true" aria-labelledby="settings-modal-title">
        <div class="settings-header">
          <div id="settings-modal-title" class="settings-title">⚙️ 테이블 환경 설정</div>
          <button type="button" class="settings-close-btn" onclick="closeSettingsModal()">✕</button>
        </div>

        <div class="settings-section">
          <div class="settings-label-row">
            <span>🔍 전체 UI 크기 조절</span>
            <span id="ui-scale-badge" class="settings-value-badge">${sessionState.uiScale}%</span>
          </div>
          <input
            type="range"
            id="ui-scale-slider"
            class="ui-scale-slider"
            min="75"
            max="125"
            step="5"
            value="${sessionState.uiScale}"
            oninput="applyUiScale(this.value)"
          />
          <div class="ui-scale-presets">
            <button type="button" class="ui-scale-btn" data-scale="85" onclick="applyUiScale(85)">작게 (85%)</button>
            <button type="button" class="ui-scale-btn" data-scale="100" onclick="applyUiScale(100)">기본 (100%)</button>
            <button type="button" class="ui-scale-btn" data-scale="110" onclick="applyUiScale(110)">크게 (110%)</button>
            <button type="button" class="ui-scale-btn" data-scale="120" onclick="applyUiScale(120)">특대 (120%)</button>
          </div>
        </div>

        <div class="settings-section">
          <div class="settings-label-row">
            <span>🎨 게임 테이블 테마</span>
            <span class="settings-value-badge">실시간 적용</span>
          </div>
          <div class="theme-grid">
            <button type="button" class="theme-card" data-theme-key="default" onclick="selectGameTheme('default')">
              <div class="theme-card-name">♠ 기본 테마</div>
              <div class="theme-card-status">오리지널 카지노 스타일</div>
            </button>
            <button type="button" class="theme-card" data-theme-key="glass" onclick="selectGameTheme('glass')">
              <div class="theme-card-name">🪟 Glass</div>
              <div class="theme-card-status">반투명 프로스트 글래스</div>
            </button>
            <button type="button" class="theme-card coming-soon" data-theme-key="gold" onclick="selectGameTheme('gold')">
              <div class="theme-card-name">👑 미드나잇 골드</div>
              <div class="theme-card-status">🚧 준비중</div>
            </button>
            <button type="button" class="theme-card coming-soon" data-theme-key="crimson" onclick="selectGameTheme('crimson')">
              <div class="theme-card-name">♦ 로열 크림슨</div>
              <div class="theme-card-status">🚧 준비중</div>
            </button>
          </div>
        </div>

        <div id="settings-leave-section" class="settings-section" style="display:none; padding-top:12px; border-top:1px solid rgba(148,163,184,0.2);">
          <button type="button" class="settings-leave-btn" onclick="leaveTableGame()">🚪 현재 테이블 나가기 (로비로 이동)</button>
        </div>
      </div>
    `;
    document.body.appendChild(overlay);
  }

  // 증강 선택 모달 DOM 생성
  if (!document.getElementById('augment-overlay')) {
    const augOverlay = document.createElement('div');
    augOverlay.id = 'augment-overlay';
    augOverlay.className = 'augment-overlay';
    augOverlay.innerHTML = `
      <div class="augment-header">
        <div id="augment-round-badge" class="augment-round-badge">✨ 1 / 3 핸드 증강 선택</div>
        <div class="augment-heading">이번 게임에 누적할 증강 1개를 선택하세요</div>
      </div>
      <div id="augment-cards-grid" class="augment-cards-grid"></div>
    `;
    document.body.appendChild(augOverlay);
  }

  applyUiScale(sessionState.uiScale);
  applyGameTheme(sessionState.theme);
}

// 게임 선택 화면(#screen-2)에 '🃏 증강 포커' 모드 카드 자동 주입
function injectAugmentModeCard() {
  const screen2 = document.getElementById('screen-2');
  if (!screen2 || document.getElementById('mode-card-augment')) return;

  const holdemTrigger = screen2.querySelector('[onclick*="chooseGame(\'holdem\'"]');
  if (!holdemTrigger || !holdemTrigger.parentElement) return;

  const augCard = holdemTrigger.cloneNode(true);
  augCard.id = 'mode-card-augment';
  augCard.setAttribute('onclick', "chooseGame('augment', '증강 포커')");

  // 카드 내부 텍스트 교체
  const heading = augCard.querySelector('h3, h4, .game-title, .mode-title, strong');
  if (heading) {
    heading.textContent = '🃏 증강 포커 (Augment)';
  } else {
    augCard.innerHTML = `
      <div style="font-size:1.6rem;margin-bottom:6px;">🃏</div>
      <div style="font-weight:800;font-size:1.05rem;color:#fbbf24;margin-bottom:4px;">증강 포커</div>
      <div style="font-size:0.8rem;color:#cbd5e1;">첫 3핸드 동안 특수 증강을 누적해 룰을 비트는 텍사스 홀덤</div>
    `;
    holdemTrigger.parentElement.appendChild(augCard);
    return;
  }

  const desc = augCard.querySelector('p, .game-desc, .mode-desc, small');
  if (desc) {
    desc.textContent = '첫 3핸드 동안 증강 3개를 누적해 패시브·액티브 스킬로 승부하는 변형 홀덤';
  }

  holdemTrigger.parentElement.appendChild(augCard);
}

function openSettingsModal() {
  const overlay = document.getElementById('settings-overlay');
  if (overlay) overlay.classList.add('open');
}

function closeSettingsModal() {
  const overlay = document.getElementById('settings-overlay');
  if (overlay) overlay.classList.remove('open');
}

function applyUiScale(val) {
  const scaleNum = Math.min(125, Math.max(75, parseInt(val, 10) || 100));
  sessionState.uiScale = scaleNum;
  localStorage.setItem('chanstable_ui_scale', String(scaleNum));

  const ratio = scaleNum / 100;
  document.documentElement.style.setProperty('--ui-scale', String(ratio));

  document.querySelectorAll('.screen').forEach(el => {
    el.style.zoom = `${scaleNum}%`;
  });

  const bettingDock = document.getElementById('betting-dock');
  if (bettingDock) bettingDock.style.zoom = `${scaleNum}%`;

  const studDock = document.getElementById('stud-choice-dock');
  if (studDock) studDock.style.zoom = `${scaleNum}%`;

  const badge = document.getElementById('ui-scale-badge');
  if (badge) badge.textContent = `${scaleNum}%`;

  const slider = document.getElementById('ui-scale-slider');
  if (slider) slider.value = String(scaleNum);

  document.querySelectorAll('.ui-scale-btn').forEach(btn => {
    btn.classList.toggle('active', Number(btn.dataset.scale) === scaleNum);
  });
}

function applyGameTheme(themeKey) {
  const normalizedKey = (themeKey === 'glass') ? 'glass' : 'default';
  sessionState.theme = normalizedKey;
  localStorage.setItem('chanstable_theme', normalizedKey);

  if (normalizedKey === 'default') {
    document.body.removeAttribute('data-theme');
  } else {
    document.body.setAttribute('data-theme', normalizedKey);
  }

  document.querySelectorAll('.theme-card').forEach(card => {
    const key = card.dataset.themeKey;
    const isSelected = key === normalizedKey;
    card.classList.toggle('active', isSelected);

    const statusEl = card.querySelector('.theme-card-status');
    if (statusEl && !card.classList.contains('coming-soon')) {
      statusEl.textContent = isSelected
        ? '✓ 현재 적용됨'
        : (key === 'glass' ? '반투명 프로스트 글래스' : '오리지널 카지노 스타일');
    }
  });
}

function selectGameTheme(themeKey) {
  if (themeKey !== 'default' && themeKey !== 'glass') {
    alert('선택하신 게임 테마는 현재 준비중(미구현)입니다. 다음 업데이트에 추가될 예정입니다!');
    return;
  }
  applyGameTheme(themeKey);
}

// =========================================
// 실시간 열린 방 목록 디렉터리 (Serverless PeerJS Hub)
// =========================================
const LOBBY_HUB_ID = 'chanstable-lobby-hub-v1';
const lobbyDirectory = {
  hubPeer: null,
  isHubOwner: false,
  clientPeer: null,
  hubConn: null,
  rooms: {},
  heartbeatTimer: null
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

  const modeNames = {
    holdem: '텍사스 홀덤',
    omaha: '오마하',
    seven: '세븐포커',
    augment: '🃏 증강 포커'
  };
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

  const modeLabelMap = {
    holdem: '텍사스 홀덤',
    omaha: '오마하 홀덤',
    seven: '세븐포커',
    augment: '🃏 증강 포커'
  };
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
  },

  augmentSkill(augId) {
    if (!this.enabled) return;
    this.init();
    if (!this.ctx) return;
    const now = this.ctx.currentTime;

    if (augId === 'self_destruct' || augId === 'sabotage') {
      // 💣 폭발 저음 효과음
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(160, now);
      osc.frequency.exponentialRampToValueAtTime(32, now + 0.45);
      gain.gain.setValueAtTime(0.28, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.48);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(now);
      osc.stop(now + 0.5);
      return;
    }

    if (augId === 'hypnosis') {
      // 🌀 최면술 신비로운 몽환 파동음
      [440, 554.37, 659.25, 880].forEach((freq, idx) => {
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now + idx * 0.06);
        osc.frequency.exponentialRampToValueAtTime(freq * 1.12, now + idx * 0.06 + 0.25);
        gain.gain.setValueAtTime(0.11, now + idx * 0.06);
        gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.06 + 0.28);
        osc.connect(gain);
        gain.connect(this.ctx.destination);
        osc.start(now + idx * 0.06);
        osc.stop(now + idx * 0.06 + 0.3);
      });
      return;
    }

    // 🦝 좀도둑 / 🔄 거래 / ☭ 공산주의 발동 사운드
    [660, 990, 1320].forEach((freq, idx) => {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, now + idx * 0.05);
      gain.gain.setValueAtTime(0.13, now + idx * 0.05);
      gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.05 + 0.18);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(now + idx * 0.05);
      osc.stop(now + idx * 0.05 + 0.2);
    });
  },

  passivePing() {
    if (!this.enabled) return;
    this.init();
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(740, now);
    osc.frequency.exponentialRampToValueAtTime(1046.5, now + 0.11);
    gain.gain.setValueAtTime(0.06, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.15);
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
// 칩 비행 · 올인 쉐이크 · 폴드 카드 날리기 연출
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

function animateCardSwapFlight(fromSeat, toSeat, emoji = '🃏') {
  if (!fromSeat || !toSeat) return;
  const r1 = fromSeat.getBoundingClientRect();
  const r2 = toSeat.getBoundingClientRect();
  const startX = r1.left + r1.width / 2;
  const startY = r1.top + r1.height / 2;
  const endX = r2.left + r2.width / 2;
  const endY = r2.top + r2.height / 2;

  const card = document.createElement('div');
  card.className = 'aug-flying-card';
  card.textContent = emoji;
  card.style.left = `${startX}px`;
  card.style.top = `${startY}px`;
  document.body.appendChild(card);

  const midX = (startX + endX) / 2;
  const midY = Math.min(startY, endY) - 45;

  const anim = card.animate([
    { left: `${startX}px`, top: `${startY}px`, transform: 'translate(-50%, -50%) scale(0.8) rotate(0deg)', opacity: 1 },
    { left: `${midX}px`, top: `${midY}px`, transform: 'translate(-50%, -50%) scale(1.25) rotate(180deg)', opacity: 1, offset: 0.5 },
    { left: `${endX}px`, top: `${endY}px`, transform: 'translate(-50%, -50%) scale(0.85) rotate(360deg)', opacity: 0.2 }
  ], {
    duration: 580,
    easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
    fill: 'forwards'
  });

  anim.onfinish = () => card.remove();
}

function triggerAugmentVisualFX(action) {
  if (!action || !action.augId) return;

  SoundFX.augmentSkill(action.augId);

  // 1) 중앙 스킬 컷인 배너
  const banner = document.createElement('div');
  banner.className = `augment-cutin-banner aug-${action.augId}`;
  banner.textContent = action.label;
  document.body.appendChild(banner);
  setTimeout(() => banner.remove(), 1400);

  const casterSeat = document.querySelector(`.seat[data-player-id="${action.playerId}"]`);
  const targetSeat = action.targetId ? document.querySelector(`.seat[data-player-id="${action.targetId}"]`) : null;

  // 2) 스킬별 전용 파티클 / 웨이브 연출
  if (action.augId === 'pickpocket') {
    animateCardSwapFlight(targetSeat, casterSeat, '🦝');
  } else if (action.augId === 'trade') {
    animateCardSwapFlight(casterSeat, targetSeat, '🔄');
    setTimeout(() => animateCardSwapFlight(targetSeat, casterSeat, '🔄'), 90);
  } else if (action.augId === 'hypnosis') {
    [0, 180].forEach(delay => {
      setTimeout(() => {
        const wave = document.createElement('div');
        wave.className = 'hypnosis-wave';
        document.body.appendChild(wave);
        setTimeout(() => wave.remove(), 1000);
      }, delay);
    });
  } else if (action.augId === 'self_destruct') {
    triggerAllInDramaticFX();
    [casterSeat, targetSeat].forEach(seat => {
      if (!seat) return;
      const rect = seat.getBoundingClientRect();
      const boom = document.createElement('div');
      boom.className = 'boom-shockwave';
      boom.style.left = `${rect.left + rect.width / 2}px`;
      boom.style.top = `${rect.top + rect.height / 2}px`;
      document.body.appendChild(boom);
      setTimeout(() => boom.remove(), 700);
      triggerFoldCardToss(seat);
    });
  } else if (action.augId === 'communism') {
    [0, 160].forEach(delay => {
      setTimeout(() => {
        const wave = document.createElement('div');
        wave.className = 'communism-wave';
        document.body.appendChild(wave);
        setTimeout(() => wave.remove(), 900);
      }, delay);
    });
  } else if (action.augId === 'sabotage') {
    const commBox = document.getElementById('community-cards');
    if (casterSeat && commBox) {
      const r1 = casterSeat.getBoundingClientRect();
      const r2 = commBox.getBoundingClientRect();
      const startX = r1.left + r1.width / 2;
      const startY = r1.top + r1.height / 2;
      const endX = r2.left + r2.width / 2;
      const endY = r2.top + r2.height / 2;

      const fireCard = document.createElement('div');
      fireCard.className = 'aug-fire-card';
      fireCard.textContent = '🔥';
      fireCard.style.left = `${startX}px`;
      fireCard.style.top = `${startY}px`;
      document.body.appendChild(fireCard);

      const anim = fireCard.animate([
        { left: `${startX}px`, top: `${startY}px`, transform: 'translate(-50%, -50%) scale(0.85) rotate(0deg)', opacity: 1 },
        { left: `${(startX + endX) / 2}px`, top: `${Math.min(startY, endY) - 55}px`, transform: 'translate(-50%, -50%) scale(1.3) rotate(220deg)', opacity: 1, offset: 0.55 },
        { left: `${endX}px`, top: `${endY}px`, transform: 'translate(-50%, -50%) scale(1.1) rotate(420deg)', opacity: 0.2 }
      ], {
        duration: 460,
        easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
        fill: 'forwards'
      });

      anim.onfinish = () => {
        fireCard.remove();
        triggerAllInDramaticFX();
        const boom = document.createElement('div');
        boom.className = 'boom-shockwave';
        boom.style.left = `${endX}px`;
        boom.style.top = `${endY}px`;
        document.body.appendChild(boom);
        setTimeout(() => boom.remove(), 700);
      };
    }
  }
}

function triggerPassiveVisualFX() {
  const events = gameState.passiveEvents || [];
  const freshEvents = events.filter(ev => ev.seq > localFxState.lastPassiveSeq);
  if (freshEvents.length === 0) return;

  localFxState.lastPassiveSeq = freshEvents[freshEvents.length - 1].seq;

  freshEvents.forEach((ev, idx) => {
    setTimeout(() => {
      const seatEl = document.querySelector(`.seat[data-player-id="${ev.playerId}"]`);
      if (!seatEl) return;

      SoundFX.passivePing();

      // 1) 좌석 테두리 은은한 발광
      seatEl.classList.remove('passive-pulse');
      void seatEl.offsetWidth;
      seatEl.classList.add('passive-pulse');

      // 2) 해당 패시브 배지 살짝 반짝임
      const chipEl = seatEl.querySelector(`.seat-aug-chip[data-aug-id="${ev.augId}"]`);
      if (chipEl) {
        chipEl.classList.remove('passive-triggered');
        void chipEl.offsetWidth;
        chipEl.classList.add('passive-triggered');
      }

      // 3) 좌석 위 작은 알림 태그
      const pop = document.createElement('div');
      pop.className = 'seat-passive-pop';
      pop.textContent = ev.text;
      seatEl.appendChild(pop);
      setTimeout(() => pop.remove(), 1200);
    }, idx * 160);
  });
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
  if (action.augId) {
    triggerAugmentVisualFX(action);
  }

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
  initSettingsUI();
  injectAugmentModeCard();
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

function leaveTableGame() {
  if (!netState.roomCode) {
    closeSettingsModal();
    navigateTo(2);
    return;
  }

  const msg = netState.isHost
    ? '방장이 테이블을 나가면 현재 방이 닫히고 모든 플레이어의 연결이 종료됩니다. 정말 나가시겠습니까?'
    : (gameState.isPlaying
        ? '현재 핸드가 진행 중입니다. 테이블에서 나가시겠습니까?'
        : '현재 테이블에서 나가시겠습니까?');

  if (!confirm(msg)) return;

  closeSettingsModal();
  navigateTo(2);
}

function handleHostDisconnected(reasonMsg) {
  if (netState.isHost || !netState.roomCode || isHandlingHostDisconnect) return;
  isHandlingHostDisconnect = true;

  closeSettingsModal();
  document.getElementById('augment-overlay')?.classList.remove('open');
  alert(`⚠️ ${reasonMsg || '방장과의 연결이 끊어져 테이블에서 퇴장됩니다.'}`);
  navigateTo(2);

  setTimeout(() => {
    isHandlingHostDisconnect = false;
  }, 500);
}

function navigateTo(step) {
  if (step !== 4 && netState.roomCode) {
    if (hostSecret.botTimer) clearTimeout(hostSecret.botTimer);
    if (hostSecret.turnTimer) clearTimeout(hostSecret.turnTimer);
    if (hostSecret.tensionTimer) clearTimeout(hostSecret.tensionTimer);

    if (netState.isHost) {
      netState.connections.forEach(conn => {
        if (conn && conn.open) {
          try {
            conn.send({
              type: 'ROOM_CLOSED',
              reason: '방장이 테이블을 나가 방이 종료되었습니다.'
            });
          } catch (e) {}
        }
      });
      unregisterCurrentRoom();
    }

    const peerToDestroy = netState.peer;
    netState.peer = null;
    netState.hostConn = null;
    netState.isHost = false;
    netState.roomCode = '';
    netState.players = [];
    netState.connections = [];

    if (peerToDestroy && !peerToDestroy.destroyed) {
      setTimeout(() => {
        if (!peerToDestroy.destroyed) peerToDestroy.destroy();
      }, 120);
    }

    gameState.isPlaying = false;
    gameState.isTension = false;
    gameState.erebusActive = false;
    gameState.boardBurned = false;
    gameState.hypnosisCards = {};
    gameState.myAugmentOffer = [];
    gameState.myCards = [];
    gameState.communityCards = [];
    gameState.revealedHands = {};
    gameState.winners = [];
    gameState.handRanks = {};

    document.getElementById('augment-overlay')?.classList.remove('open');
    document.getElementById('betting-dock')?.classList.remove('visible');
    document.getElementById('stud-choice-dock')?.classList.remove('visible');
    document.getElementById('my-hand-hud')?.classList.remove('visible');
    document.body.classList.remove('has-active-dock');
  }

  document.querySelectorAll('.screen').forEach(el => el.classList.remove('active'));
  document.getElementById(`screen-${step}`).classList.add('active');

  const isInGame = step === 4;
  const pillLeave = document.getElementById('pill-leave');
  if (pillLeave) pillLeave.style.display = isInGame ? 'inline-flex' : 'none';

  const settingsLeaveSection = document.getElementById('settings-leave-section');
  if (settingsLeaveSection) settingsLeaveSection.style.display = isInGame ? 'block' : 'none';

  if (step === 2) {
    fetchOpenRoomsList();
  }
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

window.addEventListener('beforeunload', () => {
  if (netState.isHost && netState.roomCode) {
    netState.connections.forEach(conn => {
      if (conn && conn.open) {
        try {
          conn.send({
            type: 'ROOM_CLOSED',
            reason: '방장이 접속을 종료하여 테이블이 닫혔습니다.'
          });
        } catch (e) {}
      }
    });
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

function createCardElement(code, isHolePeek = false, hasGroupGap = false, isErebusDark = false, isHypnosis = false) {
  const card = document.createElement('div');
  const suitMap = {
    's': { symbol: '♠', color: 'black' },
    'c': { symbol: '♣', color: 'black' },
    'h': { symbol: '♥', color: 'red' },
    'd': { symbol: '♦', color: 'red' }
  };

  if (isErebusDark) {
    card.className = `poker-card back erebus-dark${hasGroupGap ? ' group-gap' : ''}`;
    return card;
  }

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

  card.className = `poker-card ${suit.color}${isHolePeek ? ' hole-peek' : ''}${hasGroupGap ? ' group-gap' : ''}${isHypnosis ? ' hypnosis-revealed' : ''}`;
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
// [증강 포커] 첫 3핸드 증강 선택 및 10종 스킬 처리 엔진
// =========================================
function generateRandomAugmentOffer(player) {
  const ownedIds = new Set((player.augments || []).map(a => a.id));
  const pool = AUGMENT_CATALOG.filter(a => !ownedIds.has(a.id));
  const shuffled = [...pool].sort(() => Math.random() - 0.5);
  return shuffled.slice(0, 3).map(a => a.id);
}

function sendAugmentOffersToPlayers() {
  gameState.myAugmentOffer = hostSecret.augmentOffers[netState.myId] || [];
  netState.connections.forEach(conn => {
    if (conn.open) {
      conn.send({
        type: 'AUGMENT_OFFER',
        offer: hostSecret.augmentOffers[conn.peer] || []
      });
    }
  });
}

function selectAugment(augId) {
  if (netState.isHost) {
    processAugmentChoice(netState.myId, augId);
  } else if (netState.hostConn && netState.hostConn.open) {
    gameState.myAugmentOffer = [];
    updateAugmentChoiceOverlay();
    netState.hostConn.send({
      type: 'AUGMENT_CHOICE',
      augId
    });
  }
}

function processAugmentChoice(playerId, augId) {
  if (!netState.isHost || !gameState.isPlaying || gameState.phase !== 'AUGMENT_CHOOSE') return;
  const player = netState.players.find(p => p.id === playerId);
  if (!player || hostSecret.augmentChosen[playerId]) return;

  const validOffer = hostSecret.augmentOffers[playerId] || [];
  const chosenId = validOffer.includes(augId) ? augId : validOffer[0];
  const meta = getAugmentMeta(chosenId);

  if (meta) {
    if (!Array.isArray(player.augments)) player.augments = [];
    player.augments.push({
      id: meta.id,
      remainingUses: meta.maxUses
    });
  }

  hostSecret.augmentChosen[playerId] = true;
  hostSecret.augmentOffers[playerId] = [];
  if (playerId === netState.myId) {
    gameState.myAugmentOffer = [];
  }

  const activePlayers = netState.players.filter(p => p.stack > 0);
  gameState.augmentTotalCount = activePlayers.length;
  gameState.augmentChosenCount = activePlayers.filter(p => hostSecret.augmentChosen[p.id]).length;

  if (gameState.augmentChosenCount >= gameState.augmentTotalCount) {
    dealHoldemPreflopAfterAugments();
  } else {
    broadcastRoomState();
  }
}

function updateAugmentChoiceOverlay() {
  const overlay = document.getElementById('augment-overlay');
  const grid = document.getElementById('augment-cards-grid');
  const badge = document.getElementById('augment-round-badge');
  if (!overlay || !grid) return;

  const shouldShow = (
    netState.gameMode === 'augment' &&
    gameState.isPlaying &&
    gameState.phase === 'AUGMENT_CHOOSE' &&
    Array.isArray(gameState.myAugmentOffer) &&
    gameState.myAugmentOffer.length > 0
  );

  if (!shouldShow) {
    overlay.classList.remove('open');
    return;
  }

  if (badge) {
    badge.textContent = `✨ ${gameState.handNumber} / 3 핸드 증강 선택 (${gameState.augmentChosenCount}/${gameState.augmentTotalCount}명 완료)`;
  }

  grid.innerHTML = '';
  gameState.myAugmentOffer.forEach(augId => {
    const meta = getAugmentMeta(augId);
    if (!meta) return;

    const card = document.createElement('button');
    card.type = 'button';
    card.className = `aug-pick-card type-${meta.type}`;
    card.onclick = () => selectAugment(meta.id);

    const tag = document.createElement('span');
    tag.className = `aug-type-tag ${meta.type}`;
    tag.textContent = meta.type === 'active'
      ? `⚡ 액티브 (게임당 ${meta.maxUses}회)`
      : '🛡️ 패시브 (상시 효과)';

    const title = document.createElement('div');
    title.className = 'aug-card-title';
    title.textContent = `${meta.icon} ${meta.name}`;

    const desc = document.createElement('div');
    desc.className = 'aug-card-desc';
    desc.textContent = meta.desc;

    card.append(tag, title, desc);
    grid.appendChild(card);
  });

  overlay.classList.add('open');
}

// 액티브 증강 발동 요청
function useActiveAugment(augId) {
  if (netState.isHost) {
    processActiveAugment(netState.myId, augId);
  } else if (netState.hostConn && netState.hostConn.open) {
    netState.hostConn.send({
      type: 'USE_AUGMENT',
      augId
    });
  }
}

// [방장 전용] 액티브 증강 5종 실제 실행 처리
function processActiveAugment(playerId, augId) {
  if (!netState.isHost || !gameState.isPlaying || gameState.isTension) return;
  if (gameState.phase === 'AUGMENT_CHOOSE') return;

  const currentPlayer = netState.players[gameState.turnIndex];
  if (!currentPlayer || currentPlayer.id !== playerId) return;

  const augSlot = (currentPlayer.augments || []).find(a => a.id === augId);
  if (!augSlot || augSlot.remainingUses <= 0) return;

  const otherActivePlayers = netState.players.filter(p => !p.folded && p.id !== playerId);
  hostSecret.actionSeq += 1;

  // 1) 🦝 좀도둑: 랜덤 상대 카드 1장을 뺏어와 나는 3장, 상대는 1장으로 플레이
  if (augId === 'pickpocket') {
    const targets = otherActivePlayers.filter(p => (hostSecret.hands[p.id]?.length || 0) >= 2);
    if (targets.length === 0) return;

    const victim = targets[Math.floor(Math.random() * targets.length)];
    const victimHand = hostSecret.hands[victim.id];
    const stolenIdx = Math.floor(Math.random() * victimHand.length);
    const [stolenCard] = victimHand.splice(stolenIdx, 1);

    hostSecret.hands[playerId].push(stolenCard);
    currentPlayer.cardCount = hostSecret.hands[playerId].length;
    victim.cardCount = victimHand.length;
    augSlot.remainingUses -= 1;

    // 뺏긴 카드가 최면술 공개 카드였다면 갱신
    if (gameState.hypnosisCards[victim.id] === stolenCard) {
      gameState.hypnosisCards[victim.id] = victimHand[0] || null;
    }

    gameState.lastAction = {
      seq: hostSecret.actionSeq,
      playerId,
      targetId: victim.id,
      augId: 'pickpocket',
      type: 'RAISE',
      label: `🦝 좀도둑! (${victim.name} 패 1장 강탈)`,
      amount: 0,
      isOverbet: false,
      isAllIn: false
    };
    sendPrivateHandsToPlayers();
    broadcastRoomState();
    return;
  }

  // 2) 🔄 거래: 내 핸드와 랜덤 상대 핸드를 통째로 교환
  if (augId === 'trade') {
    const targets = otherActivePlayers.filter(p => (hostSecret.hands[p.id]?.length || 0) > 0);
    if (targets.length === 0) return;

    const partner = targets[Math.floor(Math.random() * targets.length)];
    const myHand = [...(hostSecret.hands[playerId] || [])];
    const partnerHand = [...(hostSecret.hands[partner.id] || [])];

    hostSecret.hands[playerId] = partnerHand;
    hostSecret.hands[partner.id] = myHand;
    currentPlayer.cardCount = partnerHand.length;
    partner.cardCount = myHand.length;
    augSlot.remainingUses -= 1;

    if (gameState.hypnosisCards[playerId]) {
      gameState.hypnosisCards[playerId] = partnerHand[Math.floor(Math.random() * partnerHand.length)] || null;
    }
    if (gameState.hypnosisCards[partner.id]) {
      gameState.hypnosisCards[partner.id] = myHand[Math.floor(Math.random() * myHand.length)] || null;
    }

    gameState.lastAction = {
      seq: hostSecret.actionSeq,
      playerId,
      targetId: partner.id,
      augId: 'trade',
      type: 'RAISE',
      label: `🔄 거래 성사! (${partner.name}와 패 교환)`,
      amount: 0,
      isOverbet: false,
      isAllIn: false
    };
    sendPrivateHandsToPlayers();
    broadcastRoomState();
    return;
  }

  // 3) 🌀 문품번의 최면술: 본인 제외 상대 전원 랜덤 카드 1장 공개
  if (augId === 'hypnosis') {
    augSlot.remainingUses -= 1;
    gameState.hypnosisCards = {};
    netState.players.forEach(p => {
      if (!p.folded && p.id !== playerId) {
        const hand = hostSecret.hands[p.id] || [];
        if (hand.length > 0) {
          gameState.hypnosisCards[p.id] = hand[Math.floor(Math.random() * hand.length)];
        }
      }
    });

    gameState.lastAction = {
      seq: hostSecret.actionSeq,
      playerId,
      targetId: null,
      augId: 'hypnosis',
      type: 'RAISE',
      label: `🌀 문품번의 최면술! (상대 전원 1장 공개)`,
      amount: 0,
      isOverbet: false,
      isAllIn: false
    };
    broadcastRoomState();
    return;
  }

  // 4) 💣 자폭: 내가 폴드하는 대신 다음 차례 상대까지 동반 폴드
  if (augId === 'self_destruct') {
    const alivePlayers = netState.players.filter(p => !p.folded);
    if (alivePlayers.length < 3) return;

    augSlot.remainingUses -= 1;
    currentPlayer.folded = true;
    currentPlayer.acted = true;

    // 다음 생존자 탐색
    let victimPlayer = null;
    const total = netState.players.length;
    for (let step = 1; step <= total; step++) {
      const cand = netState.players[(gameState.turnIndex + step) % total];
      if (!cand.folded && cand.id !== playerId) {
        victimPlayer = cand;
        break;
      }
    }

    if (victimPlayer) {
      victimPlayer.folded = true;
      victimPlayer.acted = true;
    }

    gameState.lastAction = {
      seq: hostSecret.actionSeq,
      playerId,
      targetId: victimPlayer ? victimPlayer.id : null,
      augId: 'self_destruct',
      type: 'FOLD',
      label: victimPlayer ? `💣 자폭! (${victimPlayer.name} 동반 폴드)` : '💣 자폭!',
      amount: 0,
      isOverbet: false,
      isAllIn: false
    };

    advanceTurnOrRound();
    broadcastRoomState();
    return;
  }

  // 5) ☭ 공산주의: 현재 최고 베팅액에 맞춰 전원 강제 콜 후 즉시 다음 스트릿 진행
  if (augId === 'communism') {
    augSlot.remainingUses -= 1;
    let totalCollected = 0;

    netState.players.forEach(p => {
      if (!p.folded) {
        const toCall = Math.max(0, gameState.highestBet - p.bet);
        const actualPay = Math.min(p.stack, toCall);
        p.stack -= actualPay;
        p.bet += actualPay;
        p.totalHandBet += actualPay;
        gameState.pot += actualPay;
        totalCollected += actualPay;
        p.acted = true;
      }
    });

    gameState.lastAction = {
      seq: hostSecret.actionSeq,
      playerId,
      targetId: null,
      augId: 'communism',
      type: 'CALL',
      label: `☭ 공산주의 발동! (전원 강제 콜)`,
      amount: totalCollected,
      isOverbet: false,
      isAllIn: false
    };

    const activePlayers = netState.players.filter(p => !p.folded);
    const playersWhoCanBet = activePlayers.filter(p => p.stack > 0);
    proceedToNextStreet(playersWhoCanBet.length);
    broadcastRoomState();
  }

  // 6) 🔥 분탕: 시전자 폴드 + 보드 전소(커뮤니티 카드 영구 소멸)
  if (augId === 'sabotage') {
    augSlot.remainingUses -= 1;
    currentPlayer.folded = true;
    currentPlayer.acted = true;
    gameState.boardBurned = true;
    gameState.communityCards = [];

    gameState.lastAction = {
      seq: hostSecret.actionSeq,
      playerId,
      targetId: null,
      augId: 'sabotage',
      type: 'FOLD',
      label: `🔥 분탕! (${currentPlayer.name} 보드 폭파 · 홀카드 승부)`,
      amount: 0,
      isOverbet: false,
      isAllIn: false
    };

    advanceTurnOrRound();
    broadcastRoomState();
    return;
  }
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
// [세븐포커] 초구 4장 버리기 & 선택 오픈 처리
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
  gameState.handNumber = 0;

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
      studChosen: false,
      augments: [],
      cardCount: 2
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
          studChosen: false,
          augments: [],
          cardCount: 2
        });
        broadcastRoomState();
      } else if (data.type === 'PLAYER_ACTION') {
        processPlayerAction(conn.peer, data.action, data.totalBet);
      } else if (data.type === 'STUD_CHOICE') {
        processStudChoice(conn.peer, data.discardIdx, data.openIdx);
      } else if (data.type === 'AUGMENT_CHOICE') {
        processAugmentChoice(conn.peer, data.augId);
      } else if (data.type === 'USE_AUGMENT') {
        processActiveAugment(conn.peer, data.augId);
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
          hostSecret.augmentChosen[conn.peer] = true;

          if (gameState.phase === 'AUGMENT_CHOOSE') {
            netState.players.splice(leavingIdx, 1);
            const activeLeft = netState.players.filter(p => p.stack > 0);
            if (activeLeft.length < 2) {
              gameState.isPlaying = false;
              gameState.phase = 'WAITING';
            } else if (activeLeft.every(p => hostSecret.augmentChosen[p.id])) {
              dealHoldemPreflopAfterAugments();
              return;
            }
            broadcastRoomState();
            return;
          }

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

// [게스트] 코드로 테이블 입장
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
      netState.roomCode = '';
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

      if (conn.peerConnection) {
        conn.peerConnection.oniceconnectionstatechange = () => {
          const state = conn.peerConnection?.iceConnectionState;
          if (state === 'disconnected' || state === 'failed' || state === 'closed') {
            handleHostDisconnected('방장과의 네트워크 연결이 끊어져 테이블이 종료되었습니다.');
          }
        };
      }
    });

    conn.on('data', (data) => {
      if (data.type === 'ROOM_FULL') {
        clearTimeout(joinTimeout);
        netState.roomCode = '';
        resetJoinState();
        alert('테이블 정원(7명)이 가득 찼습니다.');
        peer.destroy();
      } else if (data.type === 'ROOM_CLOSED') {
        clearTimeout(joinTimeout);
        resetJoinState();
        handleHostDisconnected(data.reason || '방장이 테이블을 나가 방이 종료되었습니다.');
      } else if (data.type === 'AUGMENT_OFFER') {
        gameState.myAugmentOffer = data.offer || [];
        updateAugmentChoiceOverlay();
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
        gameState.handNumber = data.handNumber || 0;
        gameState.erebusActive = Boolean(data.erebusActive);
        gameState.boardBurned = Boolean(data.boardBurned);
        gameState.hypnosisCards = data.hypnosisCards || {};
        gameState.augmentChosenCount = data.augmentChosenCount || 0;
        gameState.augmentTotalCount = data.augmentTotalCount || 0;
        gameState.passiveEvents = data.passiveEvents || [];

        if (data.phase !== 'AUGMENT_CHOOSE') {
          gameState.myAugmentOffer = [];
        }
        if (data.resetCards) {
          gameState.myCards = [];
        }

        const modeLabelMap = {
          holdem: '텍사스 홀덤',
          omaha: '오마하 홀덤',
          seven: '세븐포커',
          augment: '🃏 증강 포커'
        };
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
      handleHostDisconnected('방장과의 연결이 끊어져 테이블에서 퇴장되었습니다.');
    });

    conn.on('error', () => {
      clearTimeout(joinTimeout);
      resetJoinState();
      handleHostDisconnected('방장과의 연결 오류가 발생해 테이블에서 퇴장되었습니다.');
    });
  });

  peer.on('error', () => {
    clearTimeout(joinTimeout);
    netState.roomCode = '';
    resetJoinState();
    alert('존재하지 않는 방 코드이거나 방장이 오프라인 상태입니다.');
  });
}

function addTestBot() {
  if (!netState.isHost || netState.players.length >= 7) return;
  const botNum = netState.players.length;
  const styles = ['TAG', 'LAG', 'TIGHT', 'TRICKY'];
  const pickedStyle = styles[Math.floor(Math.random() * styles.length)];

  netState.players.push({
    id: `bot-${Date.now()}-${botNum}`,
    name: `Bot ${botNum}`,
    stack: netState.startingStack,
    isHost: false,
    isBot: true,
    botStyle: pickedStyle,
    bet: 0,
    totalHandBet: 0,
    role: '',
    folded: false,
    acted: false,
    openCards: [],
    studChosen: false,
    augments: [],
    cardCount: 2
  });
  broadcastRoomState();
}

// 방장 전용 게임 재시작 (테이블 전체 리셋)
function resetTableGame() {
  if (!netState.isHost) return;
  if (!confirm('모든 플레이어의 보유 칩, 증강, 라운드를 초기 상태로 리셋할까요?')) return;

  if (hostSecret.botTimer) clearTimeout(hostSecret.botTimer);
  if (hostSecret.turnTimer) clearTimeout(hostSecret.turnTimer);
  if (hostSecret.tensionTimer) clearTimeout(hostSecret.tensionTimer);

  hostSecret.deck = [];
  hostSecret.hands = {};
  hostSecret.augmentOffers = {};
  hostSecret.augmentChosen = {};
  studPickState.discardIdx = null;
  studPickState.openIdx = null;

  gameState.isPlaying = false;
  gameState.isTension = false;
  gameState.phase = 'WAITING';
  gameState.pot = 0;
  gameState.dealerIndex = -1;
  gameState.turnIndex = -1;
  gameState.turnSeq += 1;
  gameState.highestBet = 0;
  gameState.minRaise = netState.bb;
  gameState.myCards = [];
  gameState.communityCards = [];
  gameState.revealedHands = {};
  gameState.winners = [];
  gameState.handRanks = {};
  gameState.lastAction = null;
  gameState.handNumber = 0;
  gameState.erebusActive = false;
  gameState.boardBurned = false;
  gameState.hypnosisCards = {};
  gameState.myAugmentOffer = [];

  netState.players.forEach(p => {
    p.stack = netState.startingStack;
    p.bet = 0;
    p.totalHandBet = 0;
    p.role = '';
    p.folded = false;
    p.acted = false;
    p.openCards = [];
    p.studChosen = false;
    p.augments = [];
    p.cardCount = 2;
  });

  broadcastRoomState(true);
}

// 방장이 모든 플레이어에게 공용 테이블 상태 전송
function broadcastRoomState(resetCards = false) {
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
    lastAction: gameState.lastAction,
    handNumber: gameState.handNumber,
    erebusActive: gameState.erebusActive,
    boardBurned: gameState.boardBurned,
    hypnosisCards: gameState.hypnosisCards,
    augmentChosenCount: gameState.augmentChosenCount,
    augmentTotalCount: gameState.augmentTotalCount,
    passiveEvents: gameState.passiveEvents,
    resetCards
  };
  netState.connections.forEach(conn => {
    if (conn.open) conn.send(payload);
  });

  if (hostSecret.botTimer) clearTimeout(hostSecret.botTimer);
  if (hostSecret.turnTimer) clearTimeout(hostSecret.turnTimer);

  if (!netState.isHost || !gameState.isPlaying || gameState.isTension) return;

  // [증강 포커] 첫 3핸드 증강 선택 단계 봇 & 타임아웃 처리
  if (gameState.phase === 'AUGMENT_CHOOSE') {
    const currentSeq = gameState.turnSeq;
    const unchosenBots = netState.players.filter(p => p.stack > 0 && p.isBot && !hostSecret.augmentChosen[p.id]);

    if (unchosenBots.length > 0) {
      hostSecret.botTimer = setTimeout(() => {
        if (gameState.isPlaying && gameState.phase === 'AUGMENT_CHOOSE' && gameState.turnSeq === currentSeq) {
          unchosenBots.forEach(bot => {
            const offer = hostSecret.augmentOffers[bot.id] || [];
            if (offer.length > 0) {
              const pick = offer[Math.floor(Math.random() * offer.length)];
              processAugmentChoice(bot.id, pick);
            }
          });
        }
      }, 850);
    }

    hostSecret.turnTimer = setTimeout(() => {
      if (gameState.isPlaying && gameState.phase === 'AUGMENT_CHOOSE' && gameState.turnSeq === currentSeq) {
        netState.players.forEach(p => {
          if (p.stack > 0 && !hostSecret.augmentChosen[p.id]) {
            const offer = hostSecret.augmentOffers[p.id] || [];
            if (offer.length > 0) processAugmentChoice(p.id, offer[0]);
          }
        });
      }
    }, TURN_LIMIT_SEC * 1000);
    return;
  }

  // [세븐포커 초구 4장 선택]
  if (gameState.phase === 'STUD_CHOOSE') {
    const currentSeq = gameState.turnSeq;
    const unchosenBots = netState.players.filter(p => !p.folded && p.isBot && !p.studChosen);

    if (unchosenBots.length > 0) {
      const thinkDelay = 700 + Math.floor(Math.random() * 800);
      hostSecret.botTimer = setTimeout(() => {
        if (gameState.isPlaying && gameState.phase === 'STUD_CHOOSE' && gameState.turnSeq === currentSeq) {
          unchosenBots.forEach(bot => {
            const cards = hostSecret.hands[bot.id] || [];
            if (cards.length === 4) {
              const { discardIdx, openIdx } = decideBotStudChoice(cards);
              processStudChoice(bot.id, discardIdx, openIdx);
            }
          });
        }
      }, thinkDelay);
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

  // [일반 베팅 턴]
  if (gameState.turnIndex >= 0) {
    const turnPlayer = netState.players[gameState.turnIndex];
    const currentSeq = gameState.turnSeq;

    if (turnPlayer && turnPlayer.isBot) {
      const decision = decideBotAction(turnPlayer);
      const toCall = Math.max(0, gameState.highestBet - turnPlayer.bet);
      const isToughSpot = toCall > netState.bb * 2 || decision.action === 'RAISE';
      const thinkMs = isToughSpot
        ? 1250 + Math.floor(Math.random() * 1050)
        : 600 + Math.floor(Math.random() * 550);

      hostSecret.botTimer = setTimeout(() => {
        if (
          gameState.isPlaying &&
          gameState.turnSeq === currentSeq &&
          netState.players[gameState.turnIndex]?.id === turnPlayer.id
        ) {
          processPlayerAction(turnPlayer.id, decision.action, decision.totalBet);
        }
      }, thinkMs);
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

function revealAllPlayersHandsOnRoundEnd() {
  netState.players.forEach(p => {
    const hole = hostSecret.hands[p.id];
    if (hole && hole.length > 0) {
      gameState.revealedHands[p.id] = [...hole];
    }
  });
}

function recordPassiveEvent(playerId, augId, text) {
  if (!netState.isHost) return;
  hostSecret.passiveSeq += 1;
  gameState.passiveEvents.push({
    seq: hostSecret.passiveSeq,
    playerId,
    augId,
    text
  });
  if (gameState.passiveEvents.length > 12) {
    gameState.passiveEvents.shift();
  }
}

// 핸드 종료 후 증강 패시브 정산 (복리 이자 7% & 부활 100칩)
function applyEndOfHandAugmentEffects() {
  if (netState.gameMode !== 'augment') return;

  netState.players.forEach(p => {
    // 1) 📈 복리 이자: 폴드하지 않고 생존 시 현재 보유 칩의 7% 보너스
    if (!p.folded && p.stack > 0 && playerHasAugment(p, 'compound_interest')) {
      const bonus = Math.max(1, Math.floor(p.stack * 0.07));
      p.stack += bonus;
      recordPassiveEvent(p.id, 'compound_interest', `📈 복리 +${bonus.toLocaleString()}`);
    }

    // 2) 🧟 부활: 보유 칩이 0개가 되면 100칩을 가지고 부활
    if (p.stack <= 0 && playerHasAugment(p, 'resurrection')) {
      p.stack = 100;
      recordPassiveEvent(p.id, 'resurrection', '🧟 부활 +100');
    }
  });
}

// 방장이 핸드 시작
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
    alert('칩을 보유한 플레이어가 최소 2명 이상이어야 시작할 수 있습니다.');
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
  gameState.erebusActive = false;
  gameState.boardBurned = false;
  gameState.hypnosisCards = {};
  gameState.turnSeq += 1;
  gameState.handNumber += 1;

  // [증강 포커] 첫 3핸드(1~3핸드) 시작 시 증강 선택 단계 먼저 진행
  if (netState.gameMode === 'augment' && gameState.handNumber <= 3) {
    gameState.phase = 'AUGMENT_CHOOSE';
    gameState.turnIndex = -1;
    hostSecret.augmentOffers = {};
    hostSecret.augmentChosen = {};

    netState.players.forEach(p => {
      p.bet = 0;
      p.totalHandBet = 0;
      p.folded = p.stack <= 0;
      p.acted = p.stack <= 0;
      p.role = '';
      p.cardCount = 2;
      if (!p.folded) {
        hostSecret.augmentOffers[p.id] = generateRandomAugmentOffer(p);
        hostSecret.augmentChosen[p.id] = false;
      } else {
        hostSecret.augmentChosen[p.id] = true;
      }
    });

    gameState.augmentTotalCount = playablePlayers.length;
    gameState.augmentChosenCount = 0;
    sendAugmentOffersToPlayers();
    broadcastRoomState(true);
    return;
  }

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

  dealHoldemPreflopAfterAugments();
}

// 프리플랍 블라인드 및 홀카드 배분 (일반 홀덤/오마하/증강 포커 공용)
function dealHoldemPreflopAfterAugments() {
  const total = netState.players.length;
  const holeCount = getHoleCardCount();
  gameState.phase = 'PREFLOP';
  gameState.dealerIndex = (gameState.dealerIndex + 1) % total;
  gameState.highestBet = netState.bb;
  gameState.minRaise = netState.bb;
  gameState.turnSeq += 1;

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
      p.cardCount = 0;
    } else {
      const dealt = [];
      for (let c = 0; c < holeCount; c++) {
        dealt.push(hostSecret.deck.pop());
      }
      hostSecret.hands[p.id] = dealt;
      p.cardCount = dealt.length;
    }
  });

  sendPrivateHandsToPlayers();
  broadcastRoomState();
}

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

function processPlayerAction(playerId, actionType, targetTotalBet) {
  if (!netState.isHost || !gameState.isPlaying || gameState.isTension) return;
  if (gameState.phase === 'STUD_CHOOSE' || gameState.phase === 'AUGMENT_CHOOSE') return;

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

      // 🌑 에레보스 패시브 발동: 소유자가 레이즈하면 핸드 종료 시까지 전원 카드 암전
      let triggeredErebus = false;
      if (netState.gameMode === 'augment' && playerHasAugment(currentPlayer, 'erebus') && !gameState.erebusActive) {
        gameState.erebusActive = true;
        triggeredErebus = true;
        recordPassiveEvent(playerId, 'erebus', '🌑 시야 차단');
      }

      const isOverbet = potBeforeAction > 0 && additionalPay >= potBeforeAction * 2;
      const isAllIn = currentPlayer.stack === 0;
      const baseLabel = isAllIn ? `🔥 ALL-IN ${finalTotalBet.toLocaleString()}` : `RAISE ${finalTotalBet.toLocaleString()}`;
      gameState.lastAction = {
        seq: hostSecret.actionSeq,
        playerId,
        type: 'RAISE',
        label: triggeredErebus ? `🌑 에레보스! ${baseLabel}` : baseLabel,
        amount: additionalPay,
        isOverbet,
        isAllIn
      };
    }
  }

  advanceTurnOrRound();
  broadcastRoomState();
}

function advanceTurnOrRound() {
  const total = netState.players.length;
  const activePlayers = netState.players.filter(p => !p.folded);

  if (activePlayers.length <= 1) {
    if (hostSecret.tensionTimer) {
      clearTimeout(hostSecret.tensionTimer);
      hostSecret.tensionTimer = null;
    }
    gameState.isTension = false;
    gameState.erebusActive = false;
    revealAllPlayersHandsOnRoundEnd();

    const winner = activePlayers[0];
    if (winner) {
      winner.stack += gameState.pot;
      gameState.winners = [winner.id];
      gameState.phase = `🏆 ${winner.name} 승리! (전원 폴드 · +${gameState.pot.toLocaleString()})`;
    }
    gameState.pot = 0;
    gameState.turnIndex = -1;
    gameState.isPlaying = false;
    applyEndOfHandAugmentEffects();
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

function startAllInTensionRunout(mode) {
  gameState.isTension = true;
  gameState.erebusActive = false;
  gameState.turnIndex = -1;
  gameState.tensionStep += 1;

  if (!gameState.erebusActive) {
    netState.players.forEach(p => {
      if (!p.folded) {
        gameState.revealedHands[p.id] = hostSecret.hands[p.id] || [];
      }
    });
  }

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
      if (gameState.boardBurned) {
        gameState.isTension = false;
        hostSecret.tensionTimer = null;
        resolveShowdown();
        broadcastRoomState();
        return;
      }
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

  // 🌑 이번 턴(베팅 라운드) 종료 시 에레보스 암전 해제
  gameState.erebusActive = false;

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
    if (!gameState.boardBurned) {
      gameState.communityCards.push(
        hostSecret.deck.pop(),
        hostSecret.deck.pop(),
        hostSecret.deck.pop()
      );
    }
  } else if (gameState.phase === 'FLOP') {
    gameState.phase = 'TURN';
    if (!gameState.boardBurned) {
      gameState.communityCards.push(hostSecret.deck.pop());
    }
  } else if (gameState.phase === 'TURN') {
    gameState.phase = 'RIVER';
    if (!gameState.boardBurned) {
      gameState.communityCards.push(hostSecret.deck.pop());
    }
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

// =========================================
// 족보 판정 엔진 (4장 플러시 & "모" 아니면 도 반영)
// =========================================
function rollMoOrDoHandRank() {
  const roll = Math.random() * 100;
  // 하이카드(35%) · 원페어(28%) · 투페어(16%) · 트리플(9%) · 스트레이트(5%) · 플러시(3.5%) · 풀하우스(2%) · 포카드(1%) · 스티플(0.5%)
  if (roll < 35.0) return { score: 500000 + Math.floor(Math.random() * 100000), label: '🎲 하이카드' };
  if (roll < 63.0) return { score: 1500000 + Math.floor(Math.random() * 100000), label: '🎲 원페어' };
  if (roll < 79.0) return { score: 2500000 + Math.floor(Math.random() * 100000), label: '🎲 투페어' };
  if (roll < 88.0) return { score: 3500000 + Math.floor(Math.random() * 100000), label: '🎲 트리플' };
  if (roll < 93.0) return { score: 4500000 + Math.floor(Math.random() * 100000), label: '🎲 스트레이트' };
  if (roll < 96.5) return { score: 5500000 + Math.floor(Math.random() * 100000), label: '🎲 플러시' };
  if (roll < 98.5) return { score: 6500000 + Math.floor(Math.random() * 100000), label: '🎲 풀하우스' };
  if (roll < 99.5) return { score: 7500000 + Math.floor(Math.random() * 100000), label: '🎲 포카드' };
  return { score: 8500000 + Math.floor(Math.random() * 100000), label: '🎲 스트레이트 플러시!' };
}

function evaluatePlayerShowdownHand(holeCards, boardCards, player = null) {
  if (netState.gameMode === 'omaha') {
    return evaluateOmahaHand(holeCards, boardCards);
  }
  if (netState.gameMode === 'seven') {
    return evaluate7CardHand(holeCards, false);
  }

  // 🎲 "모" 아니면 도 패시브: 실제 패 무시하고 확률표 강제 배정
  if (netState.gameMode === 'augment' && player && playerHasAugment(player, 'mo_or_do')) {
    return rollMoOrDoHandRank();
  }

  const hasFourFlush = netState.gameMode === 'augment' && player && playerHasAugment(player, 'four_card_flush');
  if (netState.gameMode === 'augment' && gameState.boardBurned) {
    return evaluate7CardHand([...holeCards], hasFourFlush);
  }
  return evaluate7CardHand([...holeCards, ...boardCards], hasFourFlush);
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
            const res = evaluate5CardHand(five, false);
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
  gameState.erebusActive = false;

  revealAllPlayersHandsOnRoundEnd();

  const activePlayers = netState.players.filter(p => !p.folded);
  const scores = {};

  activePlayers.forEach(p => {
    const hole = hostSecret.hands[p.id] || [];
    const evalResult = evaluatePlayerShowdownHand(hole, gameState.communityCards, p);
    scores[p.id] = evalResult.score;
    gameState.handRanks[p.id] = evalResult.label;

    if (netState.gameMode === 'augment') {
      if (playerHasAugment(p, 'mo_or_do')) {
        recordPassiveEvent(p.id, 'mo_or_do', `${evalResult.label}`);
      } else if (evalResult.label === '4장 플러시') {
        recordPassiveEvent(p.id, 'four_card_flush', '♠ 4장 플러시!');
      }
    }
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
  applyEndOfHandAugmentEffects();
}

function evaluate7CardHand(cards, allowFourFlush = false) {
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
            const res = evaluate5CardHand([parsed[i], parsed[j], parsed[k], parsed[l], parsed[m]], allowFourFlush);
            if (res.score > best.score) best = res;
          }
        }
      }
    }
  }
  return best;
}

function evaluate5CardHand(five, allowFourFlush = false) {
  const suitVal = { 'c': 1, 'd': 2, 'h': 3, 's': 4 };
  const sorted = [...five].sort((a, b) => b.r - a.r || (suitVal[b.s] || 0) - (suitVal[a.s] || 0));
  const ranks = sorted.map(c => c.r);

  const suitCounts = {};
  sorted.forEach(c => suitCounts[c.s] = (suitCounts[c.s] || 0) + 1);
  const maxSameSuit = Math.max(...Object.values(suitCounts));
  const isFlush = maxSameSuit >= (allowFourFlush ? 4 : 5);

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

  if (maxSameSuit === 5 && isStraight) {
    return {
      score: 8000000 + straightHigh + studSuitBonus,
      label: straightHigh === 14 ? '로열 스트레이트 플러시' : '스트레이트 플러시'
    };
  }
  if (groups[0].cnt === 4) return { score: 7000000 + tieBreaker + studSuitBonus, label: '포카드' };
  if (groups[0].cnt === 3 && groups[1].cnt === 2) return { score: 6000000 + tieBreaker + studSuitBonus, label: '풀하우스' };
  if (isFlush) {
    const flushLabel = (allowFourFlush && maxSameSuit === 4) ? '4장 플러시' : '플러시';
    return { score: 5000000 + tieBreaker + studSuitBonus, label: flushLabel };
  }
  if (isStraight) return { score: 4000000 + straightHigh + studSuitBonus, label: '스트레이트' };
  if (groups[0].cnt === 3) return { score: 3000000 + tieBreaker + studSuitBonus, label: '트리플' };
  if (groups[0].cnt === 2 && groups[1].cnt === 2) return { score: 2000000 + tieBreaker + studSuitBonus, label: '투페어' };
  if (groups[0].cnt === 2) return { score: 1000000 + tieBreaker + studSuitBonus, label: '원페어' };
  return { score: tieBreaker + studSuitBonus, label: '하이카드' };
}

function getMyRealtimeHandText() {
  const me = netState.players.find(p => p.id === netState.myId);
  if (gameState.erebusActive && gameState.isPlaying) {
    return '🌑 시야 차단됨';
  }

  if (netState.gameMode === 'seven') {
    if (!gameState.myCards || gameState.myCards.length < 3) return '';
    return evaluate7CardHand(gameState.myCards, false).label;
  }

  if (!gameState.myCards || gameState.myCards.length === 0) return '';

  const rankNameMap = {
    '2': '2', '3': '3', '4': '4', '5': '5', '6': '6', '7': '7',
    '8': '8', '9': '9', 'T': '10', 'J': 'J', 'Q': 'Q', 'K': 'K', 'A': 'A'
  };
  const rankVal = { '2':2,'3':3,'4':4,'5':5,'6':6,'7':7,'8':8,'9':9,'T':10,'J':11,'Q':12,'K':13,'A':14 };

  if (!gameState.communityCards || gameState.communityCards.length === 0) {
    if (gameState.myCards.length === 1) {
      return `하이카드 (${rankNameMap[gameState.myCards[0][0]]})`;
    }
    if (netState.gameMode === 'omaha' || gameState.myCards.length >= 3) {
      const counts = {};
      gameState.myCards.forEach(c => { counts[c[0]] = (counts[c[0]] || 0) + 1; });
      const trips = Object.keys(counts).filter(r => counts[r] >= 3);
      if (trips.length > 0) return `포켓 트리플 (${rankNameMap[trips[0]]})`;
      const pairs = Object.keys(counts)
        .filter(r => counts[r] >= 2)
        .sort((a, b) => rankVal[b] - rankVal[a]);

      if (pairs.length >= 2) return `포켓 투페어 (${rankNameMap[pairs[0]]}, ${rankNameMap[pairs[1]]})`;
      if (pairs.length === 1) return `원페어 (${rankNameMap[pairs[0]]})`;
      const high = [...gameState.myCards].sort((a, b) => rankVal[b[0]] - rankVal[a[0]])[0][0];
      return `하이카드 (${rankNameMap[high]})`;
    }

    const c1 = gameState.myCards[0][0];
    const c2 = gameState.myCards[1][0];
    if (c1 === c2) return `원페어 (${rankNameMap[c1]})`;
    const high = rankVal[c1] >= rankVal[c2] ? c1 : c2;
    return `하이카드 (${rankNameMap[high]})`;
  }

  const hasFourFlush = netState.gameMode === 'augment' && me && playerHasAugment(me, 'four_card_flush');
  return evaluate7CardHand([...gameState.myCards, ...gameState.communityCards], hasFourFlush).label;
}

function updateMyHandHUD() {
  const hud = document.getElementById('my-hand-hud');
  const rankText = document.getElementById('my-hand-rank-text');
  if (!hud || !rankText) return;

  const me = netState.players.find(p => p.id === netState.myId);
  const minCards = netState.gameMode === 'seven' ? 3 : 1;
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
  if (
    !gameState.isPlaying ||
    gameState.isTension ||
    gameState.phase === 'STUD_CHOOSE' ||
    gameState.phase === 'AUGMENT_CHOOSE' ||
    gameState.turnIndex === -1
  ) {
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

  // [증강 포커] 내가 보유한 액티브 증강 버튼 바 렌더링
  let activeBar = document.getElementById('augment-active-bar');
  if (!activeBar) {
    activeBar = document.createElement('div');
    activeBar.id = 'augment-active-bar';
    activeBar.className = 'augment-active-bar';
    dock.insertBefore(activeBar, dock.firstChild);
  }

  const myActives = (currentPlayer.augments || []).filter(a => {
    const m = getAugmentMeta(a.id);
    return m && m.type === 'active';
  });

  if (netState.gameMode === 'augment' && myActives.length > 0) {
    activeBar.style.display = 'flex';
    activeBar.innerHTML = '';
    const aliveCount = netState.players.filter(p => !p.folded).length;

    myActives.forEach(slot => {
      const meta = getAugmentMeta(slot.id);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'aug-skill-btn';
      btn.textContent = `${meta.icon} ${meta.name} (${slot.remainingUses}/${meta.maxUses})`;

      let canUse = slot.remainingUses > 0;
      if (slot.id === 'self_destruct' && aliveCount < 3) canUse = false;
      if (slot.id === 'pickpocket') {
        const hasVictim = netState.players.some(p => !p.folded && p.id !== currentPlayer.id && (p.cardCount || 2) >= 2);
        if (!hasVictim) canUse = false;
      }

      btn.disabled = !canUse;
      btn.title = meta.desc;
      btn.onclick = () => useActiveAugment(meta.id);
      activeBar.appendChild(btn);
    });
  } else {
    activeBar.style.display = 'none';
  }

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
  updateAugmentChoiceOverlay();

  if (gameState.isPlaying && localTimerState.seq !== gameState.turnSeq) {
    localTimerState.seq = gameState.turnSeq;
    localTimerState.deadline = Date.now() + TURN_LIMIT_SEC * 1000;
  }

  const container = document.getElementById('seats-container');
  container.innerHTML = '';

  const myIndex = netState.players.findIndex(p => p.id === netState.myId);
  const total = netState.players.length;
  const isStud = netState.gameMode === 'seven';
  const isErebusDark = Boolean(gameState.erebusActive && gameState.isPlaying);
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
      const hasRevealedCards = !gameState.isPlaying && revealed && revealed.length > 0;

      seatDiv.classList.add('occupied');
      if (isMe) seatDiv.classList.add('is-me');
      if (player.folded) seatDiv.classList.add('folded');
      if (player.folded && hasRevealedCards) seatDiv.classList.add('cards-revealed');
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

      if (gameState.phase !== 'AUGMENT_CHOOSE' && ((!player.folded && (gameState.isPlaying || revealed)) || hasRevealedCards)) {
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
          const pCardCount = revealed
            ? revealed.length
            : (isMe ? gameState.myCards.length : (player.cardCount || getHoleCardCount()));
          cards.className = `seat-cards ${netState.gameMode === 'omaha' ? 'omaha' : ''} ${pCardCount === 3 ? 'three-cards' : ''}`;

          const hypnosisCard = gameState.hypnosisCards ? gameState.hypnosisCards[player.id] : null;

          for (let cardIndex = 0; cardIndex < pCardCount; cardIndex++) {
            let cardCode = null;
            let isHypnosisCard = false;

            if (revealed && revealed.length > cardIndex) {
              cardCode = revealed[cardIndex];
            } else if (isMe && gameState.myCards.length > cardIndex) {
              cardCode = gameState.myCards[cardIndex];
              if (hypnosisCard && cardCode === hypnosisCard) isHypnosisCard = true;
            } else if (!isMe && cardIndex === 0 && hypnosisCard) {
              // 🌀 문품번의 최면술로 공개된 상대 카드 1장 표시
              cardCode = hypnosisCard;
              isHypnosisCard = true;
            }

            cards.appendChild(createCardElement(cardCode, false, false, isErebusDark, isHypnosisCard));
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

      // [증강 포커] 플레이어가 보유한 증강 배지 목록 표시
      if (netState.gameMode === 'augment' && Array.isArray(player.augments) && player.augments.length > 0) {
        const augWrap = document.createElement('div');
        augWrap.className = 'seat-augments';
        player.augments.forEach(slot => {
          const meta = getAugmentMeta(slot.id);
          if (!meta) return;
          const chip = document.createElement('span');
          const isDepleted = meta.type === 'active' && slot.remainingUses <= 0;
          chip.className = `seat-aug-chip ${meta.type === 'active' ? 'active-skill' : ''} ${isDepleted ? 'depleted' : ''}`;
          chip.dataset.augId = slot.id;
          chip.textContent = meta.type === 'active'
            ? `${meta.icon}${meta.name}(${slot.remainingUses})`
            : `${meta.icon}${meta.name}`;
          chip.title = `${meta.name}: ${meta.desc}`;
          augWrap.appendChild(chip);
        });
        seatDiv.appendChild(augWrap);
      }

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

      if (player.id === activePlayerId && !player.isBot && gameState.phase !== 'STUD_CHOOSE' && gameState.phase !== 'AUGMENT_CHOOSE') {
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

  let resetBtn = document.getElementById('btn-reset-table');
  if (!resetBtn && startBtn && startBtn.parentElement) {
    resetBtn = document.createElement('button');
    resetBtn.type = 'button';
    resetBtn.id = 'btn-reset-table';
    resetBtn.className = 'btn-reset-table';
    resetBtn.textContent = '🔄 테이블 리셋';
    resetBtn.onclick = resetTableGame;
    startBtn.parentElement.appendChild(resetBtn);
  }

  commBox.innerHTML = '';
  if (gameState.boardBurned) {
    const burnedBanner = document.createElement('div');
    burnedBanner.className = 'board-burned-notice';
    burnedBanner.textContent = '🔥 분탕으로 보드 전소됨 · 홀카드로만 승부';
    commBox.appendChild(burnedBanner);
  } else {
    for (let c = 0; c < 5; c++) {
      if (gameState.communityCards[c]) {
        commBox.appendChild(createCardElement(gameState.communityCards[c], false, false, isErebusDark, false));
      } else {
        const slot = document.createElement('div');
        slot.className = 'card-slot';
        commBox.appendChild(slot);
      }
    }
  }

  const me = netState.players.find(p => p.id === netState.myId);
  const isFinished = gameState.phase.includes('승리') || gameState.phase.includes('분배');
  const modeTagMap = {
    holdem: '',
    omaha: '[PLO 오마하] ',
    seven: '[7-STUD] ',
    augment: `[🃏증강 ${gameState.handNumber}핸드] `
  };
  const modeTag = modeTagMap[netState.gameMode] || '';

  statusText.classList.toggle('status-tension', gameState.isTension);

  if (gameState.isPlaying) {
    potBadge.style.display = gameState.phase === 'AUGMENT_CHOOSE' ? 'none' : 'inline-flex';
    commBox.style.display = (isStud || gameState.phase === 'AUGMENT_CHOOSE') ? 'none' : 'flex';

    if (gameState.phase === 'AUGMENT_CHOOSE') {
      statusText.textContent = `✨ ${gameState.handNumber}/3 핸드 증강 선택 중 (${gameState.augmentChosenCount}/${gameState.augmentTotalCount}명 완료)`;
    } else if (gameState.isTension) {
      statusText.textContent = `💓 ALL-IN SHOWDOWN · ${gameState.phase} 카드 오픈 중...`;
    } else if (gameState.phase === 'STUD_CHOOSE') {
      const waitingCount = netState.players.filter(p => !p.folded && !p.studChosen).length;
      statusText.textContent = `${modeTag}초구 4장 중 버리기 & 오픈 선택 중 (${waitingCount}명 대기)`;
    } else {
      const turnPlayer = netState.players[gameState.turnIndex];
      const erebusTag = isErebusDark ? '🌑 에레보스 암전 · ' : '';
      statusText.textContent = turnPlayer
        ? `${modeTag}${erebusTag}${gameState.phase} · [${turnPlayer.name}] 님의 차례`
        : `${modeTag}${gameState.phase}`;
    }

    startBtn.style.display = 'none';
    if (botBtn) botBtn.style.display = 'none';
    if (rebuyBtn) rebuyBtn.style.display = 'none';
    if (resetBtn) resetBtn.style.display = netState.isHost ? 'inline-block' : 'none';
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
    if (resetBtn) {
      const hasModifiedState = isFinished || gameState.handNumber > 0 || netState.players.some(p => p.stack !== netState.startingStack);
      resetBtn.style.display = (netState.isHost && hasModifiedState) ? 'inline-block' : 'none';
    }
  }

  triggerBettingVisualFX();
  updateStudChoiceDock();
  updateBettingDock();
  updateMyHandHUD();
  triggerPassiveVisualFX();
}

function copyRoomCode() {
  navigator.clipboard.writeText(netState.roomCode);
  alert(`방 코드 [${netState.roomCode}]가 클립보드에 복사되었습니다!`);
}

// =========================================
// 드래그 가능한 베팅 컨트롤 (zoom 배율 보정 적용)
// =========================================
function initDraggableBettingDock() {
  const dock = document.getElementById('betting-dock');
  const handle = document.getElementById('dock-drag-handle');
  if (!dock || !handle) return;

  let isDragging = false;
  let offsetX = 0;
  let offsetY = 0;

  handle.addEventListener('pointerdown', (e) => {
    if (e.target.closest('button')) return;
    e.preventDefault();

    const scale = (sessionState.uiScale || 100) / 100;
    const rect = dock.getBoundingClientRect();

    offsetX = e.clientX - rect.left;
    offsetY = e.clientY - rect.top;

    dock.classList.add('custom-pos');
    dock.style.left = `${rect.left / scale}px`;
    dock.style.top = `${rect.top / scale}px`;

    isDragging = true;
    handle.setPointerCapture(e.pointerId);
  });

  handle.addEventListener('pointermove', (e) => {
    if (!isDragging) return;
    const scale = (sessionState.uiScale || 100) / 100;
    const rect = dock.getBoundingClientRect();

    const maxLeft = window.innerWidth - rect.width - 8;
    const maxTop = window.innerHeight - rect.height - 8;

    const rawLeft = Math.min(Math.max(8, e.clientX - offsetX), Math.max(8, maxLeft));
    const rawTop = Math.min(Math.max(52, e.clientY - offsetY), Math.max(52, maxTop));

    dock.style.left = `${rawLeft / scale}px`;
    dock.style.top = `${rawTop / scale}px`;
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

// =========================================
// 인간형 테스트봇 AI 두뇌 모듈
// =========================================
function decideBotStudChoice(cards) {
  const rankVal = { '2':2,'3':3,'4':4,'5':5,'6':6,'7':7,'8':8,'9':9,'T':10,'J':11,'Q':12,'K':13,'A':14 };
  const parsed = cards.map((c, idx) => ({ idx, r: rankVal[c[0]], s: c[1] }));

  const counts = {};
  parsed.forEach(c => counts[c.r] = (counts[c.r] || 0) + 1);
  const pairRank = Number(Object.keys(counts).find(r => counts[r] >= 2) || 0);

  if (pairRank > 0) {
    const nonPair = parsed.filter(c => c.r !== pairRank).sort((a, b) => a.r - b.r);
    if (nonPair.length >= 2) {
      return { discardIdx: nonPair[0].idx, openIdx: nonPair[nonPair.length - 1].idx };
    }
  }

  const suitCounts = {};
  parsed.forEach(c => suitCounts[c.s] = (suitCounts[c.s] || 0) + 1);
  const flushSuit = Object.keys(suitCounts).find(s => suitCounts[s] === 3);
  if (flushSuit) {
    const offSuit = parsed.find(c => c.s !== flushSuit);
    const onSuit = parsed.filter(c => c.s === flushSuit).sort((a, b) => b.r - a.r);
    if (offSuit && onSuit.length > 0) {
      return { discardIdx: offSuit.idx, openIdx: onSuit[0].idx };
    }
  }

  const sorted = [...parsed].sort((a, b) => a.r - b.r);
  return { discardIdx: sorted[0].idx, openIdx: sorted[2].idx };
}

function evaluateBotHandStrength(bot) {
  const hole = hostSecret.hands[bot.id] || [];
  if (hole.length === 0) return 0.2;

  const rankVal = { '2':2,'3':3,'4':4,'5':5,'6':6,'7':7,'8':8,'9':9,'T':10,'J':11,'Q':12,'K':13,'A':14 };

  if (netState.gameMode !== 'seven' && gameState.communityCards.length === 0) {
    const parsed = hole.map(c => ({ r: rankVal[c[0]], s: c[1] })).sort((a, b) => b.r - a.r);

    if (parsed.length === 1) {
      return 0.22 + (parsed[0].r / 14) * 0.25;
    }

    if (netState.gameMode === 'omaha' || parsed.length >= 3) {
      let score = 0.28;
      const counts = {};
      parsed.forEach(c => counts[c.r] = (counts[c.r] || 0) + 1);
      const pairs = Object.keys(counts).filter(r => counts[r] >= 2).map(Number);
      if (pairs.length > 0) score += 0.25 + (Math.max(...pairs) / 14) * 0.25;
      if (parsed[0].r === 14) score += 0.12;
      const suitedSet = new Set(parsed.map(c => c.s));
      if (suitedSet.size <= 2) score += 0.15;
      return Math.min(0.98, score);
    }

    const high = parsed[0];
    const low = parsed[1];
    const isPair = high.r === low.r;
    const isSuited = high.s === low.s;
    const gap = high.r - low.r;

    if (isPair) {
      return Math.min(0.99, 0.52 + (high.r / 14) * 0.45);
    }
    let score = (high.r + low.r * 0.6) / 23;
    if (isSuited) score += 0.09;
    if (gap === 1) score += 0.07;
    else if (gap === 2) score += 0.04;
    else if (gap >= 5) score -= 0.08;
    if (high.r === 14 && low.r >= 10) score += 0.12;
    return Math.max(0.08, Math.min(0.92, score));
  }

  const hasFourFlush = netState.gameMode === 'augment' && playerHasAugment(bot, 'four_card_flush');
  const evalRes = evaluate7CardHand([...hole, ...gameState.communityCards], hasFourFlush);
  let baseStrength = 0.18;

  if (evalRes.score >= 8000000) baseStrength = 0.99;
  else if (evalRes.score >= 7000000) baseStrength = 0.97;
  else if (evalRes.score >= 6000000) baseStrength = 0.94;
  else if (evalRes.score >= 5000000) baseStrength = 0.88;
  else if (evalRes.score >= 4000000) baseStrength = 0.83;
  else if (evalRes.score >= 3000000) baseStrength = 0.76;
  else if (evalRes.score >= 2000000) baseStrength = 0.66;
  else if (evalRes.score >= 1000000) {
    const pairRank = Math.floor((evalRes.score - 1000000) / 50625);
    const boardRanks = gameState.communityCards.map(c => rankVal[c[0]]);
    const maxBoard = boardRanks.length > 0 ? Math.max(...boardRanks) : 10;
    baseStrength = pairRank >= maxBoard ? 0.58 : 0.42;
  } else {
    const highCard = Math.max(...hole.map(c => rankVal[c[0]]));
    baseStrength = highCard >= 13 ? 0.25 : 0.12;
  }

  const isFinalStreet = gameState.phase === 'RIVER' || gameState.phase === '7구 (히든)';
  if (!isFinalStreet && baseStrength < 0.75) {
    const allCards = [...hole, ...gameState.communityCards];
    const suitCounts = {};
    allCards.forEach(c => suitCounts[c[1]] = (suitCounts[c[1]] || 0) + 1);
    if (Object.values(suitCounts).some(cnt => cnt === 4)) {
      baseStrength += 0.16;
    }

    const uniqueRanks = [...new Set(allCards.map(c => rankVal[c[0]]))].sort((a, b) => a - b);
    for (let i = 0; i <= uniqueRanks.length - 4; i++) {
      if (uniqueRanks[i + 3] - uniqueRanks[i] <= 4) {
        baseStrength += 0.12;
        break;
      }
    }
  }

  return Math.min(0.99, baseStrength);
}

function decideBotAction(bot) {
  const style = bot.botStyle || 'TAG';
  const toCall = Math.max(0, gameState.highestBet - bot.bet);
  const maxAllowedTotal = getMaxAllowedTotalBet(bot);
  const minRaiseTotal = Math.min(maxAllowedTotal, gameState.highestBet + gameState.minRaise);
  const canRaise = maxAllowedTotal > gameState.highestBet;

  const strength = evaluateBotHandStrength(bot);
  const rand = Math.random();

  const profile = {
    TAG:    { looseness:  0.00, raiseBias: 0.35, bluffFreq: 0.12 },
    LAG:    { looseness:  0.10, raiseBias: 0.55, bluffFreq: 0.26 },
    TIGHT:  { looseness: -0.08, raiseBias: 0.22, bluffFreq: 0.05 },
    TRICKY: { looseness:  0.04, raiseBias: 0.25, bluffFreq: 0.18 }
  }[style] || { looseness: 0, raiseBias: 0.35, bluffFreq: 0.12 };

  const effectiveStrength = strength + profile.looseness + (rand - 0.5) * 0.08;
  const potOdds = toCall > 0 ? toCall / (gameState.pot + toCall) : 0;
  const stackCommitRatio = bot.stack > 0 ? toCall / bot.stack : 1;

  const buildRaiseAmount = (power) => {
    if (!canRaise) return 0;
    const potBase = gameState.highestBet + Math.floor((gameState.pot + toCall) * power);
    if (bot.stack <= netState.bb * 4 || (strength >= 0.92 && rand < 0.45)) {
      return maxAllowedTotal;
    }
    const step = Math.max(1, netState.sb);
    const snapped = Math.round(potBase / step) * step;
    return Math.min(maxAllowedTotal, Math.max(minRaiseTotal, snapped));
  };

  if (toCall === 0) {
    if (canRaise) {
      if (effectiveStrength >= 0.72 && rand < (0.55 + profile.raiseBias * 0.4)) {
        return { action: 'RAISE', totalBet: buildRaiseAmount(0.55 + rand * 0.35) };
      }
      if (effectiveStrength >= 0.54 && rand < profile.raiseBias * 0.65) {
        return { action: 'RAISE', totalBet: buildRaiseAmount(0.35 + rand * 0.2) };
      }
      if (effectiveStrength < 0.35 && rand < profile.bluffFreq) {
        return { action: 'RAISE', totalBet: buildRaiseAmount(0.45) };
      }
    }
    return { action: 'CALL', totalBet: 0 };
  }

  if (effectiveStrength >= 0.78) {
    if (canRaise && rand < (0.5 + profile.raiseBias)) {
      return { action: 'RAISE', totalBet: buildRaiseAmount(0.75 + rand * 0.4) };
    }
    return { action: 'CALL', totalBet: 0 };
  }

  if (effectiveStrength >= 0.52) {
    if (stackCommitRatio > 0.65 && effectiveStrength < 0.64) {
      return rand < 0.35 ? { action: 'CALL', totalBet: 0 } : { action: 'FOLD', totalBet: 0 };
    }
    if (canRaise && effectiveStrength >= 0.64 && rand < profile.raiseBias * 0.5) {
      return { action: 'RAISE', totalBet: buildRaiseAmount(0.6) };
    }
    return { action: 'CALL', totalBet: 0 };
  }

  if (effectiveStrength >= 0.34) {
    if (canRaise && rand < profile.bluffFreq * 0.6 && stackCommitRatio < 0.25) {
      return { action: 'RAISE', totalBet: buildRaiseAmount(0.65) };
    }
    if (potOdds <= 0.34 && stackCommitRatio <= 0.25) {
      return { action: 'CALL', totalBet: 0 };
    }
    return { action: 'FOLD', totalBet: 0 };
  }

  if (toCall <= netState.bb && rand < (0.18 + profile.looseness)) {
    return { action: 'CALL', totalBet: 0 };
  }
  return { action: 'FOLD', totalBet: 0 };
}