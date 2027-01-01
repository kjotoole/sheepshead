import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ACADEMY_CHAPTERS,
  ACADEMY_LESSON_CATALOG,
  ACADEMY_LESSON_IDS,
  ACADEMY_LESSON_SUMMARIES,
  ACADEMY_LESSONS,
  createAcademyLessonState,
  createAcademyPlayers,
  evaluateCheckpointAction,
  findActiveCheckpoint,
  getAcademyCardLockState,
  getAcademyCatalogByChapter,
  getAcademyCatalogEntry,
  getAcademyLessonById,
  getExpectedGameAction,
  getFirstUncompletedLesson,
  getNextAcademyLesson,
  getPostTrickNote,
  getScriptedBotAction,
  LEGACY_LESSON_ID_MAP,
  normalizeCompletedLessonIds,
  validateAcademyDeal,
} from '../academy';
import { getStrategicAdvice } from '../advisor';
import { chooseBotBury, chooseBotCallOption, chooseBotCrack, chooseBotPick, chooseBotPlayCard } from '../botSearch';
import { createPlayerView, dispatchGameAction, GameAction } from '../protocol';
import { getLegalPlays } from '../rules';
import { GameState } from '../types';

function pickBotAction(state: GameState, seat: number): GameAction {
  const persona = { ...state.players[seat].personality, difficulty: 'hard' as const };
  switch (state.phase) {
    case 'picking':
      return { type: 'pick', seat, pick: chooseBotPick(state, seat, persona, undefined, { profile: 'solo' }) };
    case 'burying':
      return { type: 'bury', seat, cardIds: chooseBotBury(state, seat, persona, undefined, { profile: 'solo' }) };
    case 'calling':
      return { type: 'call', seat, option: chooseBotCallOption(state, seat, persona, undefined, { profile: 'solo' }) };
    case 'cracking':
      return { type: 'crack', seat, crack: chooseBotCrack(state, seat, persona, undefined, { profile: 'solo' }) };
    case 'playing':
      return { type: 'play-card', seat, cardId: chooseBotPlayCard(state, seat, persona, undefined, { profile: 'solo' }) };
    case 'trick-over':
      return { type: 'advance-trick' };
    case 'hand-over':
      throw new Error('Unexpected hand-over');
  }
}

test('academy curriculum has 4 chapters and 17 valid unique 32-card deals', () => {
  assert.equal(ACADEMY_CHAPTERS.length, 4);
  assert.equal(ACADEMY_LESSONS.length, 17);
  assert.equal(new Set(ACADEMY_LESSON_IDS).size, 17);
  assert.deepEqual(
    ACADEMY_LESSON_SUMMARIES,
    ACADEMY_LESSONS.map((l) => ({
      id: l.id,
      number: l.number,
      shortTitle: l.shortTitle,
    })),
  );
  assert.deepEqual(
    ACADEMY_LESSON_CATALOG,
    ACADEMY_LESSONS.map((l) => ({
      id: l.id,
      number: l.number,
      chapter: l.chapter,
      title: l.title,
      shortTitle: l.shortTitle,
      subtitle: l.subtitle,
      levelLabel: l.levelLabel,
    })),
  );

  assert.deepEqual(
    ACADEMY_CHAPTERS.map((c) => ({ id: c.id, number: c.number })),
    [
      { id: 'basics', number: 1 },
      { id: 'core', number: 2 },
      { id: 'strategy', number: 3 },
      { id: 'house-rules', number: 4 },
    ],
  );
  const validChapterIds = new Set(ACADEMY_CHAPTERS.map((c) => c.id));
  const validLevels = new Set(['Beginner', 'Core Rules', 'Strategy', 'House Rule']);
  for (const chapter of ACADEMY_CHAPTERS) {
    assert.ok(chapter.title.trim().length > 0, `Chapter ${chapter.id} missing title`);
    assert.ok(chapter.subtitle.trim().length > 0, `Chapter ${chapter.id} missing subtitle`);
    const byChapter = getAcademyCatalogByChapter(chapter.id);
    const expected = ACADEMY_LESSONS.filter((l) => l.chapter === chapter.id).map((l) => l.id);
    assert.deepEqual(
      byChapter.map((l) => l.id),
      expected,
      `Chapter ${chapter.id} catalog mismatch`,
    );
  }
  for (const entry of ACADEMY_LESSON_CATALOG) {
    assert.ok(validChapterIds.has(entry.chapter), `Invalid chapter ${entry.chapter}`);
    assert.ok(validLevels.has(entry.levelLabel), `Invalid level ${entry.levelLabel}`);
    assert.ok(entry.title.trim().length > 0, `Lesson ${entry.id} missing title`);
    assert.ok(entry.subtitle.trim().length > 0, `Lesson ${entry.id} missing subtitle`);
  }
  assert.equal(getAcademyCatalogEntry('core-pick-bury-call').number, 4);
  let missingCatalogErr: unknown = null;
  try {
    getAcademyCatalogEntry('does-not-exist');
  } catch (err) {
    missingCatalogErr = err;
  }
  assert.ok(missingCatalogErr instanceof Error);
  assert.equal(
    missingCatalogErr.message,
    'Unknown academy lesson catalog id: does-not-exist',
  );

  ACADEMY_LESSONS.forEach((lesson, idx) => {
    assert.equal(lesson.number, idx + 1, `Lesson ${lesson.id} number mismatch`);
    const dealErrors = validateAcademyDeal(lesson);
    assert.deepEqual(dealErrors, [], `Invalid deal in ${lesson.id}: ${dealErrors.join('; ')}`);
    assert.ok(lesson.checkpoints.length >= 2, `Lesson ${lesson.id} should have >= 2 checkpoints`);
    assert.ok(lesson.keyTakeaways.length >= 3, `Lesson ${lesson.id} should have >= 3 takeaways`);
  });

  // Verify invalid deals are caught with specific diagnostics
  const dupBlind = structuredClone(ACADEMY_LESSONS[0]);
  dupBlind.deal.hands[0][0] = dupBlind.deal.blind[0];
  assert.ok(validateAcademyDeal(dupBlind).some((e) => e.includes('Duplicate card') && e.includes('blind')));

  const dupHands = structuredClone(ACADEMY_LESSONS[0]);
  dupHands.deal.hands[1][0] = dupHands.deal.hands[0][0];
  assert.ok(validateAcademyDeal(dupHands).some((e) => e.includes('Duplicate card') && e.includes('Seat 0')));

  const badCounts = structuredClone(ACADEMY_LESSONS[0]);
  badCounts.deal.hands.pop();
  assert.ok(validateAcademyDeal(badCounts).some((e) => e.includes('Expected 5 hands')));

  const badBlind = structuredClone(ACADEMY_LESSONS[0]);
  (badBlind.deal.blind as string[]).pop();
  assert.ok(validateAcademyDeal(badBlind).some((e) => e.includes('Expected 2 blind cards')));

  const shortHand = structuredClone(ACADEMY_LESSONS[0]);
  shortHand.deal.hands[0].pop();
  assert.ok(validateAcademyDeal(shortHand).some((e) => e.includes('Seat 0 has 5 cards')));

  const missingCard = structuredClone(ACADEMY_LESSONS[0]);
  missingCard.deal.blind[0] = 'Q-clubs';
  assert.ok(validateAcademyDeal(missingCard).some((e) => e.includes('missing:')));
});

test('all 17 academy lessons play cleanly through real dispatchGameAction to hand-over', () => {
  for (const lesson of ACADEMY_LESSONS) {
    let state = createAcademyLessonState(lesson);
    if (lesson.id === 'house-cracking-doublers') {
      assert.equal(state.doublerMultiplier, 2);
    }
    const seenCheckpointIds = new Set<string>();
    let steps = 0;

    while (state.phase !== 'hand-over' && steps < 200) {
      steps++;
      if (state.phase === 'trick-over') {
        state = dispatchGameAction(state, { type: 'advance-trick' });
        continue;
      }

      if (state.turnSeat === 0) {
        const cp = findActiveCheckpoint(lesson, state, 0);
        if (cp) {
          seenCheckpointIds.add(cp.id);
          const expectedAction = getExpectedGameAction(cp, state, 0);
          assert.ok(expectedAction, `No expected action for ${lesson.id}:${cp.id}`);
          const evalOk = evaluateCheckpointAction(cp, expectedAction);
          assert.equal(
            evalOk.ok,
            true,
            `Expected action rejected for ${lesson.id}:${cp.id}: ${evalOk.feedback}`,
          );
          state = dispatchGameAction(state, expectedAction);
          continue;
        }
        const legal = getLegalPlays(state, 0);
        if (state.phase === 'playing' && legal.length > 0) {
          state = dispatchGameAction(state, { type: 'play-card', seat: 0, cardId: legal[0].id });
        } else {
          state = dispatchGameAction(state, pickBotAction(state, 0));
        }
        continue;
      }

      const scripted = getScriptedBotAction(lesson, state, state.turnSeat);
      const action = scripted ?? pickBotAction(state, state.turnSeat);
      state = dispatchGameAction(state, action);
    }

    assert.equal(state.phase, 'hand-over', `Lesson ${lesson.id} did not reach hand-over`);
    assert.ok(state.lastHandResult, `Lesson ${lesson.id} missing lastHandResult`);

    const missingCheckpoints = lesson.checkpoints
      .map((cp) => cp.id)
      .filter((id) => !seenCheckpointIds.has(id));
    assert.deepEqual(
      missingCheckpoints,
      [],
      `Lesson ${lesson.id} did not hit checkpoints: ${missingCheckpoints.join(', ')}`,
    );

    // Assert key rule invariants per special lesson
    if (lesson.id === 'house-leasters') {
      assert.equal(state.isLeaster, true);
      assert.equal(state.lastHandResult.isLeaster, true);
    }
    if (lesson.id === 'house-cracking-doublers') {
      assert.ok(state.lastHandResult.multiplier >= 4, `Expected >=4x multiplier, got ${state.lastHandResult.multiplier}`);
      assert.notEqual(state.crackedBySeat, null);
      assert.equal(state.rules.doubleOnTheBump, true);
    }
    if (lesson.id === 'house-jack-of-diamonds') {
      assert.equal(state.rules.partnerRule, 'jack-of-diamonds');
      assert.equal(state.partnerSeat, 0);
    }
    if (lesson.id === 'house-call-ten') {
      assert.equal(state.calledCard?.rank, '10');
      assert.equal(state.calledCard?.cardId, '10-hearts');
    }
    if (lesson.id === 'house-unknown-card-under') {
      assert.equal(state.calledCard?.isUnknown, true);
      assert.equal(state.calledCard?.cardId, 'A-spades');
      assert.equal(state.calledCard?.underCardId, '7-clubs');
    }
    if (lesson.id === 'house-three-player') {
      assert.equal(state.rules.playerCount, 3);
      assert.equal(state.completedTricks.length, 10);
    }
    if (lesson.id === 'house-blitz') {
      assert.equal(state.rules.blitzRule, 'both-queens');
      assert.equal(state.blitzedBySeat, 0);
      assert.equal(state.blitzType, 'high-queens');
      assert.ok(state.lastHandResult.multiplier >= 2, `Expected >=2x Blitz multiplier, got ${state.lastHandResult.multiplier}`);
    }
    if (lesson.id === 'house-no-ace-no-face-no-trump') {
      assert.equal(state.rules.allowNoAceNoFaceNoTrump, true);
    }
    if (lesson.id === 'core-scoring-schneider') {
      assert.ok(
        state.lastHandResult.multiplier >= 2,
        `Expected Schneider/Schwarz multiplier >= 2 in ${lesson.id}, got ${state.lastHandResult.multiplier}`,
      );
    }
    if (lesson.id === 'tactics-go-alone') {
      assert.equal(state.goingAlone, true);
    }
  }
});

test('wrong-move evaluation returns tailored feedback across action types', () => {
  const l1 = getAcademyLessonById('basics-tricks-and-points');
  const cp1 = l1.checkpoints[0];
  const wrongPlay = evaluateCheckpointAction(cp1, { type: 'play-card', seat: 0, cardId: '7-clubs' });
  assert.equal(wrongPlay.ok, false);
  assert.ok(/7♣/.test(wrongPlay.feedback));

  const l2 = getAcademyLessonById('basics-trump-power');
  const wrongTrump = evaluateCheckpointAction(l2.checkpoints[0], { type: 'play-card', seat: 0, cardId: 'Q-spades' });
  assert.equal(wrongTrump.ok, false);
  assert.ok(/Q♠/.test(wrongTrump.feedback));

  const l4 = getAcademyLessonById('core-pick-bury-call');
  const wrongPick = evaluateCheckpointAction(l4.checkpoints[0], { type: 'pick', seat: 0, pick: false });
  assert.equal(wrongPick.ok, false);
  const wrongBury = evaluateCheckpointAction(l4.checkpoints[1], {
    type: 'bury',
    seat: 0,
    cardIds: ['7-hearts', '10-spades'],
  });
  assert.equal(wrongBury.ok, false);
  assert.ok(/7♥/.test(wrongBury.feedback));
  const okBuryReversed = evaluateCheckpointAction(l4.checkpoints[1], {
    type: 'bury',
    seat: 0,
    cardIds: ['K-spades', '10-spades'],
  });
  assert.equal(okBuryReversed.ok, true);
  const wrongCall = evaluateCheckpointAction(l4.checkpoints[2], {
    type: 'call',
    seat: 0,
    option: { type: 'alone', label: 'Go It Alone', description: '' },
  });
  assert.equal(wrongCall.ok, false);

  const l11 = getAcademyLessonById('house-cracking-doublers');
  const wrongCrack = evaluateCheckpointAction(l11.checkpoints[0], { type: 'crack', seat: 0, crack: false });
  assert.equal(wrongCrack.ok, false);

  const l14 = getAcademyLessonById('house-unknown-card-under');
  const wrongUnder = evaluateCheckpointAction(l14.checkpoints[2], {
    type: 'call',
    seat: 0,
    option: {
      type: 'call',
      suit: 'spades',
      rank: 'A',
      cardId: 'A-spades',
      label: 'Call A♠ (Unknown)',
      description: '',
      isUnknown: true,
      underCardId: 'K-diamonds',
    },
  });
  assert.equal(wrongUnder.ok, false);
  assert.ok(/7♣/.test(wrongUnder.feedback));

  const l16 = getAcademyLessonById('house-blitz');
  const pickWithoutBlitz = evaluateCheckpointAction(l16.checkpoints[0], {
    type: 'pick',
    seat: 0,
    pick: true,
  });
  assert.equal(pickWithoutBlitz.ok, false);
  assert.ok(/Blitz & Pick/i.test(pickWithoutBlitz.feedback));
  const passOnBlitz = evaluateCheckpointAction(l16.checkpoints[0], {
    type: 'pick',
    seat: 0,
    pick: false,
  });
  assert.equal(passOnBlitz.ok, false);
  assert.ok(/High Queens/i.test(passOnBlitz.feedback));
  const blitzOk = evaluateCheckpointAction(l16.checkpoints[0], {
    type: 'pick',
    seat: 0,
    pick: true,
    blitz: 'high-queens',
  });
  assert.equal(blitzOk.ok, true);

  // Wrong play-card with no matching rule uses defaultWrongFeedback
  const defaultWrong = evaluateCheckpointAction(l1.checkpoints[0], { type: 'play-card', seat: 0, cardId: '9-hearts' });
  assert.equal(defaultWrong.ok, false);
  assert.equal(defaultWrong.feedback, l1.checkpoints[0].defaultWrongFeedback);

  // Wrong action type mismatch
  const mismatch = evaluateCheckpointAction(cp1, { type: 'pick', seat: 0, pick: true });
  assert.equal(mismatch.ok, false);

  // getExpectedGameAction returns null when play-card checkpoint checked outside playing phase
  const wrongPhaseState = createAcademyLessonState(l4);
  assert.equal(getExpectedGameAction(l1.checkpoints[0], wrongPhaseState, 0), null);
});

test('lesson lookup, legacy migration, players, and post-trick notes work cleanly', () => {
  assert.equal(getAcademyLessonById(null).id, 'basics-tricks-and-points');
  assert.equal(getAcademyLessonById('deck-points').id, 'basics-tricks-and-points');
  assert.equal(getAcademyLessonById('nonexistent').id, 'basics-tricks-and-points');

  assert.equal(getNextAcademyLesson('basics-tricks-and-points')?.id, 'basics-trump-power');
  assert.equal(getNextAcademyLesson('house-three-player')?.id, 'house-blitz');
  assert.equal(getNextAcademyLesson('house-blitz')?.id, 'house-no-ace-no-face-no-trump');
  assert.equal(getNextAcademyLesson('house-no-ace-no-face-no-trump'), null);
  assert.equal(getNextAcademyLesson('missing'), null);

  assert.deepEqual(
    normalizeCompletedLessonIds([
      'deck-points',
      'trump-order',
      'follow-suit',
      'pick-bury-call',
      'schmear-scoring',
      'basics-tricks-and-points',
      'bad-id',
      99,
    ]),
    [
      'basics-tricks-and-points',
      'basics-trump-power',
      'basics-follow-suit',
      'core-pick-bury-call',
      'tactics-schmearing',
    ],
  );
  assert.deepEqual(normalizeCompletedLessonIds('not-an-array'), []);
  assert.equal(Object.keys(LEGACY_LESSON_ID_MAP).length, 5);

  assert.equal(getFirstUncompletedLesson([]).id, 'basics-tricks-and-points');
  assert.equal(getFirstUncompletedLesson(['deck-points']).id, 'basics-trump-power');
  assert.equal(getFirstUncompletedLesson(ACADEMY_LESSON_IDS).id, 'basics-tricks-and-points');

  const p5 = createAcademyPlayers(5);
  assert.equal(p5.length, 5);
  assert.equal(p5[0].name, 'You');
  assert.equal(p5[0].isHuman, true);
  assert.equal(p5[0].seatType, 'local-human');
  assert.equal(p5[1].isHuman, false);

  const customState = createAcademyLessonState(getAcademyLessonById('basics-tricks-and-points'), p5);
  assert.equal(customState.players[0].isHuman, true);
  assert.equal(customState.players[1].seat, 1);

  const l1 = getAcademyLessonById('basics-tricks-and-points');
  assert.ok(getPostTrickNote(l1, 1));
  assert.equal(getPostTrickNote(l1, 99), null);
  const l3 = getAcademyLessonById('basics-follow-suit');
  assert.equal(getPostTrickNote(l3, 1), null);

  // Scripted bot lookup respects seat & passedCount mismatch
  const l10 = getAcademyLessonById('house-leasters');
  const l10State = createAcademyLessonState(l10);
  assert.equal(getScriptedBotAction(l10, l10State, 1), null);
  assert.equal(getScriptedBotAction(l10, { ...l10State, passedSeats: [1, 2] }, 1), null);
  assert.equal(getScriptedBotAction(l10, l10State, 9), null);
});

test('getAcademyCardLockState locks non-recommended cards with explanatory reasons', () => {
  // 1. Not human turn -> unlocked
  const l1 = getAcademyLessonById('basics-tricks-and-points');
  const s1 = createAcademyLessonState(l1);
  const v1 = createPlayerView(s1, 0);
  const cp1 = findActiveCheckpoint(l1, s1, 0);
  assert.ok(cp1);
  const notMyTurn = getAcademyCardLockState({
    state: s1,
    viewerSeat: 0,
    guidedMode: true,
    isHumanTurn: false,
    activeCheckpoint: cp1,
    fallbackAdvice: null,
    legalPlayIds: v1.legalPlayIds,
    illegalPlayReasons: v1.illegalPlayReasons,
    isSelectingUnderCard: false,
  });
  assert.equal(notMyTurn.allowedCardIds, null);
  assert.deepEqual(notMyTurn.blockedReasons, {});

  // 2. Scripted play-card checkpoint (Lesson 1): only A-clubs allowed; 7-clubs gets tailored reason; trump keeps rule reason
  const lock1 = getAcademyCardLockState({
    state: s1,
    viewerSeat: 0,
    guidedMode: true,
    isHumanTurn: true,
    activeCheckpoint: cp1,
    fallbackAdvice: null,
    legalPlayIds: v1.legalPlayIds,
    illegalPlayReasons: v1.illegalPlayReasons,
    isSelectingUnderCard: false,
  });
  assert.deepEqual(Array.from(lock1.allowedCardIds ?? []), ['A-clubs']);
  assert.ok(/7♣/.test(lock1.blockedReasons['7-clubs'] ?? ''), '7-clubs should explain why not to play it');
  for (const card of s1.hands[0]) {
    if (card.id !== 'A-clubs') {
      assert.ok(lock1.blockedReasons[card.id], `Missing blocked reason for ${card.id}`);
      if (v1.illegalPlayReasons[card.id]) {
        assert.equal(lock1.blockedReasons[card.id], v1.illegalPlayReasons[card.id]);
      }
    }
  }

  // 3. Free Play mode (guidedMode: false): all legal plays unlocked, only rule-illegal reasons kept
  const free1 = getAcademyCardLockState({
    state: s1,
    viewerSeat: 0,
    guidedMode: false,
    isHumanTurn: true,
    activeCheckpoint: cp1,
    fallbackAdvice: null,
    legalPlayIds: v1.legalPlayIds,
    illegalPlayReasons: v1.illegalPlayReasons,
    isSelectingUnderCard: false,
  });
  assert.deepEqual(free1.allowedCardIds, v1.legalPlayIds);
  assert.deepEqual(free1.blockedReasons, v1.illegalPlayReasons);

  // 4. Scripted play-card checkpoint with acceptedCardIds
  const acceptedCp = {
    ...cp1,
    expected: { type: 'play-card' as const, cardId: 'A-clubs' as const, acceptedCardIds: ['7-clubs' as const] },
  };
  const lockAccepted = getAcademyCardLockState({
    state: s1,
    viewerSeat: 0,
    guidedMode: true,
    isHumanTurn: true,
    activeCheckpoint: acceptedCp,
    fallbackAdvice: null,
    legalPlayIds: v1.legalPlayIds,
    illegalPlayReasons: v1.illegalPlayReasons,
    isSelectingUnderCard: false,
  });
  assert.ok(lockAccepted.allowedCardIds?.has('A-clubs'));
  assert.ok(lockAccepted.allowedCardIds?.has('7-clubs'));
  assert.equal(lockAccepted.allowedCardIds?.size, 2);

  // 5. Scripted bury checkpoint (Lesson 4): only 10-spades & K-spades allowed; 7-hearts gets rule feedback; trumps get keep-trump note
  const l4 = getAcademyLessonById('core-pick-bury-call');
  let s4 = createAcademyLessonState(l4);
  s4 = dispatchGameAction(s4, { type: 'pick', seat: 0, pick: true });
  const cp4Bury = findActiveCheckpoint(l4, s4, 0);
  assert.ok(cp4Bury && cp4Bury.expected.type === 'bury');
  const v4 = createPlayerView(s4, 0);
  const lock4Bury = getAcademyCardLockState({
    state: s4,
    viewerSeat: 0,
    guidedMode: true,
    isHumanTurn: true,
    activeCheckpoint: cp4Bury,
    fallbackAdvice: null,
    legalPlayIds: v4.legalPlayIds,
    illegalPlayReasons: v4.illegalPlayReasons,
    isSelectingUnderCard: false,
  });
  assert.equal(lock4Bury.allowedCardIds?.size, 2);
  assert.ok(lock4Bury.allowedCardIds?.has('10-spades'));
  assert.ok(lock4Bury.allowedCardIds?.has('K-spades'));
  assert.ok(/7♥/.test(lock4Bury.blockedReasons['7-hearts'] ?? ''));
  assert.ok(/Keep trump/i.test(lock4Bury.blockedReasons['Q-clubs'] ?? ''));

  // Free Play burying stays unlocked
  const free4Bury = getAcademyCardLockState({
    state: s4,
    viewerSeat: 0,
    guidedMode: false,
    isHumanTurn: true,
    activeCheckpoint: cp4Bury,
    fallbackAdvice: null,
    legalPlayIds: v4.legalPlayIds,
    illegalPlayReasons: v4.illegalPlayReasons,
    isSelectingUnderCard: false,
  });
  assert.equal(free4Bury.allowedCardIds, null);

  // 6. Calling Unknown Card Under (Lesson 14): only 7-clubs allowed in Guided Mode; trump blocked with rule reason
  const l14 = getAcademyLessonById('house-unknown-card-under');
  let s14 = createAcademyLessonState(l14);
  s14 = dispatchGameAction(s14, { type: 'pick', seat: 0, pick: true });
  s14 = dispatchGameAction(s14, { type: 'bury', seat: 0, cardIds: ['A-clubs', '10-clubs'] });
  const cp14Call = findActiveCheckpoint(l14, s14, 0);
  assert.ok(cp14Call && cp14Call.expected.type === 'call');
  const v14 = createPlayerView(s14, 0);
  const lock14Under = getAcademyCardLockState({
    state: s14,
    viewerSeat: 0,
    guidedMode: true,
    isHumanTurn: true,
    activeCheckpoint: cp14Call,
    fallbackAdvice: null,
    legalPlayIds: v14.legalPlayIds,
    illegalPlayReasons: v14.illegalPlayReasons,
    isSelectingUnderCard: true,
  });
  assert.deepEqual(Array.from(lock14Under.allowedCardIds ?? []), ['7-clubs']);
  assert.ok(/fail cards/i.test(lock14Under.blockedReasons['Q-clubs'] ?? ''));
  assert.ok(/7♣/.test(lock14Under.blockedReasons['K-diamonds'] ?? '') || /fail cards/i.test(lock14Under.blockedReasons['K-diamonds'] ?? ''));

  // Free Play Card Under selection allows all non-trump fail cards
  const free14Under = getAcademyCardLockState({
    state: s14,
    viewerSeat: 0,
    guidedMode: false,
    isHumanTurn: true,
    activeCheckpoint: cp14Call,
    fallbackAdvice: null,
    legalPlayIds: v14.legalPlayIds,
    illegalPlayReasons: v14.illegalPlayReasons,
    isSelectingUnderCard: true,
  });
  assert.ok(free14Under.allowedCardIds?.has('7-clubs'));
  assert.ok(!free14Under.allowedCardIds?.has('Q-clubs'));
  assert.ok(/fail cards/i.test(free14Under.blockedReasons['Q-clubs'] ?? ''));

  // 7. Post-checkpoint live fallback play in Guided Mode locks non-recommended legal cards with explanations
  let sFallback = dispatchGameAction(s1, { type: 'play-card', seat: 0, cardId: 'A-clubs' });
  let guard = 0;
  while (sFallback.phase !== 'hand-over' && guard < 120) {
    guard++;
    if (sFallback.phase === 'trick-over') {
      sFallback = dispatchGameAction(sFallback, { type: 'advance-trick' });
      continue;
    }
    if (sFallback.turnSeat === 0) {
      const cp = findActiveCheckpoint(l1, sFallback, 0);
      if (!cp && sFallback.phase === 'playing') {
        const fbAdvice = getStrategicAdvice(sFallback, 0);
        const vFb = createPlayerView(sFallback, 0);
        if (fbAdvice?.recommendedAction?.type === 'play' && vFb.legalPlayIds.size > 1) {
          const lockFb = getAcademyCardLockState({
            state: sFallback,
            viewerSeat: 0,
            guidedMode: true,
            isHumanTurn: true,
            activeCheckpoint: null,
            fallbackAdvice: fbAdvice,
            legalPlayIds: vFb.legalPlayIds,
            illegalPlayReasons: vFb.illegalPlayReasons,
            isSelectingUnderCard: false,
          });
          assert.ok(lockFb.allowedCardIds?.has(fbAdvice.recommendedAction.cardId));
          for (const card of sFallback.hands[0]) {
            if (!lockFb.allowedCardIds?.has(card.id)) {
              assert.ok(
                (lockFb.blockedReasons[card.id] ?? '').length > 0,
                `Fallback missing blocked reason for ${card.id}`,
              );
            }
          }
          break;
        }
      }
      sFallback = dispatchGameAction(
        sFallback,
        cp ? getExpectedGameAction(cp, sFallback, 0)! : pickBotAction(sFallback, 0),
      );
      continue;
    }
    const scripted = getScriptedBotAction(l1, sFallback, sFallback.turnSeat);
    sFallback = dispatchGameAction(sFallback, scripted ?? pickBotAction(sFallback, sFallback.turnSeat));
  }
  assert.ok(guard < 120);
});
