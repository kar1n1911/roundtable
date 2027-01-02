/** A plan of the size that made the page slow: 23 tasks, a long goal, 30 changed files and a long report. */
const steps = (count, text) => Array.from({ length: count }, (_, index) => `${index + 1}) ${text}。`).join('')

const taskId = (index) => `task-${index + 1}`

export const tasks = Array.from({ length: 23 }, (_, index) => ({
  id: taskId(index),
  title: `任务 ${index + 1}`,
  acceptance: steps(8, '行为符合要求，失败时保留原来的状态'),
  owner: '',
  files: [`src/Feature${index + 1}.cs`, `tests/Feature${index + 1}Tests.cs`],
  inputs: [],
  deps: index < 2 ? [] : [taskId(index - 2)],
  checks: [],
}))

const goalStep = '整理网络接口的绑定与路由，保持现有配置可以读取，出错时说明原因并恢复到修改之前的状态'
export const goal = steps(Math.ceil(14000 / (goalStep.length + 4)), goalStep)

/** 21 tasks are done, and the last but one was cut off. */
export const plan = {
  version: 3,
  status: 'blocked',
  specHash: 'abc',
  error: '工作树已变化',
  branch: { name: 'roundtable/sample', commit: 'c21', state: 'building', target: 'main' },
  spec: { goal, constraints: '', tasks },
  tasks: tasks.slice(0, 22).map(({ id }, index) => ({
    id,
    state: index < 21 ? 'integrated' : 'working',
    worker: 'codex',
    reviewer: 'claude',
    attempts: [],
    notes: [],
  })),
}

function filePatch(path, lines) {
  const count = Math.ceil(lines / 2)
  const changes = Array.from({ length: count }, (_, index) => [
    `-    var before${index} = Read(${index});`,
    `+    var after${index} = Resolve(${index});`,
  ])
  return [
    `diff --git a/${path} b/${path}`,
    `--- a/${path}`,
    `+++ b/${path}`,
    `@@ -1,${count} +1,${count} @@`,
    ...changes.map(([removed]) => removed),
    ...changes.map(([, added]) => added),
  ].join('\n')
}

/** About 170 KB in 30 files. The first is longer than a file that opens by itself. */
export const patch = Array.from({ length: 30 }, (_, index) =>
  filePatch(`src/File${index + 1}.cs`, index === 0 ? 600 : 164),
).join('\n')

export const longFilePatch = filePatch('src/Generated.cs', 5000)

/** 500 blocks. The sections repeat the heading `验证`. */
export const report = Array.from({ length: 100 }, (_, index) =>
  [`## ${index + 1}. 第 ${index + 1} 节`, `第 ${index + 1} 节的说明。`, '- 第一点\n- 第二点', '### 验证', `检查 ${index + 1}。`].join('\n\n'),
).join('\n\n')
