import crypto from 'node:crypto';
import { loadEngine } from './engineLoader.mjs';
import { sha256Hex } from './oauthValidation.mjs';

const HEARTBEAT_WRITE_THROTTLE_MS = 6_000;
const MAX_CONCURRENCY_RETRIES = 4;
const MAX_PROCESSED_ACTION_IDS = 24;

function timingSafeEqualHex(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function csprngFloat() {
  return crypto.randomInt(0, 0x100000000) / 0x100000000;
}

function generateRoomCode(alphabet, length) {
  let out = '';
  for (let i = 0; i < length; i++) {
    out += alphabet[crypto.randomInt(0, alphabet.length)];
  }
  return out;
}

function generateInviteToken() {
  return crypto.randomBytes(24).toString('base64url');
}

function deriveInviteEncKey(secret) {
  return crypto.createHmac('sha256', secret).update('sheepshead-invite-enc-v1').digest();
}

function encryptInviteToken(token, key) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('base64url')}.${tag.toString('base64url')}.${enc.toString('base64url')}`;
}

function decryptInviteToken(payload, key) {
  if (typeof payload !== 'string') return undefined;
  const parts = payload.split('.');
  if (parts.length !== 3) return undefined;
  try {
    const iv = Buffer.from(parts[0], 'base64url');
    const tag = Buffer.from(parts[1], 'base64url');
    const data = Buffer.from(parts[2], 'base64url');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
  } catch {
    return undefined;
  }
}

function decryptInviteTokenWithKeys(payload, keys) {
  for (const key of keys) {
    const plain = decryptInviteToken(payload, key);
    if (plain !== undefined) return plain;
  }
  return undefined;
}

function computeConnectionStatus(seatRec, now, isWaiting, reconnectingMs, disconnectMs) {
  if (!seatRec || seatRec.seatType === 'empty') return 'disconnected';
  if (seatRec.seatType === 'bot') return 'connected';
  if (isWaiting && seatRec.isReady) return 'ready';
  if (typeof seatRec.disconnectedSince === 'number') return 'disconnected';
  const lastSeen = seatRec.lastSeenAt || 0;
  const age = now - lastSeen;
  if (age <= reconnectingMs) return 'connected';
  if (age <= disconnectMs) return 'reconnecting';
  return 'disconnected';
}

const FALLBACK_HUMAN_AVATAR_IDS = new Set([
  'human-classic',
  'human-cap',
  'human-glasses',
  'human-crown',
]);

function buildPublicSeatIdentity(userRecord, validHumanAvatarIds = FALLBACK_HUMAN_AVATAR_IDS) {
  const profile = userRecord.profile;
  const playLink = Array.isArray(profile.linkedAccounts)
    ? profile.linkedAccounts.find((a) => a.provider === 'google-play' && a.verified)
    : undefined;
  const settingsRating =
    userRecord.settings &&
    typeof userRecord.settings.humanRating === 'number' &&
    Number.isFinite(userRecord.settings.humanRating)
      ? Math.max(400, Math.min(2600, Math.round(userRecord.settings.humanRating)))
      : 1200;
  const rawAvatarId =
    userRecord.settings && typeof userRecord.settings.humanAvatarId === 'string'
      ? userRecord.settings.humanAvatarId.trim()
      : '';
  const settingsAvatarId = validHumanAvatarIds.has(rawAvatarId) ? rawAvatarId : 'human-classic';

  return {
    profileId: profile.id,
    displayName: playLink?.gamerTag || profile.displayName || 'Player',
    avatarId: settingsAvatarId,
    ...(profile.avatarUrl ? { avatarUrl: profile.avatarUrl } : {}),
    rating: settingsRating,
    hasPlayBadge: Boolean(playLink),
  };
}

function pickRandomExpertBotForSeat(botsModule, seatIndex, usedNames, roomSeed, rng = csprngFloat) {
  const bot = botsModule.pickOnlineExpertBot(seatIndex, roomSeed, rng);
  const displayName = botsModule.resolveBotDisplayName(bot, usedNames);
  usedNames.add(displayName.trim().toLowerCase());
  return { bot, displayName };
}

function buildPlayerConfigFromSeat(botsModule, seatRec, roomSeed) {
  if (seatRec.seatType === 'bot') {
    const bot =
      botsModule.getBotById(seatRec.botId) ||
      botsModule.BOT_CATALOG[seatRec.seat % botsModule.BOT_CATALOG.length];
    const generated = botsModule.createOnlineExpertPlayer(seatRec.seat, bot, roomSeed);
    return {
      ...generated,
      name: seatRec.displayName || generated.name,
      playStyleLabel: seatRec.playStyleLabel || generated.playStyleLabel,
      rating: typeof seatRec.rating === 'number' ? Math.max(1200, seatRec.rating) : 1200,
      personality:
        seatRec.personality && typeof seatRec.personality === 'object'
          ? { ...generated.personality, ...seatRec.personality, difficulty: 'hard' }
          : generated.personality,
      connectionStatus: 'connected',
    };
  }

  return {
    seat: seatRec.seat,
    id: `online-human-${seatRec.seat}`,
    name: seatRec.displayName || `Player ${seatRec.seat + 1}`,
    isHuman: true,
    seatType: 'remote-human',
    avatar: '★',
    avatarId: seatRec.avatarId || 'human-classic',
    rating: typeof seatRec.rating === 'number' ? seatRec.rating : 1200,
    connectionStatus: 'connected',
    personality: {
      preset: 'balanced',
      difficulty: 'medium',
      riskAppetite: 50,
      goAloneTendency: 50,
      schmearAggression: 50,
      trumpAggression: 50,
    },
  };
}

function toPublicSeats(room, viewerProfileId, now, reconnectingMs, disconnectMs) {
  const isWaiting = room.status === 'waiting';
  return room.seats.map((s) => {
    const canReclaim = Boolean(
      viewerProfileId &&
        s.seatType === 'bot' &&
        s.replacedHuman &&
        s.replacedHuman.profileId === viewerProfileId,
    );
    const isYou = Boolean(
      viewerProfileId &&
        ((s.seatType === 'remote-human' && s.profileId === viewerProfileId) || canReclaim),
    );
    const bankRemaining =
      typeof s.disconnectBankRemainingMs === 'number'
        ? typeof s.disconnectedSince === 'number'
          ? Math.max(0, s.disconnectBankRemainingMs - Math.max(0, now - s.disconnectedSince))
          : s.disconnectBankRemainingMs
        : undefined;
    const disconnectDeadlineAt =
      s.seatType === 'remote-human' &&
      typeof s.disconnectedSince === 'number' &&
      typeof s.disconnectBankRemainingMs === 'number'
        ? s.disconnectedSince + s.disconnectBankRemainingMs
        : null;

    return {
      seat: s.seat,
      occupied: s.seatType !== 'empty',
      displayName: s.seatType === 'empty' ? 'Open Seat' : s.displayName,
      avatarId: s.avatarId || (s.seatType === 'bot' ? 'bot-karl' : 'human-classic'),
      ...(s.seatType === 'remote-human' && s.avatarUrl ? { avatarUrl: s.avatarUrl } : {}),
      rating: typeof s.rating === 'number' ? s.rating : 1200,
      seatType: s.seatType,
      ...(s.seatType === 'bot' && s.botId ? { botId: s.botId } : {}),
      ...(s.seatType === 'bot' && s.playStyleLabel ? { playStyleLabel: s.playStyleLabel } : {}),
      isHost: s.seat === room.hostSeat,
      isReady: Boolean(s.isReady),
      isYou,
      hasPlayBadge: Boolean(s.hasPlayBadge),
      connectionStatus: computeConnectionStatus(s, now, isWaiting, reconnectingMs, disconnectMs),
      readyForNextHand: Boolean(s.readyForNextHand),
      ...(s.seatType === 'remote-human' && bankRemaining !== undefined
        ? { disconnectBankRemainingMs: bankRemaining }
        : {}),
      ...(disconnectDeadlineAt !== null ? { disconnectDeadlineAt } : {}),
      ...(s.botReplacedHuman ? { botReplacedHuman: true } : {}),
      ...(canReclaim ? { canReclaim: true } : {}),
    };
  });
}

function recomputeMemberProfileIds(room) {
  if (room.status === 'closed') {
    room.memberProfileIds = [];
    return;
  }
  const ids = [];
  for (const s of room.seats) {
    if (s.seatType === 'remote-human' && typeof s.profileId === 'string' && s.profileId) {
      if (!ids.includes(s.profileId)) ids.push(s.profileId);
    } else if (
      s.seatType === 'bot' &&
      s.replacedHuman &&
      typeof s.replacedHuman.profileId === 'string' &&
      s.replacedHuman.profileId
    ) {
      if (!ids.includes(s.replacedHuman.profileId)) ids.push(s.replacedHuman.profileId);
    }
  }
  room.memberProfileIds = ids;
}

function findSeatByProfileId(room, profileId, opts = {}) {
  if (!profileId) return -1;
  const activeIdx = room.seats.findIndex(
    (s) => s.seatType === 'remote-human' && s.profileId === profileId,
  );
  if (activeIdx >= 0) return activeIdx;
  if (opts.includeReplaced) {
    return room.seats.findIndex(
      (s) => s.seatType === 'bot' && s.replacedHuman && s.replacedHuman.profileId === profileId,
    );
  }
  return -1;
}

function computeNextTickAt(room, disconnectThresholdMs) {
  if (room.status !== 'playing' || !room.gameState) return null;
  const candidates = [];

  if (room.gameState.phase === 'trick-over' && typeof room.trickAdvanceAt === 'number') {
    candidates.push(room.trickAdvanceAt);
  } else if (room.gameState.phase !== 'hand-over') {
    const turnSeat = room.seats[room.gameState.turnSeat];
    if (turnSeat?.seatType === 'bot' && typeof room.botActionAt === 'number') {
      candidates.push(room.botActionAt);
    }
    if (turnSeat?.seatType === 'remote-human' && typeof room.turnDeadlineAt === 'number') {
      candidates.push(room.turnDeadlineAt);
    }

    // Wake long-polls when any human crosses disconnect threshold or exhausts their 60s bank
    for (const s of room.seats) {
      if (s.seatType !== 'remote-human') continue;
      if (typeof s.disconnectedSince === 'number' && typeof s.disconnectBankRemainingMs === 'number') {
        candidates.push(s.disconnectedSince + s.disconnectBankRemainingMs);
      } else if (typeof s.lastSeenAt === 'number' && s.lastSeenAt > 0 && typeof disconnectThresholdMs === 'number') {
        candidates.push(s.lastSeenAt + disconnectThresholdMs);
      }
    }
  }

  if (candidates.length === 0) return null;
  return Math.min(...candidates);
}

/**
 * Authoritative multiplayer room service enforcing strict hidden-information boundaries,
 * CSPRNG deals, server-side legal-play checks, chess.com-style disconnect bank,
 * long-poll wakeup notifications, and multi-instance optimistic concurrency.
 */
export function createRoomService({
  store,
  sessionSecret,
  previousSessionSecrets = [],
  nowFn = () => Date.now(),
  logger,
  reconnectingThresholdMs,
  disconnectThresholdMs,
  disconnectBankMs,
  longPollCheckIntervalMs = 1200,
}) {
  const engine = loadEngine();
  const { ai, bots, botSearch, handHistory, online, playerMemory, protocol, rules: rulesMod, settingsValidation } = engine;
  const inviteEncKey = deriveInviteEncKey(sessionSecret);
  const inviteDecryptKeys = [
    inviteEncKey,
    ...(Array.isArray(previousSessionSecrets)
      ? previousSessionSecrets
          .filter((s) => typeof s === 'string' && s.trim() && s !== sessionSecret)
          .map((s) => deriveInviteEncKey(s))
      : []),
  ];
  const effectiveReconnectingMs =
    typeof reconnectingThresholdMs === 'number'
      ? reconnectingThresholdMs
      : online.ONLINE_RECONNECTING_THRESHOLD_MS;
  const effectiveDisconnectMs =
    typeof disconnectThresholdMs === 'number'
      ? disconnectThresholdMs
      : online.ONLINE_DISCONNECT_THRESHOLD_MS;
  const effectiveDisconnectBankMs =
    typeof disconnectBankMs === 'number'
      ? disconnectBankMs
      : online.ONLINE_DISCONNECT_BANK_MS;

  /** @type {Map<string, Set<() => void>>} */
  const roomListeners = new Map();

  function subscribeRoom(roomCode, listener) {
    let set = roomListeners.get(roomCode);
    if (!set) {
      set = new Set();
      roomListeners.set(roomCode, set);
    }
    set.add(listener);
    return () => {
      const cur = roomListeners.get(roomCode);
      if (!cur) return;
      cur.delete(listener);
      if (cur.size === 0) roomListeners.delete(roomCode);
    };
  }

  function notifyRoom(roomCode) {
    const set = roomListeners.get(roomCode);
    if (!set || set.size === 0) return;
    for (const fn of Array.from(set)) {
      try {
        fn();
      } catch {
        // Ignore listener errors
      }
    }
  }

  function appendTableNotice(room, type, seatIdx, displayName, message, now) {
    room.lastTableNotice = {
      id: `nt-${crypto.randomBytes(6).toString('hex')}`,
      type,
      seat: seatIdx,
      displayName,
      message,
      createdAt: now,
    };
    if (!Array.isArray(room.recentEvents)) room.recentEvents = [];
    const seq = (room.eventSeq || 0) + 1;
    room.eventSeq = seq;
    room.recentEvents.push({
      seq,
      handNumber: room.gameState?.handNumber ?? 0,
      phase: room.gameState?.phase ?? 'picking',
      type,
      seat: seatIdx,
      logText: message,
      logEmphasis: type === 'bot-takeover' || type === 'player-disconnected' ? 'warn' : 'highlight',
      delayMs: 0,
    });
    if (room.recentEvents.length > 28) {
      room.recentEvents = room.recentEvents.slice(room.recentEvents.length - 28);
    }
  }

  function appendGameActionLog(room, text, seatIdx, emphasis = 'warn') {
    if (!room.gameState) return;
    const prevLog = Array.isArray(room.gameState.actionLog) ? room.gameState.actionLog : [];
    const entry = {
      id: `srv-${crypto.randomBytes(4).toString('hex')}`,
      text,
      ...(seatIdx !== undefined ? { seat: seatIdx } : {}),
      emphasis,
    };
    room.gameState = {
      ...room.gameState,
      actionLog: [...prevLog.slice(-39), entry],
    };
  }

  function scheduleNextTimers(room, now) {
    if (room.status !== 'playing' || !room.gameState) {
      room.trickAdvanceAt = null;
      room.botActionAt = null;
      room.turnDeadlineAt = null;
      return;
    }

    const phase = room.gameState.phase;
    if (phase === 'trick-over') {
      room.trickAdvanceAt = now + online.ONLINE_TRICK_PAUSE_MS;
      room.botActionAt = null;
      room.turnDeadlineAt = null;
      return;
    }
    if (phase === 'hand-over') {
      room.trickAdvanceAt = null;
      room.botActionAt = null;
      room.turnDeadlineAt = null;
      return;
    }

    room.trickAdvanceAt = null;
    const turnSeatRec = room.seats[room.gameState.turnSeat];
    if (turnSeatRec?.seatType === 'bot') {
      room.botActionAt = now + online.ONLINE_BOT_DELAY_MS;
      room.turnDeadlineAt = null;
    } else if (turnSeatRec?.seatType === 'remote-human' && typeof turnSeatRec.disconnectedSince === 'number') {
      // Turn arrived at an already-disconnected player: pause turn clock until reconnect or bot takeover
      room.botActionAt = null;
      room.turnDeadlineAt = null;
      turnSeatRec.turnPausedRemainingMs =
        room.turnTimerSeconds > 0 ? room.turnTimerSeconds * 1000 : null;
    } else if (room.turnTimerSeconds > 0) {
      room.botActionAt = null;
      room.turnDeadlineAt = now + room.turnTimerSeconds * 1000;
    } else {
      room.botActionAt = null;
      room.turnDeadlineAt = null;
    }
  }

  function initHandObservationsInPlace(room) {
    const obs = {};
    for (const s of room.seats) {
      if (s.seatType === 'remote-human' && s.profileId) {
        obs[s.seat] = playerMemory.createEmptyHandObservation(s.seat);
      }
    }
    room.handObservations = obs;
    room.committedBehaviorHand = null;
  }

  function initHandTapeInPlace(room) {
    if (!room.gameState) {
      room.handTape = null;
      return;
    }
    const baseTape = handHistory.createInProgressHandTape(room.gameState);
    room.handTape = {
      ...baseTape,
      archivedHandNumber: null,
    };
  }

  function appendHandTapeActionInPlace(room, action) {
    if (!room.handTape || !action) return;
    const recorded = handHistory.toRecordedHandAction(action);
    if (!recorded) return;
    if (!Array.isArray(room.handTape.actions)) room.handTape.actions = [];
    if (room.handTape.actions.length < 64) {
      room.handTape.actions.push(recorded);
    }
  }

  function commitCompletedHandHistoryInPlace(room, now) {
    const gs = room.gameState;
    if (
      !gs ||
      gs.phase !== 'hand-over' ||
      !gs.lastHandResult ||
      gs.lastHandResult.isMisdealRedeal ||
      !room.handTape
    ) {
      return [];
    }
    if (room.handTape.archivedHandNumber === gs.handNumber) {
      return [];
    }
    room.handTape.archivedHandNumber = gs.handNumber;

    const pendingSaves = [];
    const matchId = `online_${room.roomCode}`;
    const createdSuffix = (room.createdAt || now).toString(36);

    for (const s of room.seats) {
      const ownerProfileId =
        s.seatType === 'remote-human' && s.profileId
          ? s.profileId
          : s.replacedHuman && typeof s.replacedHuman.profileId === 'string' && s.replacedHuman.profileId
            ? s.replacedHuman.profileId
            : null;
      if (!ownerProfileId) continue;

      const handId = `online_${room.roomCode}_h${gs.handNumber}_s${s.seat}_${createdSuffix}`;
      try {
        const record = handHistory.buildCompletedHandRecordFromTape({
          id: handId,
          mode: 'online-multiplayer',
          matchId,
          roomCode: room.roomCode,
          tape: room.handTape,
          finalState: gs,
          viewerSeat: s.seat,
          completedAt: now,
          includeMonteCarlo: false,
        });
        pendingSaves.push({ profileId: ownerProfileId, record });
      } catch (err) {
        if (logger) {
          logger.warn('room_hand_history_build_failed', err?.message || 'Failed to build hand history record', {
            context: { roomCode: room.roomCode, seat: s.seat, handNumber: gs.handNumber },
          });
        }
      }
    }

    return pendingSaves;
  }

  async function flushPendingHandHistory(entries, roomCode) {
    if (!Array.isArray(entries) || entries.length === 0) return;
    if (typeof store.putHandHistory !== 'function') return;
    await Promise.all(
      entries.map(async (entry) => {
        try {
          await store.putHandHistory(entry.profileId, entry.record);
        } catch (err) {
          if (logger) {
            logger.warn('room_hand_history_persist_failed', err?.message || 'Failed to persist hand history', {
              context: { roomCode, handId: entry.record?.id },
            });
          }
        }
      }),
    );
  }

  function recordHumanBehaviorInPlace(room, seat, action, stateBefore, stateAfter) {
    if (!room.handObservations || typeof room.handObservations !== 'object') {
      room.handObservations = {};
    }
    const seatRec = room.seats[seat];
    if (!seatRec || seatRec.seatType !== 'remote-human' || !seatRec.profileId) return;
    let obs = room.handObservations[seat] || playerMemory.createEmptyHandObservation(seat);
    if (action.type === 'pick') {
      obs = playerMemory.recordPickDecisionObservation(obs, stateBefore, action.pick);
    } else if (action.type === 'bury') {
      const hand = stateBefore.hands[seat] || [];
      const buried = hand.filter((c) => action.cardIds.includes(c.id));
      obs = playerMemory.recordBuryObservation(obs, buried);
    } else if (action.type === 'crack') {
      obs = playerMemory.recordCrackObservation(obs, action.crack);
    } else if (action.type === 'play-card') {
      const card = (stateBefore.hands[seat] || []).find((c) => c.id === action.cardId);
      if (card) {
        obs = playerMemory.recordPlayObservation(obs, stateBefore, card);
      }
    }
    room.handObservations[seat] = obs;
    if (stateAfter && stateAfter.phase === 'hand-over') {
      // Hand completion will be committed immediately after bot-chain finishes
    }
  }

  function commitCompletedHandBehaviorsInPlace(room) {
    const gs = room.gameState;
    if (
      !gs ||
      gs.phase !== 'hand-over' ||
      !gs.lastHandResult ||
      gs.lastHandResult.isDoublerRedeal ||
      gs.lastHandResult.isMisdealRedeal
    ) {
      return [];
    }
    if (room.committedBehaviorHand === gs.handNumber) {
      return [];
    }
    room.committedBehaviorHand = gs.handNumber;
    if (!room.playerMemories || typeof room.playerMemories !== 'object') {
      room.playerMemories = {};
    }
    const obsMap = room.handObservations || {};
    const pendingUpdates = [];
    for (const s of room.seats) {
      if (s.seatType !== 'remote-human' || !s.profileId) continue;
      const obs = obsMap[s.seat];
      if (!obs) continue;
      const prevMem = playerMemory.sanitizePlayerStyleMemory(room.playerMemories[s.profileId]);
      const { next } = playerMemory.commitHandToPlayerMemory(prevMem, obs, gs);
      room.playerMemories[s.profileId] = next;
      pendingUpdates.push({ profileId: s.profileId, memory: next });
    }
    return pendingUpdates;
  }

  async function flushPendingBehaviorUpdates(updates, roomCode) {
    if (!Array.isArray(updates) || updates.length === 0) return;
    if (typeof store.putPlayerBehavior !== 'function') return;
    await Promise.all(
      updates.map(async (u) => {
        try {
          await store.putPlayerBehavior(u.profileId, u.memory);
        } catch (err) {
          if (logger) {
            logger.warn('room_behavior_persist_failed', err?.message || 'Failed to persist player behavior', {
              context: { roomCode },
            });
          }
        }
      }),
    );
  }

  async function loadPlayerBehaviorMemory(profileId) {
    if (!profileId) return playerMemory.createEmptyPlayerMemory();
    try {
      if (typeof store.getPlayerBehavior === 'function') {
        const rec = await store.getPlayerBehavior(profileId);
        if (rec && rec.memory) {
          return playerMemory.sanitizePlayerStyleMemory(rec.memory);
        }
      }
      if (typeof store.getUser === 'function') {
        const userRec = await store.getUser(profileId);
        if (userRec?.settings?.playerMemory) {
          return playerMemory.sanitizePlayerStyleMemory(userRec.settings.playerMemory);
        }
      }
    } catch (err) {
      if (logger) {
        logger.warn('room_behavior_load_failed', err?.message || 'Failed to load player behavior');
      }
    }
    return playerMemory.createEmptyPlayerMemory();
  }

  async function loadPlayerMemoriesForProfileIds(profileIds) {
    const out = {};
    const unique = Array.from(new Set(profileIds.filter((id) => typeof id === 'string' && id)));
    await Promise.all(
      unique.map(async (id) => {
        out[id] = await loadPlayerBehaviorMemory(id);
      }),
    );
    return out;
  }

  function buildHumanMemoriesBySeat(room) {
    const bySeat = {};
    const memMap = room?.playerMemories && typeof room.playerMemories === 'object' ? room.playerMemories : {};
    const seats = Array.isArray(room?.seats) ? room.seats : [];
    for (const s of seats) {
      if (s.seatType === 'remote-human' && s.profileId && memMap[s.profileId]) {
        bySeat[s.seat] = memMap[s.profileId];
      }
    }
    return bySeat;
  }

  function chooseAutomatedAction(room, gameState, seat) {
    const playerCfg = gameState.players[seat];
    const humanMemoriesBySeat = buildHumanMemoriesBySeat(room);
    const adaptedPersonality = playerMemory.adaptOnlineBotPersonality(
      playerCfg.personality,
      gameState,
      seat,
      humanMemoriesBySeat,
    );
    const phase = gameState.phase;
    const searchFn = botSearch ?? null;
    const serverOpts = { profile: 'server' };
    if (phase === 'picking') {
      const pick = searchFn
        ? searchFn.chooseBotPick(gameState, seat, adaptedPersonality, undefined, serverOpts)
        : ai.decidePick(gameState, seat, adaptedPersonality);
      const blitz =
        pick && typeof searchFn?.chooseBotBlitz === 'function'
          ? searchFn.chooseBotBlitz(gameState, seat, adaptedPersonality)
          : pick && typeof ai.decideBlitz === 'function'
            ? ai.decideBlitz(gameState, seat, adaptedPersonality)
            : undefined;
      return {
        type: 'pick',
        seat,
        pick,
        ...(blitz ? { blitz } : {}),
      };
    }
    if (phase === 'burying') {
      const cardIds = searchFn
        ? searchFn.chooseBotBury(gameState, seat, adaptedPersonality, undefined, serverOpts)
        : ai.chooseBury(gameState, seat, adaptedPersonality);
      return { type: 'bury', seat, cardIds };
    }
    if (phase === 'calling') {
      const option = searchFn
        ? searchFn.chooseBotCallOption(gameState, seat, adaptedPersonality, undefined, serverOpts)
        : ai.chooseCallOption(gameState, seat, adaptedPersonality);
      return { type: 'call', seat, option };
    }
    if (phase === 'cracking') {
      return {
        type: 'crack',
        seat,
        crack: searchFn
          ? searchFn.chooseBotCrack(gameState, seat, adaptedPersonality, undefined, serverOpts)
          : ai.decideCrack(gameState, seat, adaptedPersonality),
      };
    }
    if (phase === 'playing') {
      const cardId = searchFn
        ? searchFn.chooseBotPlayCard(gameState, seat, adaptedPersonality, undefined, serverOpts)
        : ai.choosePlayCard(gameState, seat, adaptedPersonality);
      if (typeof cardId === 'string') {
        return { type: 'play-card', seat, cardId };
      }
      const legal = rulesMod.getLegalPlays(gameState, seat);
      if (legal.length > 0) {
        return { type: 'play-card', seat, cardId: legal[0].id };
      }
      return null;
    }
    return null;
  }

  function syncPlayerStatusesIntoGameState(room, now) {
    if (!room.gameState) return;
    room.gameState = {
      ...room.gameState,
      players: room.gameState.players.map((p) => {
        const seatRec = room.seats[p.seat];
        if (!seatRec) return p;
        return {
          ...p,
          name: seatRec.displayName || p.name,
          isHuman: seatRec.seatType !== 'bot',
          avatarId: seatRec.avatarId || p.avatarId,
          botId: seatRec.seatType === 'bot' ? seatRec.botId : undefined,
          rating: typeof seatRec.rating === 'number' ? seatRec.rating : p.rating,
          personality:
            seatRec.seatType === 'bot' && seatRec.personality ? seatRec.personality : p.personality,
          seatType: seatRec.seatType === 'bot' ? 'bot' : 'remote-human',
          connectionStatus: computeConnectionStatus(
            seatRec,
            now,
            false,
            effectiveReconnectingMs,
            effectiveDisconnectMs,
          ),
        };
      }),
    };
  }

  function replaceSeatWithBotForDisconnect(room, seatRec, now) {
    const usedNames = new Set(
      room.seats.filter((s) => s.seat !== seatRec.seat).map((s) => s.displayName.toLowerCase()),
    );
    const { bot } = pickRandomExpertBotForSeat(bots, seatRec.seat, usedNames, room.roomCode, csprngFloat);
    const botCfg = bots.createOnlineExpertPlayer(seatRec.seat, bot, room.roomCode);
    const prevName = seatRec.displayName;
    const prevHuman = {
      profileId: seatRec.profileId,
      displayName: seatRec.displayName,
      avatarId: seatRec.avatarId || 'human-classic',
      ...(seatRec.avatarUrl ? { avatarUrl: seatRec.avatarUrl } : {}),
      rating: typeof seatRec.rating === 'number' ? seatRec.rating : 1200,
      hasPlayBadge: Boolean(seatRec.hasPlayBadge),
      replacedAt: now,
    };

    seatRec.seatType = 'bot';
    seatRec.profileId = undefined;
    seatRec.botId = bot.id;
    seatRec.playStyleLabel = bot.playstyleLabel;
    seatRec.displayName = `${prevName} (Bot)`.slice(0, 16);
    seatRec.avatarId = bot.avatarId;
    seatRec.avatarUrl = undefined;
    seatRec.rating = typeof botCfg.rating === 'number' ? botCfg.rating : 1200;
    seatRec.personality = botCfg.personality;
    seatRec.hasPlayBadge = false;
    seatRec.isReady = true;
    seatRec.readyForNextHand = true;
    seatRec.disconnectBankRemainingMs = 0;
    seatRec.disconnectedSince = null;
    seatRec.turnPausedRemainingMs = null;
    seatRec.botReplacedHuman = true;
    seatRec.replacedHuman = prevHuman;

    if (room.hostSeat === seatRec.seat) {
      const nextHost = room.seats.find((s) => s.seatType === 'remote-human');
      if (nextHost) room.hostSeat = nextHost.seat;
    }

    const msg = `${prevName} disconnected — Bot took over Seat ${seatRec.seat + 1}`;
    appendTableNotice(room, 'bot-takeover', seatRec.seat, prevName, msg, now);
    appendGameActionLog(room, msg, seatRec.seat, 'warn');
    syncPlayerStatusesIntoGameState(room, now);

    if (room.gameState?.phase === 'hand-over') {
      const activeHumans = room.seats.filter((s) => s.seatType === 'remote-human');
      if (activeHumans.length > 0 && activeHumans.every((s) => s.readyForNextHand)) {
        dealNextHand(room, now);
      }
    } else if (room.gameState && room.gameState.turnSeat === seatRec.seat) {
      runBotChainInPlace(room, now);
    }

    if (logger) {
      logger.info('room_disconnect_bot_takeover', msg, {
        context: { roomCode: room.roomCode, seat: seatRec.seat },
      });
    }
  }

  function reconcileDisconnectsInPlace(room, now) {
    if (room.status !== 'playing' || !room.gameState) {
      return false;
    }
    const isHandOver = room.gameState.phase === 'hand-over';
    let changed = false;

    for (const s of room.seats) {
      if (s.seatType !== 'remote-human') continue;
      if (typeof s.disconnectBankRemainingMs !== 'number') {
        s.disconnectBankRemainingMs = effectiveDisconnectBankMs;
      }

      if (typeof s.disconnectedSince !== 'number') {
        const age = now - (s.lastSeenAt || 0);
        if (age >= effectiveDisconnectMs) {
          const dcStart = Math.min(
            now,
            Math.max((s.lastSeenAt || 0) + effectiveDisconnectMs, room.handStartedAt || 0),
          );
          if (
            !isHandOver &&
            room.gameState.turnSeat === s.seat &&
            room.gameState.phase !== 'trick-over' &&
            room.turnTimerSeconds > 0
          ) {
            if (typeof room.turnDeadlineAt === 'number' && room.turnDeadlineAt <= dcStart) {
              // Turn expired before disconnect; let timeout autoplay handle it
            } else {
              s.turnPausedRemainingMs =
                typeof room.turnDeadlineAt === 'number'
                  ? Math.max(0, room.turnDeadlineAt - dcStart)
                  : room.turnTimerSeconds * 1000;
              room.turnDeadlineAt = null;
            }
          }
          s.disconnectedSince = dcStart;
          changed = true;
          if (s.disconnectBankRemainingMs <= 0) {
            replaceSeatWithBotForDisconnect(room, s, now);
          } else {
            const msg = isHandOver
              ? `${s.displayName} disconnected between hands`
              : `${s.displayName} disconnected — turn paused`;
            appendTableNotice(room, 'player-disconnected', s.seat, s.displayName, msg, now);
          }
        }
      }

      if (
        s.seatType === 'remote-human' &&
        typeof s.disconnectedSince === 'number' &&
        now - s.disconnectedSince >= s.disconnectBankRemainingMs
      ) {
        replaceSeatWithBotForDisconnect(room, s, now);
        changed = true;
      }
    }

    if (changed) {
      syncPlayerStatusesIntoGameState(room, now);
    }
    return changed;
  }

  function markSeatConnected(room, seatIdx, now) {
    const seatRec = room.seats[seatIdx];
    if (!seatRec || seatRec.seatType !== 'remote-human') return false;
    let reconnected = false;
    if (typeof seatRec.disconnectedSince === 'number') {
      const elapsed = Math.max(0, now - seatRec.disconnectedSince);
      const prevBank =
        typeof seatRec.disconnectBankRemainingMs === 'number'
          ? seatRec.disconnectBankRemainingMs
          : effectiveDisconnectBankMs;
      seatRec.disconnectBankRemainingMs = Math.max(0, prevBank - elapsed);
      seatRec.disconnectedSince = null;
      if (
        room.status === 'playing' &&
        room.gameState &&
        room.gameState.turnSeat === seatIdx &&
        room.gameState.phase !== 'trick-over' &&
        room.gameState.phase !== 'hand-over' &&
        room.turnTimerSeconds > 0
      ) {
        const rem =
          typeof seatRec.turnPausedRemainingMs === 'number'
            ? seatRec.turnPausedRemainingMs
            : room.turnTimerSeconds * 1000;
        room.turnDeadlineAt = now + rem;
      }
      seatRec.turnPausedRemainingMs = null;
      appendTableNotice(
        room,
        'player-reconnected',
        seatIdx,
        seatRec.displayName,
        `${seatRec.displayName} reconnected`,
        now,
      );
      reconnected = true;
    }
    seatRec.lastSeenAt = now;
    return reconnected;
  }

  function buildRoomViewForViewer(room, viewerSeat, now) {
    const viewerSeatRec = room.seats[viewerSeat];
    const viewerProfileId =
      viewerSeatRec?.profileId || viewerSeatRec?.replacedHuman?.profileId || null;
    const game = room.gameState
      ? online.sanitizeOnlineGameState(room.gameState, viewerSeat)
      : null;

    let viewerPrivate = null;
    if (room.status === 'playing' && room.gameState) {
      const isCallingTurn =
        room.gameState.phase === 'calling' &&
        room.gameState.pickerSeat === viewerSeat &&
        room.gameState.turnSeat === viewerSeat;
      const callableOptions = isCallingTurn
        ? rulesMod.getCallableOptions(
            room.gameState.hands[viewerSeat] || [],
            room.gameState.rules,
            room.gameState.buried || [],
          )
        : undefined;
      viewerPrivate = online.buildOnlineViewerPrivate(
        room.gameState,
        viewerSeat,
        callableOptions,
      );
    }

    const humanSeats = room.seats.filter((s) => s.seatType === 'remote-human');
    const readyNextHandCount = humanSeats.filter((s) => s.readyForNextHand).length;
    const inviteToken =
      viewerSeat === room.hostSeat
        ? decryptInviteTokenWithKeys(room.inviteTokenEnc, inviteDecryptKeys)
        : undefined;

    return {
      roomCode: room.roomCode,
      status: room.status,
      version: room.version,
      hostSeat: room.hostSeat,
      viewerSeat,
      ...(inviteToken ? { inviteToken } : {}),
      rules: room.rules,
      turnTimerSeconds: room.turnTimerSeconds,
      seats: toPublicSeats(room, viewerProfileId, now, effectiveReconnectingMs, effectiveDisconnectMs),
      turnDeadlineAt: room.turnDeadlineAt ?? null,
      trickAdvanceAt: room.trickAdvanceAt ?? null,
      nextTickAt: computeNextTickAt(room, effectiveDisconnectMs),
      serverNow: now,
      game,
      viewerPrivate,
      lastReaction: room.lastReaction ?? null,
      lastTableNotice: room.lastTableNotice ?? null,
      recentEvents: Array.isArray(room.recentEvents) ? room.recentEvents : [],
      eventSeq: room.eventSeq ?? 0,
      readyNextHandCount,
      humanCount: humanSeats.length,
      createdAt: room.createdAt,
      updatedAt: room.updatedAt,
      expiresAt: room.expiresAt,
    };
  }

  function buildLobbyPreview(room, viewerProfileId, now) {
    const viewerSeatIdx = findSeatByProfileId(room, viewerProfileId, { includeReplaced: true });
    const isMember = viewerSeatIdx >= 0;
    const openSeatCount = room.seats.filter((s) => s.seatType === 'empty').length;
    const occupiedCount = room.seats.length - openSeatCount;
    const humanCount = room.seats.filter((s) => s.seatType === 'remote-human').length;
    const host = room.seats[room.hostSeat];
    const seats = toPublicSeats(room, viewerProfileId, now, effectiveReconnectingMs, effectiveDisconnectMs).map(
      (seat) => {
        if (isMember) return seat;
        const {
          disconnectBankRemainingMs: _db,
          disconnectDeadlineAt: _dd,
          readyForNextHand: _rf,
          avatarUrl: _av,
          ...publicLobbySeat
        } = seat;
        return publicLobbySeat;
      },
    );

    return {
      roomCode: room.roomCode,
      status: room.status,
      hostName: host?.displayName || 'Host',
      rules: room.rules,
      turnTimerSeconds: room.turnTimerSeconds,
      seats,
      openSeatCount,
      occupiedCount,
      humanCount,
      canJoin: room.status === 'waiting' && (isMember || openSeatCount > 0),
      isMember,
      viewerSeat: isMember ? viewerSeatIdx : null,
      createdAt: room.createdAt,
      expiresAt: room.expiresAt,
    };
  }

  function isValidInviteForRoom(room, rawToken) {
    if (!online.isValidInviteToken(rawToken)) return false;
    return timingSafeEqualHex(sha256Hex(rawToken.trim()), room.inviteTokenHash);
  }

  function dealNextHand(room, now) {
    const prev = room.gameState;
    const players = room.seats.map((s) => buildPlayerConfigFromSeat(bots, s, room.roomCode));
    const dealerSeat = prev
      ? (prev.dealerSeat + 1) % room.rules.playerCount
      : crypto.randomInt(0, room.rules.playerCount);
    const handNumber = prev ? prev.handNumber + 1 : 1;
    const scores = prev ? prev.scores : Array(room.rules.playerCount).fill(0);
    const doublerMultiplier =
      prev?.lastHandResult?.isDoublerRedeal || prev?.lastHandResult?.isMisdealRedeal
        ? prev.doublerMultiplier
        : 1;

    room.gameState = rulesMod.startNewHand({
      players,
      rules: room.rules,
      dealerSeat,
      handNumber,
      scores,
      doublerMultiplier,
      rng: csprngFloat,
    });
    for (const s of room.seats) {
      s.readyForNextHand = false;
    }
    initHandObservationsInPlace(room);
    initHandTapeInPlace(room);
    room.recentEvents = [];
    room.eventSeq = 0;
    room.handStartedAt = now;
    scheduleNextTimers(room, now);
    runBotChainInPlace(room, now);
  }

  async function mutateRoomAtomic(roomCode, mutator) {
    for (let attempt = 0; attempt < MAX_CONCURRENCY_RETRIES; attempt++) {
      const loaded = await store.getRoom(roomCode);
      if (!loaded) {
        return { ok: false, status: 404, error: 'Room not found or expired' };
      }
      const { room, updateTime } = loaded;
      const now = nowFn();
      if (room.expiresAt && room.expiresAt <= now) {
        return { ok: false, status: 404, error: 'Room has expired' };
      }

      const result = mutator(room, now);
      if (result && result.error && !result.persistOnError) {
        return { ok: false, status: result.status || 400, error: result.error, room, now };
      }
      if (result && result.noWrite) {
        return { ok: true, room, now, unchanged: true, extra: result.extra };
      }

      const prevVersion = room.version || 0;
      if (!result?.noVersionBump) {
        room.version = prevVersion + 1;
      }
      room.updatedAt = now;
      recomputeMemberProfileIds(room);

      const saved = await store.putRoom(roomCode, room, {
        expectedVersion: prevVersion,
        updateTime: updateTime || undefined,
      });
      if (saved && saved.ok !== false) {
        if (!result?.noVersionBump) {
          notifyRoom(roomCode);
        }
        if (result && result.error) {
          return {
            ok: false,
            status: result.status || 409,
            error: result.error,
            room: saved.room || room,
            now,
          };
        }
        return { ok: true, room: saved.room || room, now, extra: result?.extra };
      }
    }
    return { ok: false, status: 409, error: 'Table updated by another player — please retry' };
  }

  function applySafeFallbackAction(room, seat, phase) {
    try {
      if (phase === 'picking') {
        const action = { type: 'pick', seat, pick: false };
        room.gameState = protocol.dispatchGameAction(room.gameState, action);
        return action;
      }
      if (phase === 'burying') {
        const hand = room.gameState.hands[seat] || [];
        if (hand.length >= 2) {
          const action = {
            type: 'bury',
            seat,
            cardIds: [hand[0].id, hand[1].id],
          };
          room.gameState = protocol.dispatchGameAction(room.gameState, action);
          return action;
        }
      }
      if (phase === 'calling') {
        const action = {
          type: 'call',
          seat,
          option: { type: 'alone', label: 'Go Alone', description: '' },
        };
        room.gameState = protocol.dispatchGameAction(room.gameState, action);
        return action;
      }
      if (phase === 'cracking') {
        const action = { type: 'crack', seat, crack: false };
        room.gameState = protocol.dispatchGameAction(room.gameState, action);
        return action;
      }
      if (phase === 'playing') {
        const legal = rulesMod.getLegalPlays(room.gameState, seat);
        if (legal.length > 0) {
          const action = {
            type: 'play-card',
            seat,
            cardId: legal[0].id,
          };
          room.gameState = protocol.dispatchGameAction(room.gameState, action);
          return action;
        }
      }
    } catch {
      return null;
    }
    return null;
  }

  function appendPublicEvent(room, prevState, nextState, action, delayMs) {
    if (!Array.isArray(room.recentEvents)) room.recentEvents = [];
    const seq = (room.eventSeq || 0) + 1;
    room.eventSeq = seq;

    const lastLog =
      nextState.actionLog && nextState.actionLog.length > 0
        ? nextState.actionLog[nextState.actionLog.length - 1]
        : null;

    let type = action.type;
    if (action.type === 'pick' && !action.pick) type = 'pass';
    if (action.type === 'crack' && !action.crack) type = 'no-crack';

    let publicCard;
    let isCardUnder;
    if (action.type === 'play-card') {
      const targetTrick =
        nextState.phase === 'trick-over' || nextState.currentTrick.plays.length > 0
          ? nextState.currentTrick
          : nextState.completedTricks[nextState.completedTricks.length - 1];
      const played = targetTrick?.plays?.find(
        (p) => p.seat === action.seat && p.card?.id === action.cardId,
      );
      if (played?.card) {
        publicCard = {
          id: played.card.id,
          suit: played.card.suit,
          rank: played.card.rank,
          isTrump: played.card.isTrump,
          trumpOrder: played.card.trumpOrder,
          failOrder: played.card.failOrder,
          points: played.card.points,
          effectiveSuit: played.card.effectiveSuit,
        };
        if (played.isCardUnder) isCardUnder = true;
      }
    }

    const trickSnapshot =
      action.type === 'advance-trick'
        ? prevState.currentTrick
        : nextState.currentTrick;

    const ev = {
      seq,
      handNumber: nextState.handNumber,
      phase: nextState.phase,
      type,
      ...(action.seat !== undefined ? { seat: action.seat } : {}),
      ...(publicCard ? { card: publicCard } : {}),
      ...(isCardUnder ? { isCardUnder: true } : {}),
      ...(trickSnapshot ? { trickNumber: trickSnapshot.number } : {}),
      ...(trickSnapshot ? { leadSeat: trickSnapshot.leadSeat } : {}),
      ...(nextState.phase === 'trick-over' && trickSnapshot?.winnerSeat !== null
        ? { winnerSeat: trickSnapshot.winnerSeat, trickPoints: trickSnapshot.points }
        : {}),
      ...(nextState.partnerRevealed ? { partnerRevealed: true } : {}),
      ...(rulesMod.isGoingAlonePublic(nextState) ? { goingAlone: true } : {}),
      ...(nextState.isLeaster ? { isLeaster: true } : {}),
      ...(action.type === 'pick' && action.blitz ? { blitzType: action.blitz } : {}),
      ...(lastLog ? { logText: lastLog.text, logEmphasis: lastLog.emphasis } : {}),
      delayMs,
    };

    room.recentEvents.push(ev);
    if (room.recentEvents.length > 28) {
      room.recentEvents = room.recentEvents.slice(room.recentEvents.length - 28);
    }
    return ev;
  }

  /**
   * Precomputes ALL consecutive bot turns AND trick-over advances in a single atomic pass,
   * recording strictly public `recentEvents` so clients replay every bot card smoothly at
   * Play-vs-Bots cadence from ONE HTTP round-trip and ONE Firestore write.
   * Returns total client replay animation duration (ms) to pad the next human's turn timer.
   */
  function runBotChainInPlace(room, now, maxSteps = 20) {
    if (room.status !== 'playing' || !room.gameState) return 0;
    let totalAnimMs = 0;

    for (let step = 0; step < maxSteps; step++) {
      const gs = room.gameState;
      const phase = gs.phase;
      if (phase === 'hand-over') break;

      if (phase === 'trick-over') {
        const prev = gs;
        room.gameState = protocol.dispatchGameAction(gs, { type: 'advance-trick' });
        const delayMs = online.ONLINE_TRICK_PAUSE_MS;
        appendPublicEvent(room, prev, room.gameState, { type: 'advance-trick' }, delayMs);
        totalAnimMs += delayMs;
        continue;
      }

      const turnSeatIdx = gs.turnSeat;
      const turnSeatRec = room.seats[turnSeatIdx];
      if (!turnSeatRec || turnSeatRec.seatType !== 'bot') {
        break;
      }

      const autoAction = chooseAutomatedAction(room, gs, turnSeatIdx);
      if (!autoAction) break;
      const prev = gs;
      let executedAction = autoAction;
      try {
        room.gameState = protocol.dispatchGameAction(gs, autoAction);
      } catch (err) {
        if (logger) {
          logger.error('room_bot_action_failed', err?.message || 'Bot action failed', {
            context: { roomCode: room.roomCode, phase, seat: turnSeatIdx },
          });
        }
        executedAction = applySafeFallbackAction(room, turnSeatIdx, phase);
        if (!executedAction) {
          break;
        }
      }
      const delayMs = phase === 'playing' ? online.ONLINE_BOT_DELAY_MS : 480;
      appendHandTapeActionInPlace(room, executedAction);
      appendPublicEvent(room, prev, room.gameState, executedAction, delayMs);
      totalAnimMs += delayMs;
    }

    scheduleNextTimers(room, now);
    // Pad human turn deadline so players get their full turn timer AFTER bot-chain animations finish
    if (
      totalAnimMs > 0 &&
      room.gameState &&
      room.gameState.phase !== 'trick-over' &&
      room.gameState.phase !== 'hand-over' &&
      room.seats[room.gameState.turnSeat]?.seatType === 'remote-human' &&
      room.turnTimerSeconds > 0
    ) {
      room.turnDeadlineAt = now + Math.min(12_000, totalAnimMs) + room.turnTimerSeconds * 1000;
    }
    return totalAnimMs;
  }

  function applyDueTickInPlace(room, now) {
    if (room.status !== 'playing' || !room.gameState) return false;
    const phase = room.gameState.phase;

    if (phase === 'trick-over') {
      runBotChainInPlace(room, now);
      return true;
    }

    if (phase === 'hand-over') return false;

    const turnSeatIdx = room.gameState.turnSeat;
    const turnSeatRec = room.seats[turnSeatIdx];
    if (!turnSeatRec) return false;

    if (turnSeatRec.seatType === 'bot') {
      runBotChainInPlace(room, now);
      return true;
    }

    if (turnSeatRec.seatType === 'remote-human' && room.turnTimerSeconds > 0) {
      if (typeof turnSeatRec.disconnectedSince === 'number') {
        // Turn clock is paused while disconnected
        return false;
      }
      if (typeof room.turnDeadlineAt !== 'number') {
        room.turnDeadlineAt = now + room.turnTimerSeconds * 1000;
        return true;
      }
      if (now >= room.turnDeadlineAt) {
        const autoAction = chooseAutomatedAction(room, room.gameState, turnSeatIdx);
        if (autoAction) {
          const prev = room.gameState;
          let executedAction = autoAction;
          try {
            room.gameState = protocol.dispatchGameAction(room.gameState, autoAction);
          } catch (err) {
            if (logger) {
              logger.error('room_timeout_autoplay_failed', err?.message || 'Timeout autoplay failed', {
                context: { roomCode: room.roomCode, phase, seat: turnSeatIdx },
              });
            }
            executedAction = applySafeFallbackAction(room, turnSeatIdx, phase);
            if (!executedAction) {
              return false;
            }
          }
          appendHandTapeActionInPlace(room, executedAction);
          appendPublicEvent(room, prev, room.gameState, executedAction, 350);
          runBotChainInPlace(room, now);
          if (logger) {
            logger.info('room_turn_timeout_autoplay', 'Turn timer expired; server auto-played legal move', {
              context: { roomCode: room.roomCode, phase, seat: turnSeatIdx },
            });
          }
          return true;
        }
      }
    }

    return false;
  }

  return {
    async createRoom(userRecord, body) {
      const rawRules = body?.rules;
      const sanitizedRules = settingsValidation.sanitizeHouseRules(rawRules);
      const turnTimerSeconds = online.isValidTurnTimer(body?.turnTimerSeconds)
        ? body.turnTimerSeconds
        : online.DEFAULT_TURN_TIMER_SECONDS;

      const hostIdentity = buildPublicSeatIdentity(userRecord, settingsValidation.VALID_HUMAN_AVATAR_IDS);
      const now = nowFn();
      const inviteToken = generateInviteToken();
      const inviteTokenHash = sha256Hex(inviteToken);
      const inviteTokenEnc = encryptInviteToken(inviteToken, inviteEncKey);

      const seats = Array.from({ length: sanitizedRules.playerCount }, (_, idx) => {
        if (idx === 0) {
          return {
            seat: 0,
            seatType: 'remote-human',
            profileId: hostIdentity.profileId,
            displayName: hostIdentity.displayName,
            avatarId: hostIdentity.avatarId,
            ...(hostIdentity.avatarUrl ? { avatarUrl: hostIdentity.avatarUrl } : {}),
            rating: hostIdentity.rating,
            hasPlayBadge: hostIdentity.hasPlayBadge,
            isReady: true,
            readyForNextHand: false,
            lastSeenAt: now,
          };
        }
        return {
          seat: idx,
          seatType: 'empty',
          displayName: 'Open Seat',
          avatarId: 'human-classic',
          rating: 1200,
          hasPlayBadge: false,
          isReady: false,
          readyForNextHand: false,
          lastSeenAt: 0,
        };
      });

      for (let attempt = 0; attempt < 5; attempt++) {
        const roomCode = generateRoomCode(online.ROOM_CODE_ALPHABET, online.ROOM_CODE_LENGTH);
        const room = {
          roomCode,
          protocolVersion: 1,
          status: 'waiting',
          version: 1,
          hostSeat: 0,
          inviteTokenHash,
          inviteTokenEnc,
          rules: sanitizedRules,
          turnTimerSeconds,
          seats,
          memberProfileIds: [hostIdentity.profileId],
          gameState: null,
          trickAdvanceAt: null,
          botActionAt: null,
          turnDeadlineAt: null,
          lastReaction: null,
          createdAt: now,
          updatedAt: now,
          expiresAt: now + online.ONLINE_ROOM_TTL_MS,
        };
        const saved = await store.putRoom(roomCode, room, { createOnly: true });
        if (saved && saved.ok !== false) {
          if (logger) {
            logger.info('room_created', 'Online multiplayer room created', {
              context: {
                roomCode,
                playerCount: sanitizedRules.playerCount,
                partnerRule: sanitizedRules.partnerRule,
                turnTimerSeconds,
              },
            });
          }
          return {
            ok: true,
            status: 201,
            view: buildRoomViewForViewer(saved.room || room, 0, now),
          };
        }
      }
      return { ok: false, status: 503, error: 'Could not allocate room code — please retry' };
    },

    async getActivePlayingRoomCodes(profileId) {
      const active = new Set();
      if (typeof profileId !== 'string' || !profileId || typeof store.listRoomsForProfile !== 'function') {
        return active;
      }
      const now = nowFn();
      const rawRooms = await store.listRoomsForProfile(profileId);
      for (const room of rawRooms) {
        if (!room || room.status !== 'playing') continue;
        if (room.expiresAt && room.expiresAt <= now) continue;
        if (findSeatByProfileId(room, profileId, { includeReplaced: true }) < 0) continue;
        const code = online.normalizeRoomCode(room.roomCode);
        if (code) active.add(code);
      }
      return active;
    },

    async listMyRooms(profileId) {
      const now = nowFn();
      const rawRooms = await store.listRoomsForProfile(profileId);
      const summaries = [];
      for (const room of rawRooms) {
        if (!room || room.status === 'closed') {
          continue;
        }
        if (room.expiresAt && room.expiresAt <= now) {
          if (typeof store.deleteRoom === 'function') {
            store.deleteRoom(room.roomCode).catch(() => {});
          }
          continue;
        }
        const viewerSeat = findSeatByProfileId(room, profileId, { includeReplaced: true });
        if (viewerSeat < 0) continue;
        const viewerSeatRec = room.seats[viewerSeat];
        const replacedByBot = Boolean(
          viewerSeatRec?.seatType === 'bot' &&
            viewerSeatRec?.replacedHuman?.profileId === profileId,
        );
        const host = room.seats[room.hostSeat];
        const humanCount = room.seats.filter((s) => s.seatType === 'remote-human').length;
        const phase = room.gameState?.phase ?? null;
        const isYourTurn =
          !replacedByBot &&
          room.status === 'playing' &&
          room.gameState !== null &&
          phase !== 'trick-over' &&
          phase !== 'hand-over' &&
          room.gameState.turnSeat === viewerSeat;

        summaries.push({
          roomCode: room.roomCode,
          status: room.status,
          hostName: host?.displayName || 'Host',
          playerCount: room.rules.playerCount,
          humanCount,
          handNumber: room.gameState?.handNumber ?? 0,
          phase,
          isHost: !replacedByBot && viewerSeat === room.hostSeat,
          isYourTurn,
          ...(replacedByBot ? { replacedByBot: true } : {}),
          viewerSeat,
          rules: room.rules,
          updatedAt: room.updatedAt,
          expiresAt: room.expiresAt,
        });
      }
      return summaries;
    },

    async previewRoom(rawCode, inviteToken, viewerProfileId) {
      if (typeof viewerProfileId !== 'string' || !viewerProfileId.trim()) {
        return { ok: false, status: 401, error: 'Sign in with Google to view this table' };
      }
      const roomCode = online.normalizeRoomCode(rawCode);
      if (!online.isValidRoomCode(roomCode)) {
        return { ok: false, status: 404, error: 'Invite link is invalid or expired' };
      }
      const loaded = await store.getRoom(roomCode);
      const now = nowFn();
      if (!loaded || !loaded.room || (loaded.room.expiresAt && loaded.room.expiresAt <= now)) {
        return { ok: false, status: 404, error: 'Invite link is invalid or expired' };
      }
      const room = loaded.room;
      const isMember = findSeatByProfileId(room, viewerProfileId, { includeReplaced: true }) >= 0;
      if (room.status === 'closed' && !isMember) {
        return { ok: false, status: 404, error: 'Invite link is invalid or expired' };
      }
      const isKicked =
        Array.isArray(room.kickedProfileIds) &&
        room.kickedProfileIds.includes(viewerProfileId);
      if (isKicked) {
        return { ok: false, status: 403, error: 'You were removed from this table by the host' };
      }
      if (!isMember && !isValidInviteForRoom(room, inviteToken)) {
        return { ok: false, status: 404, error: 'Invite link is invalid or expired' };
      }
      return { ok: true, preview: buildLobbyPreview(room, viewerProfileId, now) };
    },

    async joinRoom(rawCode, userRecord, body) {
      const roomCode = online.normalizeRoomCode(rawCode);
      if (!online.isValidRoomCode(roomCode)) {
        return { ok: false, status: 404, error: 'Invite link is invalid or expired' };
      }
      const inviteToken = typeof body?.inviteToken === 'string' ? body.inviteToken.trim() : '';
      const preferredSeat =
        typeof body?.preferredSeat === 'number' && Number.isInteger(body.preferredSeat)
          ? body.preferredSeat
          : null;
      const identity = buildPublicSeatIdentity(userRecord, settingsValidation.VALID_HUMAN_AVATAR_IDS);

      const res = await mutateRoomAtomic(roomCode, (room, now) => {
        if (Array.isArray(room.kickedProfileIds) && room.kickedProfileIds.includes(identity.profileId)) {
          return { status: 403, error: 'You were removed from this table by the host' };
        }
        const existingSeat = findSeatByProfileId(room, identity.profileId);
        if (existingSeat >= 0) {
          room.seats[existingSeat].lastSeenAt = now;
          return { extra: { seat: existingSeat } };
        }
        if (!isValidInviteForRoom(room, inviteToken)) {
          return { status: 404, error: 'Invite link is invalid or expired' };
        }
        if (room.status !== 'waiting') {
          return { status: 409, error: 'This game has already started' };
        }

        let targetIdx = -1;
        if (
          preferredSeat !== null &&
          preferredSeat >= 0 &&
          preferredSeat < room.seats.length &&
          room.seats[preferredSeat].seatType === 'empty'
        ) {
          targetIdx = preferredSeat;
        } else {
          targetIdx = room.seats.findIndex((s) => s.seatType === 'empty');
        }
        if (!Number.isInteger(targetIdx) || targetIdx < 0 || targetIdx >= room.seats.length) {
          return { status: 409, error: 'This table is full' };
        }

        room.seats.splice(targetIdx, 1, {
          seat: targetIdx,
          seatType: 'remote-human',
          profileId: identity.profileId,
          displayName: identity.displayName,
          avatarId: identity.avatarId,
          ...(identity.avatarUrl ? { avatarUrl: identity.avatarUrl } : {}),
          rating: identity.rating,
          hasPlayBadge: identity.hasPlayBadge,
          isReady: false,
          readyForNextHand: false,
          lastSeenAt: now,
        });
        return { extra: { seat: targetIdx } };
      });

      if (!res.ok) return res;
      return {
        ok: true,
        status: 200,
        view: buildRoomViewForViewer(res.room, res.extra.seat, res.now),
      };
    },

    async getRoomState(rawCode, profileId, sinceVersion, opts = {}) {
      const roomCode = online.normalizeRoomCode(rawCode);
      if (!online.isValidRoomCode(roomCode)) {
        return { ok: false, status: 404, error: 'Room not found or expired' };
      }

      const rawWait = typeof opts.waitMs === 'number' && Number.isFinite(opts.waitMs) ? opts.waitMs : 0;
      const waitMs = Math.max(0, Math.min(online.ONLINE_LONG_POLL_MAX_MS, Math.floor(rawWait)));
      const signal = opts.signal;

      async function checkOnce() {
        return mutateRoomAtomic(roomCode, (room, now) => {
          const viewerSeat = findSeatByProfileId(room, profileId, { includeReplaced: true });
          if (viewerSeat < 0) {
            return { status: 403, error: 'You are not seated at this table' };
          }
          const seatRec = room.seats[viewerSeat];
          const isActiveHuman = seatRec.seatType === 'remote-human';
          const prevLastSeenAt = seatRec.lastSeenAt || 0;
          const reconnected = isActiveHuman ? markSeatConnected(room, viewerSeat, now) : false;
          const dcChanged = reconcileDisconnectsInPlace(room, now);
          const ticked = applyDueTickInPlace(room, now);
          const stateChanged = reconnected || dcChanged || ticked;

          if (!stateChanged) {
            const needsHeartbeat =
              isActiveHuman && now - prevLastSeenAt >= HEARTBEAT_WRITE_THROTTLE_MS;
            if (!needsHeartbeat) {
              return { noWrite: true, extra: { viewerSeat } };
            }
            seatRec.lastSeenAt = now;
            // Heartbeat-only update: NEVER bump room.version so players tapping cards never hit spurious 409s!
            return { noVersionBump: true, extra: { viewerSeat } };
          }

          if (isActiveHuman) seatRec.lastSeenAt = now;
          syncPlayerStatusesIntoGameState(room, now);
          const pendingBehaviorUpdates = commitCompletedHandBehaviorsInPlace(room);
          const pendingHistorySaves = commitCompletedHandHistoryInPlace(room, now);
          return { extra: { viewerSeat, pendingBehaviorUpdates, pendingHistorySaves } };
        });
      }

      let res = await checkOnce();
      if (!res.ok) return res;
      if (res.extra?.pendingBehaviorUpdates?.length) {
        await flushPendingBehaviorUpdates(res.extra.pendingBehaviorUpdates, roomCode);
      }
      if (res.extra?.pendingHistorySaves?.length) {
        await flushPendingHandHistory(res.extra.pendingHistorySaves, roomCode);
      }

      // Long-poll: wait for a room notification, next scheduled tick, disconnect threshold, or timeout
      if (
        waitMs > 0 &&
        typeof sinceVersion === 'number' &&
        sinceVersion === res.room.version &&
        !signal?.aborted
      ) {
        const deadline = Date.now() + waitMs;
        while (Date.now() < deadline && !signal?.aborted) {
          const remaining = deadline - Date.now();
          if (remaining <= 0) break;
          const nextTick = computeNextTickAt(res.room, effectiveDisconnectMs);
          const untilTick = typeof nextTick === 'number' ? Math.max(50, nextTick - res.now) : remaining;
          const sleepMs = Math.max(50, Math.min(remaining, untilTick, longPollCheckIntervalMs));

          await new Promise((resolve) => {
            let done = false;
            const finish = () => {
              if (done) return;
              done = true;
              clearTimeout(timer);
              unsub();
              if (signal) signal.removeEventListener('abort', finish);
              resolve();
            };
            const unsub = subscribeRoom(roomCode, finish);
            const timer = setTimeout(finish, sleepMs);
            if (signal) signal.addEventListener('abort', finish, { once: true });
          });

          if (signal?.aborted) break;
          res = await checkOnce();
          if (!res.ok) return res;
          if (res.extra?.pendingBehaviorUpdates?.length) {
            await flushPendingBehaviorUpdates(res.extra.pendingBehaviorUpdates, roomCode);
          }
          if (res.extra?.pendingHistorySaves?.length) {
            await flushPendingHandHistory(res.extra.pendingHistorySaves, roomCode);
          }
          if (res.room.version !== sinceVersion) break;
        }
      }

      const viewerSeat = res.extra.viewerSeat;

      if (typeof sinceVersion === 'number' && sinceVersion === res.room.version) {
        return {
          ok: true,
          status: 200,
          payload: {
            ok: true,
            unchanged: true,
            version: res.room.version,
            serverNow: res.now,
            nextTickAt: computeNextTickAt(res.room, effectiveDisconnectMs),
            turnDeadlineAt: res.room.turnDeadlineAt ?? null,
            trickAdvanceAt: res.room.trickAdvanceAt ?? null,
            seats: toPublicSeats(res.room, profileId, res.now, effectiveReconnectingMs, effectiveDisconnectMs),
            lastReaction: res.room.lastReaction ?? null,
            lastTableNotice: res.room.lastTableNotice ?? null,
            eventSeq: res.room.eventSeq ?? 0,
          },
        };
      }

      return {
        ok: true,
        status: 200,
        payload: buildRoomViewForViewer(res.room, viewerSeat, res.now),
      };
    },

    async startRoom(rawCode, profileId) {
      const roomCode = online.normalizeRoomCode(rawCode);
      if (!online.isValidRoomCode(roomCode)) {
        return { ok: false, status: 404, error: 'Room not found or expired' };
      }
      const loadedForStart = await store.getRoom(roomCode);
      const startProfileIds = loadedForStart?.room?.seats
        ? loadedForStart.room.seats
            .filter((s) => s.seatType === 'remote-human' && s.profileId)
            .map((s) => s.profileId)
        : [];
      const preloadedMemories = await loadPlayerMemoriesForProfileIds(startProfileIds);

      const res = await mutateRoomAtomic(roomCode, (room, now) => {
        const viewerSeat = findSeatByProfileId(room, profileId);
        if (viewerSeat < 0) {
          return { status: 403, error: 'You are not seated at this table' };
        }
        if (viewerSeat !== room.hostSeat) {
          return { status: 403, error: 'Only the host can start the game' };
        }
        if (room.status !== 'waiting') {
          return { extra: { viewerSeat }, noWrite: true };
        }

        // Fill any open seats with random top-level play-style bots (with replacement & alternate names)
        const usedNames = new Set(
          room.seats
            .filter((s) => s.seatType === 'remote-human')
            .map((s) => s.displayName.toLowerCase()),
        );
        for (const s of room.seats) {
          if (s.seatType === 'empty') {
            const { bot, displayName } = pickRandomExpertBotForSeat(
              bots,
              s.seat,
              usedNames,
              room.roomCode,
              csprngFloat,
            );
            const botCfg = bots.createOnlineExpertPlayer(s.seat, bot, room.roomCode);
            s.seatType = 'bot';
            s.profileId = undefined;
            s.botId = bot.id;
            s.playStyleLabel = bot.playstyleLabel;
            s.displayName = displayName;
            s.avatarId = bot.avatarId;
            s.avatarUrl = undefined;
            s.rating = typeof botCfg.rating === 'number' ? botCfg.rating : 1200;
            s.personality = botCfg.personality;
            s.hasPlayBadge = false;
            s.isReady = true;
            s.disconnectedSince = null;
            s.turnPausedRemainingMs = null;
            s.botReplacedHuman = false;
            s.replacedHuman = null;
          } else if (s.seatType === 'remote-human') {
            s.disconnectBankRemainingMs = effectiveDisconnectBankMs;
            s.disconnectedSince = null;
            s.turnPausedRemainingMs = null;
            s.botReplacedHuman = false;
            s.replacedHuman = null;
            s.lastSeenAt = now;
          }
        }

        room.playerMemories = preloadedMemories;
        room.status = 'playing';
        room.processedActionIds = [];
        room.lastTableNotice = null;
        dealNextHand(room, now);
        room.seats[viewerSeat].lastSeenAt = now;
        if (logger) {
          logger.info('room_started', 'Online game started', {
            context: {
              roomCode: room.roomCode,
              playerCount: room.rules.playerCount,
              humanCount: room.seats.filter((s) => s.seatType === 'remote-human').length,
            },
          });
        }
        return { extra: { viewerSeat } };
      });

      if (!res.ok) return res;
      return {
        ok: true,
        status: 200,
        view: buildRoomViewForViewer(res.room, res.extra.viewerSeat, res.now),
      };
    },

    async submitAction(rawCode, profileId, body) {
      const roomCode = online.normalizeRoomCode(rawCode);
      if (!online.isValidRoomCode(roomCode)) {
        return { ok: false, status: 404, error: 'Room not found or expired' };
      }

      const res = await mutateRoomAtomic(roomCode, (room, now) => {
        const viewerSeat = findSeatByProfileId(room, profileId);
        if (viewerSeat < 0) {
          return { status: 403, error: 'You are not seated at this table' };
        }
        if (room.status !== 'playing' || !room.gameState) {
          return { status: 409, error: 'Game is not active' };
        }

        // Idempotent retry check via optional clientActionId
        const rawActionId = body?.clientActionId;
        let clientActionId = null;
        if (rawActionId !== undefined) {
          if (!online.isValidClientActionId(rawActionId)) {
            return { status: 400, error: 'Invalid clientActionId' };
          }
          clientActionId = rawActionId.trim();
          if (
            Array.isArray(room.processedActionIds) &&
            room.processedActionIds.includes(clientActionId)
          ) {
            markSeatConnected(room, viewerSeat, now);
            return { noWrite: true, extra: { viewerSeat } };
          }
        }

        // Validate action shape BEFORE mutating room state
        const validated = online.validateClientGameAction(body?.action, viewerSeat);
        if (!validated.ok) {
          return { status: 400, error: validated.error };
        }

        // Reconnect active actor & reconcile any other disconnects before checking turn
        const reconnected = markSeatConnected(room, viewerSeat, now);
        const dcChanged = reconcileDisconnectsInPlace(room, now);

        // First apply any overdue trick-advance / bot step so stale clients stay smooth
        const ticked = applyDueTickInPlace(room, now);
        const reconciledStateChanged = reconnected || dcChanged || ticked;

        // Validate against actual authoritative turn/phase instead of rejecting heartbeat/reaction version bumps!
        const act = validated.action;
        const gs = room.gameState;
        const expectedPhase =
          act.type === 'pick'
            ? 'picking'
            : act.type === 'bury'
              ? 'burying'
              : act.type === 'call'
                ? 'calling'
                : act.type === 'crack'
                  ? 'cracking'
                  : 'playing';

        if (gs.phase !== expectedPhase) {
          if (reconciledStateChanged) {
            syncPlayerStatusesIntoGameState(room, now);
          }
          return {
            status: 409,
            error: `Cannot perform ${act.type} during ${gs.phase}`,
            persistOnError: reconciledStateChanged,
          };
        }
        if (gs.turnSeat !== viewerSeat) {
          if (reconciledStateChanged) {
            syncPlayerStatusesIntoGameState(room, now);
          }
          return {
            status: 403,
            error: 'It is not your turn',
            persistOnError: reconciledStateChanged,
          };
        }

        let dispatchable;
        if (act.type === 'pick') {
          dispatchable = {
            type: 'pick',
            seat: viewerSeat,
            pick: act.pick,
            ...(act.blitz ? { blitz: act.blitz } : {}),
          };
        } else if (act.type === 'bury') {
          dispatchable = { type: 'bury', seat: viewerSeat, cardIds: act.cardIds };
        } else if (act.type === 'crack') {
          dispatchable = { type: 'crack', seat: viewerSeat, crack: act.crack };
        } else if (act.type === 'play-card') {
          dispatchable = { type: 'play-card', seat: viewerSeat, cardId: act.cardId };
        } else if (act.type === 'call') {
          const allowedOptions = rulesMod.getCallableOptions(
            gs.hands[viewerSeat] || [],
            gs.rules,
            gs.buried || [],
          );
          const matched = allowedOptions.find((opt) => {
            if (opt.type !== act.option.type) return false;
            if (opt.type === 'alone') {
              return true;
            }
            return (
              opt.suit === act.option.suit &&
              opt.rank === act.option.rank &&
              Boolean(opt.isUnknown) === Boolean(act.option.isUnknown)
            );
          });
          if (!matched) {
            return { status: 400, error: 'That call option is not legal for your hand' };
          }
          const finalOpt =
            matched.type === 'call' && matched.isUnknown
              ? { ...matched, underCardId: act.option.underCardId }
              : matched;
          dispatchable = { type: 'call', seat: viewerSeat, option: finalOpt };
        }

        const prev = gs;
        try {
          room.gameState = protocol.dispatchGameAction(gs, dispatchable);
        } catch (err) {
          return { status: 400, error: err?.message || 'Illegal move' };
        }

        room.seats[viewerSeat].lastSeenAt = now;
        if (clientActionId) {
          if (!Array.isArray(room.processedActionIds)) room.processedActionIds = [];
          room.processedActionIds.push(clientActionId);
          if (room.processedActionIds.length > MAX_PROCESSED_ACTION_IDS) {
            room.processedActionIds = room.processedActionIds.slice(
              room.processedActionIds.length - MAX_PROCESSED_ACTION_IDS,
            );
          }
        }
        appendHandTapeActionInPlace(room, dispatchable);
        appendPublicEvent(room, prev, room.gameState, dispatchable, 0);
        recordHumanBehaviorInPlace(room, viewerSeat, dispatchable, prev, room.gameState);
        // Precompute ALL consecutive bots & trick clears in ONE atomic write & ONE HTTP response!
        runBotChainInPlace(room, now);
        syncPlayerStatusesIntoGameState(room, now);
        const pendingBehaviorUpdates = commitCompletedHandBehaviorsInPlace(room);
        const pendingHistorySaves = commitCompletedHandHistoryInPlace(room, now);
        return { extra: { viewerSeat, pendingBehaviorUpdates, pendingHistorySaves } };
      });

      if (!res.ok) {
        if (res.status === 409 && res.room) {
          const viewerSeat = findSeatByProfileId(res.room, profileId);
          return {
            ok: false,
            status: 409,
            error: res.error,
            view: viewerSeat >= 0 ? buildRoomViewForViewer(res.room, viewerSeat, res.now) : undefined,
          };
        }
        return res;
      }

      if (res.extra?.pendingBehaviorUpdates?.length) {
        await flushPendingBehaviorUpdates(res.extra.pendingBehaviorUpdates, roomCode);
      }
      if (res.extra?.pendingHistorySaves?.length) {
        await flushPendingHandHistory(res.extra.pendingHistorySaves, roomCode);
      }

      return {
        ok: true,
        status: 200,
        view: buildRoomViewForViewer(res.room, res.extra.viewerSeat, res.now),
      };
    },

    async toggleReady(rawCode, profileId, body) {
      const roomCode = online.normalizeRoomCode(rawCode);
      if (!online.isValidRoomCode(roomCode)) {
        return { ok: false, status: 404, error: 'Room not found or expired' };
      }
      const res = await mutateRoomAtomic(roomCode, (room, now) => {
        const viewerSeat = findSeatByProfileId(room, profileId);
        if (viewerSeat < 0) {
          return { status: 403, error: 'You are not seated at this table' };
        }
        const seatRec = room.seats[viewerSeat];
        seatRec.lastSeenAt = now;

        if (room.status === 'waiting') {
          seatRec.isReady =
            typeof body?.ready === 'boolean' ? body.ready : !seatRec.isReady;
          return { extra: { viewerSeat } };
        }

        if (room.status === 'playing' && room.gameState?.phase === 'hand-over') {
          const forceStart = body?.forceDeal === true && viewerSeat === room.hostSeat;
          if (forceStart) {
            dealNextHand(room, now);
            return { extra: { viewerSeat } };
          }
          seatRec.readyForNextHand =
            typeof body?.ready === 'boolean' ? body.ready : !seatRec.readyForNextHand;
          const allReady = room.seats
            .filter((s) => s.seatType === 'remote-human')
            .every((s) => s.readyForNextHand);
          if (allReady) {
            dealNextHand(room, now);
          }
          return { extra: { viewerSeat } };
        }

        return { noWrite: true, extra: { viewerSeat } };
      });

      if (!res.ok) return res;
      return {
        ok: true,
        status: 200,
        view: buildRoomViewForViewer(res.room, res.extra.viewerSeat, res.now),
      };
    },

    async sendReaction(rawCode, profileId, body) {
      const roomCode = online.normalizeRoomCode(rawCode);
      if (!online.isValidRoomCode(roomCode)) {
        return { ok: false, status: 404, error: 'Room not found or expired' };
      }
      if (!online.isValidReactionId(body?.reactionId)) {
        return { ok: false, status: 400, error: 'Invalid reaction' };
      }
      const res = await mutateRoomAtomic(roomCode, (room, now) => {
        const viewerSeat = findSeatByProfileId(room, profileId);
        if (viewerSeat < 0) {
          return { status: 403, error: 'You are not seated at this table' };
        }
        room.seats[viewerSeat].lastSeenAt = now;
        room.lastReaction = {
          id: `rx-${crypto.randomBytes(6).toString('hex')}`,
          seat: viewerSeat,
          reactionId: body.reactionId,
          createdAt: now,
        };
        return { extra: { viewerSeat } };
      });
      if (!res.ok) return res;
      return {
        ok: true,
        status: 200,
        view: buildRoomViewForViewer(res.room, res.extra.viewerSeat, res.now),
      };
    },

    async rotateInvite(rawCode, profileId) {
      const roomCode = online.normalizeRoomCode(rawCode);
      if (!online.isValidRoomCode(roomCode)) {
        return { ok: false, status: 404, error: 'Room not found or expired' };
      }
      const res = await mutateRoomAtomic(roomCode, (room, now) => {
        const viewerSeat = findSeatByProfileId(room, profileId);
        if (viewerSeat < 0) {
          return { status: 403, error: 'You are not seated at this table' };
        }
        if (viewerSeat !== room.hostSeat) {
          return { status: 403, error: 'Only the host can reset the invite link' };
        }
        const newToken = generateInviteToken();
        room.inviteTokenHash = sha256Hex(newToken);
        room.inviteTokenEnc = encryptInviteToken(newToken, inviteEncKey);
        room.seats[viewerSeat].lastSeenAt = now;
        return { extra: { viewerSeat } };
      });
      if (!res.ok) return res;
      return {
        ok: true,
        status: 200,
        view: buildRoomViewForViewer(res.room, res.extra.viewerSeat, res.now),
      };
    },

    async kickSeat(rawCode, profileId, body) {
      const roomCode = online.normalizeRoomCode(rawCode);
      if (!online.isValidRoomCode(roomCode)) {
        return { ok: false, status: 404, error: 'Room not found or expired' };
      }
      const targetSeat = body?.seat;
      if (!Number.isInteger(targetSeat)) {
        return { ok: false, status: 400, error: 'Invalid seat' };
      }
      const res = await mutateRoomAtomic(roomCode, (room, now) => {
        const viewerSeat = findSeatByProfileId(room, profileId);
        if (viewerSeat < 0) {
          return { status: 403, error: 'You are not seated at this table' };
        }
        if (viewerSeat !== room.hostSeat) {
          return { status: 403, error: 'Only the host can remove players' };
        }
        if (room.status !== 'waiting') {
          return { status: 409, error: 'Cannot remove players after the game starts' };
        }
        if (!Number.isInteger(targetSeat) || targetSeat === viewerSeat || targetSeat < 0 || targetSeat >= room.seats.length) {
          return { status: 400, error: 'Invalid target seat' };
        }
        const kickedProfileId = room.seats[targetSeat]?.profileId;
        if (typeof kickedProfileId === 'string' && kickedProfileId) {
          if (!Array.isArray(room.kickedProfileIds)) room.kickedProfileIds = [];
          if (!room.kickedProfileIds.includes(kickedProfileId)) {
            room.kickedProfileIds.push(kickedProfileId);
          }
        }
        room.seats.splice(targetSeat, 1, {
          seat: targetSeat,
          seatType: 'empty',
          displayName: 'Open Seat',
          avatarId: 'human-classic',
          rating: 1200,
          hasPlayBadge: false,
          isReady: false,
          readyForNextHand: false,
          lastSeenAt: 0,
        });
        room.seats[viewerSeat].lastSeenAt = now;
        return { extra: { viewerSeat } };
      });
      if (!res.ok) return res;
      return {
        ok: true,
        status: 200,
        view: buildRoomViewForViewer(res.room, res.extra.viewerSeat, res.now),
      };
    },

    async reclaimSeat(rawCode, profileId) {
      const roomCode = online.normalizeRoomCode(rawCode);
      if (!online.isValidRoomCode(roomCode)) {
        return { ok: false, status: 404, error: 'Room not found or expired' };
      }
      const reclaimedMemory = await loadPlayerBehaviorMemory(profileId);
      const res = await mutateRoomAtomic(roomCode, (room, now) => {
        const activeSeat = findSeatByProfileId(room, profileId, { includeReplaced: false });
        if (activeSeat >= 0) {
          markSeatConnected(room, activeSeat, now);
          return { extra: { viewerSeat: activeSeat } };
        }
        const replacedIdx = room.seats.findIndex(
          (s) => s.seatType === 'bot' && s.replacedHuman && s.replacedHuman.profileId === profileId,
        );
        if (replacedIdx < 0) {
          return { status: 403, error: 'No bot-replaced seat available for you to reclaim' };
        }
        if (room.status !== 'playing' || !room.gameState) {
          return { status: 409, error: 'Game is no longer active' };
        }

        const seatRec = room.seats[replacedIdx];
        const human = seatRec.replacedHuman;
        seatRec.seatType = 'remote-human';
        seatRec.profileId = human.profileId;
        seatRec.botId = undefined;
        seatRec.displayName = human.displayName;
        seatRec.avatarId = human.avatarId || 'human-classic';
        seatRec.avatarUrl = human.avatarUrl;
        seatRec.rating = typeof human.rating === 'number' ? human.rating : 1200;
        seatRec.hasPlayBadge = Boolean(human.hasPlayBadge);
        seatRec.isReady = true;
        seatRec.readyForNextHand = false;
        seatRec.lastSeenAt = now;
        seatRec.disconnectedSince = null;
        seatRec.turnPausedRemainingMs = null;
        // CRITICAL: NO extra disconnect time after taking over for a bot
        seatRec.disconnectBankRemainingMs = 0;
        seatRec.botReplacedHuman = false;
        seatRec.replacedHuman = null;

        // Do NOT grant extra turn time beyond normal timer when reclaiming
        if (
          room.gameState.turnSeat === replacedIdx &&
          room.gameState.phase !== 'trick-over' &&
          room.gameState.phase !== 'hand-over' &&
          room.turnTimerSeconds > 0
        ) {
          const maxDeadline = now + room.turnTimerSeconds * 1000;
          room.turnDeadlineAt =
            typeof room.turnDeadlineAt === 'number'
              ? Math.min(room.turnDeadlineAt, maxDeadline)
              : maxDeadline;
        }

        const msg = `${human.displayName} returned and took over for Bot`;
        appendTableNotice(room, 'human-returned', replacedIdx, human.displayName, msg, now);
        appendGameActionLog(room, msg, replacedIdx, 'highlight');
        syncPlayerStatusesIntoGameState(room, now);
        if (!room.playerMemories || typeof room.playerMemories !== 'object') {
          room.playerMemories = {};
        }
        room.playerMemories[human.profileId] = reclaimedMemory;

        if (logger) {
          logger.info('room_human_reclaimed_seat', msg, {
            context: { roomCode: room.roomCode, seat: replacedIdx },
          });
        }
        return { extra: { viewerSeat: replacedIdx } };
      });

      if (!res.ok) return res;
      return {
        ok: true,
        status: 200,
        view: buildRoomViewForViewer(res.room, res.extra.viewerSeat, res.now),
      };
    },

    async leaveRoom(rawCode, profileId) {
      const roomCode = online.normalizeRoomCode(rawCode);
      if (!online.isValidRoomCode(roomCode)) {
        return { ok: false, status: 404, error: 'Room not found or expired' };
      }
      const res = await mutateRoomAtomic(roomCode, (room, now) => {
        const viewerSeat = findSeatByProfileId(room, profileId, { includeReplaced: true });
        if (viewerSeat < 0) {
          return { status: 403, error: 'You are not seated at this table' };
        }

        if (room.status === 'waiting') {
          room.seats[viewerSeat] = {
            seat: viewerSeat,
            seatType: 'empty',
            displayName: 'Open Seat',
            avatarId: 'human-classic',
            rating: 1200,
            hasPlayBadge: false,
            isReady: false,
            readyForNextHand: false,
            lastSeenAt: 0,
          };
          const remainingHumans = room.seats.filter((s) => s.seatType === 'remote-human');
          if (remainingHumans.length === 0) {
            room.status = 'closed';
          } else if (room.hostSeat === viewerSeat) {
            room.hostSeat = remainingHumans[0].seat;
          }
          return { extra: { closed: room.status === 'closed' } };
        }

        // Playing: if temporarily replaced by a bot, permanently release claim without overwriting the active substitute bot
        if (room.seats[viewerSeat].seatType === 'bot') {
          room.seats[viewerSeat].replacedHuman = null;
          room.seats[viewerSeat].botReplacedHuman = false;
        } else {
          // Seamlessly replace departing human with a random top-level play-style bot substitute
          const usedNames = new Set(
            room.seats.filter((s) => s.seat !== viewerSeat).map((s) => s.displayName.toLowerCase()),
          );
          const { bot } = pickRandomExpertBotForSeat(bots, viewerSeat, usedNames, room.roomCode, csprngFloat);
          const botCfg = bots.createOnlineExpertPlayer(viewerSeat, bot, room.roomCode);
          const prevName = room.seats[viewerSeat].displayName;
          room.seats[viewerSeat] = {
            seat: viewerSeat,
            seatType: 'bot',
            botId: bot.id,
            playStyleLabel: bot.playstyleLabel,
            displayName: `${prevName} (Bot)`.slice(0, 16),
            avatarId: bot.avatarId,
            rating: typeof botCfg.rating === 'number' ? botCfg.rating : 1200,
            personality: botCfg.personality,
            hasPlayBadge: false,
            isReady: true,
            readyForNextHand: true,
            lastSeenAt: now,
            disconnectBankRemainingMs: 0,
            disconnectedSince: null,
            turnPausedRemainingMs: null,
            botReplacedHuman: false,
            replacedHuman: null,
          };
        }

        const remainingHumans = room.seats.filter((s) => s.seatType === 'remote-human');
        if (remainingHumans.length === 0) {
          room.status = 'closed';
          room.trickAdvanceAt = null;
          room.botActionAt = null;
          room.turnDeadlineAt = null;
        } else {
          if (room.hostSeat === viewerSeat) {
            room.hostSeat = remainingHumans[0].seat;
          }
          syncPlayerStatusesIntoGameState(room, now);
          if (room.gameState?.phase === 'hand-over') {
            if (remainingHumans.every((s) => s.readyForNextHand)) {
              dealNextHand(room, now);
            }
          } else if (room.gameState?.turnSeat === viewerSeat) {
            runBotChainInPlace(room, now);
          }
        }
        const pendingBehaviorUpdates = commitCompletedHandBehaviorsInPlace(room);
        const pendingHistorySaves = commitCompletedHandHistoryInPlace(room, now);
        return { extra: { closed: room.status === 'closed', pendingBehaviorUpdates, pendingHistorySaves } };
      });

      if (!res.ok) return res;
      if (res.extra?.pendingBehaviorUpdates?.length) {
        await flushPendingBehaviorUpdates(res.extra.pendingBehaviorUpdates, roomCode);
      }
      if (res.extra?.pendingHistorySaves?.length) {
        await flushPendingHandHistory(res.extra.pendingHistorySaves, roomCode);
      }
      return { ok: true, status: 200, closed: Boolean(res.extra?.closed) };
    },

    async scrubProfileFromRooms(profileId) {
      if (typeof profileId !== 'string' || !profileId) return;
      const rooms = await store.listRoomsForProfile(profileId);
      for (const summaryRoom of rooms) {
        if (!summaryRoom?.roomCode) continue;
        await mutateRoomAtomic(summaryRoom.roomCode, (room, now) => {
          let touched = false;
          for (const s of room.seats) {
            if (s.seatType === 'remote-human' && s.profileId === profileId) {
              touched = true;
              if (room.status === 'waiting') {
                room.seats[s.seat] = {
                  seat: s.seat,
                  seatType: 'empty',
                  displayName: 'Open Seat',
                  avatarId: 'human-classic',
                  rating: 1200,
                  hasPlayBadge: false,
                  isReady: false,
                  readyForNextHand: false,
                  lastSeenAt: 0,
                };
              } else {
                const usedNames = new Set(
                  room.seats.filter((x) => x.seat !== s.seat).map((x) => x.displayName.toLowerCase()),
                );
                const { bot, displayName } = pickRandomExpertBotForSeat(
                  bots,
                  s.seat,
                  usedNames,
                  room.roomCode,
                  csprngFloat,
                );
                const botCfg = bots.createOnlineExpertPlayer(s.seat, bot, room.roomCode);
                room.seats[s.seat] = {
                  seat: s.seat,
                  seatType: 'bot',
                  botId: bot.id,
                  playStyleLabel: bot.playstyleLabel,
                  displayName: `${displayName} (Bot)`.slice(0, 16),
                  avatarId: bot.avatarId,
                  rating: typeof botCfg.rating === 'number' ? botCfg.rating : 1200,
                  personality: botCfg.personality,
                  hasPlayBadge: false,
                  isReady: true,
                  readyForNextHand: true,
                  lastSeenAt: now,
                  disconnectBankRemainingMs: 0,
                  disconnectedSince: null,
                  turnPausedRemainingMs: null,
                  botReplacedHuman: false,
                  replacedHuman: null,
                };
              }
            } else if (s.replacedHuman?.profileId === profileId) {
              s.replacedHuman = null;
              s.botReplacedHuman = false;
              touched = true;
            }
          }
          if (room.playerMemories && typeof room.playerMemories === 'object' && room.playerMemories[profileId]) {
            delete room.playerMemories[profileId];
            touched = true;
          }
          if (Array.isArray(room.kickedProfileIds) && room.kickedProfileIds.includes(profileId)) {
            room.kickedProfileIds = room.kickedProfileIds.filter((id) => id !== profileId);
            touched = true;
          }
          if (!touched) return { noWrite: true };
          const remainingHumans = room.seats.filter((x) => x.seatType === 'remote-human');
          if (remainingHumans.length === 0) {
            room.status = 'closed';
            room.trickAdvanceAt = null;
            room.botActionAt = null;
            room.turnDeadlineAt = null;
          } else {
            if (!room.seats[room.hostSeat] || room.seats[room.hostSeat].seatType !== 'remote-human') {
              room.hostSeat = remainingHumans[0].seat;
            }
            if (room.gameState) {
              syncPlayerStatusesIntoGameState(room, now);
            }
          }
          return {};
        }).catch(() => {});
      }
    },
  };
}
