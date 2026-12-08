/**
 * Headless self-test for the Host half's pure logic.
 *
 * The Host half only exports pure helpers plus `apply`, so importing it here
 * costs nothing: no Cordis context is touched until apply() runs.
 *
 * Run: node host-test.mjs
 */
import {
  bulkQueue,
  classifySource,
  compareVersions,
  describeFailure,
  isPrerelease,
  normalizeRepo,
  readGitDependencies,
  readPinnedCommits,
  releaseSummary,
  resolveProfileDir,
} from './lib/index.js'

let failures = 0
const check = (label, condition, detail = '') => {
  if (condition) {
    console.log(`  ok   ${label}`)
  } else {
    failures += 1
    console.log(`  FAIL ${label}${detail === '' ? '' : ` — ${detail}`}`)
  }
}

console.log('compareVersions')
check('0.4.9 < 0.4.10 (numeric, not lexicographic)', compareVersions('0.4.9', '0.4.10') === -1)
check('1.73.22 < 1.74.0', compareVersions('1.73.22', '1.74.0') === -1)
check('same version compares equal', compareVersions('1.2.3', '1.2.3') === 0)
check('1.0.0-rc.1 < 1.0.0 (prerelease sorts first)', compareVersions('1.0.0-rc.1', '1.0.0') === -1)
check('missing segments default to 0', compareVersions('1.2', '1.2.0') === 0)
check('build metadata is ignored', compareVersions('1.2.3+build.9', '1.2.3') === 0)

console.log('isPrerelease')
check('1.0.0 is stable', isPrerelease('1.0.0') === false)
check('1.0.0-beta.1 is a prerelease', isPrerelease('1.0.0-beta.1') === true)

console.log('classifySource')
const cases = [
  ['dshmarket@1.73.22', 'registry'],
  ['@linxin666/dsh-client-ui-task-board@0.4.19', 'registry'],
  ['cc-safety-net@^2.8.0', 'registry'],
  ['link:C:\\Users\\x\\y', 'local'],
  ['file:../../our-free-model/pinned-2.5.7', 'local'],
  ['github:AnakinCao/dsh-code-nav', 'git-unpinned'],
  ['git+ssh://git@github.com/a/b.git', 'git-unpinned'],
  ['https://github.com/a/b', 'git-unpinned'],
  ['github:AnakinCao/dsh-code-nav#0d34d27a391be14b289f687e0c96bae82891c82c', 'git'],
]
for (const [source, expected] of cases) {
  const got = classifySource(source)
  check(`${source} -> ${expected}`, got.channel === expected, got.channel)
}
check(
  'pinned git spec keeps the commit',
  classifySource('github:a/b#5619392300540e9e2dc59c5ed3ed87091d09225d').commit ===
    '5619392300540e9e2dc59c5ed3ed87091d09225d',
)
check('empty source is unknown', classifySource('').channel === 'unknown')

console.log('describeFailure')
// updateBundle resolves on a refusal, and its result.error is always an object.
// These cases cover every shape the panel has to turn into a sentence.
check(
  'a diagnostic is reported verbatim',
  describeFailure({
    error: { code: 'invalid-spec', diagnostic: '2.4.2 is not a version newer than the installed 2.4.2' },
  }) === '2.4.2 is not a version newer than the installed 2.4.2',
)
check(
  'a bare code still yields a readable reason',
  describeFailure({ error: { code: 'not-bundle' } }) === 'the new version does not declare a DSH bundle',
)
check(
  'an unknown bare code is not invented',
  describeFailure({ error: { code: 'something-new' } }) === '',
)
check(
  'incompatibility is rendered with the requirements and runtime',
  describeFailure({
    error: {
      code: 'incompatible-version',
      incompatible: [
        { name: 'dsh-context', version: '0.87.0', runtimeVersion: '0.2.1', requirements: { 'engines.dsh': '>=0.2.2' } },
      ],
    },
  }) === 'dsh-context@0.87.0 needs engines.dsh >=0.2.2 (running 0.2.1)',
)
check(
  'a failed install falls back to the manager output tail',
  describeFailure({
    error: { code: 'operation-error' },
    packageResult: { exitCode: 1, output: 'line one\nline two\nline three\nline four', truncated: false, logPath: 'x' },
  }) === 'line two line three line four',
)
check(
  'an unreachable git host is named as such',
  describeFailure({ error: { code: 'operation-error' }, failedAt: 'spec-host' }) ===
    'the Git host could not be reached',
)
check(
  'multiline diagnostics are cut down to their tail',
  describeFailure({ error: { code: 'operation-error', diagnostic: 'a\nb\nc\nd' } }) === 'b c d',
)
check('an empty result describes nothing', describeFailure({}) === '')

console.log('bulkQueue')
{
  const live = [
    { name: 'a', actionable: true, version: '2.0.0' },
    { name: 'b', actionable: false, kind: 'git' },
    { name: 'c', actionable: true, version: '3.0.0' },
    { name: 'd' },
    null,
    'junk',
  ]
  const queue = bulkQueue(live)
  check('keeps only actionable rows', queue.length === 2, `${queue.length}`)
  check('preserves the listed order', queue.map((entry) => entry.name).join() === 'a,c')
  check('skips entries that are not objects', queue.every((entry) => typeof entry.name === 'string'))
  check(
    'copies rows so a later sweep cannot retarget them',
    queue[0] !== live[0] && queue[0].version === '2.0.0' && live[0].version === '2.0.0',
  )
  live[0].version = '9.9.9'
  check('the snapshot keeps the version it was taken with', queue[0].version === '2.0.0')
  check('a missing list yields an empty queue', bulkQueue(undefined).length === 0)
}

console.log('resolveProfileDir')
const real = resolveProfileDir(process.env)
check('finds a profile on this machine', real.dir !== '', JSON.stringify(real))
check('the profile has a manifest', real.dir !== '' && readPinnedCommits(real.dir) instanceof Map)
const gitDeps = readGitDependencies(real.dir)
check('git dependencies are discovered from the manifest', gitDeps instanceof Map, `${gitDeps.size}`)
const commits = readPinnedCommits(real.dir)
check('lockfile pins are discovered', commits instanceof Map, `${commits.size}`)
for (const [name, pin] of commits) {
  check(`${name} pin is a full sha`, /^[0-9a-f]{40}$/.test(pin.commit), pin.commit)
}

console.log('normalizeRepo')
{
  const cases = [
    ['git+https://github.com/omdsh-dev/dsh-mnemon.git', 'omdsh-dev/dsh-mnemon'],
    ['https://github.com/zhu1090093659/dsh-web.git', 'zhu1090093659/dsh-web'],
    ['github:AnakinCao/dsh-code-nav', 'AnakinCao/dsh-code-nav'],
    [
      'https://github.com/be-lu-ga/dsh-release-radar#0d34d27a391be14b289f687e0c96bae82891c82c',
      'be-lu-ga/dsh-release-radar',
    ],
    ['git+ssh://git@github.com:a/b.git', 'a/b'],
    ['https://github.com/a/b/releases/tag/v1.2.3', 'a/b'],
    ['https://gitlab.com/group/project', ''],
    ['https://github.com/solo', ''],
    ['', ''],
    [undefined, ''],
  ]
  for (const [value, expected] of cases) {
    check(`${value} -> ${expected || "''"}`, normalizeRepo(value) === expected, normalizeRepo(value))
  }
}

console.log('releaseSummary')
{
  // Shapes copied from real release bodies: a bilingual body with pull-request
  // link runs, a single-prose body without language headings, a body that
  // opens with boilerplate, and an over-long bullet.
  const bilingual = [
    '## dsh-mnemon v0.5.63',
    '',
    '### English',
    '',
    '- In **Save to memory**, the destination picker now shares a row with its label. [#790](https://github.com/omdsh-dev/dsh-mnemon/pull/790) · [#791](https://github.com/omdsh-dev/dsh-mnemon/pull/791)',
    '- Second English bullet stays unpicked',
    '',
    '### 简体中文',
    '',
    '- **存入记忆**的目标选择器与「保存到」标签现在位于同一行。 [#794](https://github.com/omdsh-dev/dsh-mnemon/pull/794)',
    '',
    'Update from **Memory System → Status → Versions → Update**. / 在**记忆系统**中升级。',
    '',
    '[Changelog](https://github.com/omdsh-dev/dsh-mnemon/blob/v0.5.63/CHANGELOG.md) · [更新日志](https://example.com/zh)',
  ].join('\n')
  const got = releaseSummary(bilingual)
  check(
    'the English section yields its first bullet, links and refs stripped',
    got.en === 'In Save to memory, the destination picker now shares a row with its label.',
    JSON.stringify(got.en),
  )
  check(
    'the Chinese section yields its first bullet',
    got.zh === '存入记忆的目标选择器与「保存到」标签现在位于同一行。',
    JSON.stringify(got.zh),
  )
  check('upgrade instructions are not picked as a summary', got.text === '', JSON.stringify(got.text))

  const prose = [
    '# 0.4.22',
    '',
    '本版将全仓 SDK 基线推进到 `@deepseek-ai/dsh@0.2.3-alpha.2` 并完成对应插件适配，同时带来任务看板执行内容快照。',
  ].join('\n')
  const gotProse = releaseSummary(prose)
  check(
    'a body without language headings lands in text',
    gotProse.text.startsWith('本版将全仓 SDK 基线推进到') && !gotProse.text.includes('`'),
    JSON.stringify(gotProse.text),
  )

  const boilerplate = [
    'npm: https://www.npmjs.com/package/dshmarket/v/1.87.0 · dist-tag: latest',
    '',
    '## What changed',
    '- New plugin categories',
  ].join('\n')
  const gotBoilerplate = releaseSummary(boilerplate)
  check(
    'boilerplate npm lines are skipped',
    gotBoilerplate.text === 'New plugin categories' && gotBoilerplate.en === '' && gotBoilerplate.zh === '',
    JSON.stringify(gotBoilerplate),
  )

  const refs = '- 修复了导出错误 #2080 · #2081'
  const gotRefs = releaseSummary(refs)
  check('trailing issue references are stripped', gotRefs.text === '修复了导出错误', JSON.stringify(gotRefs.text))

  const gotLong = releaseSummary(`- ${'很'.repeat(300)}`)
  check(
    'over-long lines are cut to one sentence with an ellipsis',
    gotLong.text.length === 160 && gotLong.text.endsWith('…'),
    String(gotLong.text.length),
  )

  check('an empty body yields nothing', JSON.stringify(releaseSummary('')) === '{"en":"","zh":"","text":""}')
}

console.log('')
if (failures === 0) {
  console.log('all host-half checks passed')
} else {
  console.log(`${failures} check(s) failed`)
  process.exitCode = 1
}
