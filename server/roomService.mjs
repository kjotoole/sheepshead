import crypto from 'node:crypto';
import { loadEngine } from './engineLoader.mjs';

const HEARTBEAT_WRITE_THROTTLE_MS = 8_000;
const RECONNECTED_WINDOW_MS = 12_000;
const DISCONNECTED_WINDOW_MS = 30_000;
const MAX_CONCURRENCY_RETRIES = 4;

function sha256Hex(value) {
  return crypto.createHash('sha256').update(String(value), 'utf8').digest('hex');
}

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

function computeConnectionStatus(seatRec, now, isWaiting) {
  if (!seatRec || seatRec.seatType === 'empty') return 'disconnected';
  if (seatRec.seatType === 'bot') return 'connected';
  if (isWaiting && seatRec.isReady) return 'ready';
  const lastSeen = seatRec.lastSeenAt || 0;
  const age = now - lastSeen;
  if (age <= RECONNECTED_WINDOW_MS) return 'connected';
  if (age <= DISCONNECTED_WINDOW_MS) return 'reconnecting';
  return 'disconnected';
}

function buildPublicSeatIdentity(userRecord) {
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
  const settingsAvatarId =
    userRecord.settings && typeof userRecord.settings.humanAvatarId === 'string'
      ? userRecord.settings.humanAvatarId
      : 'human-classic';

  return {
    profileId: profile.id,
    displayName: playLink?.gamerTag || profile.displayName || 'Player',
    avatarId: settingsAvatarId,
    ...(profile.avatarUrl ? { avatarUrl: profile.avatarUrl } : {}),
    rating: settingsRating,
    hasPlayBadge: Boolean(playLink),
  };
}

function pickUniqueBotForSeat(botsModule, seatIndex, usedBotIds, usedNames) {
  const candidates = botsModule.BOT_CATALOG.filter(
    (b) => !usedBotIds.has(b.id) && !usedNames.has(b.name.toLowerCase()),
  );
  const chosen =
    candidates[seatIndex % Math.max(1, candidates.length)] ||
    botsModule.BOT_CATALOG[seatIndex % botsModule.BOT_CATALOG.length];
  usedBotIds.add(chosen.id);
  usedNames.add(chosen.name.toLowerCase());
  return chosen;
}

function buildPlayerConfigFromSeat(botsModule, seatRec) {
  if (seatRec.seatType === 'bot') {
    const bot =
      botsModule.getBotById(seatRec.botId) ||
      botsModule.BOT_CATALOG[seatRec.seat % botsModule.BOT_CATALOG.length];
    return {
      ...botsModule.createPlayerFromBot(seatRec.seat, bot),
      name: seatRec.displayName || bot.name,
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

function toPublicSeats(room, viewerProfileId, now) {
  const isWaiting = room.status === 'waiting';
  return room.seats.map((s) => ({
    seat: s.seat,
    occupied: s.seatType !== 'empty',
    displayName: s.seatType === 'empty' ? 'Open Seat' : s.displayName,
    avatarId: s.avatarId || (s.seatType === 'bot' ? 'bot-fritz' : 'human-classic'),
    ...(s.seatType === 'remote-human' && s.avatarUrl ? { avatarUrl: s.avatarUrl } : {}),
    rating: typeof s.rating === 'number' ? s.rating : 1200,
    seatType: s.seatType,
    ...(s.seatType === 'bot' && s.botId ? { botId: s.botId } : {}),
    isHost: s.seat === room.hostSeat,
    isReady: Boolean(s.isReady),
    isYou: Boolean(viewerProfileId && s.profileId === viewerProfileId),
    hasPlayBadge: Boolean(s.hasPlayBadge),
    connectionStatus: computeConnectionStatus(s, now, isWaiting),
    readyForNextHand: Boolean(s.readyForNextHand),
  }));
}

function recomputeMemberProfileIds(room) {
  const ids = [];
  for (const s of room.seats) {
    if (s.seatType === 'remote-human' && typeof s.profileId === 'string' && s.profileId) {
      if (!ids.includes(s.profileId)) ids.push(s.profileId);
    }
  }
  room.memberProfileIds = ids;
}

function findSeatByProfileId(room, profileId) {
  if (!profileId) return -1;
  return room.seats.findIndex((s) => s.seatType === 'remote-human' && s.profileId === profileId);
}

function computeNextTickAt(room) {
  if (room.status !== 'playing' || !room.gameState) return null;
  if (room.gameState.phase === 'trick-over' && typeof room.trickAdvanceAt === 'number') {
    return room.trickAdvanceAt;
  }
  if (room.gameState.phase === 'hand-over') return null;
  const turnSeat = room.seats[room.gameState.turnSeat];
  if (turnSeat?.seatType === 'bot' && typeof room.botActionAt === 'number') {
    return room.botActionAt;
  }
  if (turnSeat?.seatType === 'remote-human' && typeof room.turnDeadlineAt === 'number') {
    return room.turnDeadlineAt;
  }
  return null;
}

/**
 * Authoritative multiplayer room service enforcing strict hidden-information boundaries,
 * CSPRNG deals, server-side legal-play checks, and multi-instance optimistic concurrency.
 */
export function createRoomService({ store, sessionSecret, nowFn = () => Date.now(), logger }) {
  const engine = loadEngine();
  const { ai, bots, online, protocol, rules: rulesMod, settingsValidation } = engine;
  const inviteEncKey = deriveInviteEncKey(sessionSecret);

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
    } else if (room.turnTimerSeconds > 0) {
      room.botActionAt = null;
      room.turnDeadlineAt = now + room.turnTimerSeconds * 1000;
    } else {
      room.botActionAt = null;
      room.turnDeadlineAt = null;
    }
  }

  function chooseAutomatedAction(gameState, seat) {
    const playerCfg = gameState.players[seat];
    const phase = gameState.phase;
    if (phase === 'picking') {
      return { type: 'pick', seat, pick: ai.decidePick(gameState, seat, playerCfg.personality) };
    }
    if (phase === 'burying') {
      const cardIds = ai.chooseBury(gameState, seat, playerCfg.personality);
      return { type: 'bury', seat, cardIds };
    }
    if (phase === 'calling') {
      const option = ai.chooseCallOption(gameState, seat, playerCfg.personality);
      return { type: 'call', seat, option };
    }
    if (phase === 'cracking') {
      return { type: 'crack', seat, crack: ai.decideCrack(gameState, seat, playerCfg.personality) };
    }
    if (phase === 'playing') {
      const cardId = ai.choosePlayCard(gameState, seat, playerCfg.personality);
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
          seatType: seatRec.seatType === 'bot' ? 'bot' : 'remote-human',
          connectionStatus: computeConnectionStatus(seatRec, now, false),
        };
      }),
    };
  }

  function buildRoomViewForViewer(room, viewerSeat, now) {
    const viewerSeatRec = room.seats[viewerSeat];
    const viewerProfileId = viewerSeatRec?.profileId || null;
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
        ? decryptInviteToken(room.inviteTokenEnc, inviteEncKey)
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
      seats: toPublicSeats(room, viewerProfileId, now),
      turnDeadlineAt: room.turnDeadlineAt ?? null,
      trickAdvanceAt: room.trickAdvanceAt ?? null,
      nextTickAt: computeNextTickAt(room),
      serverNow: now,
      game,
      viewerPrivate,
      lastReaction: room.lastReaction ?? null,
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
    const viewerSeatIdx = findSeatByProfileId(room, viewerProfileId);
    const isMember = viewerSeatIdx >= 0;
    const openSeatCount = room.seats.filter((s) => s.seatType === 'empty').length;
    const occupiedCount = room.seats.length - openSeatCount;
    const humanCount = room.seats.filter((s) => s.seatType === 'remote-human').length;
    const host = room.seats[room.hostSeat];

    return {
      roomCode: room.roomCode,
      status: room.status,
      hostName: host?.displayName || 'Host',
      rules: room.rules,
      turnTimerSeconds: room.turnTimerSeconds,
      seats: toPublicSeats(room, viewerProfileId, now),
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
    const players = room.seats.map((s) => buildPlayerConfigFromSeat(bots, s));
    const dealerSeat = prev
      ? (prev.dealerSeat + 1) % room.rules.playerCount
      : crypto.randomInt(0, room.rules.playerCount);
    const handNumber = prev ? prev.handNumber + 1 : 1;
    const scores = prev ? prev.scores : Array(room.rules.playerCount).fill(0);
    const doublerMultiplier =
      prev?.lastHandResult?.isDoublerRedeal ? prev.doublerMultiplier : 1;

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
    room.recentEvents = [];
    room.eventSeq = 0;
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
      if (result && result.error) {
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
        expectedVersion: result?.noVersionBump ? undefined : prevVersion,
        updateTime: updateTime || undefined,
      });
      if (saved && saved.ok !== false) {
        return { ok: true, room: saved.room || room, now, extra: result?.extra };
      }
    }
    return { ok: false, status: 409, error: 'Table updated by another player — please retry' };
  }

  function applySafeFallbackAction(room, seat, phase) {
    try {
      if (phase === 'picking') {
        room.gameState = protocol.dispatchGameAction(room.gameState, { type: 'pick', seat, pick: false });
        return true;
      }
      if (phase === 'burying') {
        const hand = room.gameState.hands[seat] || [];
        if (hand.length >= 2) {
          room.gameState = protocol.dispatchGameAction(room.gameState, {
            type: 'bury',
            seat,
            cardIds: [hand[0].id, hand[1].id],
          });
          return true;
        }
      }
      if (phase === 'calling') {
        room.gameState = protocol.dispatchGameAction(room.gameState, {
          type: 'call',
          seat,
          option: { type: 'alone', label: 'Go Alone', description: '' },
        });
        return true;
      }
      if (phase === 'cracking') {
        room.gameState = protocol.dispatchGameAction(room.gameState, { type: 'crack', seat, crack: false });
        return true;
      }
      if (phase === 'playing') {
        const legal = rulesMod.getLegalPlays(room.gameState, seat);
        if (legal.length > 0) {
          room.gameState = protocol.dispatchGameAction(room.gameState, {
            type: 'play-card',
            seat,
            cardId: legal[0].id,
          });
          return true;
        }
      }
    } catch {
      return false;
    }
    return false;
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
      ...(nextState.goingAlone ? { goingAlone: true } : {}),
      ...(nextState.isLeaster ? { isLeaster: true } : {}),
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

      const autoAction = chooseAutomatedAction(gs, turnSeatIdx);
      if (!autoAction) break;
      const prev = gs;
      try {
        room.gameState = protocol.dispatchGameAction(gs, autoAction);
      } catch (err) {
        if (logger) {
          logger.error('room_bot_action_failed', err?.message || 'Bot action failed', {
            context: { roomCode: room.roomCode, phase, seat: turnSeatIdx },
          });
        }
        if (!applySafeFallbackAction(room, turnSeatIdx, phase)) {
          break;
        }
      }
      const delayMs = phase === 'playing' ? 620 : 420;
      appendPublicEvent(room, prev, room.gameState, autoAction, delayMs);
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
      if (typeof room.turnDeadlineAt !== 'number') {
        room.turnDeadlineAt = now + room.turnTimerSeconds * 1000;
        return true;
      }
      if (now >= room.turnDeadlineAt) {
        const autoAction = chooseAutomatedAction(room.gameState, turnSeatIdx);
        if (autoAction) {
          const prev = room.gameState;
          try {
            room.gameState = protocol.dispatchGameAction(room.gameState, autoAction);
          } catch (err) {
            if (logger) {
              logger.error('room_timeout_autoplay_failed', err?.message || 'Timeout autoplay failed', {
                context: { roomCode: room.roomCode, phase, seat: turnSeatIdx },
              });
            }
            if (!applySafeFallbackAction(room, turnSeatIdx, phase)) {
              return false;
            }
          }
          appendPublicEvent(room, prev, room.gameState, autoAction, 350);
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

      const hostIdentity = buildPublicSeatIdentity(userRecord);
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

    async listMyRooms(profileId) {
      const now = nowFn();
      const rawRooms = await store.listRoomsForProfile(profileId);
      const summaries = [];
      for (const room of rawRooms) {
        if (!room || room.status === 'closed' || (room.expiresAt && room.expiresAt <= now)) {
          continue;
        }
        const viewerSeat = findSeatByProfileId(room, profileId);
        if (viewerSeat < 0) continue;
        const host = room.seats[room.hostSeat];
        const humanCount = room.seats.filter((s) => s.seatType === 'remote-human').length;
        const phase = room.gameState?.phase ?? null;
        const isYourTurn =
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
          isHost: viewerSeat === room.hostSeat,
          isYourTurn,
          viewerSeat,
          rules: room.rules,
          updatedAt: room.updatedAt,
          expiresAt: room.expiresAt,
        });
      }
      return summaries;
    },

    async previewRoom(rawCode, inviteToken, viewerProfileId) {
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
      const isMember = findSeatByProfileId(room, viewerProfileId) >= 0;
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
      const identity = buildPublicSeatIdentity(userRecord);

      const res = await mutateRoomAtomic(roomCode, (room, now) => {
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
        if (targetIdx < 0) {
          return { status: 409, error: 'This table is full' };
        }

        room.seats[targetIdx] = {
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
        };
        return { extra: { seat: targetIdx } };
      });

      if (!res.ok) return res;
      return {
        ok: true,
        status: 200,
        view: buildRoomViewForViewer(res.room, res.extra.seat, res.now),
      };
    },

    async getRoomState(rawCode, profileId, sinceVersion) {
      const roomCode = online.normalizeRoomCode(rawCode);
      if (!online.isValidRoomCode(roomCode)) {
        return { ok: false, status: 404, error: 'Room not found or expired' };
      }

      const res = await mutateRoomAtomic(roomCode, (room, now) => {
        const viewerSeat = findSeatByProfileId(room, profileId);
        if (viewerSeat < 0) {
          return { status: 403, error: 'You are not seated at this table' };
        }

        const ticked = applyDueTickInPlace(room, now);
        const seatRec = room.seats[viewerSeat];
        const needsHeartbeat = now - (seatRec.lastSeenAt || 0) >= HEARTBEAT_WRITE_THROTTLE_MS;
        if (!ticked && !needsHeartbeat) {
          return { noWrite: true, extra: { viewerSeat } };
        }
        seatRec.lastSeenAt = now;
        if (ticked) {
          syncPlayerStatusesIntoGameState(room, now);
          return { extra: { viewerSeat } };
        }
        // Heartbeat-only update: NEVER bump room.version so players tapping cards never hit spurious 409s!
        return { noVersionBump: true, extra: { viewerSeat } };
      });

      if (!res.ok) return res;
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
            nextTickAt: computeNextTickAt(res.room),
            turnDeadlineAt: res.room.turnDeadlineAt ?? null,
            trickAdvanceAt: res.room.trickAdvanceAt ?? null,
            seats: toPublicSeats(res.room, profileId, res.now),
            lastReaction: res.room.lastReaction ?? null,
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

        // Fill any open seats with unique heritage bots
        const usedBotIds = new Set();
        const usedNames = new Set(
          room.seats
            .filter((s) => s.seatType === 'remote-human')
            .map((s) => s.displayName.toLowerCase()),
        );
        for (const s of room.seats) {
          if (s.seatType === 'empty') {
            const bot = pickUniqueBotForSeat(bots, s.seat, usedBotIds, usedNames);
            s.seatType = 'bot';
            s.profileId = undefined;
            s.botId = bot.id;
            s.displayName = bot.name;
            s.avatarId = bot.avatarId;
            s.avatarUrl = undefined;
            s.rating = bot.rating;
            s.hasPlayBadge = false;
            s.isReady = true;
          }
        }

        room.status = 'playing';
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

        // First apply any overdue trick-advance / bot step so stale clients stay smooth
        applyDueTickInPlace(room, now);

        const validated = online.validateClientGameAction(body?.action, viewerSeat);
        if (!validated.ok) {
          return { status: 400, error: validated.error };
        }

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
          return { status: 409, error: `Cannot perform ${act.type} during ${gs.phase}` };
        }
        if (gs.turnSeat !== viewerSeat) {
          return { status: 403, error: 'It is not your turn' };
        }

        let dispatchable;
        if (act.type === 'pick') {
          dispatchable = { type: 'pick', seat: viewerSeat, pick: act.pick };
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
            if (opt.type === 'alone' || opt.type === 'call-jack-hearts') return true;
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
        appendPublicEvent(room, prev, room.gameState, dispatchable, 0);
        // Precompute ALL consecutive bots & trick clears in ONE atomic write & ONE HTTP response!
        runBotChainInPlace(room, now);
        syncPlayerStatusesIntoGameState(room, now);
        return { extra: { viewerSeat } };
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
        if (targetSeat === viewerSeat || targetSeat < 0 || targetSeat >= room.seats.length) {
          return { status: 400, error: 'Invalid target seat' };
        }
        room.seats[targetSeat] = {
          seat: targetSeat,
          seatType: 'empty',
          displayName: 'Open Seat',
          avatarId: 'human-classic',
          rating: 1200,
          hasPlayBadge: false,
          isReady: false,
          readyForNextHand: false,
          lastSeenAt: 0,
        };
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

    async leaveRoom(rawCode, profileId) {
      const roomCode = online.normalizeRoomCode(rawCode);
      if (!online.isValidRoomCode(roomCode)) {
        return { ok: false, status: 404, error: 'Room not found or expired' };
      }
      const res = await mutateRoomAtomic(roomCode, (room, now) => {
        const viewerSeat = findSeatByProfileId(room, profileId);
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

        // Playing: seamlessly replace departing human with a bot substitute
        const usedBotIds = new Set(room.seats.filter((s) => s.botId).map((s) => s.botId));
        const usedNames = new Set(
          room.seats.filter((s) => s.seat !== viewerSeat).map((s) => s.displayName.toLowerCase()),
        );
        const bot = pickUniqueBotForSeat(bots, viewerSeat, usedBotIds, usedNames);
        const prevName = room.seats[viewerSeat].displayName;
        room.seats[viewerSeat] = {
          seat: viewerSeat,
          seatType: 'bot',
          botId: bot.id,
          displayName: `${prevName} (Bot)`.slice(0, 16),
          avatarId: bot.avatarId,
          rating: bot.rating,
          hasPlayBadge: false,
          isReady: true,
          readyForNextHand: true,
          lastSeenAt: now,
        };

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
        return { extra: { closed: room.status === 'closed' } };
      });

      if (!res.ok) return res;
      return { ok: true, status: 200, closed: Boolean(res.extra?.closed) };
    },
  };
}
