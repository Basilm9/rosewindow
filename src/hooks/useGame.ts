import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { Game } from '../engine/game'
import type { PlacementViolation } from '../engine/errors'
import type { BeamPath } from '../engine/beamTracer'
import type { ScoreLine } from '../engine/scoreCalculator'
import type { CellConstraint, Position } from '../engine/types'
import { statePath } from '@controller/gameStatechart'
import type { GameStatechartEvent } from '@controller/gameStatechart'
import { GameController } from '@controller/GameController'
import type { GameSnapshot } from '@controller/GameController'
import { BeamAnimationController } from '@controller/BeamAnimationController'
import { fastForward } from '../dev/autoPlayer'
import { sfx } from '../dev/sfx'
import { replaySession } from './runSession'
import { RunRecorder } from '../progression/RunRecorder'
import type { RunSession } from './runSession'

export interface UseGameResult {
  game: Game
  snapshot: GameSnapshot
  send: (event: GameStatechartEvent) => void
  /** Bumped on every engine event; belt-and-braces reactivity alongside machine transitions. */
  eventCount: number
  seed: number
  /** Per-cell violation for the held die (null = legal). Presentational only. */
  legalPreview: Map<string, PlacementViolation | null>
  /** The latest rejected placement; `expected` names the printed demand when the violation is a demand mismatch. */
  rejection: { position: Position; kind: string; expected?: CellConstraint; key: number } | null
  lastPlaced: { position: Position; key: number } | null
  /** The die the beam just struck (for the strike flash/pop). */
  lastLit: { position: Position; key: number } | null
  /** Increments when a big round score should shake the screen. */
  shakeKey: number
  /** Round number when a forfeit last occurred (for the notice banner). */
  forfeitNotice: number | null
  /** The beam path currently animating (or settled) over the board. */
  beam: { path: BeamPath; key: number } | null
  /** Cells whose glass the beam has lit, keyed "row,col". */
  litCells: ReadonlySet<string>
  /** True while the beam animation is running (machine gated in illuminate). */
  animating: boolean
  /** The machine's illuminate gate calls this when the beam animation finishes. */
  onBeamDone: () => void
  /** Plays each beam; the board's beam layer draws its steps. */
  beamPlayback: BeamAnimationController
  /** Running tally of the beam currently animating: points so far and the live multiplier. */
  beamRun: { points: number; multiplier: number; strikes: number }
  /** The round the beam just finished scoring, shown as a celebration burst. */
  roundBurst: { round: number; delta: number; key: number } | null
  /** Objective points the window would earn right now (engine scorer, presentation only). */
  objectiveLines: readonly ScoreLine[]
}

export function cellKey(position: Position): string {
  return `${position.row},${position.col}`
}

/**
 * Wires one seeded `Game` (the model) to its machine (the flow) and React.
 *
 * Seeded demo mode via URL: `?seed=3` chooses the seed; `&round=N` (N up to 9)
 * fast-forwards with the dev auto-player so any board state is reproducible —
 * the property that makes screenshots deterministic for agents and humans.
 */
export function useGame(session?: RunSession): UseGameResult {
  const params = useMemo(() => new URLSearchParams(window.location.search), [])
  const rawSeed = session?.seed ?? Number(params.get('seed') ?? '3')
  const seed = Number.isFinite(rawSeed) ? Math.trunc(rawSeed) >>> 0 : 3
  const rawRound = session?.targetRound ?? Number(params.get('round') ?? '1')
  const targetRound = Number.isFinite(rawRound) ? Math.min(9, Math.max(1, Math.trunc(rawRound))) : 1

  const initialActions = useRef(session?.actions ?? [])
  // Records every action that took effect (GameController's onAction); refusals are never stored.
  const [recorder] = useState(() => {
    if (!session) return null
    const runRecorder = new RunRecorder()
    runRecorder.begin({ ...session, actions: [...initialActions.current] })
    return runRecorder
  })
  const game = useMemo(
    () =>
      initialActions.current.length > 0
        ? replaySession(seed, initialActions.current)
        : fastForward(seed, targetRound),
    [seed, targetRound],
  )

  const [eventCount, setEventCount] = useState(0)
  const [rejection, setRejection] = useState<UseGameResult['rejection']>(null)
  const [lastPlaced, setLastPlaced] = useState<UseGameResult['lastPlaced']>(null)
  const [beam, setBeam] = useState<UseGameResult['beam']>(null)
  const [litCells, setLitCells] = useState<ReadonlySet<string>>(new Set())
  const [lastLit, setLastLit] = useState<UseGameResult['lastLit']>(null)
  const [shakeKey, setShakeKey] = useState(0)
  const [forfeitNotice, setForfeitNotice] = useState<number | null>(null)
  const [beamRun, setBeamRun] = useState<UseGameResult['beamRun']>({
    points: 0,
    multiplier: 1,
    strikes: 0,
  })
  const [roundBurst, setRoundBurst] = useState<UseGameResult['roundBurst']>(null)
  const pendingRound = useRef<{ round: number; delta: number } | null>(null)
  const flashKey = useRef(0)
  const beamKey = useRef(0)

  // The beam controller reports completion through this ref, so it always runs the latest onBeamDone.
  const onBeamDoneRef = useRef<() => void>(() => {})
  // One pair of controllers per game: a new game (another seed) gets new controllers.
  const makeControllers = (forGame: Game) => ({
    game: forGame,
    controller: new GameController(forGame, { onAction: (action) => recorder?.record(action) }),
    beamController: new BeamAnimationController(forGame, () => onBeamDoneRef.current(), {
      reducedMotion:
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches,
    }),
  })
  const [owned, setOwned] = useState(() => makeControllers(game))
  let { controller, beamController } = owned
  if (owned.game !== game) {
    const next = makeControllers(game)
    setOwned(next)
    controller = next.controller
    beamController = next.beamController
  }
  useEffect(() => {
    controller.start()
    return () => controller.stop()
  }, [controller])
  const subscribe = useCallback((listener: () => void) => controller.subscribe(listener), [controller])
  const getSnapshot = useCallback(() => controller.getSnapshot(), [controller])
  const snapshot = useSyncExternalStore(subscribe, getSnapshot)
  const send = useCallback(
    (event: GameStatechartEvent) => {
      if (event.type === 'BEAM_ANIMATION_DONE') {
        controller.beamAnimationDone()
        return
      }
      if (
        event.type === 'CHOOSE_PATTERN' ||
        event.type === 'SELECT_DIE' ||
        event.type === 'PLACE_DIE' ||
        event.type === 'CANCEL_SELECTION' ||
        event.type === 'REFRESH_DRAFT'
      )
        controller.dispatch(event)
    },
    [controller],
  )

  const path = statePath(snapshot)
  const animating = path === 'round.illuminate'

  // The machine guards illegal placements before the engine sees them, so its
  // context is the authoritative rejection source for the view.
  const machineRejection = snapshot.context.lastRejection
  useEffect(() => {
    if (machineRejection !== null) {
      flashKey.current += 1
      setRejection({
        position: machineRejection.position,
        kind: machineRejection.violation.kind,
        ...(machineRejection.violation.kind === 'constraintMismatch'
          ? { expected: machineRejection.violation.expected }
          : {}),
        key: flashKey.current,
      })
      sfx.reject()
    }
  }, [machineRejection])

  // Forfeit notices display for a few seconds, then fade from attention.
  useEffect(() => {
    if (forfeitNotice === null) return
    const t = setTimeout(() => setForfeitNotice(null), 3500)
    return () => clearTimeout(t)
  }, [forfeitNotice])

  useEffect(() => {
    return game.subscribe((event) => {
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
  }, [game])

  const onBeamDone = useCallback(() => {
    const scored = pendingRound.current
    if (scored !== null) {
      pendingRound.current = null
      flashKey.current += 1
      setRoundBurst({ ...scored, key: flashKey.current })
      sfx.roundScored(scored.delta)
      if (scored.delta >= 25) setShakeKey((k) => k + 1)
    }
    send({ type: 'BEAM_ANIMATION_DONE' })
  }, [send])

  onBeamDoneRef.current = onBeamDone

  // The beam controller plays every traced beam; this listener mirrors it into the
  // board's beam state, the running tally and the lit glass. A run restored onto a
  // blocked draft illuminated before anything listened: recover() replays its beam.
  // Pausing the run pauses the beam (FR-17.1).
  useEffect(() => {
    const removeListener = beamController.addPlaybackListener({
      onStart: (path) => {
        beamKey.current += 1
        setBeam({ path: path.toData(), key: beamKey.current })
        setBeamRun({ points: 0, multiplier: 1, strikes: 0 })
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
    })
    const detach = beamController.attach()
    if (controller.statePath === 'round.illuminate') beamController.recover()
    let paused = false
    const unsubscribe = controller.subscribe(() => {
      const nowPaused = controller.statePath === 'paused'
      if (nowPaused && !paused) beamController.pause()
      if (!nowPaused && paused) beamController.resume()
      paused = nowPaused
    })
    return () => {
      unsubscribe()
      detach()
      removeListener()
      beamController.dispose()
    }
  }, [beamController, controller])

  /**
   * Hover-preview legality, computed from the engine's PURE validator for
   * presentation only — enforcement always happens in the machine guard.
   * Deliberately recomputed every render: selection emits no engine event, so a
   * memo would go stale exactly when the hand changes.
   */
  const legalPreview = new Map(controller.legalPreview())

  const objectiveLines = controller.objectiveLines()

  return {
    game,
    snapshot,
    send,
    eventCount,
    seed,
    legalPreview,
    rejection,
    lastPlaced,
    lastLit,
    shakeKey,
    forfeitNotice,
    beam,
    litCells,
    animating,
    onBeamDone,
    beamPlayback: beamController,
    beamRun,
    roundBurst,
    objectiveLines,
  }
}

/** @deprecated Moved to `@controller/gameStatechart`; removed in prompt 59. */
export { statePath }
