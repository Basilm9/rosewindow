import { useCallback, useEffect, useRef, useState } from 'react'
import { Game, createGameConfig } from '@model'
import { BeamAnimationController, GameController } from '@controller'
import type { GameReadModel } from '@controller'
import { ACHIEVEMENTS, ChallengeCodec, PlayerProfile, RunRecorder, getLevel } from '@progression'
import type { RecordOutcome, RunSession } from '@progression'
import { GameScreen } from './view/GameScreen'
import { GameControllerProvider } from './view/GameControllerContext'
import { RoseArt } from './view/RoseArt'
import { fastForward } from '@util/autoPlayer'

/** Friend challenges and the daily window. */
const codec = new ChallengeCodec()

/** Whether the viewer prefers reduced motion (NFR-5.6), read once. */
const REDUCED_MOTION =
  typeof window !== 'undefined' &&
  typeof window.matchMedia === 'function' &&
  window.matchMedia('(prefers-reduced-motion: reduce)').matches

/**
 * Builds a run's model and controllers. The game is restored by replaying the recorded actions
 * (never from a stored board), or fast-forwarded for the dev `round` demo. Every action that takes
 * effect is recorded; the beam controller reports completion to the game controller.
 *
 * @param session - The run.
 * @returns The game, both controllers and the recorder.
 */
function buildRun(session: RunSession) {
  const game =
    session.actions.length > 0
      ? (RunRecorder.restore({ seed: session.seed, actions: session.actions }) ??
        new Game(createGameConfig(session.seed)))
      : fastForward(session.seed, session.targetRound)
  const recorder = new RunRecorder()
  recorder.begin(session)
  const controller = new GameController(game, { onAction: (action) => recorder.record(action) })
  const beam = new BeamAnimationController(game, () => controller.beamAnimationDone(), {
    reducedMotion: REDUCED_MOTION,
  })
  return { controller, beam }
}

/**
 * One run: owns its controllers for its lifetime (keyed by the session id in `App`), starts and
 * stops them with the component (React StrictMode safe), replays a beam published before anything
 * listened, and pauses the beam with the run (FR-17.1).
 */
function Run(props: Omit<Parameters<typeof GameScreen>[0], never> & { session: RunSession }) {
  const [{ controller, beam }] = useState(() => buildRun(props.session))
  useEffect(() => {
    controller.start()
    const detach = beam.attach()
    if (controller.statePath === 'round.illuminate') beam.recover()
    let paused = controller.statePath === 'paused'
    const unsubscribe = controller.subscribe(() => {
      const nowPaused = controller.statePath === 'paused'
      if (nowPaused && !paused) beam.pause()
      if (!nowPaused && paused) beam.resume()
      paused = nowPaused
    })
    return () => {
      unsubscribe()
      detach()
      beam.dispose()
      controller.stop()
    }
  }, [controller, beam])
  return (
    <GameControllerProvider controller={controller} beam={beam}>
      <GameScreen {...props} />
    </GameControllerProvider>
  )
}

const TUTORIAL_KEY = 'rosewindow-tutorial'

/** Works on plain-http LAN addresses too, where crypto.randomUUID is unavailable. */
function newId(): string {
  const bytes = crypto.getRandomValues(new Uint32Array(2))
  return `${Date.now().toString(36)}-${bytes[0]!.toString(36)}${bytes[1]!.toString(36)}`
}

function newSession(overrides: Partial<RunSession> = {}): RunSession {
  return {
    id: newId(),
    seed: crypto.getRandomValues(new Uint32Array(1))[0]!,
    mode: 'free',
    targetRound: 1,
    tutorial: false,
    actions: [],
    ...overrides,
  }
}

function sessionFromUrl(): RunSession | null {
  const params = new URLSearchParams(window.location.search)
  if (params.has('challenge')) {
    const challenge = codec.decode(params.get('challenge') ?? '')
    return challenge ? newSession({ ...challenge, mode: 'challenge' }) : null
  }
  if (!params.has('seed') && !params.has('round') && params.get('tutorial') !== '1') return null
  const seed = Number(params.get('seed') ?? 3)
  const round = Number(params.get('round') ?? 1)
  return newSession({
    seed: Number.isFinite(seed) ? Math.trunc(seed) >>> 0 : 3,
    targetRound: Number.isFinite(round) ? Math.max(1, Math.min(9, Math.trunc(round))) : 1,
    tutorial: params.get('tutorial') === '1',
  })
}

function tutorialSeen(): boolean {
  try {
    return localStorage.getItem(TUTORIAL_KEY) === 'done'
  } catch {
    return true
  }
}

/**
 * Boot order, like any mobile game: a link's run, else the run you left, else a
 * fresh window (first launch starts the guided tutorial on the teaching seed).
 */
function bootSession(profile: PlayerProfile): RunSession {
  const fromUrl = sessionFromUrl()
  if (fromUrl) return fromUrl
  const saved = new RunRecorder().load()
  // A resumed first-run keeps coaching only until the tutorial is finished or skipped.
  if (saved) return { ...saved, tutorial: saved.tutorial && !tutorialSeen() }
  const firstRun = profile.totalRuns === 0 && !tutorialSeen()
  return firstRun ? newSession({ seed: 3, tutorial: true }) : newSession()
}

export default function App() {
  const [profile, setProfile] = useState(() => PlayerProfile.load())
  const profileRef = useRef(profile)
  const [session, setSession] = useState<RunSession>(() => bootSession(profileRef.current))
  const [toast, setToast] = useState('')
  const [rewards, setRewards] = useState<RecordOutcome | null>(null)

  useEffect(() => {
    if (!toast) return
    const timer = setTimeout(() => setToast(''), 3200)
    return () => clearTimeout(timer)
  }, [toast])

  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    if (params.has('challenge') && !codec.decode(params.get('challenge') ?? '')) {
      setToast('That challenge link is incomplete. Here’s a fresh window instead.')
      window.history.replaceState({}, '', window.location.pathname)
    }
  }, [])

  const updateProfile = useCallback((next: PlayerProfile) => {
    profileRef.current = next
    setProfile(next)
    if (!next.save()) setToast('Progress can’t be saved in this browser, so it resets on reload.')
  }, [])

  const start = useCallback((overrides: Partial<RunSession> = {}) => {
    const run = newSession(overrides)
    setRewards(null)
    const recorder = new RunRecorder()
    recorder.begin(run)
    recorder.save()
    setSession(run)
    window.history.replaceState({}, '', window.location.pathname)
  }, [])

  const complete = useCallback(
    (game: GameReadModel, run: RunSession) => {
      if (run.targetRound > 1 || !game.report || !game.window) return
      const result = profileRef.current.recordRun({
        id: run.id,
        seed: game.config.seed,
        patternId: game.window.pattern.id,
        mode: run.mode,
        score: game.report.total,
        beamTotal: game.report.beamTotal,
        completedAt: new Date().toISOString(),
      })
      if (result.recorded) {
        updateProfile(result.profile)
        setRewards(result)
        new RunRecorder().clear()
      }
    },
    [updateProfile],
  )

  const share = async (game: GameReadModel) => {
    if (!game.report || !game.window) return
    const challenge = codec.create({
      seed: session.seed,
      patternId: game.window.pattern.id,
      targetScore: game.report.total,
    })
    const url = codec.shareUrl(challenge, window.location.href)
    const text = `I lit ${game.report.total} on this Rose Window. Can you beat it?`
    try {
      if (navigator.share) {
        await navigator.share({ title: 'Rose Window', text, url })
        return
      }
      await navigator.clipboard.writeText(`${text} ${url}`)
      setToast('Challenge link copied. Send it to a friend.')
    } catch (error) {
      if ((error as DOMException)?.name === 'AbortError') return
      setToast('Couldn’t share from this browser. Try copying the page link instead.')
    }
  }

  const daily = () => {
    const today = codec.daily(new Date())
    start({ mode: 'daily', seed: today.seed, patternId: today.patternId })
  }

  return (
    <div className="app">
      <div className="backdrop" aria-hidden>
        <RoseArt className="backdrop__rose" />
        <div className="backdrop__motes">
          {Array.from({ length: 14 }, (_, i) => (
            <span key={i} style={{ ["--i" as string]: i }} />
          ))}
        </div>
      </div>
      <Run
        key={session.id}
        session={session}
        level={profile.level.level}
        levels={{ before: getLevel(profile.xp - (rewards?.xpEarned ?? 0)), after: profile.level }}
        achievementTitles={(rewards?.newAchievements ?? []).map(
          (id) => ACHIEVEMENTS.find((achievement) => achievement.id === id)?.title ?? id,
        )}
        best={profile.bestScore}
        rewards={rewards}
        onComplete={complete}
        onNew={() => start()}
        onDaily={daily}
        onRestart={() =>
          start(
            session.mode === 'free'
              ? {}
              : {
                  mode: session.mode,
                  seed: session.seed,
                  patternId: session.patternId,
                  targetScore: session.targetScore,
                },
          )
        }
        onShare={(game) => void share(game)}
      />
      {toast && (
        <div role="status" className="toast" data-testid="app-toast">
          {toast}
        </div>
      )}
    </div>
  )
}
