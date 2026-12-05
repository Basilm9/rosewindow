import { useCallback, useEffect, useRef, useState } from 'react'
import { useTutorial } from '@view/hooks/useTutorial'
import type { GameFeedback, GameReadModel } from '@controller/GameController'
import type { BeamRun } from '@controller/BeamAnimationController'
import type {
  CellConstraint,
  ColorConstraint,
  GameEvent,
  LegacyBeamPathData,
  OpenConstraint,
  Position,
  ValueConstraint,
} from '@model'
import type { LevelProgress, RecordOutcome, RunSession } from '@progression'
import { useModelEvents } from '@mvc/react/useModelEvents'
import { sfx } from '@util/sfx'
import { useBeamController, useGameController, useGameSnapshot } from './gameControllerHooks'
import { useControllerView } from './useControllerView'
import { GlassBoard } from './GlassBoard'
import { DraftPool } from './DraftPool'
import { GoalDetails, Objectives } from './Objectives'
import { ScorePanel } from './ScorePanel'
import SetupScreen from './SetupScreen'
import { GameOverScreen } from './GameOverScreen'
import { TutorialOverlay } from './TutorialOverlay'
import { PauseMenu, RulesContent, Sheet } from './Menus'
import { RoundBanner, RoundBurst, Shards } from './Fx'
import { dieLabel } from './palette'
import { Icon } from './Icon'

/** Placement rejections in plain words: what went wrong and what to do instead. */
const FRIENDLY_ERRORS: Record<string, string> = {
  illegalFirstPlacement: 'Start at the edge. Your first die goes on the outer ring.',
  disconnectedPlacement: 'Keep the glass connected. Touch another die, even at a corner.',
  adjacencyViolation: 'Neighbors clash. Side-by-side dice need a different color and number.',
  constraintMismatch: 'This pane only takes its printed color or number.',
  cellOccupied: 'That pane already has glass. Pick an empty one.',
}

/**
 * The message for a rejection. A demand mismatch names the demand that was broken,
 * color or value, so each placement law reads differently (FR-4.11).
 */
function rejectionMessage(rejection: { kind: string; expected?: CellConstraint }): string {
  const demand = rejection.expected as ColorConstraint | ValueConstraint | OpenConstraint | undefined
  if (rejection.kind === 'constraintMismatch' && demand?.kind === 'color') {
    return `Wrong color. This pane only takes ${demand.color} glass.`
  }
  if (rejection.kind === 'constraintMismatch' && demand?.kind === 'value') {
    return `Wrong number. This pane only takes a ${demand.value}.`
  }
  return FRIENDLY_ERRORS[rejection.kind] ?? 'That pane won’t take this die. Try a glowing one.'
}

type Overlay = 'pause' | 'rules' | 'goals' | null

/** Key of a cell, `"row,col"`. */
function cellKey(position: Position): string {
  return `${position.row},${position.col}`
}

/** The empty running tally of a beam. */
const NO_RUN: BeamRun = { points: 0, multiplier: 1, strikes: 0 }

export function GameScreen({
  session,
  level,
  levels,
  achievementTitles,
  best,
  rewards,
  onComplete,
  onRestart,
  onNew,
  onDaily,
  onShare,
}: {
  session: RunSession
  level: number
  /** Level progress before and after this run's XP, for the results screen. */
  levels: { readonly before: LevelProgress; readonly after: LevelProgress }
  /** Titles of the achievements this run unlocked. */
  achievementTitles: readonly string[]
  best: number
  rewards: RecordOutcome | null
  onComplete: (game: GameReadModel, session: RunSession) => void
  onRestart: () => void
  onNew: () => void
  onDaily: () => void
  onShare: (game: GameReadModel) => void
}) {
  const controller = useGameController()
  const beamController = useBeamController()
  const snapshot = useGameSnapshot()
  const game = controller.game
  // While paused the board behind the menu must not change: the paths come from viewPath.
  const path = controller.viewPath
  const animating = path === 'round.illuminate'
  const tutorial = useTutorial(game, path, session.tutorial)
  const done = snapshot.status === 'done'
  const [overlay, setOverlay] = useState<Overlay>(null)
  const [heldIndex, setHeldIndex] = useState<number | null>(null)
  const closeOverlay = useCallback(() => setOverlay(null), [])

  // The pause menu and the rules sheet suspend the run (FR-17.1); closing resumes it.
  useEffect(() => {
    if (overlay === 'pause' || overlay === 'rules') controller.pause()
    else controller.resume()
  }, [overlay, controller])

  // Presentation state, driven by model events, controller feedback and beam playback.
  const [, setEventCount] = useState(0)
  const [rejection, setRejection] = useState<{
    position: Position
    kind: string
    expected?: CellConstraint
    key: number
  } | null>(null)
  const [lastPlaced, setLastPlaced] = useState<{ position: Position; key: number } | null>(null)
  const [lastLit, setLastLit] = useState<{ position: Position; key: number } | null>(null)
  const [beam, setBeam] = useState<{ path: LegacyBeamPathData; key: number } | null>(null)
  const [litCells, setLitCells] = useState<ReadonlySet<string>>(new Set())
  const [beamRun, setBeamRun] = useState<BeamRun>(NO_RUN)
  const [shakeKey, setShakeKey] = useState(0)
  const [forfeitNotice, setForfeitNotice] = useState<number | null>(null)
  // Round-result burst over the board, set in the same update that leaves the beam gate.
  const [burst, setBurst] = useState<{ round: number; delta: number; key: number } | null>(null)
  const pendingRound = useRef<{ round: number; delta: number } | null>(null)
  const flashKey = useRef(0)
  const beamKey = useRef(0)

  // Model events: the old engine subscription, now through useModelEvents.
  useModelEvents(controller.getModel(), (event: GameEvent) => {
    setEventCount((c) => c + 1)
    switch (event.kind) {
      case 'diePlaced':
        flashKey.current += 1
        setLastPlaced({ position: event.position, key: flashKey.current })
        setRejection(null)
        sfx.place()
        break
      case 'roundForfeited':
        setForfeitNotice(event.round)
        break
      case 'roundScored':
        pendingRound.current = { round: event.round, delta: event.delta }
        break
    }
  })

  // Controller feedback: only a refused placement (it has a position) shows a toast.
  useControllerView(controller, (feedback: GameFeedback) => {
    if (feedback.position === undefined) return
    flashKey.current += 1
    const violation = feedback.violation
    setRejection({
      position: feedback.position,
      kind: feedback.kind,
      ...(violation?.kind === 'constraintMismatch' ? { expected: violation.expected } : {}),
      key: flashKey.current,
    })
    sfx.reject()
  })

  // Beam playback: the board's beam, the running tally and the lit glass.
  useEffect(
    () =>
      beamController.addPlaybackListener({
        onStart: (path) => {
          beamKey.current += 1
          setBeam({ path: path.toData(), key: beamKey.current })
          setBeamRun(NO_RUN)
        },
        onStep: (step, run) => {
          if (step.segment.die === null) return
          setBeamRun(run)
          setLitCells((prev) => {
            const next = new Set(prev)
            next.add(cellKey(step.segment.position))
            return next
          })
          flashKey.current += 1
          setLastLit({ position: step.segment.position, key: flashKey.current })
        },
        onSettled: () => {},
      }),
    [beamController],
  )

  // Leaving the beam gate: celebrate the round the beam just scored.
  useEffect(() => {
    let previous = controller.viewPath
    return controller.subscribe(() => {
      const now = controller.viewPath
      if (previous === 'round.illuminate' && now !== 'round.illuminate') {
        const scored = pendingRound.current
        if (scored !== null) {
          pendingRound.current = null
          flashKey.current += 1
          setBurst({ ...scored, key: flashKey.current })
          sfx.roundScored(scored.delta)
          if (scored.delta >= 25) setShakeKey((k) => k + 1)
        }
      }
      previous = now
    })
  }, [controller])

  // Forfeit notices display for a few seconds, then fade from attention.
  useEffect(() => {
    if (forfeitNotice === null) return
    const t = setTimeout(() => setForfeitNotice(null), 3500)
    return () => clearTimeout(t)
  }, [forfeitNotice])

  const completed = useRef(false)
  useEffect(() => {
    if (done && !completed.current) {
      completed.current = true
      onComplete(game, session)
    }
  }, [done, game, session, onComplete])

  // Screen shake on big rounds.
  const [shaking, setShaking] = useState(false)
  useEffect(() => {
    if (!shakeKey) return
    setShaking(true)
    const timer = setTimeout(() => setShaking(false), 480)
    return () => clearTimeout(timer)
  }, [shakeKey])

  // The burst shows for 1.5 s.
  useEffect(() => {
    if (burst === null) return
    const timer = setTimeout(() => setBurst(null), 1500)
    return () => clearTimeout(timer)
  }, [burst])

  // "Round N" ribbon whenever a fresh round opens for play. It waits for the round-score burst
  // to clear (round 1: at once) and then shows for its full 1.5 s, every round (F-05, FR-5.1).
  const round = animating ? game.roundScores.length : game.round
  const playing = path === 'round.draft' || path === 'round.place'
  // The round and its light direction are read together when the ribbon opens (F-06): a round can
  // forfeit while its ribbon is still up, and the model then already holds the next round's entry.
  const [banner, setBanner] = useState<{ round: number; direction: string } | null>(null)
  const bannerFor = useRef(0)
  useEffect(() => {
    if (!playing || done || burst !== null || bannerFor.current === game.round) return
    bannerFor.current = game.round
    setBanner({ round: game.round, direction: game.currentEntry.direction.name })
    sfx.roundStart()
  }, [playing, done, burst, game.round, game.currentEntry])
  useEffect(() => {
    if (banner === null) return
    const timer = setTimeout(() => setBanner(null), 1500)
    return () => clearTimeout(timer)
  }, [banner])

  // Rejection toast, visible for a moment after each refused placement.
  const [errorShown, setErrorShown] = useState<{ kind: string; message: string; key: number } | null>(null)
  useEffect(() => {
    if (rejection === null) return
    setErrorShown({ kind: rejection.kind, message: rejectionMessage(rejection), key: rejection.key })
    const timer = setTimeout(() => setErrorShown(null), 2600)
    return () => clearTimeout(timer)
  }, [rejection])
  useEffect(() => {
    if (lastPlaced !== null) setErrorShown(null)
  }, [lastPlaced])

  // The results slide in as soon as the run ends, over the final round's burst (the behaviour the
  // game has always shown: the burst used to arrive one render after the end, so its 1.3 s wait
  // never applied).
  const [showResults, setShowResults] = useState(false)
  useEffect(() => {
    if (!done) return
    const timer = setTimeout(() => setShowResults(true), 0)
    return () => clearTimeout(timer)
  }, [done])

  const legalPreview = controller.legalPreview()
  const objectiveLines = controller.objectiveLines()

  const hand = game.hand
  const heldSlot = hand === null ? null : heldIndex
  const liveScore = animating
    ? game.totalScore - (game.roundScores.at(-1) ?? 0) + beamRun.points
    : game.totalScore

  const coach = tutorial.active && !done && (
    <TutorialOverlay
      step={tutorial.step}
      showNext={tutorial.showNext}
      onNext={tutorial.next}
      onSkip={tutorial.skip}
    />
  )

  const sheets = (
    <>
      {overlay === 'pause' && (
        <PauseMenu
          mode={session.mode}
          seed={session.seed}
          patternName={game.window?.pattern.name}
          onResume={closeOverlay}
          onRules={() => setOverlay('rules')}
          onDaily={onDaily}
          onNew={onNew}
        />
      )}
      {overlay === 'rules' && (
        <Sheet title="How to play" onClose={closeOverlay} testId="rules-sheet">
          <RulesContent
            onReplayTutorial={() => {
              closeOverlay()
              tutorial.restart()
            }}
          />
        </Sheet>
      )}
      {overlay === 'goals' && (
        <Sheet title="Goals" onClose={closeOverlay} testId="goals-sheet">
          <p className="sheet__lede">These pay out when the window is finished. Points shown are what you’d get right now.</p>
          <GoalDetails game={game} lines={objectiveLines} />
        </Sheet>
      )}
    </>
  )

  if (path === 'setup')
    return (
      <div className="screen">
        <header className="hud hud--bare">
          <span />
          <span />
          <button
            type="button"
            className="icon-btn"
            aria-label="How to play"
            data-testid="setup-rules"
            onClick={() => setOverlay('rules')}
          >
            <Icon name="help" size={20} />
          </button>
        </header>
        <SetupScreen
          game={game}
          mode={session.mode}
          patternId={session.patternId}
          targetScore={session.targetScore}
          level={level}
          best={best}
          onChoose={(id) => controller.choosePattern(id)}
        />
        {coach && <div className="coach-dock coach-dock--bottom">{coach}</div>}
        {sheets}
      </div>
    )

  const prompt = animating
    ? 'The beam scores the window…'
    : hand !== null
      ? 'Tap a glowing pane'
      : 'Pick your glass'

  return (
    <div
      className={`screen screen--play ${animating ? 'screen--beam' : ''} ${shaking ? 'animate-shake-screen' : ''} ${done ? 'screen--done' : ''}`}
    >
      <ScorePanel
        game={game}
        score={liveScore}
        round={round}
        multiplier={animating ? beamRun.multiplier : null}
        onPause={() => setOverlay('pause')}
      />

      {!done && (
        <Objectives game={game} lines={objectiveLines} onOpen={() => setOverlay('goals')} />
      )}
      {coach && <div className="coach-dock">{coach}</div>}

      <main className="board-zone" aria-label="Your window">
        <GlassBoard
          game={game}
          legalPreview={legalPreview}
          rejection={rejection}
          lastPlaced={lastPlaced}
          lastLit={lastLit}
          beam={beam}
          litCells={litCells}
          animating={animating}
          onCellClick={(position) => {
            if (game.hand) controller.placeDie(position)
          }}
        />
        {burst !== null && (
          <>
            <RoundBurst key={burst.key} delta={burst.delta} big={burst.delta >= 25} />
            {burst.delta >= 25 && <Shards key={`s${burst.key}`} count={26} seed={burst.key} />}
          </>
        )}
        {banner !== null && burst === null && (
          <RoundBanner
            key={banner.round}
            round={banner.round}
            rounds={game.config.rounds}
            direction={banner.direction}
          />
        )}
      </main>

      {!done && (
        <footer className="deck">
          <div className="deck__prompt">
            <span className="prompt" data-testid="entry-hint" key={prompt}>
              {prompt}
            </span>
            <span className="place-pips" aria-label={`${game.placementsRemaining} left to place this round`}>
              {Array.from({ length: game.config.placementsPerRound }, (_, i) => (
                <span key={i} className={i < game.placementsRemaining && !animating ? 'on' : ''} />
              ))}
            </span>
          </div>
          <p className="sr-only" data-testid="draft-hint" role="status">
            {animating
              ? 'The beam scores the window…'
              : hand !== null
                ? `${dieLabel(hand)} in hand · choose a glowing pane`
                : 'Draft a die to begin your next move'}
          </p>
          <DraftPool
            game={game}
            statePath={path}
            heldIndex={heldSlot}
            canRefresh={controller.can({ type: 'REFRESH_DRAFT' })}
            canCancel={controller.can({ type: 'CANCEL_SELECTION' })}
            onPick={(die, slot) => {
              sfx.pickup()
              setHeldIndex(slot)
              controller.selectDie(die)
            }}
            onCancel={() => {
              sfx.putBack()
              controller.cancelSelection()
            }}
            onRefresh={() => {
              sfx.shuffle()
              controller.recast()
            }}
          />
        </footer>
      )}

      {errorShown !== null && !done && (
        <p
          key={errorShown.key}
          className="toast toast--bad"
          role="alert"
          data-testid="rejection-hint"
          data-error-kind={errorShown.kind}
        >
          {errorShown.message}
        </p>
      )}
      {forfeitNotice !== null && !done && (
        <p className="toast" role="status" data-testid="forfeit-banner">
          No die fit anywhere in round {forfeitNotice}. The beam still scores.
        </p>
      )}

      {showResults && (
        <GameOverScreen
          game={game}
          levels={levels}
          achievementTitles={achievementTitles}
          onRestart={onRestart}
          onNew={onNew}
          onDaily={onDaily}
          onShare={() => onShare(game)}
          rewards={rewards}
          targetScore={session.targetScore}
          mode={session.mode}
          preview={session.targetRound > 1}
        />
      )}
      {sheets}
    </div>
  )
}
