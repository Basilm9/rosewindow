import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { dirname, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const root = fileURLToPath(new URL('../', import.meta.url))
const config = ts.readConfigFile(resolve(root, 'tsconfig.json'), ts.sys.readFile)
if (config.error) throw new Error(ts.flattenDiagnosticMessageText(config.error.messageText, '\n'))
const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, root)
if (parsed.errors.length) {
  throw new Error(
    parsed.errors
      .map((error) => ts.flattenDiagnosticMessageText(error.messageText, '\n'))
      .join('\n'),
  )
}
const paths = ts.sys
  .readDirectory(resolve(root, 'src'), ['.ts', '.tsx'])
  .filter((path) => !path.endsWith('.d.ts'))
  .sort()
const production = new Set(paths.map((path) => resolve(path)))
const program = ts.createProgram(paths, { ...parsed.options, noEmit: true })
const checker = program.getTypeChecker()
/** The MVC packages (MVC_RoseWindow.md section 4), in the order the diagram shows them. */
const PACKAGES = ['mvc', 'model', 'controller', 'view', 'progression', 'util']

/** First folder under `src/`, or null for a file directly in `src/` (the composition root). */
function packageOf(path) {
  const parts = relative(resolve(root, 'src'), path).replaceAll('\\', '/').split('/')
  return parts.length > 1 && parts[0] !== '..' ? parts[0] : null
}

/** Packages first in their fixed order, then any other folder, then files with no package. */
function packageRank(name) {
  if (name === null) return PACKAGES.length + 1
  const index = PACKAGES.indexOf(name)
  return index === -1 ? PACKAGES.length : index
}

const projectPath = (path) => relative(root, path).replaceAll('\\', '/')
const lineOf = (source, node) =>
  source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1
const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0)

// Exported, named production types. `kind` is 'class' (concrete: what the assignment
// checker counts), 'abstract' or 'interface'. Ambient and local types stay out.
const entries = []
for (const path of paths) {
  const source = program.getSourceFile(path)
  for (const node of source.statements) {
    if (!(ts.isClassDeclaration(node) || ts.isInterfaceDeclaration(node)) || !node.name) continue
    const flags = ts.getCombinedModifierFlags(node)
    if (!(flags & ts.ModifierFlags.Export) || flags & ts.ModifierFlags.Ambient) continue
    const kind = ts.isInterfaceDeclaration(node)
      ? 'interface'
      : flags & ts.ModifierFlags.Abstract
        ? 'abstract'
        : 'class'
    entries.push({
      node,
      kind,
      name: node.name.text,
      package: packageOf(path),
      path: projectPath(path),
      line: lineOf(source, node),
    })
  }
}
entries.sort(
  (a, b) =>
    packageRank(a.package) - packageRank(b.package) ||
    compare(a.package ?? '', b.package ?? '') ||
    compare(a.path, b.path) ||
    compare(a.name, b.name),
)
/**
 * The `model` package split by concern: docs/uml/model-<concern>.md per concern, in this order.
 * Ordered file → concern table, with files relative to `src/model/`. Every model file that
 * declares an exported class or interface must be listed, so a new type is given a page on purpose;
 * a file without such types (the `index.ts` barrel, helper functions) cannot appear on a page and
 * may stay out.
 */
const MODEL_CONCERNS = [
  ['Die.ts', 'core'],
  ['Direction.ts', 'core'],
  ['Position.ts', 'core'],
  ['GameConfig.ts', 'core'],
  ['SeededRandom.ts', 'core'],
  ['GameError.ts', 'core'],
  ['WindowPattern.ts', 'window'],
  ['CellConstraint.ts', 'window'],
  ['WindowCell.ts', 'window'],
  ['GlassWindow.ts', 'window'],
  ['DiceBag.ts', 'draft'],
  ['DraftPool.ts', 'draft'],
  ['PlacementValidator.ts', 'placement'],
  ['EntryPoint.ts', 'beam'],
  ['BeamSegment.ts', 'beam'],
  ['BeamPath.ts', 'beam'],
  ['BeamTracer.ts', 'beam'],
  ['Refraction.ts', 'beam'],
  ['Objective.ts', 'scoring'],
  ['PublicObjective.ts', 'scoring'],
  ['PrivateObjective.ts', 'scoring'],
  ['objectiveDeal.ts', 'scoring'],
  ['ScoreReport.ts', 'scoring'],
  ['ScoreCalculator.ts', 'scoring'],
  ['events.ts', 'events'],
  ['Game.ts', 'game'],
]
/**
 * The `controller` package split by concern, by the same rules as `MODEL_CONCERNS` (files relative
 * to `src/controller/`): each file goes to the controller whose types it declares. The `index.ts`
 * barrel declares no type.
 */
const CONTROLLER_CONCERNS = [
  ['GameController.ts', 'game'],
  ['gameStatechart.ts', 'game'],
  ['BeamAnimationController.ts', 'beam'],
  ['beamStatechart.ts', 'beam'],
]
/**
 * The packages drawn by concern: docs/uml/<package>-<concern>.md per concern, with
 * docs/uml/<package>.md as their index. `table` names the constant for the error message.
 */
const SPLITS = [
  { name: 'model', table: 'MODEL_CONCERNS', files: MODEL_CONCERNS },
  { name: 'controller', table: 'CONTROLLER_CONCERNS', files: CONTROLLER_CONCERNS },
].map((split) => ({
  ...split,
  concernOfFile: new Map(split.files),
  concerns: [...new Set(split.files.map(([, concern]) => concern))],
}))
const splitOf = (name) => SPLITS.find((split) => split.name === name)
const unassigned = new Map()
for (const entry of entries) {
  const split = splitOf(entry.package)
  if (!split) continue
  entry.concern = split.concernOfFile.get(entry.path.slice(`src/${split.name}/`.length))
  if (entry.concern) continue
  if (!unassigned.has(entry.path)) unassigned.set(entry.path, { split, names: [] })
  unassigned.get(entry.path).names.push(entry.name)
}
if (unassigned.size > 0) {
  for (const [path, { split, names }] of unassigned) {
    console.error(
      `UML: ${path} (${names.join(', ')}) has no concern. Add it to ${split.table} in scripts/generate-uml.mjs (one of: ${split.concerns.join(', ')}).`,
    )
  }
  process.exit(1)
}

const usedIds = new Set()
for (const entry of entries) {
  const baseId = entry.name.replace(/[^a-zA-Z0-9_]/g, '_')
  entry.id = baseId
  for (let suffix = 2; usedIds.has(entry.id); suffix++) entry.id = `${baseId}_${suffix}`
  usedIds.add(entry.id)
}
const classes = entries.filter((entry) => entry.kind === 'class')

const bySymbol = new Map(
  entries.map((entry) => [checker.getSymbolAtLocation(entry.node.name), entry]),
)
function classAt(node) {
  let symbol = checker.getSymbolAtLocation(node)
  if (symbol?.flags & ts.SymbolFlags.Alias) symbol = checker.getAliasedSymbol(symbol)
  return bySymbol.get(symbol)
}

// Follow containers, unions, and project data records, without walking through
// another class's members or the DOM/standard library. This also resolves imports
// renamed with `as`, and aliases such as DieGrid and CellConstraint.
function referencedClasses(type, seen = new Set()) {
  if (seen.has(type)) return new Set()
  seen.add(type)
  const found = new Set()
  const add = (nested) => {
    for (const entry of referencedClasses(nested, seen)) found.add(entry)
  }
  const direct = bySymbol.get(type.getSymbol())
  if (direct) {
    found.add(direct)
    // `Base<Arg>` refers to Arg as well as to Base.
    if (type.objectFlags & ts.ObjectFlags.Reference) checker.getTypeArguments(type).forEach(add)
    return found
  }
  if (type.isUnionOrIntersection()) type.types.forEach(add)
  if (type.objectFlags & ts.ObjectFlags.Reference) {
    checker.getTypeArguments(type).forEach(add)
    return found
  }
  for (const signature of type.getCallSignatures()) {
    add(checker.getReturnTypeOfSignature(signature))
    for (const parameter of signature.parameters) {
      const declaration = parameter.valueDeclaration ?? parameter.declarations?.[0]
      if (declaration) add(checker.getTypeOfSymbolAtLocation(parameter, declaration))
    }
  }
  const localRecord = type
    .getSymbol()
    ?.declarations?.some((node) => production.has(resolve(node.getSourceFile().fileName)))
  if (localRecord) {
    for (const property of type.getProperties()) {
      const declaration = property.valueDeclaration ?? property.declarations?.[0]
      if (declaration) add(checker.getTypeOfSymbolAtLocation(property, declaration))
    }
  }
  return found
}

function visibility(node) {
  const flags = ts.getCombinedModifierFlags(node)
  if (node.name && ts.isPrivateIdentifier(node.name)) return '-'
  if (flags & ts.ModifierFlags.Private) return '-'
  return flags & ts.ModifierFlags.Protected ? '#' : '+'
}

function memberName(node) {
  return ts.isIdentifier(node.name) || ts.isPrivateIdentifier(node.name)
    ? node.name.text.replace(/^#/, '')
    : 'computed'
}

function typeLabel(type, context, annotation) {
  if (type.getCallSignatures().length) return 'Function'
  let label =
    annotation?.getText() ??
    checker.typeToString(type, context, ts.TypeFormatFlags.UseAliasDefinedOutsideCurrentScope)
  // Parentheses make Mermaid treat a field as an operation. Use an equivalent
  // generic array spelling for nullable/nested arrays before rendering members.
  while (/\(([^()]*)\)\[\]/.test(label)) label = label.replace(/\(([^()]*)\)\[\]/g, 'Array<$1>')
  // Nested object shapes collapse from the inside out; leftover braces would end the box.
  while (/\{[^{}]*\}/.test(label)) label = label.replace(/\{[^{}]*\}/g, 'object')
  label = label.replace(/\([^()]*\)\s*=>\s*[^|&,()]+/g, 'Function').replace(/[()]/g, '')
  return label
    .trim()
    .replace(/=>/g, '→')
    .replace(/[<>]/g, '~')
    .replaceAll('"', "'")
    .replace(/\s+/g, ' ')
}

function operation(node, name, signature) {
  const parameters = signature.parameters
    .map((parameter) => {
      const declaration = parameter.valueDeclaration
      const rest = declaration?.dotDotDotToken ? '...' : ''
      const optional = declaration?.questionToken || declaration?.initializer ? '?' : ''
      return `${rest}${parameter.name}${optional}`
    })
    .join(', ')
  const result = ts.isConstructorDeclaration(node)
    ? ''
    : ` ${typeLabel(checker.getReturnTypeOfSignature(signature), node, ts.isMethodDeclaration(node) || ts.isMethodSignature(node) ? node.type : undefined)}`
  const isStatic = ts.getCombinedModifierFlags(node) & ts.ModifierFlags.Static
  return `${visibility(node)}${name}(${parameters})${result}${isStatic ? '$' : ''}`
}

const edges = new Set()
const boxes = entries.map((entry) => {
  const fields = []
  const operations = []
  const associations = new Set()
  const parents = new Set()
  const realized = new Set()
  const dependencies = new Set()
  const field = (node) => {
    const type = checker.getTypeAtLocation(node)
    const signature = type.getCallSignatures()[0]
    if (signature) {
      operations.push(operation(node, memberName(node), signature))
    } else {
      const isStatic = ts.getCombinedModifierFlags(node) & ts.ModifierFlags.Static
      fields.push(
        `${visibility(node)}${typeLabel(type, node, node.type)} ${memberName(node)}${isStatic ? '$' : ''}`,
      )
      for (const target of referencedClasses(type)) associations.add(target)
    }
  }
  const accessors = new Set()
  for (const member of entry.node.members) {
    if (ts.isConstructorDeclaration(member)) {
      for (const parameter of member.parameters) {
        if (ts.isParameterPropertyDeclaration(parameter, member)) field(parameter)
      }
      const signature = checker.getSignatureFromDeclaration(member)
      if (signature) operations.push(operation(member, entry.name, signature))
    } else if (ts.isPropertyDeclaration(member) || ts.isPropertySignature(member)) {
      field(member)
    } else if (ts.isMethodDeclaration(member) || ts.isMethodSignature(member)) {
      const signature = checker.getSignatureFromDeclaration(member)
      if (signature) operations.push(operation(member, memberName(member), signature))
    } else if (ts.isGetAccessorDeclaration(member) || ts.isSetAccessorDeclaration(member)) {
      const name = memberName(member)
      if (!accessors.has(name)) {
        const type = checker.getTypeAtLocation(member.name)
        fields.push(`${visibility(member)}${typeLabel(type, member, member.type)} ${name}`)
        for (const target of referencedClasses(type)) associations.add(target)
        accessors.add(name)
      }
    }
  }
  for (const clause of entry.node.heritageClauses ?? []) {
    const target = clause.token === ts.SyntaxKind.ExtendsKeyword ? parents : realized
    for (const type of clause.types) {
      const parent = classAt(type.expression)
      if (parent) target.add(parent)
      // GameController extends AbstractController<Game> holds a Game.
      for (const argument of type.typeArguments ?? []) {
        for (const found of referencedClasses(checker.getTypeAtLocation(argument))) {
          associations.add(found)
        }
      }
    }
  }
  function visit(node) {
    if (ts.isIdentifier(node)) {
      const target = classAt(node)
      if (target) dependencies.add(target)
    }
    if (ts.isTypeNode(node)) {
      for (const target of referencedClasses(checker.getTypeAtLocation(node)))
        dependencies.add(target)
    }
    ts.forEachChild(node, visit)
  }
  visit(entry.node)
  // One edge per pair: generalization, then realization, association, dependency.
  const drawn = new Set([entry])
  const draw = (targets, edge) => {
    for (const target of targets) {
      if (drawn.has(target)) continue
      drawn.add(target)
      edges.add(`    ${edge(target)}`)
    }
  }
  draw(parents, (target) => `${target.id} <|-- ${entry.id}`)
  draw(realized, (target) => `${target.id} <|.. ${entry.id}`)
  draw(associations, (target) => `${entry.id} --> ${target.id} : has`)
  draw(dependencies, (target) => `${entry.id} ..> ${target.id} : uses`)

  const label = entry.id === entry.name ? '' : `class ${entry.id}["${entry.name}"]\n`
  const stereotype = entry.kind === 'class' ? [] : [`<<${entry.kind}>>`]
  const members = [...stereotype, ...fields, ...operations].map((line) => `    ${line}`)
  return `${label}class ${entry.id} {\n${members.join('\n')}\n}`
})

const indent = (text, by) => text.replace(/^(?=.)/gm, ' '.repeat(by))
const groups = []
entries.forEach((entry, index) => {
  if (groups.at(-1)?.name !== entry.package || groups.length === 0) {
    groups.push({ name: entry.package, boxes: [] })
  }
  groups.at(-1).boxes.push(boxes[index])
})
const inventory = groups.map(({ name, boxes }) =>
  name === null
    ? indent(boxes.join('\n\n'), 4)
    : `    namespace ${name} {\n${indent(boxes.join('\n\n'), 8)}\n    }`,
)
const styles = entries
  .filter((entry) => entry.kind !== 'class')
  .map((entry) => `    class ${entry.id}:::${entry.kind}`)

// Import rules of MVC_RoseWindow.md section 5. `name:type` allows type-only imports.
const ALLOWED = {
  mvc: ['mvc'],
  model: ['model', 'mvc'],
  controller: ['controller', 'model', 'mvc'],
  view: ['view', 'controller', 'mvc', 'util', 'model:type', 'progression:type'],
  progression: ['progression', 'model', 'mvc'],
  util: ['util', 'model'],
}
const FORBIDDEN_EXTERNAL = {
  mvc: ['react', 'react-dom', 'xstate', '@xstate/react'],
  model: ['react', 'react-dom', 'xstate', '@xstate/react'],
  controller: ['react', 'react-dom', '@xstate/react'],
  progression: ['react', 'react-dom', 'xstate', '@xstate/react'],
}
const FORBIDDEN_GLOBALS = new Set(['window', 'document', 'localStorage', 'sessionStorage'])
/** The one part of `mvc` that is React; only views may use it. */
const isReactBridge = (path) => projectPath(path).startsWith('src/mvc/react/')

// The reference code still lives in src/engine, src/machine, src/hooks and src/dev until
// prompt 59 deletes it. While any such folder exists, it is exempt, the code that predates
// the rebuild (view, progression) may keep importing it, and views may keep their old
// progression values; those imports are counted, not reported. New packages never may.
const legacyFolders = new Set(
  paths.map(packageOf).filter((name) => name && !PACKAGES.includes(name)),
)
const PREDATES_REBUILD = new Set(['view', 'progression'])
let legacyImports = 0
const violations = []

function typeOnly(node) {
  if (ts.isImportDeclaration(node)) {
    const clause = node.importClause
    if (!clause) return false
    if (clause.isTypeOnly) return true
    const named = clause.namedBindings
    return (
      !clause.name &&
      named !== undefined &&
      ts.isNamedImports(named) &&
      named.elements.length > 0 &&
      named.elements.every((element) => element.isTypeOnly)
    )
  }
  if (ts.isExportDeclaration(node)) {
    const named = node.exportClause
    return (
      node.isTypeOnly ||
      (named !== undefined &&
        ts.isNamedExports(named) &&
        named.elements.length > 0 &&
        named.elements.every((element) => element.isTypeOnly))
    )
  }
  return ts.isImportTypeNode(node)
}

/** The module a node imports or re-exports from, if it is such a node. */
function moduleSpecifier(node) {
  if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) return node.moduleSpecifier
  if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
    return node.arguments[0]
  }
  if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) return node.argument.literal
  return undefined
}

for (const path of paths) {
  const from = packageOf(path)
  if (!PACKAGES.includes(from)) continue
  const source = program.getSourceFile(path)
  const report = (node, what) =>
    violations.push({
      path: projectPath(path),
      line: lineOf(source, node),
      what: `${from} → ${what}`,
    })

  const checkImport = (node, specifier) => {
    const name = specifier.text
    const shown = `(import '${name}')`
    const resolved = ts.resolveModuleName(name, path, parsed.options, ts.sys).resolvedModule
    const target = resolved && resolve(resolved.resolvedFileName)
    if (target && production.has(target)) {
      const to = packageOf(target)
      if (to === null) {
        report(node, `src ${shown}`)
      } else if (!PACKAGES.includes(to)) {
        if (PREDATES_REBUILD.has(from)) legacyImports += 1
        else report(node, `${to} ${shown}`)
      } else if (isReactBridge(target) && !isReactBridge(path) && from !== 'view') {
        report(node, `mvc/react ${shown}`)
      } else if (
        !ALLOWED[from].includes(to) &&
        !(typeOnly(node) && ALLOWED[from].includes(`${to}:type`))
      ) {
        if (from === 'view' && to === 'progression' && legacyFolders.size > 0) legacyImports += 1
        else report(node, `${to} ${shown}`)
      }
      return
    }
    const external = (FORBIDDEN_EXTERNAL[from] ?? []).some(
      (library) => name === library || name.startsWith(`${library}/`),
    )
    if (external && !isReactBridge(path)) report(node, `${name} ${shown}`)
  }

  /** True when the identifier is the global of that name, not a local or a property. */
  const isGlobal = (identifier) => {
    const symbol = checker.getSymbolAtLocation(identifier)
    const declarations = symbol?.declarations ?? []
    const parent = identifier.parent
    if (ts.isPropertyAccessExpression(parent) && parent.name === identifier) return false
    if (ts.isPropertyAssignment(parent) && parent.name === identifier) return false
    return (
      declarations.length > 0 &&
      declarations.every((node) => !production.has(resolve(node.getSourceFile().fileName)))
    )
  }

  const walk = (node) => {
    const specifier = moduleSpecifier(node)
    if (specifier && ts.isStringLiteralLike(specifier)) checkImport(node, specifier)
    if (from === 'model' && ts.isIdentifier(node)) {
      if (FORBIDDEN_GLOBALS.has(node.text) && isGlobal(node)) report(node, `${node.text} (global)`)
      const access = node.parent
      if (
        node.text === 'Math' &&
        ts.isPropertyAccessExpression(access) &&
        access.expression === node &&
        access.name.text === 'random' &&
        isGlobal(node)
      ) {
        report(node, 'Math.random (use SeededRandom)')
      }
    }
    ts.forEachChild(node, walk)
  }
  walk(source)
}
violations.sort((a, b) => compare(a.path, b.path) || a.line - b.line || compare(a.what, b.what))
const violationLines = violations.map(({ path, line, what }) => `- ${path}:${line} ${what}`)

const kindCount = (kind) => entries.filter((entry) => entry.kind === kind).length

const markdown = [
  '# Rose Window — UML class diagram',
  '',
  '<!-- Generated by scripts/generate-uml.mjs. Do not edit this file by hand. -->',
  '',
  `This diagram is generated from **${classes.length} concrete production classes** in ` + '`src/`',
  `using the TypeScript compiler API, plus ${kindCount('abstract')} abstract and ${kindCount('interface')} interface types.`,
  '`pnpm build` and `pnpm typecheck` regenerate it',
  'after successful type checking. Run `pnpm uml` to regenerate it on its own.',
  '',
  'Edit the TypeScript source to change this diagram. GitHub renders the Mermaid',
  'block below as a UML class diagram.',
  '',
  '```mermaid',
  "%%{init: {'theme':'base','themeVariables':{'primaryColor':'#FFFFC0','primaryBorderColor':'#A0522D','primaryTextColor':'#000000','lineColor':'#404040','fontFamily':'Arial','fontSize':'12px'}}}%%",
  'classDiagram',
  '    direction TB',
  '',
  inventory.join('\n\n'),
  '',
  [...edges].sort().join('\n'),
  '',
  // Mermaid's class diagram grammar rejects `font-style`, so abstract types get a fill.
  '    classDef abstract fill:#F3E9D8',
  '    classDef interface fill:#FFFFE8',
  ...styles,
  '```',
  '',
  'How to read it:',
  '',
  '- Each titled frame is a package: a folder under `src/`. `<<abstract>>` marks an',
  '  abstract class and `<<interface>>` an interface.',
  "- Each box lists a class's fields and operations. `+` means public, `-` private,",
  '  and `#` protected. Static members are underlined. Accessors appear as fields;',
  '  callable fields appear as operations. Parameters show names; types and',
  '  nullable results come from the compiler. Object shapes are shortened to',
  '  `object`, callback return types to `Function`, and generic brackets to `~`.',
  '- Solid arrows (`has`) represent field references, including references inside',
  '  arrays, unions, and project data records. They do not assert lifecycle ownership.',
  "- Dashed arrows (`uses`) represent other references in a class's code or types.",
  '  A hollow triangle on a solid line points to the parent (generalization), and on a',
  '  dashed line to the interface a class implements (realization). Each pair shows its',
  '  strongest relationship only. Built-in types and aliases are omitted.',
  '- Abstract classes and interfaces are drawn but not counted. Type aliases, React',
  '  function components, ambient types and test helpers are left out.',
  '- Class and relationship order is deterministic; unchanged source does not',
  '  rewrite the file. Source links below identify classes with the same name.',
  '',
  'Source inventory:',
  '',
  ...entries.map(
    (entry) => `- [${entry.name}](../${entry.path}#L${entry.line}) — ` + '`' + entry.path + '`',
  ),
  '',
  '## Import-rule violations',
  '',
  'Imports that break the package rules of `ctxt/MVC_RoseWindow.md` section 5.',
  '',
  ...(violationLines.length ? violationLines : ['None.']),
  '',
  'See the [class responsibilities](class-structure.md) for the assignment context.',
  '',
].join('\n')

const output = resolve(root, 'docs/uml-class-diagram.md')
if (!existsSync(output) || readFileSync(output, 'utf8') !== markdown) {
  mkdirSync(dirname(output), { recursive: true })
  writeFileSync(output, markdown)
}

// The split diagrams, all under docs/uml/: one page per package (<package>.md), except that the
// packages of SPLITS are split by concern (<package>-<concern>.md) with <package>.md as their
// index, and the package index README.md. A page draws its own types in full and only the
// structural edges that touch them; a type of another package or concern at the other end is a
// grey name-only box in its own frame. Written only when the content changed, with LF line endings.

/**
 * Layout direction of a split page, by page name; every other page is top to bottom. These pages
 * have few edges between many boxes, which Mermaid otherwise lays out as one very wide row.
 */
const PAGE_DIRECTION = { 'model-events': 'LR', 'model-game': 'LR', mvc: 'LR' }
const directionOf = (page) => PAGE_DIRECTION[page] ?? 'TB'

/**
 * Theme of the split pages. Besides the Visual Paradigm colours of the whole diagram it sets every
 * colour Mermaid would otherwise derive from `primaryColor` (namespace frames came out lavender,
 * edge labels and text followed the viewer's theme). The diagram has no background of its own and
 * sits on the viewer's page (GitHub white or #0d1117): namespace frames are transparent, and
 * everything drawn directly on the page (frame titles, free text, edges) is a mid grey readable on
 * both, while text inside the yellow class boxes stays black.
 */
const PAGE_THEME = {
  darkMode: false,
  fontFamily: 'Arial',
  fontSize: '12px',
  primaryColor: '#FFFFC0',
  primaryBorderColor: '#A0522D',
  primaryTextColor: '#000000',
  secondaryColor: '#F3E9D8',
  secondaryBorderColor: '#A0522D',
  secondaryTextColor: '#000000',
  tertiaryColor: '#FFFFFF',
  tertiaryBorderColor: '#808080',
  tertiaryTextColor: '#000000',
  mainBkg: '#FFFFC0',
  nodeBorder: '#A0522D',
  nodeTextColor: '#000000',
  classText: '#000000',
  // Mid grey: frame titles, free text and edges are drawn on the page background, so they must
  // stay visible on GitHub's white (light) and #0d1117 (dark) pages alike.
  textColor: '#8C8C8C',
  titleColor: '#8C8C8C',
  lineColor: '#8C8C8C',
  arrowheadColor: '#8C8C8C',
  edgeLabelBackground: '#FFFFFF',
  clusterBkg: 'transparent',
  clusterBorder: '#8C8C8C',
}
const PAGE_INIT_LINE = `%%{init: {'theme':'base','themeVariables':{${Object.entries(PAGE_THEME)
  .map(([key, value]) => `'${key}':${typeof value === 'string' ? `'${value}'` : value}`)
  .join(',')}}}}%%`
/** Fills of the styled classes on the split pages, by classDef name, in classDef order. */
const PAGE_CLASS_STYLES = {
  abstract: 'fill:#F3E9D8',
  interface: 'fill:#FFFFE8',
  foreign: 'fill:#E8E8E8,stroke:#909090',
}
const byId = new Map(entries.map((entry) => [entry.id, entry]))
const EDGE = /^\s+(\S+) (<\|--|<\|\.\.|-->|\.\.>) (\S+)/
const writeIfChanged = (path, text) => {
  if (existsSync(path) && readFileSync(path, 'utf8') === text) return
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text)
}
const allEdges = [...edges].sort().map((text) => {
  const [, first, arrow, second] = EDGE.exec(text)
  return { text, arrow, ends: [byId.get(first), byId.get(second)] }
})
// Generalization, realization and association. The plain `uses` dependencies (`..>`) are left
// to the whole diagram: they made the split pages unreadable (hundreds of edges for `model`).
const STRUCTURAL = new Set(['<|--', '<|..', '-->'])
const structuralEdges = allEdges.filter((edge) => STRUCTURAL.has(edge.arrow))
const packageNames = PACKAGES.filter((name) => entries.some((entry) => entry.package === name))
const ofPackage = (name) => entries.filter((entry) => entry.package === name)
const ofConcern = (split, concern) =>
  entries.filter((entry) => entry.package === split.name && entry.concern === concern)
/** The concerns of a split package that have at least one type, in table order. */
const concernNames = (split) =>
  split.concerns.filter((concern) => ofConcern(split, concern).length > 0)
const concernRank = (entry) => splitOf(entry.package)?.concerns.indexOf(entry.concern) ?? -1
/** The frame of a type on a concern page: its concern inside a split package, else its package. */
const concernFrame = (entry) =>
  entry.concern ? `${entry.package}_${entry.concern}` : (entry.package ?? 'src')
const counts = (own) => ({
  classes: own.filter((entry) => entry.kind === 'class').length,
  abstract: own.filter((entry) => entry.kind === 'abstract').length,
  interfaces: own.filter((entry) => entry.kind === 'interface').length,
})
const existing = new Set(paths.map(projectPath))
const concernFiles = (split, concern) =>
  split.files
    .filter(([file, owner]) => owner === concern && existing.has(`src/${split.name}/${file}`))
    .map(([file]) => file)

/**
 * The Mermaid block of one split page: the types `isOwn` accepts in full inside `frame`, their
 * structural edges, and each other end of such an edge as a grey name-only box in the frame
 * `frameOf` gives it. Generalization and realization are drawn in both directions (parents and
 * children); an association only on the page of the type that holds the field, so a hub such as
 * `Position` does not pull every holder of the project onto its page. Every structural edge of
 * the whole diagram is still on at least one page.
 */
function splitDiagram(page, frame, isOwn, frameOf) {
  const own = entries
    .map((entry, index) => ({ entry, box: boxes[index] }))
    .filter(({ entry }) => isOwn(entry))
  const pageEdges = structuralEdges.filter(({ arrow, ends }) =>
    arrow === '-->' ? isOwn(ends[0]) : ends.some(isOwn),
  )
  const foreign = new Map()
  for (const { ends } of pageEdges) {
    for (const end of ends) if (!isOwn(end)) foreign.set(end.id, end)
  }
  const foreignGroups = new Map()
  const sortedForeign = [...foreign.values()].sort(
    (a, b) =>
      packageRank(a.package) - packageRank(b.package) ||
      concernRank(a) - concernRank(b) ||
      compare(a.name, b.name),
  )
  for (const end of sortedForeign) {
    const group = frameOf(end)
    if (!foreignGroups.has(group)) foreignGroups.set(group, [])
    foreignGroups
      .get(group)
      .push(end.id === end.name ? `class ${end.id}` : `class ${end.id}["${end.name}"]`)
  }
  const ownStyled = own
    .filter(({ entry }) => entry.kind !== 'class')
    .map(({ entry }) => [entry.id, entry.kind])
  const foreignStyled = [...foreign.keys()].sort().map((id) => [id, 'foreign'])
  // Mermaid 11 does not apply `class X:::name` to a class inside a namespace, so each styled
  // class also gets an explicit `style` line in the same colours, sorted by id.
  const styleLines = [...ownStyled, ...foreignStyled]
    .sort(([a], [b]) => compare(a, b))
    .map(([id, name]) => `    style ${id} ${PAGE_CLASS_STYLES[name]}`)
  return [
    '```mermaid',
    PAGE_INIT_LINE,
    'classDiagram',
    `    direction ${directionOf(page)}`,
    '',
    `    namespace ${frame} {\n${indent(own.map(({ box }) => box).join('\n\n'), 8)}\n    }`,
    ...[...foreignGroups.entries()].map(
      ([group, lines]) =>
        `\n    namespace ${group} {\n${lines.map((line) => `        ${line}`).join('\n')}\n    }`,
    ),
    '',
    ...pageEdges.map(({ text }) => text),
    '',
    ...Object.entries(PAGE_CLASS_STYLES).map(([name, css]) => `    classDef ${name} ${css}`),
    ...ownStyled.map(([id, name]) => `    class ${id}:::${name}`),
    ...foreignStyled.map(([id, name]) => `    class ${id}:::${name}`),
    ...styleLines,
    '```',
  ]
}

const GENERATED = '<!-- Generated by scripts/generate-uml.mjs. Do not edit this file by hand. -->'
const EDGE_NOTE = [
  'Only generalization, realization and association (`has`) edges are drawn; the plain',
  '`uses` dependencies are in the [whole diagram](../uml-class-diagram.md), which also explains',
  'the notation.',
]
const typeSummary = ({ classes: c, abstract: a, interfaces: i }) =>
  `**${c} concrete classes**, ${a} abstract and ${i} interface types`

for (const name of packageNames.filter((name) => !splitOf(name))) {
  const page = [
    `# Rose Window — UML class diagram: \`${name}\` package`,
    '',
    GENERATED,
    '',
    `The \`src/${name}\` package: ${typeSummary(counts(ofPackage(name)))}.`,
    ...EDGE_NOTE,
    'Grey boxes belong to other packages and are shown by name only; their full boxes are on',
    'their own page. [All packages](README.md).',
    '',
    ...splitDiagram(
      name,
      name,
      (entry) => entry.package === name,
      (entry) => entry.package ?? 'src',
    ),
    '',
  ].join('\n')
  writeIfChanged(resolve(root, `docs/uml/${name}.md`), page)
}

const splits = SPLITS.filter((split) => packageNames.includes(split.name))
for (const split of splits) {
  const name = split.name
  for (const concern of concernNames(split)) {
    const files = concernFiles(split, concern).map((file) => `\`${file}\``)
    const page = [
      `# Rose Window — UML class diagram: \`${name}\` package, ${concern}`,
      '',
      GENERATED,
      '',
      `The ${concern} concern of \`src/${name}\` (${files.join(', ')}): ${typeSummary(counts(ofConcern(split, concern)))}.`,
      ...EDGE_NOTE,
      'Grey boxes belong to other concerns or packages and are shown by name only; their full boxes',
      `are on their own page. [The \`${name}\` package](${name}.md) · [All packages](README.md).`,
      '',
      ...splitDiagram(
        `${name}-${concern}`,
        `${name}_${concern}`,
        (entry) => entry.package === name && entry.concern === concern,
        concernFrame,
      ),
      '',
    ].join('\n')
    writeIfChanged(resolve(root, `docs/uml/${name}-${concern}.md`), page)
  }
}

/**
 * Group dependencies over every relationship of the whole diagram, `uses` included: group A
 * depends on group B when a type of A relates to a type of B. The value is how many
 * class-to-class relationships cross. Ordered by the edges, so deterministic.
 */
function groupDependencies(groupOf) {
  const found = new Map()
  for (const { arrow, ends } of allEdges) {
    // `Parent <|-- Child` and `Interface <|.. Class` are written parent first: the child depends.
    const [from, to] = arrow.startsWith('<|') ? [ends[1], ends[0]] : ends
    const a = groupOf(from)
    const b = groupOf(to)
    if (!a || !b || a === b) continue
    found.set(`${a} ${b}`, (found.get(`${a} ${b}`) ?? 0) + 1)
  }
  return [...found.entries()].map(([key, count]) => {
    const [from, to] = key.split(' ')
    return `    ${from} -->|${count}| ${to}`
  })
}

for (const split of splits) {
  const name = split.name
  const packageIndex = [
    `# Rose Window — UML class diagrams: \`${name}\` package`,
    '',
    GENERATED,
    '',
    `The \`src/${name}\` package: ${typeSummary(counts(ofPackage(name)))}. It is too`,
    'large for one readable diagram, so it is split by concern. The concern of each file is the',
    `\`${split.table}\` table in \`scripts/generate-uml.mjs\`; a ${name} file with a class or interface`,
    'that is not in the table stops the generator. [All packages](README.md) ·',
    '[the whole diagram](../uml-class-diagram.md).',
    '',
    '| Concern | Diagram | Files | Concrete classes | Abstract | Interfaces |',
    '| --- | --- | --- | --- | --- | --- |',
    ...concernNames(split).map((concern) => {
      const { classes: c, abstract: a, interfaces: i } = counts(ofConcern(split, concern))
      const files = concernFiles(split, concern)
        .map((file) => `\`${file}\``)
        .join(', ')
      const page = `${name}-${concern}.md`
      return `| ${concern} | [${page}](${page}) | ${files} | ${c} | ${a} | ${i} |`
    }),
    '',
    '## Concern dependencies',
    '',
    'An arrow from one concern to another means a type of the first relates to a type of the',
    'second (inheritance, a field, or a use); the label is how many class-to-class relationships',
    'cross. Unlike the concern pages, this counts the `uses` dependencies too.',
    '',
    '```mermaid',
    PAGE_INIT_LINE,
    'flowchart TB',
    ...concernNames(split).map((concern) => `    ${concern}["${concern}"]`),
    ...groupDependencies((entry) => (entry.package === name ? entry.concern : null)),
    '```',
    '',
  ].join('\n')
  writeIfChanged(resolve(root, `docs/uml/${name}.md`), packageIndex)
}

const concernLinks = (split) =>
  concernNames(split)
    .map((concern) => `[${concern}](${split.name}-${concern}.md)`)
    .join(' · ')
const index = [
  '# Rose Window — UML class diagrams by package',
  '',
  GENERATED,
  '',
  'The class diagram split into one diagram per package (a folder under `src/`); the `model`',
  'and `controller` packages are split once more by concern. These pages draw only',
  'generalization, realization and association edges. The [whole diagram](../uml-class-diagram.md)',
  'is still generated, with every edge, the notation and the import-rule report.',
  '',
  '| Package | Diagram | Concrete classes | Abstract | Interfaces |',
  '| --- | --- | --- | --- | --- |',
  ...packageNames.map((name) => {
    const { classes: c, abstract: a, interfaces: i } = counts(ofPackage(name))
    const split = splitOf(name)
    const by = split ? `, by concern: ${concernLinks(split)}` : ''
    return `| \`${name}\` | [${name}.md](${name}.md)${by} | ${c} | ${a} | ${i} |`
  }),
  '',
  '## Package dependencies',
  '',
  'An arrow from one package to another means a type of the first relates to a type of the',
  'second (inheritance, a field, or a use); the label is how many class-to-class relationships',
  'cross. Unlike the package pages, this counts the `uses` dependencies too.',
  '',
  '```mermaid',
  PAGE_INIT_LINE,
  'flowchart TB',
  ...packageNames.map((name) => `    ${name}["${name}"]`),
  ...groupDependencies((entry) => entry.package),
  '```',
  '',
].join('\n')
writeIfChanged(resolve(root, 'docs/uml/README.md'), index)

console.log(`UML updated: ${relative(root, output)} (${classes.length} classes).`)
console.log(`Import-rule violations: ${violations.length}`)
for (const line of violationLines) console.log(line)
if (legacyImports > 0) {
  console.log(`Legacy imports still to remove (prompts 55 to 59): ${legacyImports}`)
}
process.exitCode = violations.length > 0 ? 1 : 0
