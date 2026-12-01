import { spawnSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/**
 * Packages, abstract classes, interfaces and the import rules of the UML generator (prompt 60).
 * Kept apart from uml.test.ts so the two files can change without touching each other.
 */

/** Spawning the generator can exceed Vitest's 5 s default on shared CI runners. */
const UML_TEST_TIMEOUT_MS = 30_000

interface Report {
  readonly status: number | null
  readonly stdout: string
  readonly diagram: string
}

/** Runs the generator of a temporary project, whatever its outcome. */
function spawnGenerator(root: string) {
  return spawnSync(process.execPath, [join(root, 'scripts/generate-uml.mjs')], {
    encoding: 'utf8',
    cwd: tmpdir(),
  })
}

/** A throw-away project with the real generator; `report` allows a failing exit status. */
function withProject(check: (root: string, report: () => Report) => void) {
  const root = mkdtempSync(join(tmpdir(), 'rosewindow-uml-rules-'))
  const project = fileURLToPath(new URL('../../', import.meta.url))
  try {
    mkdirSync(join(root, 'scripts'))
    mkdirSync(join(root, 'src'))
    writeFileSync(
      join(root, 'scripts/generate-uml.mjs'),
      readFileSync(join(project, 'scripts/generate-uml.mjs')),
    )
    symlinkSync(join(project, 'node_modules'), join(root, 'node_modules'), 'junction')
    writeFileSync(
      join(root, 'tsconfig.json'),
      JSON.stringify({ compilerOptions: { strict: true, target: 'ES2022' }, include: ['src'] }),
    )
    check(root, () => {
      const result = spawnGenerator(root)
      expect(result.stderr).toBe('')
      const diagram = readFileSync(join(root, 'docs/uml-class-diagram.md'), 'utf8')
      return { status: result.status, stdout: result.stdout, diagram }
    })
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

/** The diagram of a project whose generator run must succeed. */
function generated(report: () => Report): string {
  const result = report()
  expect(result.status).toBe(0)
  return result.diagram
}

/** Writes `src/<path>` in the temporary project, creating its folder. */
function write(root: string, path: string, code: string) {
  const file = join(root, 'src', path)
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, code)
}

/*
 * Test-design criterion for the cases below: one case per relationship kind the diagram
 * draws, and input-domain partitioning of the section 5 import rules (allowed, forbidden
 * package, forbidden library, type-only, forbidden global, legacy folder).
 */
describe('packages, abstract classes and interfaces', { timeout: UML_TEST_TIMEOUT_MS }, () => {
  it('U4 groups classes by package and marks an abstract parent', () => {
    withProject((root, report) => {
      write(root, 'mvc/AbstractModel.ts', 'export abstract class AbstractModel<E> { last?: E }')
      write(
        root,
        'model/Game.ts',
        `import { AbstractModel } from '../mvc/AbstractModel'
         export class ScoredEvent { readonly kind = 'scored' }
         export class Game extends AbstractModel<ScoredEvent> { readonly round = 1 }`,
      )
      const output = generated(report)
      expect(output).toContain('namespace mvc {')
      expect(output).toContain('namespace model {')
      expect(output.indexOf('namespace mvc')).toBeLessThan(output.indexOf('namespace model'))
      expect(output).toContain('<<abstract>>')
      expect(output).toContain('AbstractModel <|-- Game')
      expect(output).toContain('Game --> ScoredEvent : has')
      expect(output).toContain('class AbstractModel:::abstract')
      expect(output).toContain('**2 concrete production classes**')
    })
  })

  it('U5 draws an interface, its members and the class that realizes it', () => {
    withProject((root, report) => {
      write(
        root,
        'mvc/listener.ts',
        `export interface Listener { readonly label: string; modelChanged(event: string): void }
         export class Recorder implements Listener {
           readonly label = 'r'
           modelChanged(event: string): void { console.log(event) }
         }
         export class Hub { readonly listeners: Listener[] = [] }`,
      )
      const output = generated(report)
      expect(output).toMatch(/class Listener \{\s+<<interface>>\s+\+string label/)
      expect(output).toContain('+modelChanged(event) void')
      expect(output).toContain('Listener <|.. Recorder')
      expect(output).toContain('Hub --> Listener : has')
      expect(output).not.toContain('Recorder ..> Listener')
    })
  })
})

describe('import rules (MVC_RoseWindow.md section 5)', { timeout: UML_TEST_TIMEOUT_MS }, () => {
  it('U6 fails on a library and on a package the model may not import', () => {
    withProject((root, report) => {
      write(root, 'view/v.ts', 'export const v = 1')
      write(
        root,
        'model/bad.ts',
        `import { useState } from 'react'
import { v } from '../view/v'
export const bad = [useState, v]`,
      )
      const result = report()
      expect(result.status).toBe(1)
      expect(result.stdout).toContain('Import-rule violations: 2')
      expect(result.diagram).toContain("- src/model/bad.ts:1 model → react (import 'react')")
      expect(result.diagram).toContain("- src/model/bad.ts:2 model → view (import '../view/v')")
    })
  })

  it('U7 lets a view import model types but not model values', () => {
    withProject((root, report) => {
      // A model file with a class must be in MODEL_CONCERNS, hence a name from that table.
      write(root, 'model/Die.ts', 'export class G { readonly a = 1 }')
      write(root, 'view/v.ts', "import type { G } from '../model/Die'\nexport type V = G")
      const allowed = report()
      expect(allowed.status).toBe(0)
      expect(allowed.stdout).toContain('Import-rule violations: 0')
      write(root, 'view/v.ts', "import { G } from '../model/Die'\nexport const g = new G()")
      const refused = report()
      expect(refused.status).toBe(1)
      expect(refused.stdout).toContain('Import-rule violations: 1')
    })
  })

  it('U8 flags browser globals and Math.random in the model, not names that look like them', () => {
    withProject((root, report) => {
      write(
        root,
        'model/GlassWindow.ts',
        'export class Board { window = 1; size() { const window = this.window; return window } }',
      )
      expect(report().stdout).toContain('Import-rule violations: 0')
      write(
        root,
        'model/r.ts',
        'export const roll = () => Math.random()\nexport const store = () => localStorage',
      )
      const result = report()
      expect(result.status).toBe(1)
      expect(result.stdout).toContain('Import-rule violations: 2')
      expect(result.diagram).toContain('- src/model/r.ts:1 model → Math.random (use SeededRandom)')
      expect(result.diagram).toContain('- src/model/r.ts:2 model → localStorage (global)')
    })
  })

  it('U9 resolves path aliases and keeps React out of the model', () => {
    withProject((root, report) => {
      writeFileSync(
        join(root, 'tsconfig.json'),
        JSON.stringify({
          compilerOptions: {
            strict: true,
            target: 'ES2022',
            module: 'ESNext',
            moduleResolution: 'bundler',
            paths: { '@progression/*': ['./src/progression/*'], '@mvc/*': ['./src/mvc/*'] },
          },
          include: ['src'],
        }),
      )
      write(root, 'progression/p.ts', 'export const p = 1')
      write(
        root,
        'mvc/react/hook.ts',
        "import { useEffect } from 'react'\nexport const hook = useEffect",
      )
      write(
        root,
        'model/m.ts',
        "import { p } from '@progression/p'\nimport { hook } from '@mvc/react/hook'\nexport const m = [p, hook]",
      )
      const result = report()
      expect(result.stdout).toContain('Import-rule violations: 2')
      expect(result.diagram).toContain("model → progression (import '@progression/p')")
      expect(result.diagram).toContain("model → mvc/react (import '@mvc/react/hook')")
    })
  })

  it('U10 tolerates legacy folders for the old code only, until they are gone', () => {
    withProject((root, report) => {
      write(root, 'engine/old.ts', "import { m } from '../model/m'\nexport const old = m")
      write(root, 'model/m.ts', 'export const m = 1')
      write(root, 'view/v.ts', "import { old } from '../engine/old'\nexport const v = old")
      const before = report()
      expect(before.status).toBe(0)
      expect(before.stdout).toContain('Legacy imports still to remove (prompts 55 to 59): 1')
      write(root, 'controller/c.ts', "import { old } from '../engine/old'\nexport const c = old")
      const broken = report()
      expect(broken.status).toBe(1)
      expect(broken.diagram).toContain("controller → engine (import '../engine/old')")
    })
  })
})

/*
 * The per-package split (docs/uml/<package>.md and docs/uml/README.md). Criterion: one case per
 * part of a package page — its own class in full, a related class of another package by name
 * only, and the package dependency drawn in the direction of the dependency (a subclass depends
 * on its parent, a user on what it uses).
 */
describe('class diagrams by package', { timeout: UML_TEST_TIMEOUT_MS }, () => {
  it('U11 a package page draws its own classes in full and a related foreign class by name', () => {
    withProject((root, report) => {
      write(root, 'mvc/AbstractModel.ts', 'export abstract class AbstractModel { version = 1 }')
      write(
        root,
        'model/Game.ts',
        "import { AbstractModel } from '../mvc/AbstractModel'\nexport class Game extends AbstractModel { round = 1 }",
      )
      generated(report)
      const model = readFileSync(join(root, 'docs/uml/model-game.md'), 'utf8')
      expect(model).toContain('    namespace model_game {\n        class Game {')
      expect(model).toContain('    namespace mvc {\n        class AbstractModel\n    }')
      expect(model).toContain('    AbstractModel <|-- Game')
      expect(model).toContain('    class AbstractModel:::foreign')
      const mvc = readFileSync(join(root, 'docs/uml/mvc.md'), 'utf8')
      expect(mvc).toContain('<<abstract>>')
      expect(mvc).toContain('    namespace model {\n        class Game\n    }')
    })
  })

  it('U12 the package index links each page and draws a dependency toward the parent package', () => {
    withProject((root, report) => {
      write(root, 'mvc/AbstractModel.ts', 'export abstract class AbstractModel { version = 1 }')
      write(
        root,
        'model/Game.ts',
        "import { AbstractModel } from '../mvc/AbstractModel'\nexport class Game extends AbstractModel { round = 1 }",
      )
      generated(report)
      const index = readFileSync(join(root, 'docs/uml/README.md'), 'utf8')
      expect(index).toContain('| `mvc` | [mvc.md](mvc.md) | 0 | 1 | 0 |')
      expect(index).toContain(
        '| `model` | [model.md](model.md), by concern: [game](model-game.md) | 1 | 0 | 0 |',
      )
      expect(index).toContain('    model -->|1| mvc')
      expect(index).not.toContain('    mvc -->|1| model')
    })
  })
})

/**
 * A model spread over three concerns, a helper file without types, and a controller over two
 * concerns (C in game, B and BeamStep in beam). Edges: `DieData <|.. Die` (realization),
 * `GlassWindow --> Die`, `Game --> GlassWindow`, `C --> Game`, `B --> BeamStep` (associations),
 * `GlassWindow ..> Position`, `Game ..> SeededRandom`, `C ..> SeededRandom` (dependencies).
 */
function writeConcernProject(root: string) {
  write(
    root,
    'model/Die.ts',
    'export interface DieData { value: number }\nexport class Die implements DieData { value = 1 }',
  )
  write(root, 'model/Position.ts', 'export interface Position { row: number }')
  write(root, 'model/SeededRandom.ts', 'export class SeededRandom { next() { return 1 } }')
  write(
    root,
    'model/GlassWindow.ts',
    `import { Die } from './Die'
     import type { Position } from './Position'
     export class GlassWindow { dice: Die[] = []; rowOf(p: Position) { return p.row } }`,
  )
  write(
    root,
    'model/Game.ts',
    `import { GlassWindow } from './GlassWindow'
     import { SeededRandom } from './SeededRandom'
     export class Game { window = new GlassWindow(); roll() { return new SeededRandom().next() } }`,
  )
  write(root, 'model/helpers.ts', 'export const twice = (n: number) => 2 * n')
  // Controller files with a class must be in CONTROLLER_CONCERNS, hence names from that table.
  write(
    root,
    'controller/GameController.ts',
    `import { Game } from '../model/Game'
     import { SeededRandom } from '../model/SeededRandom'
     export class C { constructor(readonly game: Game) {} seed() { return new SeededRandom() } }`,
  )
  write(
    root,
    'controller/BeamAnimationController.ts',
    'export interface BeamStep { at: number }\nexport class B { steps: BeamStep[] = [] }',
  )
  write(root, 'controller/index.ts', "export * from './GameController'")
}

/** The generated split pages of a temporary project, by file name. */
function splitPages(root: string): Map<string, string> {
  const folder = join(root, 'docs/uml')
  return new Map(
    readdirSync(folder)
      .sort()
      .map((name) => [name, readFileSync(join(folder, name), 'utf8')]),
  )
}

/*
 * The model and controller split by concern (MODEL_CONCERNS and CONTROLLER_CONCERNS in the
 * generator). Criterion: one case per property the split promises — each type on exactly one
 * concern page with the index linking them (U13 model, U18 controller), structural edges only on
 * the split pages while the whole diagram keeps every edge, a fixed theme with deterministic LF
 * output, the failure for an unassigned model or controller file, and the per-page direction.
 */
describe('model and controller diagrams by concern', { timeout: UML_TEST_TIMEOUT_MS }, () => {
  it('U13 draws every model type in full on exactly one concern page, indexed by model.md', () => {
    withProject((root, report) => {
      writeConcernProject(root)
      generated(report)
      const pages = splitPages(root)
      const concernPages = [...pages].filter(([name]) => /^model-.+\.md$/.test(name))
      expect(concernPages.map(([name]) => name)).toEqual([
        'model-core.md',
        'model-game.md',
        'model-window.md',
      ])
      const expected: Record<string, string> = {
        Die: 'model-core.md',
        DieData: 'model-core.md',
        Position: 'model-core.md',
        SeededRandom: 'model-core.md',
        GlassWindow: 'model-window.md',
        Game: 'model-game.md',
      }
      for (const [type, page] of Object.entries(expected)) {
        const holders = concernPages.filter(([, text]) =>
          text.includes(`        class ${type} {\n`),
        )
        expect(
          holders.map(([name]) => name),
          type,
        ).toEqual([page])
      }
      expect(pages.get('model-core.md')).toContain('    namespace model_core {')
      const index = pages.get('model.md') ?? ''
      expect(index).not.toContain('classDiagram')
      for (const [name] of concernPages) expect(index).toContain(`[${name}](${name})`)
      expect(index).toContain(
        '| core | [model-core.md](model-core.md) | `Die.ts`, `Position.ts`, `SeededRandom.ts` | 2 | 0 | 2 |',
      )
      // Concern dependencies count every relationship, `uses` included.
      expect(index).toContain('    window -->|2| core')
      expect(index).toContain('    game -->|1| window')
      expect(index).toContain('    game -->|1| core')
      expect(pages.get('README.md')).toContain(
        'by concern: [core](model-core.md) · [window](model-window.md) · [game](model-game.md)',
      )
    })
  })

  it('U18 draws every controller type in full on exactly one concern page, indexed by controller.md', () => {
    withProject((root, report) => {
      writeConcernProject(root)
      generated(report)
      const pages = splitPages(root)
      const concernPages = [...pages].filter(([name]) => /^controller-.+\.md$/.test(name))
      expect(concernPages.map(([name]) => name)).toEqual([
        'controller-beam.md',
        'controller-game.md',
      ])
      const expected: Record<string, string> = {
        C: 'controller-game.md',
        B: 'controller-beam.md',
        BeamStep: 'controller-beam.md',
      }
      for (const [type, page] of Object.entries(expected)) {
        const holders = [...pages].filter(([, text]) => text.includes(`        class ${type} {\n`))
        expect(
          holders.map(([name]) => name),
          type,
        ).toEqual([page])
      }
      expect(pages.get('controller-game.md')).toContain('    namespace controller_game {')
      expect(pages.get('controller-beam.md')).toContain('    namespace controller_beam {')
      const index = pages.get('controller.md') ?? ''
      expect(index).not.toContain('classDiagram')
      expect(index).toContain(
        '| game | [controller-game.md](controller-game.md) | `GameController.ts` | 1 | 0 | 0 |',
      )
      expect(index).toContain(
        '| beam | [controller-beam.md](controller-beam.md) | `BeamAnimationController.ts` | 1 | 0 | 1 |',
      )
      expect(pages.get('README.md')).toContain(
        '| `controller` | [controller.md](controller.md), by concern: [game](controller-game.md) · [beam](controller-beam.md) | 2 | 0 | 1 |',
      )
    })
  })

  it('U14 split pages draw no dependency edges; the whole diagram keeps them', () => {
    withProject((root, report) => {
      writeConcernProject(root)
      const whole = generated(report)
      expect(whole).toContain('    Game ..> SeededRandom : uses')
      expect(whole).toContain('    C ..> SeededRandom : uses')
      expect(whole).toContain('    GlassWindow ..> Position : uses')
      const pages = splitPages(root)
      for (const [name, text] of pages) expect(text, name).not.toContain('..>')
      const game = pages.get('model-game.md') ?? ''
      expect(game).toContain('    Game --> GlassWindow : has')
      expect(game).toContain('    namespace model_window {\n        class GlassWindow\n    }')
      expect(game).toContain('    class GlassWindow:::foreign')
      expect(game).toContain('    style GlassWindow fill:#E8E8E8,stroke:#909090')
      const core = pages.get('model-core.md') ?? ''
      expect(core).toContain('    style DieData fill:#FFFFE8')
      expect(core).toContain('    style Position fill:#FFFFE8')
      // An association is drawn on the page of the holder only.
      expect(game).not.toContain('C --> Game')
      expect(game).not.toContain('class SeededRandom')
      expect(pages.get('model-core.md')).toContain('    DieData <|.. Die')
      expect(pages.get('model-window.md')).toContain('    GlassWindow --> Die : has')
      expect(pages.get('controller.md')).not.toContain(' --> ')
      const controller = pages.get('controller-game.md') ?? ''
      expect(controller).toContain('    C --> Game : has')
      expect(controller).toContain('    namespace model_game {\n        class Game\n    }')
      expect(controller).not.toContain('class SeededRandom')
      expect(pages.get('controller-beam.md')).toContain('    B --> BeamStep : has')
    })
  })

  it('U15 split pages fix the namespace colours and are written once, with LF', () => {
    withProject((root, report) => {
      writeConcernProject(root)
      const whole = generated(report)
      const first = splitPages(root)
      for (const [name, text] of first) {
        expect(text, name).not.toContain('\r')
        expect(text, name).toContain("'clusterBkg':'transparent','clusterBorder':'#8C8C8C'")
        expect(text, name).toContain("'darkMode':false")
      }
      // Every Mermaid block of the split pages (class diagrams and both index flowcharts) has no
      // background of its own: transparent frames, and mid-grey lines, titles and free text visible
      // on white and on GitHub's dark #0d1117; text inside the class boxes stays black.
      const initLines = [...first.values()].flatMap((text) =>
        text.split('\n').filter((line) => line.startsWith('%%{init:')),
      )
      const blocks = [...first.values()].flatMap((text) => text.match(/^```mermaid$/gm) ?? [])
      expect(initLines).toHaveLength(blocks.length)
      expect(initLines.length).toBeGreaterThan(0)
      expect(first.get('README.md')).toContain('flowchart TB')
      expect(first.get('model.md')).toContain('flowchart TB')
      for (const line of initLines) {
        expect(line).toContain("'lineColor':'#8C8C8C'")
        expect(line).toContain("'arrowheadColor':'#8C8C8C'")
        expect(line).toContain("'titleColor':'#8C8C8C'")
        expect(line).toContain("'textColor':'#8C8C8C'")
        expect(line).toContain("'primaryTextColor':'#000000'")
        expect(line).toContain("'nodeTextColor':'#000000'")
        expect(line).toContain("'classText':'#000000'")
        expect(line).toContain("'edgeLabelBackground':'#FFFFFF'")
        expect(line).not.toContain('themeCSS')
        expect(line).not.toContain("'background'")
        expect(line).not.toContain('#404040')
      }
      // Mermaid 11 ignores `class X:::name` inside a namespace, so every styled class of a split
      // page — each grey name-only box included — also has a `style` line in the same colours,
      // after the classDefs and sorted by class id.
      const STYLE: Record<string, string> = {
        abstract: 'fill:#F3E9D8',
        interface: 'fill:#FFFFE8',
        foreign: 'fill:#E8E8E8,stroke:#909090',
      }
      let greyBoxes = 0
      for (const [name, text] of first) {
        if (!text.includes('classDiagram')) continue
        const lines = text.split('\n')
        const styles = lines.filter((line) => line.startsWith('    style '))
        const nameOnly = lines
          .map((line) => /^ {8}class (\w+)(?:\["[^"]*"\])?$/.exec(line)?.[1])
          .filter((id): id is string => id !== undefined)
        greyBoxes += nameOnly.length
        for (const id of nameOnly) {
          expect(styles, `${name} ${id}`).toContain(`    style ${id} ${STYLE.foreign}`)
        }
        const assigned = lines
          .map((line) => /^ {4}class (\w+):::(\w+)$/.exec(line))
          .filter((match): match is RegExpExecArray => match !== null)
        expect(assigned.filter(([, , kind]) => kind === 'foreign')).toHaveLength(nameOnly.length)
        expect(styles, name).toEqual(
          assigned
            .map(([, id, kind]) => `    style ${id} ${STYLE[kind ?? '']}`)
            .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)),
        )
        const lastClassDef = lines.reduce(
          (last, line, at) => (line.startsWith('    classDef ') ? at : last),
          -1,
        )
        const firstStyle = lines.findIndex((line) => line.startsWith('    style '))
        if (firstStyle !== -1) expect(firstStyle, name).toBeGreaterThan(lastClassDef)
      }
      expect(greyBoxes).toBeGreaterThan(0)
      // The whole diagram keeps its own init line and no style lines.
      expect(whole).not.toContain('    style ')
      expect(whole).not.toContain('clusterBkg')
      expect(whole).not.toContain('themeCSS')
      expect(whole).toContain("'lineColor':'#404040'")
      const timestamp = new Date('2020-01-01T00:00:00Z')
      for (const name of first.keys())
        utimesSync(join(root, 'docs/uml', name), timestamp, timestamp)
      generated(report)
      expect(splitPages(root)).toEqual(first)
      for (const name of first.keys()) {
        expect(statSync(join(root, 'docs/uml', name)).mtimeMs, name).toBe(timestamp.getTime())
      }
    })
  })

  it('U16 a model or controller file with a type but no concern stops the generator before it writes', () => {
    withProject((root) => {
      writeConcernProject(root)
      write(
        root,
        'model/Mystery.ts',
        'export class Mystery {}\nexport interface Clue { a: number }',
      )
      write(root, 'controller/Riddle.ts', 'export interface Riddle { a: number }')
      const result = spawnGenerator(root)
      expect(result.status).toBe(1)
      expect(result.stderr).toContain(
        'UML: src/model/Mystery.ts (Clue, Mystery) has no concern. Add it to MODEL_CONCERNS in scripts/generate-uml.mjs',
      )
      expect(result.stderr).toContain(
        'UML: src/controller/Riddle.ts (Riddle) has no concern. Add it to CONTROLLER_CONCERNS in scripts/generate-uml.mjs (one of: game, beam).',
      )
      expect(result.stderr).not.toContain('helpers.ts')
      expect(result.stderr).not.toContain('index.ts')
      expect(existsSync(join(root, 'docs'))).toBe(false)
    })
  })

  it('U17 the wide pages model-events, model-game and mvc are laid out left to right', () => {
    withProject((root, report) => {
      writeConcernProject(root)
      write(root, 'mvc/AbstractModel.ts', 'export abstract class AbstractModel { version = 1 }')
      write(root, 'model/events.ts', 'export interface ScoredEvent { kind: string }')
      generated(report)
      const diagrams = [...splitPages(root)].filter(([, text]) => text.includes('classDiagram'))
      const lr = ['model-events.md', 'model-game.md', 'mvc.md']
      expect(diagrams.map(([name]) => name)).toEqual(expect.arrayContaining(lr))
      for (const [name, text] of diagrams) {
        const direction = lr.includes(name) ? 'LR' : 'TB'
        expect(text, name).toContain(`classDiagram\n    direction ${direction}\n`)
        expect(text.match(/^\s*direction /gm), name).toHaveLength(1)
      }
    })
  })
})
